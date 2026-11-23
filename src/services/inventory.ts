import { config } from "../config.js";
import { query, withTransaction } from "../db/index.js";
import { discoverCapability } from "../domain/capability.js";
import { extractWifiClients, normalizeDevice, readOpticalPower } from "../domain/normalize.js";
import { computeStatus } from "../domain/status.js";
import { getDevice, listDevices, createTask } from "../integrations/genieacs/client.js";
import { matchProfile } from "./profiles.js";

export interface RefreshSummary {
  startedAt: string;
  finishedAt: string;
  devices: number;
  created: number;
  updated: number;
  errors: Array<{ deviceId: string; error: string }>;
}

export const thresholds = () => ({
  onlineMaxAgeSeconds: config.STATUS_ONLINE_MAX_AGE_SECONDS,
  staleMaxAgeSeconds: config.STATUS_STALE_MAX_AGE_SECONDS,
});

export interface PersistResult {
  ontId: string;
  inserted: boolean;
  acsDeviceId: string;
}

/** Normalizes one raw ACS device document and writes it (plus WiFi state/clients) atomically. */
export async function persistDevice(raw: unknown): Promise<PersistResult | null> {
  const { device } = normalizeDevice(raw, thresholds());
  if (!device.acsDeviceId) return null;
  const hint = await matchProfile(device.productClass, device.manufacturer);
  const capability = discoverCapability(raw, hint);
  const clients = extractWifiClients(raw, capability);
  const optical = readOpticalPower(raw);
  const status = computeStatus(device.lastInformAt, thresholds());

  return withTransaction(async (client) => {
    const upsert = await client.query<{ id: string; inserted: boolean }>(
      `INSERT INTO ont_devices (
         acs_device_id, oui, product_class, serial_number, manufacturer, model,
         hardware_version, firmware_version, last_inform_at, last_boot_at, last_bootstrap_at,
         registered_at, inform_interval_sec, uptime_sec, wan_pppoe_username, wan_ip,
         optical_rx_dbm, wifi_client_count, capability, profile_key, discovered_at,
         raw_summary, last_refreshed_at, refresh_error, status, updated_at)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17,$18,$19,$20,$21,$22,now(),null,$23,now())
       ON CONFLICT (acs_device_id) DO UPDATE SET
         oui = EXCLUDED.oui, product_class = EXCLUDED.product_class, serial_number = EXCLUDED.serial_number,
         manufacturer = EXCLUDED.manufacturer, model = EXCLUDED.model,
         hardware_version = EXCLUDED.hardware_version, firmware_version = EXCLUDED.firmware_version,
         last_inform_at = EXCLUDED.last_inform_at, last_boot_at = EXCLUDED.last_boot_at,
         last_bootstrap_at = EXCLUDED.last_bootstrap_at, registered_at = EXCLUDED.registered_at,
         inform_interval_sec = EXCLUDED.inform_interval_sec, uptime_sec = EXCLUDED.uptime_sec,
         wan_pppoe_username = EXCLUDED.wan_pppoe_username, wan_ip = EXCLUDED.wan_ip,
         optical_rx_dbm = EXCLUDED.optical_rx_dbm, wifi_client_count = EXCLUDED.wifi_client_count,
         capability = EXCLUDED.capability, profile_key = EXCLUDED.profile_key,
         discovered_at = EXCLUDED.discovered_at, raw_summary = EXCLUDED.raw_summary,
         last_refreshed_at = now(), refresh_error = null, status = EXCLUDED.status, updated_at = now()
       RETURNING id, (xmax = 0) AS inserted`,
      [
        device.acsDeviceId, device.oui, device.productClass, device.serialNumber, device.manufacturer,
        device.model, device.hardwareVersion, device.firmwareVersion, device.lastInformAt,
        device.lastBootAt, device.lastBootstrapAt, device.registeredAt, device.informIntervalSec,
        device.uptimeSec, device.wanPppoeUsername, device.wanIp, optical.value, clients.length,
        JSON.stringify(capability), hint.key, capability.discoveredAt,
        JSON.stringify({
          tags: device.tags,
          opticalSource: optical.source,
          slotCount: capability.slots.length,
          unsupportedReason: capability.unsupportedReason,
        }),
        status.status,
      ],
    );
    const row = upsert.rows[0]!;
    const ontId = row.id;

    await client.query("DELETE FROM wifi_state WHERE ont_id = $1", [ontId]);
    for (const slot of capability.slots) {
      await client.query(
        `INSERT INTO wifi_state (ont_id, slot, lan_device, ssid, enabled, security_mode,
           ssid_advertised, band, total_assoc, supported, unsupported_reason, captured_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,true,null,now())`,
        [
          ontId, slot.slot, slot.lanDevice, slot.observed.ssid, slot.observed.enabled,
          slot.observed.securityMode, slot.observed.ssidAdvertised, slot.band,
          slot.observed.totalAssociations,
        ],
      );
    }
    if (capability.slots.length === 0) {
      await client.query(
        `INSERT INTO wifi_state (ont_id, slot, lan_device, supported, unsupported_reason, captured_at)
         VALUES ($1, 0, '1', false, $2, now())`,
        [ontId, capability.unsupportedReason ?? "Tidak didukung"],
      );
    }

    // Upsert per (ont_id, mac): a snapshot updates rows instead of replacing them, so we can tell
    // "tidak terlihat lagi" (absent) from "belum pernah ada", and keep first/last seen timestamps.
    const seenMacs: string[] = [];
    for (const c of clients) {
      const mac = c.mac.toLowerCase();
      seenMacs.push(mac);
      await client.query(
        `INSERT INTO wifi_clients (ont_id, mac, ip, hostname, slot, ssid, rssi, interface_type, active, source,
           vendor, brand, device_kind, device_label, identity_confidence, mac_randomized, presence,
           first_seen_at, last_seen_at, miss_count, captured_at)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14,$15,$16,$17, now(), now(), 0, now())
         ON CONFLICT (ont_id, mac) DO UPDATE SET
           ip = EXCLUDED.ip,
           hostname = COALESCE(EXCLUDED.hostname, wifi_clients.hostname),
           slot = COALESCE(EXCLUDED.slot, wifi_clients.slot),
           ssid = COALESCE(EXCLUDED.ssid, wifi_clients.ssid),
           rssi = COALESCE(EXCLUDED.rssi, wifi_clients.rssi),
           interface_type = COALESCE(EXCLUDED.interface_type, wifi_clients.interface_type),
           active = EXCLUDED.active,
           source = EXCLUDED.source,
           vendor = COALESCE(EXCLUDED.vendor, wifi_clients.vendor),
           brand = COALESCE(EXCLUDED.brand, wifi_clients.brand),
           device_kind = COALESCE(EXCLUDED.device_kind, wifi_clients.device_kind),
           device_label = COALESCE(EXCLUDED.device_label, wifi_clients.device_label),
           identity_confidence = COALESCE(EXCLUDED.identity_confidence, wifi_clients.identity_confidence),
           mac_randomized = EXCLUDED.mac_randomized,
           presence = EXCLUDED.presence,
           last_seen_at = now(),
           miss_count = 0,
           captured_at = now()`,
        [
          ontId, mac, c.ip, c.hostname, c.slot, c.ssid, c.rssi, c.interfaceType, c.active, c.source,
          c.vendor ?? null, c.brand ?? null, c.deviceKind ?? null, c.deviceLabel ?? null,
          c.identityConfidence ?? null, c.macRandomized ?? null, c.presence,
        ],
      );
    }

    // Clients that were stored before but are absent from this snapshot: keep the row, mark it gone.
    await client.query(
      `UPDATE wifi_clients
          SET presence = 'absent', active = false, miss_count = miss_count + 1
        WHERE ont_id = $1 AND NOT (mac = ANY($2::text[]))`,
      [ontId, seenMacs],
    );

    if (device.wanPppoeUsername) {
      await client.query(
        `INSERT INTO ont_mappings (ont_id, type, value, source, verified)
         VALUES ($1,'pppoe',$2,'genieacs',false)
         ON CONFLICT (ont_id, type, value) DO NOTHING`,
        [ontId, device.wanPppoeUsername],
      );
    }
    return { ontId, inserted: row.inserted, acsDeviceId: device.acsDeviceId };
  });
}

