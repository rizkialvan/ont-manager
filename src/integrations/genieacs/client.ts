import { config } from "../../config.js";
import { upstream, unavailable, notFound } from "../../lib/errors.js";

export interface GenieacsTaskInput {
  name: "setParameterValues" | "reboot" | "refreshObject" | "getParameterValues" | "factoryReset";
  parameterValues?: Array<[string, string, string]>;
  parameterNames?: string[];
  objectName?: string;
}

export interface GenieacsTask {
  _id: string;
  name: string;
  device: string;
  timestamp?: string;
  parameterValues?: unknown;
  [key: string]: unknown;
}

export interface GenieacsFault {
  _id: string;
  device: string;
  code: string;
  message: string;
  timestamp: string;
  retries?: number;
}

const authHeader = (): Record<string, string> => {
  if (!config.GENIEACS_USER || !config.GENIEACS_PASSWORD) return {};
  const token = Buffer.from(`${config.GENIEACS_USER}:${config.GENIEACS_PASSWORD}`).toString("base64");
  return { authorization: `Basic ${token}` };
};

async function request(path: string, init: RequestInit = {}): Promise<Response> {
  const url = `${config.GENIEACS_URL.replace(/\/+$/, "")}${path}`;
  let res: Response;
  try {
    res = await fetch(url, {
      ...init,
      headers: {
        accept: "application/json",
        ...(init.body ? { "content-type": "application/json" } : {}),
        ...authHeader(),
        ...(init.headers ?? {}),
      },
      signal: AbortSignal.timeout(config.GENIEACS_TIMEOUT_MS),
    });
  } catch (err) {
    const e = err as Error & { cause?: { code?: string } };
    if (e.name === "TimeoutError" || e.name === "AbortError" || e.cause?.code === "ETIMEDOUT") {
      throw upstream("acs_timeout", "GenieACS tidak merespons dalam batas waktu");
    }
    throw unavailable("acs_unreachable", `GenieACS tidak dapat dihubungi: ${e.message}`);
  }
  return res;
}

export function encodeDeviceId(id: string): string {
  return encodeURIComponent(id);
}

export async function listDevices(): Promise<unknown[]> {
  const res = await request("/devices/");
  if (!res.ok) throw upstream("acs_error", `GenieACS mengembalikan HTTP ${res.status}`);
  const body = (await res.json()) as unknown;
  if (!Array.isArray(body)) throw upstream("acs_error", "Format respons GenieACS tidak dikenali");
  return body;
}

export async function getDevice(deviceId: string): Promise<unknown | null> {
  const res = await request(`/devices/?query=${encodeURIComponent(JSON.stringify({ _id: deviceId }))}`);
  if (!res.ok) throw upstream("acs_error", `GenieACS mengembalikan HTTP ${res.status}`);
  const body = (await res.json()) as unknown;
  if (!Array.isArray(body)) throw upstream("acs_error", "Format respons GenieACS tidak dikenali");
  return body[0] ?? null;
}

export async function createTask(
  deviceId: string,
  task: GenieacsTaskInput,
  opts: { connectionRequest?: boolean; timeoutMs?: number } = {},
): Promise<{ status: number; task: GenieacsTask | null; queued: boolean }> {
  const params = new URLSearchParams();
  if (opts.connectionRequest ?? config.GENIEACS_CONNECTION_REQUEST) params.set("connection_request", "");
  if (opts.timeoutMs) params.set("timeout", String(opts.timeoutMs));
  const qs = params.toString();
  const res = await request(`/devices/${encodeDeviceId(deviceId)}/tasks${qs ? `?${qs}` : ""}`, {
    method: "POST",
    body: JSON.stringify(task),
  });
  const text = await res.text();
  if (res.status === 404) throw notFound("Perangkat tidak ditemukan di GenieACS");
  if (!res.ok) {
    throw upstream("acs_task_rejected", `GenieACS menolak task (HTTP ${res.status})`, text.slice(0, 400));
  }
  let parsed: GenieacsTask | null = null;
  try {
    parsed = text ? (JSON.parse(text) as GenieacsTask) : null;
  } catch {
    parsed = null;
  }
  return { status: res.status, task: parsed, queued: res.status === 202 };
}

export async function findTask(deviceId: string, taskId: string): Promise<GenieacsTask | null> {
  const query = { _id: taskId, device: deviceId };
  const res = await request(`/tasks/?query=${encodeURIComponent(JSON.stringify(query))}`);
  if (!res.ok) throw upstream("acs_error", `GenieACS mengembalikan HTTP ${res.status}`);
  const body = (await res.json()) as unknown;
  if (!Array.isArray(body)) return null;
  return (body[0] as GenieacsTask | undefined) ?? null;
}

export async function listDeviceTasks(deviceId: string): Promise<GenieacsTask[]> {
  const res = await request(`/tasks/?query=${encodeURIComponent(JSON.stringify({ device: deviceId }))}`);
  if (!res.ok) throw upstream("acs_error", `GenieACS mengembalikan HTTP ${res.status}`);
  const body = (await res.json()) as unknown;
  return Array.isArray(body) ? (body as GenieacsTask[]) : [];
}

export async function listFaults(deviceId?: string): Promise<GenieacsFault[]> {
  const qs = deviceId ? `?query=${encodeURIComponent(JSON.stringify({ device: deviceId }))}` : "";
  const res = await request(`/faults/${qs}`);
  if (!res.ok) throw upstream("acs_error", `GenieACS mengembalikan HTTP ${res.status}`);
  const body = (await res.json()) as unknown;
  return Array.isArray(body) ? (body as GenieacsFault[]) : [];
}

export async function deleteTask(taskId: string): Promise<void> {
  const res = await request(`/tasks/${encodeURIComponent(taskId)}`, { method: "DELETE" });
  if (!res.ok && res.status !== 404) throw upstream("acs_error", `Gagal menghapus task (HTTP ${res.status})`);
}

export async function healthcheck(): Promise<{ ok: boolean; version: string | null; deviceCount: number | null; error?: string }> {
  try {
    const res = await request("/devices/?projection=_id");
    const version = res.headers.get("genieacs-version");
    if (!res.ok) return { ok: false, version, deviceCount: null, error: `HTTP ${res.status}` };
    const body = (await res.json()) as unknown[];
    return { ok: true, version, deviceCount: Array.isArray(body) ? body.length : null };
  } catch (err) {
    return { ok: false, version: null, deviceCount: null, error: (err as Error).message };
  }
}
