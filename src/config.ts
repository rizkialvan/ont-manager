import { z } from "zod";

const bool = (def: boolean) =>
  z
    .string()
    .optional()
    .transform((v) => (v === undefined || v === "" ? def : ["1", "true", "yes", "on"].includes(v.toLowerCase())));

const int = (def: number, min?: number, max?: number) => {
  let s = z.coerce.number().int();
  if (min !== undefined) s = s.min(min);
  if (max !== undefined) s = s.max(max);
  return z.string().optional().transform((v) => (v === undefined || v === "" ? def : s.parse(v)));
};

const schema = z.object({
  NODE_ENV: z.string().default("production"),
  PORT: int(8080, 1, 65535),
  PUBLIC_URL: z.string().default("http://localhost:8080"),
  SESSION_COOKIE_SECURE: bool(false),
  SESSION_TTL_HOURS: int(12, 1, 168),
  SESSION_IDLE_MINUTES: int(120, 5, 1440),
  LOG_LEVEL: z.string().default("info"),
  TZ: z.string().default("Asia/Jakarta"),

  POSTGRES_DB: z.string().default("ontmanager"),
  POSTGRES_USER: z.string().default("ont"),
  POSTGRES_PASSWORD: z.string().optional(),
  DATABASE_URL: z.string().default("postgres://ont:change-me@db:5432/ontmanager"),
  DATABASE_POOL_MAX: int(5, 1, 50),

  BOOTSTRAP_ADMIN_EMAIL: z.string().default("admin@localhost"),
  BOOTSTRAP_ADMIN_PASSWORD: z.string().optional(),
  BOOTSTRAP_ADMIN_NAME: z.string().default("Administrator"),

  GENIEACS_URL: z.string().default("http://127.0.0.1:7557"),
  GENIEACS_TIMEOUT_MS: int(15000, 1000, 120000),
  GENIEACS_USER: z.string().optional(),
  GENIEACS_PASSWORD: z.string().optional(),
  GENIEACS_CONNECTION_REQUEST: bool(true),

  MIKROTIK_ENABLED: bool(false),
  MIKROTIK_HOST: z.string().default(""),
  MIKROTIK_PORT: int(8728, 1, 65535),
  MIKROTIK_TLS: bool(false),
  MIKROTIK_USER: z.string().default(""),
  MIKROTIK_PASSWORD: z.string().optional(),
  MIKROTIK_TIMEOUT_MS: int(8000, 1000, 60000),
  MIKROTIK_PPPOE_PREFIX: z.string().default("pppoe-"),

  REFRESH_INTERVAL_SECONDS: int(300, 30, 86400),
  STATUS_ONLINE_MAX_AGE_SECONDS: int(900, 60, 86400),
  STATUS_STALE_MAX_AGE_SECONDS: int(86400, 600, 2592000),
  TRAFFIC_INTERVAL_SECONDS: int(180, 30, 86400),
  TRAFFIC_RETENTION_HOURS: int(72, 1, 2160),
  REALTIME_TTL_SECONDS: int(3, 2, 30),
  REALTIME_MAX_AGE_SECONDS: int(15, 5, 120),
  ALLOW_OFFLINE_WRITE: bool(false),
  WIFI_READBACK_TIMEOUT_SECONDS: int(90, 20, 900),
  REBOOT_TIMEOUT_SECONDS: int(180, 30, 1800),

  LOGIN_MAX_ATTEMPTS: int(8, 3, 100),
  LOGIN_WINDOW_MINUTES: int(10, 1, 1440),
  WIFI_MIN_INTERVAL_SECONDS: int(120, 0, 86400),
  REBOOT_MIN_INTERVAL_SECONDS: int(300, 0, 86400),
});

const parsed = schema.safeParse(process.env);
if (!parsed.success) {
  console.error("Invalid environment configuration:", parsed.error.flatten().fieldErrors);
  process.exit(1);
}
export const config = parsed.data;
export type Config = typeof config;

export const isProd = config.NODE_ENV === "production";

/** Secrets that must never appear in logs or API responses. */
export const secretValues: string[] = [
  config.MIKROTIK_PASSWORD,
  config.BOOTSTRAP_ADMIN_PASSWORD,
  process.env.POSTGRES_PASSWORD,
].filter((v): v is string => typeof v === "string" && v.length >= 4);