/** Pulls every device from GenieACS and persists normalized state. */
export async function refreshInventory(): Promise<RefreshSummary> {
  const startedAt = new Date().toISOString();
  const devices = await listDevices();
  let created = 0;
  let updated = 0;
  const errors: RefreshSummary["errors"] = [];
  const seen = new Set<string>();

  for (const raw of devices) {
    try {
      const result = await persistDevice(raw);
      if (!result) continue;
      seen.add(result.acsDeviceId);
      if (result.inserted) created += 1;
      else updated += 1;
    } catch (err) {
      errors.push({ deviceId: String((raw as { _id?: string })?._id ?? "?"), error: (err as Error).message });
    }
  }

  if (seen.size > 0) {
    await query(
      `UPDATE ont_devices SET refresh_error = 'Perangkat tidak ada dalam daftar ACS', updated_at = now()
        WHERE NOT (acs_device_id = ANY($1::text[]))`,
      [[...seen]],
    );
  }

  await query(
    `INSERT INTO app_settings (key, value, updated_at) VALUES ('inventory.last_refresh', $1, now())
     ON CONFLICT (key) DO UPDATE SET value = $1, updated_at = now()`,
    [JSON.stringify({ startedAt, finishedAt: new Date().toISOString(), devices: seen.size, errors: errors.length })],
  );

  return { startedAt, finishedAt: new Date().toISOString(), devices: seen.size, created, updated, errors };
}

