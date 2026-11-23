import { config } from "../config.js";
import { one, query, withOntLock, withTransaction } from "../db/index.js";
import type { SessionUser } from "../auth/session.js";
import { badRequest, conflict, forbidden, notFound, tooMany } from "../lib/errors.js";
import { describeWifiChange } from "../lib/redact.js";
import { assertAllowedParameterValues, buildWritePlan, findSlot, type WifiChange } from "../domain/validation.js";
import type { DiscoveredCapability } from "../domain/types.js";
import { computeStatus } from "../domain/status.js";
import {
  createTask as acsCreateTask,
  findTask as acsFindTask,
  listFaults,
} from "../integrations/genieacs/client.js";
import { thresholds, refreshOneDevice } from "./inventory.js";
import { consume } from "../auth/rateLimit.js";

export type TaskState =
  | "queued" | "dispatched" | "pending" | "verifying"
  | "success" | "fault" | "timeout" | "unknown" | "rejected";

export interface TaskRow {
  id: string;
  ont_id: string;
  operation: string;
  slot: number | null;
  state: TaskState;
  requested_by: string | null;
  requested_by_email: string;
  request: Record<string, unknown>;
  result: Record<string, unknown> | null;
  verification: Record<string, unknown> | null;
  acs_task_id: string | null;
  attempts: number;
  error_code: string | null;
  error_message: string | null;
  created_at: Date;
  updated_at: Date;
  dispatched_at: Date | null;
  deadline_at: Date | null;
  finished_at: Date | null;
}

interface OntContext {
  id: string;
  acs_device_id: string;
  serial_number: string | null;
  last_inform_at: Date | null;
  capability: DiscoveredCapability;
  customer_name: string | null;
}

async function loadOnt(ontId: string): Promise<OntContext> {
  const row = await one<OntContext & { customer_name: string | null }>(
    `SELECT d.id, d.acs_device_id, d.serial_number, d.last_inform_at, d.capability, c.name AS customer_name
       FROM ont_devices d LEFT JOIN customers c ON c.id = d.customer_id WHERE d.id = $1`,
    [ontId],
  );
  if (!row) throw notFound("ONT tidak ditemukan");
  return row;
}

function assertOnline(lastInformAt: Date | null): void {
  const status = computeStatus(lastInformAt, thresholds());
  if (status.status === "offline" || status.status === "unknown") {
    throw conflict(
      "ont_offline",
      `ONT tidak online (${status.reason}). Perintah tidak diantrikan agar tidak terjadi perubahan tak terduga saat perangkat kembali.`,
    );
  }
}

async function assertNoActiveTask(ontId: string): Promise<void> {
  const active = await one<{ id: string; operation: string; state: string }>(
    `SELECT id, operation, state FROM operation_tasks
      WHERE ont_id = $1 AND state IN ('queued','dispatched','pending','verifying') LIMIT 1`,
    [ontId],
  );
  if (active) {
    throw conflict(
      "task_in_progress",
      "Masih ada operasi berjalan pada ONT ini. Tunggu hingga selesai sebelum mengirim perubahan lain.",
      { taskId: active.id, operation: active.operation, state: active.state },
    );
  }
}

export async function createWifiTask(input: {
  ontId: string;
  slot: number;
  change: WifiChange;
  user: SessionUser;
  ip?: string;
}): Promise<TaskRow> {
  const ont = await loadOnt(input.ontId);
  const capability = ont.capability;
  const slot = findSlot(capability, input.slot);
  if (!slot) throw badRequest("slot_unsupported", `Slot SSID ${input.slot} tidak tersedia pada ONT ini`);

  const plan = buildWritePlan(capability, input.slot, input.change);
  if (!plan.ok || !plan.plan) {
    throw badRequest("validation_failed", "Perubahan tidak lolos validasi", plan.issues);
  }
  assertAllowedParameterValues(capability, plan.plan.parameterValues);
  assertOnline(ont.last_inform_at);

  const rate = await consume({
    bucket: "wifi.write.device",
    subject: `${ont.id}:${input.slot}`,
    max: 1,
    windowSeconds: config.WIFI_MIN_INTERVAL_SECONDS,
  });
  if (!rate.allowed) {
    throw tooMany(`Perubahan WiFi untuk slot ini baru saja dilakukan. Coba lagi dalam ${rate.retryAfterSeconds} detik.`);
  }
  const userRate = await consume({
    bucket: "wifi.write.user",
    subject: input.user.id,
    max: 20,
    windowSeconds: 3600,
  });
  if (!userRate.allowed) throw tooMany("Batas perubahan WiFi per jam tercapai untuk akun ini");

  await assertNoActiveTask(ont.id);

  const before = {
    ssid: slot.observed.ssid,
    enabled: slot.observed.enabled,
    securityMode: slot.observed.securityMode,
  };
  const safeRequest = describeWifiChange(input.change);

  const task = await withTransaction(async (client) => {
    const inserted = await client.query<TaskRow>(
      `INSERT INTO operation_tasks (ont_id, operation, slot, state, requested_by, requested_by_email, request, result)
       VALUES ($1,'wifi.update',$2,'queued',$3,$4,$5,$6) RETURNING *`,
      [ont.id, input.slot, input.user.id, input.user.email, JSON.stringify(safeRequest), JSON.stringify({ before })],
    );
    return inserted.rows[0]!;
  });

  return task;
}

