import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate, requirePermission } from "./guards.js";
import { badRequest, forbidden } from "../lib/errors.js";
import { auditExport, auditQuery } from "../services/settings.js";

export async function auditRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/audit", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "audit.read");
    const parsed = z
      .object({
        action: z.string().max(60).optional(),
        actor: z.string().max(120).optional(),
        targetId: z.string().max(120).optional(),
        from: z.string().max(40).optional(),
        to: z.string().max(40).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .safeParse(req.query);
    if (!parsed.success) throw badRequest("invalid_query", "Filter audit tidak valid");
    return { data: await auditQuery(parsed.data) };
  });

  app.get("/api/audit/export.csv", async (req, reply) => {
    const user = await authenticate(req);
    if (user.role !== "admin") throw forbidden("Ekspor audit hanya untuk admin");
    const rows = (await auditExport()) as Array<Record<string, unknown>>;
    const header = ["created_at", "actor_email", "action", "target_type", "target_id", "target_label", "result", "ip", "before", "after"];
    const escape = (v: unknown): string => {
      if (v === null || v === undefined) return "";
      const s = typeof v === "object" ? JSON.stringify(v) : String(v);
      return `"${s.replace(/"/g, '""')}"`;
    };
    const csv = [header.join(","), ...rows.map((r) => header.map((h) => escape(r[h])).join(","))].join("\n");
    reply.header("content-type", "text/csv; charset=utf-8");
    reply.header("content-disposition", `attachment; filename="audit-${new Date().toISOString().slice(0, 10)}.csv"`);
    return csv;
  });
}
