import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate, assertOntAccess, clientIp, isScoped, requirePermission } from "./guards.js";
import { badRequest } from "../lib/errors.js";
import { getTask, listTasks, recheckTask } from "../services/tasks.js";
import { writeAudit } from "../services/audit.js";

export async function taskRoutes(app: FastifyInstance): Promise<void> {
  app.get("/api/tasks", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "task.read");
    const parsed = z
      .object({
        ontId: z.string().uuid().optional(),
        state: z.enum(["all", "queued", "dispatched", "pending", "verifying", "success", "fault", "timeout", "unknown", "rejected"]).optional(),
        limit: z.coerce.number().int().min(1).max(200).default(50),
        offset: z.coerce.number().int().min(0).default(0),
      })
      .safeParse(req.query);
    if (!parsed.success) throw badRequest("invalid_query", "Filter tidak valid");
    if (parsed.data.ontId) assertOntAccess(user, parsed.data.ontId);
    const rows = await listTasks({
      ...parsed.data,
      allowedOntIds: isScoped(user) ? user.ontIds : undefined,
    });
    return { data: rows };
  });

  app.get("/api/tasks/:id", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "task.read");
    const { id } = req.params as { id: string };
    const task = await getTask(id);
    if (isScoped(user)) assertOntAccess(user, String((task as { ont_id: string }).ont_id));
    return task;
  });

  app.post("/api/tasks/:id/recheck", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "task.read");
    const { id } = req.params as { id: string };
    if (isScoped(user)) {
      const existing = await getTask(id);
      assertOntAccess(user, String((existing as { ont_id: string }).ont_id));
    }
    const task = await recheckTask(id, user);
    await writeAudit({
      actor: user, action: "task.recheck", targetType: "task", targetId: id,
      after: { state: (task as { state?: string }).state }, ip: clientIp(req),
    });
    return task;
  });
}