export async function createRebootTask(input: {
  ontId: string;
  confirmSerial: string;
  user: SessionUser;
  reason?: string;
}): Promise<TaskRow> {
  const ont = await loadOnt(input.ontId);
  const expected = (ont.serial_number ?? "").trim();
  if (!expected || input.confirmSerial.trim().toUpperCase() !== expected.toUpperCase()) {
    throw badRequest(
      "confirmation_mismatch",
      "Konfirmasi serial tidak cocok. Ketik serial ONT persis seperti yang ditampilkan untuk mencegah reboot perangkat yang salah.",
    );
  }
  assertOnline(ont.last_inform_at);

  const rate = await consume({
    bucket: "reboot.device",
    subject: ont.id,
    max: 1,
    windowSeconds: config.REBOOT_MIN_INTERVAL_SECONDS,
  });
  if (!rate.allowed) throw tooMany(`Reboot perangkat ini baru dilakukan. Coba lagi dalam ${rate.retryAfterSeconds} detik.`);
  const userRate = await consume({ bucket: "reboot.user", subject: input.user.id, max: 10, windowSeconds: 3600 });
  if (!userRate.allowed) throw tooMany("Batas reboot per jam tercapai untuk akun ini");

  await assertNoActiveTask(ont.id);

  const inserted = await query<TaskRow>(
    `INSERT INTO operation_tasks (ont_id, operation, state, requested_by, requested_by_email, request, result)
     VALUES ($1,'reboot','queued',$2,$3,$4,$5) RETURNING *`,
    [
      ont.id,
      input.user.id,
      input.user.email,
      JSON.stringify({ reason: input.reason?.slice(0, 200) ?? null }),
      JSON.stringify({ serial: ont.serial_number, lastBootAt: null }),
    ],
  );
  return inserted[0]!;
}

async function setTaskState(
  taskId: string,
  state: TaskState,
  patch: { errorCode?: string | null; errorMessage?: string | null; result?: unknown; verification?: unknown; acsTaskId?: string | null; deadlineAt?: Date | null } = {},
): Promise<void> {
  const terminal = ["success", "fault", "timeout", "unknown", "rejected"].includes(state);
  await query(
    `UPDATE operation_tasks SET
        state = $2,
        error_code = COALESCE($3, error_code),
        error_message = COALESCE($4, error_message),
        result = COALESCE($5, result),
        verification = COALESCE($6, verification),
        acs_task_id = COALESCE($7, acs_task_id),
        deadline_at = COALESCE($8, deadline_at),
        dispatched_at = CASE WHEN $2 = 'dispatched' THEN now() ELSE dispatched_at END,
        finished_at = CASE WHEN $9 THEN now() ELSE finished_at END,
        updated_at = now()
      WHERE id = $1`,
    [
      taskId, state,
      patch.errorCode ?? null, patch.errorMessage ?? null,
      patch.result === undefined ? null : JSON.stringify(patch.result),
      patch.verification === undefined ? null : JSON.stringify(patch.verification),
      patch.acsTaskId ?? null, patch.deadlineAt ?? null, terminal,
    ],
  );
}

