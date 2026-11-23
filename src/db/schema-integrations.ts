/** DDL for integration configuration, kept separate so migrations stay readable. */
export const INTEGRATION_SCHEMA = String.raw`
CREATE TABLE IF NOT EXISTS integration_configs (
  key                text PRIMARY KEY,
  label              text NOT NULL,
  enabled            boolean NOT NULL DEFAULT false,
  host               text,
  port               integer NOT NULL DEFAULT 8728,
  tls                boolean NOT NULL DEFAULT false,
  username           text,
  secret_ciphertext  text,
  secret_updated_at  timestamptz,
  pppoe_prefix       text NOT NULL DEFAULT 'pppoe-',
  read_pppoe         boolean NOT NULL DEFAULT true,
  read_interfaces    boolean NOT NULL DEFAULT true,
  last_test_ok       boolean,
  last_test_at       timestamptz,
  last_test_error    text,
  last_test_latency_ms integer,
  last_sync_at       timestamptz,
  last_sync_result   jsonb,
  updated_by         text,
  updated_at         timestamptz NOT NULL DEFAULT now()
);
`;
