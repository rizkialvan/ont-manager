import { config } from "../config.js";
import { one, query } from "../db/index.js";
import { computeStatus } from "../domain/status.js";
import type { DiscoveredCapability } from "../domain/types.js";
import { describeRestrictions } from "../domain/capability.js";
import { notFound } from "../lib/errors.js";
import { thresholds } from "./inventory.js";

/**
 * Strips internal TR-069 paths before the capability reaches the browser.
 * The UI only needs labels and writable flags; full paths stay server-side.
 */
export function publicCapability(cap: DiscoveredCapability) {
  return {
    trRoot: cap.trRoot,
    slots: (cap.slots ?? []).map((s) => ({
      slot: s.slot,
      label: s.label,
      band: s.band,
      lanDevice: s.lanDevice,
      writable: s.writable,
      observed: s.observed,
      restrictions: describeRestrictions(s),
    })),
    features: cap.features,
    unsupportedReason: cap.unsupportedReason,
    notes: cap.notes,
    discoveredAt: cap.discoveredAt,
  };
}

/** SQL expression for current status — always derived from last inform, never stale. */
export function statusSql(alias = "d"): string {
  return `CASE
    WHEN ${alias}.last_inform_at IS NULL THEN 'unknown'
    WHEN ${alias}.last_inform_at > now() - (${config.STATUS_ONLINE_MAX_AGE_SECONDS} || ' seconds')::interval THEN 'online'
    WHEN ${alias}.last_inform_at > now() - (${config.STATUS_STALE_MAX_AGE_SECONDS} || ' seconds')::interval THEN 'delayed'
    ELSE 'offline' END`;
}

export interface OntListFilters {
  q?: string;
  status?: string;
  vendor?: string;
  model?: string;
  customerId?: string;
  area?: string;
  unsupported?: boolean;
  /** When set, only these ONT ids are returned (per-user scoping). Empty array = no access. */
  allowedOntIds?: string[];
  limit: number;
  offset: number;
  sort?: string;
}

export interface OntListRow {
  id: string;
  acs_device_id: string;
  serial_number: string | null;
  manufacturer: string | null;
  model: string | null;
  firmware_version: string | null;
  status: string;
  last_inform_at: Date | null;
  wan_pppoe_username: string | null;
  wan_ip: string | null;
  wifi_client_count: number;
  optical_rx_dbm: string | null;
  customer_id: string | null;
  customer_name: string | null;
  customer_code: string | null;
  customer_area: string | null;
  wifi_slots: number;
  capability: DiscoveredCapability;
  total_count: string;
}

const SORTS: Record<string, string> = {
  lastInform: "d.last_inform_at DESC NULLS LAST",
  customer: "c.name ASC NULLS LAST",
  vendor: "d.manufacturer ASC NULLS LAST",
  model: "d.model ASC NULLS LAST",
  clients: "d.wifi_client_count DESC",
};