/** Sends queued tasks to the ACS, one at a time per ONT. */
export async function dispatchQueued(limit = 5): Promise<number> {
  const rows = await query<TaskRow>(
    `SELECT * FROM operation_tasks WHERE state = 'queued' ORDER BY created_at ASC LIMIT $1`,
    [limit],
  );
  let dispatched = 0;
  for (const task of rows) {
    const claimed = await query<{ id: string }>(
      `UPDATE operation_tasks SET state = 'dispatched', dispatched_at = now(), attempts = attempts + 1, updated_at = now()
        WHERE id = $1 AND state = 'queued' RETURNING id`,
      [task.id],
    );
    if (claimed.length === 0) continue;
    try {
      await withOntLock(task.ont_id, async () => {
        const ont = await loadOnt(task.ont_id);
        if (task.operation === "wifi.update") {
          const payload = task.request as { ssid?: string; password?: string; enabled?: boolean };
          const plan = buildWritePlan(ont.capability, task.slot ?? 0, {
            ssid: payload.ssid,
            password: payload.password,
            enabled: payload.enabled,
          });
          if (!plan.ok || !plan.plan) {
            await setTaskState(task.id, "rejected", {
              errorCode: "capability_changed",
              errorMessage: plan.issues.map((i) => i.message).join("; "),
            });
            return;
          }
          assertAllowedParameterValues(ont.capability, plan.plan.parameterValues);
          const res = await acsCreateTask(ont.acs_device_id, {
            name: "setParameterValues",
            parameterValues: plan.plan.parameterValues,
          });
          const deadline = new Date(Date.now() + config.WIFI_READBACK_TIMEOUT_SECONDS * 1000);
          await setTaskState(task.id, res.queued ? "pending" : "verifying", {
            acsTaskId: res.task?._id ?? null,
            deadlineAt: deadline,
            result: { queued: res.queued, changedFields: plan.plan.changedFields, warnings: plan.plan.warnings },
          });
          dispatched += 1;
          return;
        }
        if (task.operation === "reboot") {
          const res = await acsCreateTask(ont.acs_device_id, { name: "reboot" });
          const deadline = new Date(Date.now() + config.REBOOT_TIMEOUT_SECONDS * 1000);
          await setTaskState(task.id, res.queued ? "pending" : "verifying", {
            acsTaskId: res.task?._id ?? null,
            deadlineAt: deadline,
            result: { queued: res.queued },
          });
          dispatched += 1;
          return;
        }
        await setTaskState(task.id, "rejected", {
          errorCode: "unsupported_operation",
          errorMessage: `Operasi ${task.operation} tidak dikenal`,
        });
      });
    } catch (err) {
      const e = err as Error & { code?: string };
      await setTaskState(task.id, "fault", {
        errorCode: e.code ?? "dispatch_error",
        errorMessage: e.message,
      });
    }
  }
  return dispatched;
}

/** Polls the ACS for task completion and verifies readback. Never retries destructive actions. */
export async function pollActiveTasks(limit = 10): Promise<number> {
  const rows = await query<TaskRow>(
    `SELECT * FROM operation_tasks
      WHERE state IN ('dispatched','pending','verifying')
      ORDER BY updated_at ASC LIMIT $1`,
    [limit],
  );
  let progressed = 0;

  for (const task of rows) {
    const ont = await loadOnt(task.ont_id);
    const deadlinePassed = task.deadline_at ? new Date(task.deadline_at).getTime() < Date.now() : false;

    try {
      if (task.acs_task_id) {
        const pending = await acsFindTask(ont.acs_device_id, task.acs_task_id);
        if (pending) {
          if (deadlinePassed) {
            await setTaskState(task.id, "timeout", {
              errorCode: "task_timeout",
              errorMessage: "Task masih tertunda di ACS melewati batas waktu. Status tidak pasti — periksa perangkat sebelum mengulang.",
            });
          } else {
            await setTaskState(task.id, "pending");
          }
          continue;
        }
      }

      if (!deadlinePassed) {
        await setTaskState(task.id, "verifying");
        progressed += 1;
      }

      // Faults raised by the device after the request are authoritative.
      const faults = await listFaults(ont.acs_device_id);
      const relevant = faults.find(
        (f) => f.timestamp && new Date(f.timestamp).getTime() >= new Date(task.created_at).getTime(),
      );
      if (relevant) {
        await setTaskState(task.id, "fault", {
          errorCode: relevant.code,
          errorMessage: relevant.message,
          verification: { source: "acs-fault", faultAt: relevant.timestamp },
        });
        continue;
      }

      if (task.operation === "wifi.update") {
        // Reads the device again so verification uses fresh values, not the pre-change snapshot.
        await refreshOneDevice(ont.acs_device_id);
        const current = await one<{ ssid: string | null; enabled: boolean | null }>(
          "SELECT ssid, enabled FROM wifi_state WHERE ont_id = $1 AND slot = $2",
          [task.ont_id, task.slot],
        );
        const requested = task.request as { ssid?: string; password?: string; enabled?: boolean };
        const checks: Record<string, unknown> = {};
        let allMatch = true;
        if (requested.ssid !== undefined) {
          const match = current?.ssid === requested.ssid;
          checks.ssid = match ? "verified" : { expected: requested.ssid, actual: current?.ssid ?? null };
          allMatch = allMatch && match;
        }
        if (requested.enabled !== undefined) {
          const match = current?.enabled === requested.enabled;
          checks.enabled = match ? "verified" : { expected: requested.enabled, actual: current?.enabled ?? null };
          allMatch = allMatch && match;
        }
        if (requested.password !== undefined) {
          checks.password = "unverifiable_ont_does_not_expose_passphrase";
        }

        if (allMatch) {
          await setTaskState(task.id, "success", {
            verification: {
              readback: checks,
              verifiedAt: new Date().toISOString(),
              note: requested.password !== undefined
                ? "SSID terbaca ulang dan cocok. Password tidak dapat dibaca dari ONT sehingga hanya terverifikasi terkirim."
                : "Nilai terbaca ulang dan cocok dengan permintaan.",
            },
          });
        } else if (deadlinePassed) {
          await setTaskState(task.id, "timeout", {
            errorCode: "readback_mismatch",
            errorMessage: "Task selesai di ACS tetapi nilai belum berubah saat dibaca ulang. Periksa perangkat secara manual.",
            verification: { readback: checks },
          });
        } else {
          await setTaskState(task.id, "verifying", { verification: { readback: checks } });
        }
        continue;
      }

      if (task.operation === "reboot") {
        const raw = await one<{ last_boot_at: Date | null; last_inform_at: Date | null; uptime_sec: number | null; acs_device_id: string }>(
          "SELECT last_boot_at, last_inform_at, uptime_sec, acs_device_id FROM ont_devices WHERE id = $1",
          [task.ont_id],
        );
        if (!raw) continue;
        const bootedAfter = raw.last_boot_at ? new Date(raw.last_boot_at).getTime() >= new Date(task.created_at).getTime() : false;
        const smallUptime = raw.uptime_sec !== null && raw.uptime_sec < 600;
        if (bootedAfter || smallUptime) {
          await setTaskState(task.id, "success", {
            verification: {
              source: "acs-inform",
              lastBootAt: raw.last_boot_at,
              uptimeSeconds: raw.uptime_sec,
              note: "Perangkat melapor ulang setelah reboot.",
            },
          });
        } else if (deadlinePassed) {
          await setTaskState(task.id, "unknown", {
            errorCode: "reboot_unconfirmed",
            errorMessage: "Belum ada inform baru setelah perintah reboot. Status tidak pasti — jangan ulangi otomatis.",
            verification: { lastBootAt: raw.last_boot_at, uptimeSeconds: raw.uptime_sec },
          });
        } else {
          await setTaskState(task.id, "verifying");
        }
      }
    } catch (err) {
      await setTaskState(task.id, "fault", {
        errorCode: "poll_error",
        errorMessage: (err as Error).message,
      });
    }
  }
  return progressed;
}

