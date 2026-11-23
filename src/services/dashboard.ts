import { config } from "../config.js";
import { query } from "../db/index.js";
import { isMikrotikConfigured } from "../integrations/mikrotik/config.js";
import { statusSql } from "./onts.js";
import { lastRefresh } from "./inventory.js";

export async function getDashboard() {
  const [byStatus, byVendor, byModel, totals, recentOffline, unsupported, traffic, refresh, areas, mtConfigured] = await Promise.all([
    query<{ status: string; count: string }>(
      `SELECT ${statusSql("d")} AS status, count(*)::text AS count FROM ont_devices d GROUP BY 1`,
    ),
    query<{ manufacturer: string | null; oui: string | null; count: string }>(
      `SELECT d.manufacturer, d.oui, count(*)::text AS count FROM ont_devices d
        GROUP BY 1,2 ORDER BY count(*) DESC LIMIT 8`,
    ),
    query<{ model: string | null; manufacturer: string | null; count: string }>(
      `SELECT d.model, d.manufacturer, count(*)::text AS count FROM ont_devices d
        GROUP BY 1,2 ORDER BY count(*) DESC LIMIT 8`,
    ),
    query<{ onts: string; clients: string; customers: string; with_customer: string }>(
      `SELECT (SELECT count(*)::text FROM ont_devices) AS onts,
              (SELECT coalesce(sum(wifi_client_count),0)::text FROM ont_devices) AS clients,
              (SELECT count(*)::text FROM customers) AS customers,
              (SELECT count(*)::text FROM ont_devices WHERE customer_id IS NOT NULL) AS with_customer`,
    ),
    query(
      `SELECT d.id, d.acs_device_id, d.model, d.manufacturer, d.last_inform_at, d.wan_pppoe_username,
              c.name AS customer_name, ${statusSql("d")} AS status
         FROM ont_devices d LEFT JOIN customers c ON c.id = d.customer_id
        WHERE ${statusSql("d")} IN ('offline','delayed')
        ORDER BY d.last_inform_at ASC NULLS FIRST LIMIT 8`,
    ),
    query<{ count: string }>(
      `SELECT count(*)::text AS count FROM ont_devices
        WHERE jsonb_array_length(coalesce(capability->'slots','[]'::jsonb)) = 0`,
    ),
    query<{ ont_id: string; rx_bps: string | null; tx_bps: string | null; recorded_at: Date }>(
      `SELECT DISTINCT ON (ont_id) ont_id, rx_bps, tx_bps, recorded_at
         FROM traffic_samples WHERE recorded_at > now() - interval '15 minutes'
        ORDER BY ont_id, recorded_at DESC`,
    ),
    lastRefresh(),
    query<{ area: string | null; count: string }>(
      `SELECT c.area, count(*)::text AS count FROM ont_devices d
         JOIN customers c ON c.id = d.customer_id GROUP BY 1 ORDER BY count(*) DESC LIMIT 6`,
    ),
    isMikrotikConfigured(),
  ]);

  const statusCounts: Record<string, number> = { online: 0, delayed: 0, offline: 0, unknown: 0 };
  for (const row of byStatus) statusCounts[row.status] = Number(row.count);

  const rxTotal = traffic.reduce((acc, r) => acc + Number(r.rx_bps ?? 0), 0);
  const txTotal = traffic.reduce((acc, r) => acc + Number(r.tx_bps ?? 0), 0);

  return {
    generatedAt: new Date().toISOString(),
    statusCounts,
    totals: {
      onts: Number(totals[0]?.onts ?? 0),
      wifiClients: Number(totals[0]?.clients ?? 0),
      customers: Number(totals[0]?.customers ?? 0),
      withCustomer: Number(totals[0]?.with_customer ?? 0),
      unsupported: Number(unsupported[0]?.count ?? 0),
    },
    byVendor: byVendor.map((r) => ({
      // Vendor is only shown when it was reported by the device or confirmed from its OUI.
      vendor: r.manufacturer ?? `Belum diketahui (OUI ${r.oui ?? "?"})`,
      count: Number(r.count),
    })),
    byModel: byModel.map((r) => ({ model: r.model ?? "Tidak diketahui", vendor: r.manufacturer, count: Number(r.count) })),
    recentOffline,
    byArea: areas.map((r) => ({ area: r.area ?? "Tanpa area", count: Number(r.count) })),
    traffic: {
      available: mtConfigured && traffic.length > 0,
      reason: !mtConfigured
        ? "MikroTik belum dikonfigurasi — monitoring bandwidth tidak aktif"
        : traffic.length === 0
          ? "Belum ada sampel trafik (worker baru berjalan)"
          : null,
      activeSessions: traffic.length,
      rxBps: rxTotal,
      txBps: txTotal,
      sampledAt: traffic[0]?.recorded_at ?? null,
      source: "mikrotik.pppoe-interface",
      definition: "Rate per pelanggan dari counter interface PPPoE dinamis, dihitung dari selisih sampel",
    },
    statusDefinition: {
      online: `${Math.round(config.STATUS_ONLINE_MAX_AGE_SECONDS / 60)} menit`,
      delayed: `${Math.round(config.STATUS_STALE_MAX_AGE_SECONDS / 3600)} jam`,
      offline: `> ${Math.round(config.STATUS_STALE_MAX_AGE_SECONDS / 3600)} jam`,
    },
    lastRefresh: refresh,
  };
}
