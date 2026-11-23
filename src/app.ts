import Fastify, { type FastifyInstance } from "fastify";
import cookie from "@fastify/cookie";
import fastifyStatic from "@fastify/static";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { config, isProd } from "./config.js";
import { authRoutes } from "./routes/auth.js";
import { dashboardRoutes } from "./routes/dashboard.js";
import { ontRoutes } from "./routes/onts.js";
import { taskRoutes } from "./routes/tasks.js";
import { customerRoutes } from "./routes/customers.js";
import { auditRoutes } from "./routes/audit.js";
import { settingsRoutes } from "./routes/settings.js";
import { integrationRoutes } from "./routes/integrations.js";
import { healthRoutes } from "./routes/health.js";
import { AppError } from "./lib/errors.js";

const here = path.dirname(fileURLToPath(import.meta.url));

export interface BuildAppOptions {
  logger?: boolean;
  serveStatic?: boolean;
}

/** Builds the Fastify instance without binding a port (used by tests and by server.ts). */
export async function buildApp(opts: BuildAppOptions = {}): Promise<FastifyInstance> {
  const app = Fastify({
    logger:
      opts.logger === false
        ? false
        : {
            level: config.LOG_LEVEL,
            redact: {
              paths: [
                "req.headers.cookie",
                "req.headers.authorization",
                'req.headers["x-csrf-token"]',
                "res.headers['set-cookie']",
              ],
              censor: "[redacted]",
            },
          },
    trustProxy: true,
    bodyLimit: 512 * 1024,
  });

  await app.register(cookie);

  app.addHook("onSend", async (req, reply) => {
    reply.header("x-content-type-options", "nosniff");
    reply.header("x-frame-options", "DENY");
    reply.header("referrer-policy", "no-referrer");
    reply.header("permissions-policy", "geolocation=(), microphone=(), camera=()");
    reply.header(
      "content-security-policy",
      "default-src 'self'; img-src 'self' data:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'; form-action 'self'",
    );
    if (req.url.startsWith("/api/")) reply.header("cache-control", "no-store");
  });

  app.setErrorHandler((error, req, reply) => {
    if (error instanceof AppError) {
      const status = error.statusCode;
      if (status >= 500) req.log.error({ err: error, code: error.code }, "request failed");
      else req.log.info({ code: error.code, status }, "request rejected");
      reply.code(status).send({ error: { code: error.code, message: error.message, details: error.details ?? null } });
      return;
    }
    const anyErr = error as Error & { statusCode?: number; code?: string };
    const status = anyErr.statusCode ?? 500;
    if (status >= 500) req.log.error({ err: anyErr }, "unhandled error");
    reply.code(status).send({
      error: {
        code: anyErr.code ?? "internal_error",
        message: status >= 500 ? "Terjadi kesalahan pada server" : anyErr.message,
      },
    });
  });

  if (opts.serveStatic !== false) {
    const publicRoot = path.resolve(here, "../public");
    await app.register(fastifyStatic, { root: publicRoot, prefix: "/", wildcard: false, index: ["index.html"] });
  }

  await app.register(healthRoutes);
  await app.register(authRoutes);
  await app.register(dashboardRoutes);
  await app.register(ontRoutes);
  await app.register(taskRoutes);
  await app.register(customerRoutes);
  await app.register(auditRoutes);
  await app.register(settingsRoutes);
  await app.register(integrationRoutes);

  app.setNotFoundHandler((req, reply) => {
    if (req.url.startsWith("/api/") || req.url === "/healthz" || req.url === "/readyz") {
      reply.code(404).send({ error: { code: "not_found", message: "Endpoint tidak ditemukan" } });
      return;
    }
    if (opts.serveStatic === false) {
      reply.code(404).send({ error: { code: "not_found", message: "Endpoint tidak ditemukan" } });
      return;
    }
    reply.type("text/html").sendFile("index.html");
  });

  void isProd;
  return app;
}