/** Refreshes a single device (used after a write to update readback state quickly). */
export async function refreshOneDevice(acsDeviceId: string): Promise<PersistResult | null> {
  const raw = await getDevice(acsDeviceId);
  if (!raw) return null;
  return persistDevice(raw);
}

export async function lastRefresh(): Promise<unknown | null> {
  const rows = await query<{ value: unknown; updated_at: Date }>(
    "SELECT value, updated_at FROM app_settings WHERE key = 'inventory.last_refresh'",
  );
  return rows[0] ?? null;
}

export interface OnDemandRefreshResult {
  refreshed: boolean;
  waitedMs: number;
  lastInformBefore: string | null;
  lastInformAfter: string | null;
  reason: string | null;
}

/**
 * Forces the ONT to re-read its LAN tables right now instead of waiting for the next periodic
 * inform: a GenieACS `refreshObject` task with `connection_request`.
 *
 * Notes learned the hard way:
 *  - `objectName` must NOT end with a dot (GenieACS rejects it with "Invalid parameter path").
 *  - the object path must be a real instance ("…LANDevice.1"), not a partial path.
 *  - it is a read-only refresh: no parameter is written to the device.
 */
export async function refreshDeviceNow(acsDeviceId: string): Promise<OnDemandRefreshResult> {
  const before = (await getDevice(acsDeviceId)) as Record<string, unknown> | null;
  if (!before) {
    return { refreshed: false, waitedMs: 0, lastInformBefore: null, lastInformAfter: null, reason: "Perangkat tidak ditemukan di ACS" };
  }
  const lastInformBefore = typeof before["_lastInform"] === "string" ? (before["_lastInform"] as string) : null;
  const beforeMs = lastInformBefore ? Date.parse(lastInformBefore) : 0;
  const started = Date.now();

  const targets = refreshTargets(before);
  if (targets.length === 0) {
    return { refreshed: false, waitedMs: 0, lastInformBefore, lastInformAfter: null, reason: "Tidak ada objek LAN yang dapat di-refresh pada perangkat ini" };
  }

  let queuedOnly = 0;
  for (const objectName of targets) {
    try {
      const res = await createTask(acsDeviceId, { name: "refreshObject", objectName }, { connectionRequest: true, timeoutMs: 15000 });
      if (res.queued) queuedOnly += 1;
    } catch (err) {
      if (targets.length === 1) {
        return { refreshed: false, waitedMs: Date.now() - started, lastInformBefore, lastInformAfter: null, reason: (err as Error).message };
      }
    }
  }

  // Wait for the device to report back (connection request is usually instant; allow slow ONTs).
  const deadline = Date.now() + 20_000;
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 1500));
    const doc = (await getDevice(acsDeviceId)) as Record<string, unknown> | null;
    const after = doc && typeof doc["_lastInform"] === "string" ? (doc["_lastInform"] as string) : null;
    const afterMs = after ? Date.parse(after) : 0;
    if (doc && afterMs > beforeMs) {
      await persistDevice(doc);
      return { refreshed: true, waitedMs: Date.now() - started, lastInformBefore, lastInformAfter: after, reason: null };
    }
  }

  return {
    refreshed: false,
    waitedMs: Date.now() - started,
    lastInformBefore,
    lastInformAfter: null,
    reason: queuedOnly === targets.length
      ? "Task hanya diantrekan — perangkat tidak merespons connection request (kemungkinan offline)"
      : "Perangkat tidak melapor dalam 20 detik",
  };
}

/** Object paths to refresh: every LANDevice instance (TR-098) or the WiFi/host root (TR-181). */
function refreshTargets(doc: Record<string, unknown>): string[] {
  const igd = doc["InternetGatewayDevice"];
  if (igd && typeof igd === "object") {
    const lan = (igd as Record<string, unknown>)["LANDevice"];
    const instances = lan && typeof lan === "object"
      ? Object.keys(lan as Record<string, unknown>).filter((k) => !k.startsWith("_"))
      : [];
    if (instances.length > 0) return instances.slice(0, 4).map((i) => `InternetGatewayDevice.LANDevice.${i}`);
    return ["InternetGatewayDevice.LANDevice"];
  }
  if (doc["Device"]) return ["Device.WiFi", "Device.Hosts"];
  return [];
}
