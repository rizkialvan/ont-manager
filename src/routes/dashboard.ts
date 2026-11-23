import type { FastifyInstance } from "fastify";
import { authenticate, denyScopedPlugin, requirePermission } from "./guards.js";
import { getDashboard } from "../services/dashboard.js";

export async function dashboardRoutes(app: FastifyInstance): Promise<void> {
  denyScopedPlugin(app, "dashboard jaringan");
  app.get("/api/dashboard", async (req) => {
    const user = await authenticate(req);
    requirePermission(user, "ont.read");
    return getDashboard();
  });
}
