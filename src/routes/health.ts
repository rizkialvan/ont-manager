import type { FastifyInstance } from "fastify";
import { dbHealthy } from "../db/index.js";
import { healthcheck } from "../integrations/genieacs/client.js";

export async function healthRoutes(app: FastifyInstance): Promise<void> {
  app.get("/healthz", async () => ({ ok: true, uptime: process.uptime() }));

  app.get("/readyz", async (_req, reply) => {
    const db = await dbHealthy();
    if (!db) {
      reply.code(503);
      return { ok: false, db: false };
    }
    const acs = await healthcheck();
    const ready = db && acs.ok;
    reply.code(ready ? 200 : 503);
    return {
      ok: ready,
      db,
      genieacs: { ok: acs.ok, version: acs.version, deviceCount: acs.deviceCount, error: acs.error ?? null },
    };
  });
}