export async function listOnts(filters: OntListFilters): Promise<{ rows: OntListRow[]; total: number }> {
  const where: string[] = [];
  const params: unknown[] = [];
  const add = (sql: string, value: unknown) => {
    params.push(value);
    where.push(sql.replace("$?", `$${params.length}`));
  };

  if (filters.q) {
    const like = `%${filters.q.trim().toLowerCase()}%`;
    params.push(like);
    const p = `$${params.length}`;
    where.push(`(lower(d.acs_device_id) LIKE ${p} OR lower(coalesce(d.serial_number,'')) LIKE ${p}
      OR lower(coalesce(d.wan_pppoe_username,'')) LIKE ${p} OR lower(coalesce(c.name,'')) LIKE ${p}
      OR lower(coalesce(c.code,'')) LIKE ${p} OR lower(coalesce(d.model,'')) LIKE ${p}
      OR coalesce(d.wan_ip,'') LIKE ${p} OR lower(coalesce(d.manufacturer,'')) LIKE ${p})`);
  }
  if (filters.status && filters.status !== "all") add(`${statusSql("d")} = $?`, filters.status);
  if (filters.vendor) add("d.manufacturer = $?", filters.vendor);
  if (filters.model) add("d.model = $?", filters.model);
  if (filters.customerId) add("d.customer_id = $?", filters.customerId);
  if (filters.area) add("c.area = $?", filters.area);
  if (filters.unsupported !== undefined) {
    add("((d.capability->>'slots') IS NOT NULL AND jsonb_array_length(coalesce(d.capability->'slots','[]'::jsonb)) = 0) = $?", filters.unsupported);
  }
  if (filters.allowedOntIds !== undefined) {
    add("d.id = ANY($?::uuid[])", filters.allowedOntIds);
  }

  const whereSql = where.length ? `WHERE ${where.join(" AND ")}` : "";
  const orderSql = SORTS[filters.sort ?? "lastInform"] ?? SORTS.lastInform;
  params.push(filters.limit, filters.offset);

  const rows = await query<OntListRow>(
    `SELECT d.id, d.acs_device_id, d.serial_number, d.manufacturer, d.model, d.firmware_version,
            ${statusSql("d")} AS status, d.last_inform_at, d.wan_pppoe_username, d.wan_ip,
            d.wifi_client_count, d.optical_rx_dbm, d.customer_id, c.name AS customer_name,
            c.code AS customer_code, c.area AS customer_area, d.capability,
            jsonb_array_length(coalesce(d.capability->'slots','[]'::jsonb)) AS wifi_slots,
            count(*) OVER () AS total_count
       FROM ont_devices d LEFT JOIN customers c ON c.id = d.customer_id
       ${whereSql}
       ORDER BY ${orderSql}
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
    params,
  );
  return { rows, total: Number(rows[0]?.total_count ?? 0) };
}

export async function getOnt(id: string) {
  const row = await one<OntListRow & { capability: DiscoveredCapability; uptime_sec: number | null; inform_interval_sec: number | null; hardware_version: string | null; last_boot_at: Date | null; customer_phone: string | null; customer_address: string | null }>(
    `SELECT d.*, ${statusSql("d")} AS status, c.name AS customer_name, c.code AS customer_code,
            c.area AS customer_area, c.phone AS customer_phone, c.address AS customer_address
       FROM ont_devices d LEFT JOIN customers c ON c.id = d.customer_id
      WHERE d.id = $1`,
    [id],
  );
  if (!row) throw notFound("ONT tidak ditemukan");
  const capability = row.capability as DiscoveredCapability;
  const status = computeStatus(row.last_inform_at, thresholds());
  const mappings = await query(
    "SELECT id, type, value, verified, verified_at, source, notes FROM ont_mappings WHERE ont_id = $1 ORDER BY type, value",
    [id],
  );
  return {
    ...row,
    capability: publicCapability(capability),
    statusDetail: status,
    mappings,
    restrictions: capability.slots?.map((s) => ({ slot: s.slot, notes: describeRestrictions(s) })) ?? [],
  };
}

export async function getWifiState(ontId: string) {
  // Read the raw stored capability: `pathsAvailable` needs the internal TR-069 paths,
  // which are deliberately stripped from the device-detail response.
  const row = await one<{ capability: DiscoveredCapability; last_inform_at: Date | null }>(
    "SELECT capability, last_inform_at FROM ont_devices WHERE id = $1",
    [ontId],
  );
  if (!row) throw notFound("ONT tidak ditemukan");
  const capability = row.capability;
  const rows = await query(
    `SELECT slot, lan_device, ssid, enabled, security_mode, ssid_advertised, band, total_assoc,
            supported, unsupported_reason, captured_at
       FROM wifi_state WHERE ont_id = $1 ORDER BY slot`,
    [ontId],
  );
  const slots = rows.map((r) => {
    const cap = capability.slots?.find((s) => s.slot === (r as { slot: number }).slot) ?? null;
    return {
      ...r,
      capability: cap
        ? {
            writable: cap.writable,
            pathsAvailable: {
              ssid: Boolean(cap.paths.ssid),
              enable: Boolean(cap.paths.enable),
              password: Boolean(cap.paths.keyPassphrase),
              ssidAdvertised: Boolean(cap.paths.ssidAdvertised),
            },
            restrictions: describeRestrictions(cap),
          }
        : null,
    };
  });
  return {
    ontId,
    slots,
    supported: Boolean(capability.slots?.length),
    unsupportedReason: capability.unsupportedReason ?? null,
    features: capability.features ?? null,
    capturedAt: rows[0] ? (rows[0] as { captured_at: Date }).captured_at : null,
    source: "genieacs",
    note: "Password WiFi tidak dapat dibaca dari ONT dan tidak pernah ditampilkan aplikasi ini.",
  };
}

export async function getWifiClients(ontId: string) {
  const rows = await query(
    `SELECT mac, ip, hostname, slot, ssid, rssi, interface_type, active, source,
            vendor, brand, device_kind, device_label, identity_confidence, mac_randomized,
            presence, first_seen_at, last_seen_at, miss_count, captured_at
       FROM wifi_clients WHERE ont_id = $1
      ORDER BY CASE presence WHEN 'associated' THEN 0 WHEN 'host-active' THEN 1 WHEN 'lease' THEN 2 ELSE 3 END,
               ssid NULLS LAST, device_label NULLS LAST, mac`,
    [ontId],
  );
  const perSlot = new Map<string, number>();
  const perKind = new Map<string, number>();
  const perPresence: Record<string, number> = { associated: 0, "host-active": 0, "host-inactive": 0, lease: 0, absent: 0 };
  let activeCount = 0;
  for (const r of rows as Array<{
    ssid: string | null; slot: number | null; device_kind: string | null;
    mac_randomized: boolean | null; presence: string | null;
  }>) {
    const presence = r.presence ?? "lease";
    perPresence[presence] = (perPresence[presence] ?? 0) + 1;
    if (presence === "associated" || presence === "host-active") activeCount += 1;
    if (presence !== "absent") {
      const key = r.ssid ?? (r.slot !== null ? `slot ${r.slot}` : "tanpa SSID");
      perSlot.set(key, (perSlot.get(key) ?? 0) + 1);
      const kind = r.device_kind ?? "unknown";
      perKind.set(kind, (perKind.get(kind) ?? 0) + 1);
    }
  }
  return {
    clients: rows,
    total: activeCount,
    perSsid: [...perSlot.entries()].map(([ssid, count]) => ({ ssid, count })),
    perKind: [...perKind.entries()].map(([kind, count]) => ({ kind, count })).sort((a, b) => b.count - a.count),
    perPresence,
    capturedAt: (rows[0] as { captured_at?: Date } | undefined)?.captured_at ?? null,
    source: "genieacs",
    identityNote:
      "Identitas perangkat diturunkan dari hostname DHCP yang dilaporkan ONT dan OUI MAC (IEEE MA-L). " +
      "MAC acak/private tidak membawa informasi vendor, sehingga sebagian perangkat tetap tidak diketahui.",
    presenceNote:
      "Status keberadaan: 'associated' = masih terasosiasi di tabel WiFi ONT (bukti terkuat), " +
      "'host-active'/'host-inactive' = ONT menandai host aktif/tidak, 'lease' = hanya tercatat di tabel DHCP/host " +
      "sehingga bisa sisa sewa, 'absent' = tidak lagi muncul di snapshot terbaru.",
  };
}

export async function findOntByAcsId(acsId: string) {
  return one<{ id: string }>("SELECT id FROM ont_devices WHERE acs_device_id = $1", [acsId]);
}
