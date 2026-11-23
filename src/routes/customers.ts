import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { authenticate, clientIp, denyScopedPlugin, requirePermission } from "./guards.js";
import { badRequest } from "../lib/errors.js";
import { createCustomer, listCustomers, updateCustomer } from "../services/customers.js";
import { writeAudit } from "../services/audit.js";

const customerBody = z.object({
  code: z.string().min(1).max(40),
  name: z.string().min(1).max(160),
  address: z.string().max(300).optional(),
  area: z.string().max(80).optional(),
  phone: z.string().max(40).optional(),
  notes: z.string().max(1000).optional(),
});

export async function customerRoutes(app: FastifyInstance): Promise<void> {
  denyScopedPlugin(app, "direktori pelanggan");
  app.get("/api/customers", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "customer.read");
    const q = req.query as { q?: string };
    return { data: await listCustomers(q.q) };
  });

  app.post("/api/customers", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "customer.write");
    const parsed = customerBody.safeParse(req.body);
    if (!parsed.success) throw badRequest("invalid_body", "Data pelanggan tidak valid", parsed.error.flatten().fieldErrors);
    const customer = await createCustomer(parsed.data);
    await writeAudit({
      actor: user, action: "customer.created", targetType: "customer",
      targetId: String((customer as { id: string }).id), after: parsed.data, ip: clientIp(req),
    });
    return customer;
  });

  app.patch("/api/customers/:id", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "customer.write");
    const { id } = req.params as { id: string };
    const parsed = customerBody.partial().safeParse(req.body);
    if (!parsed.success) throw badRequest("invalid_body", "Data pelanggan tidak valid");
    const customer = await updateCustomer(id, parsed.data as Record<string, string | undefined>);
    await writeAudit({
      actor: user, action: "customer.updated", targetType: "customer", targetId: id,
      after: parsed.data, ip: clientIp(req),
    });
    return customer;
  });
}