export async function listTasks(filters: { ontId?: string; state?: string; allowedOntIds?: string[]; limit: number; offset: number }) {
  const where: string[] = [];
  const params: unknown[] = [];
  if (filters.ontId) {
    params.push(filters.ontId);
    where.push(`t.ont_id = $${params.length}`);
  }
  if (filters.allowedOntIds !== undefined) {
    params.push(filters.allowedOntIds);
    where.push(`t.ont_id = ANY($${params.length}::uuid[])`);
  }
  if (filters.state && filters.state !== "all") {
    params.push(filters.state);
    where.push(`t.state = $${params.length}`);
  }
  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  params.push(filters.limit, filters.offset);
  const rows = await query(
    `SELECT t.*, d.acs_device_id, d.serial_number, c.name AS customer_name
       FROM operation_tasks t
       JOIN ont_devices d ON d.id = t.ont_id
       LEFT JOIN customers c ON c.id = d.customer_id
       ${whereSql}
       ORDER BY t.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return rows;
}

export async function getTask(id: string) {
  const row = await one(
    `SELECT t.*, d.acs_device_id, d.serial_number, c.name AS customer_name
       FROM operation_tasks t JOIN ont_devices d ON d.id = t.ont_id
       LEFT JOIN customers c ON c.id = d.customer_id WHERE t.id = $1`,
    [id],
  );
  if (!row) throw notFound("Task tidak ditemukan");
  return row;
}

/** Manual re-check of an uncertain task: reads device state without sending anything. */
export async function recheckTask(id: string, user: SessionUser) {
  const task = await getTask(id) as TaskRow & { acs_device_id: string };
  if (!["unknown", "timeout", "fault"].includes(task.state)) {
    throw conflict("not_recheckable", "Hanya task dengan status unknown/timeout/fault yang dapat diperiksa ulang");
  }
  if (user.role === "viewer") throw forbidden();
  await refreshOneDevice(task.acs_device_id);
  await setTaskState(task.id, "verifying", {
    errorMessage: null,
    deadlineAt: new Date(Date.now() + config.WIFI_READBACK_TIMEOUT_SECONDS * 1000),
  });
  return getTask(id);
}
