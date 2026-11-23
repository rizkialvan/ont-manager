export const SCHEMA_SQL = String.raw`
-- ONT Manager — application schema
-- All timestamps are timestamptz. Secrets are never stored in this database
-- except password hashes for application users.

CREATE TABLE IF NOT EXISTS users (
  id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email           text NOT NULL UNIQUE,
  name            text NOT NULL,
  role            text NOT NULL CHECK (role IN ('admin','technician','viewer')),
  password_hash   text NOT NULL,
  enabled         boolean NOT NULL DEFAULT true,
  must_change_password boolean NOT NULL DEFAULT false,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  last_login_at   timestamptz,
  -- 'all' = seluruh ONT (perilaku lama); 'assigned' = hanya ONT di user_ont_assignments
  ont_scope       text NOT NULL DEFAULT 'all'
);
ALTER TABLE users ADD COLUMN IF NOT EXISTS ont_scope text NOT NULL DEFAULT 'all';
DO $$ BEGIN
  ALTER TABLE users ADD CONSTRAINT users_ont_scope_check CHECK (ont_scope IN ('all','assigned'));
EXCEPTION WHEN duplicate_object THEN NULL; END $$;
-- Peran 'operator' = akses lapangan terbatas (ganti SSID + reboot) untuk ONT yang di-assign.
ALTER TABLE users DROP CONSTRAINT IF EXISTS users_role_check;
ALTER TABLE users ADD CONSTRAINT users_role_check CHECK (role IN ('admin','technician','operator','viewer'));

CREATE TABLE IF NOT EXISTS sessions (
  id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id      uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash   text NOT NULL UNIQUE,
  csrf_token   text NOT NULL,
  ip           text,
  user_agent   text,
  created_at   timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at   timestamptz NOT NULL,
  revoked_at   timestamptz
);
CREATE INDEX IF NOT EXISTS sessions_user_idx ON sessions (user_id);
CREATE INDEX IF NOT EXISTS sessions_expiry_idx ON sessions (expires_at);

CREATE TABLE IF NOT EXISTS login_attempts (
  id         bigserial PRIMARY KEY,
  email      text NOT NULL,
  ip         text NOT NULL,
  success    boolean NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS login_attempts_idx ON login_attempts (ip, created_at DESC);

CREATE TABLE IF NOT EXISTS customers (
  id         uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  code       text NOT NULL UNIQUE,
  name       text NOT NULL,
  address    text,
  area       text,
  phone      text,
  notes      text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Model-level hints only. Real paths are discovered per device from the ACS tree.
CREATE TABLE IF NOT EXISTS capability_profiles (
  key           text PRIMARY KEY,
  label         text NOT NULL,
  vendor        text,
  product_class text,
  tr_root       text NOT NULL DEFAULT 'InternetGatewayDevice',
  slot_hints    jsonb NOT NULL DEFAULT '[]'::jsonb,
  feature_hints jsonb NOT NULL DEFAULT '{}'::jsonb,
  notes         text,
  created_at    timestamptz NOT NULL DEFAULT now(),
  updated_at    timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE IF NOT EXISTS ont_devices (
  id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  acs_device_id       text NOT NULL UNIQUE,
  oui                 text,
  product_class       text,
  serial_number       text,
  manufacturer        text,
  model               text,
  hardware_version    text,
  firmware_version    text,
  customer_id         uuid REFERENCES customers(id) ON DELETE SET NULL,
  profile_key         text REFERENCES capability_profiles(key) ON DELETE SET NULL,
  status              text NOT NULL DEFAULT 'unknown' CHECK (status IN ('online','delayed','offline','unknown')),
  last_inform_at      timestamptz,
  last_boot_at        timestamptz,
  last_bootstrap_at   timestamptz,
  registered_at       timestamptz,
  inform_interval_sec integer,
  uptime_sec          integer,
  wan_pppoe_username  text,
  wan_ip              text,
  optical_rx_dbm      numeric(6,2),
  wifi_client_count   integer NOT NULL DEFAULT 0,
  capability          jsonb NOT NULL DEFAULT '{}'::jsonb,
  discovered_at       timestamptz,
  raw_summary         jsonb,
  last_refreshed_at   timestamptz,
  refresh_error       text,
  first_seen_at       timestamptz NOT NULL DEFAULT now(),
  updated_at          timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS ont_status_idx ON ont_devices (status);
CREATE INDEX IF NOT EXISTS ont_customer_idx ON ont_devices (customer_id);
CREATE INDEX IF NOT EXISTS ont_lastinform_idx ON ont_devices (last_inform_at DESC);
CREATE INDEX IF NOT EXISTS ont_pppoe_idx ON ont_devices (wan_pppoe_username);

CREATE TABLE IF NOT EXISTS ont_mappings (
  id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ont_id      uuid NOT NULL REFERENCES ont_devices(id) ON DELETE CASCADE,
  type        text NOT NULL CHECK (type IN ('pppoe','ip','queue','interface')),
  value       text NOT NULL,
  verified    boolean NOT NULL DEFAULT false,
  verified_at timestamptz,
  source      text NOT NULL DEFAULT 'manual' CHECK (source IN ('genieacs','manual','mikrotik')),
  notes       text,
  created_at  timestamptz NOT NULL DEFAULT now(),
  UNIQUE (ont_id, type, value)
);
CREATE INDEX IF NOT EXISTS mapping_value_idx ON ont_mappings (type, value);

CREATE TABLE IF NOT EXISTS wifi_state (
  ont_id          uuid NOT NULL REFERENCES ont_devices(id) ON DELETE CASCADE,
  slot            integer NOT NULL,
  lan_device      text NOT NULL DEFAULT '1',
  ssid            text,
  enabled         boolean,
  security_mode   text,
  ssid_advertised boolean,
  band            text,
  total_assoc     integer,
  supported       boolean NOT NULL DEFAULT true,
  unsupported_reason text,
  captured_at     timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (ont_id, slot)
);

CREATE TABLE IF NOT EXISTS wifi_clients (
  id          bigserial PRIMARY KEY,
  ont_id      uuid NOT NULL REFERENCES ont_devices(id) ON DELETE CASCADE,
  mac         text NOT NULL,
  ip          text,
  hostname    text,
  slot        integer,
  ssid        text,
  rssi        integer,
  interface_type text,
  active      boolean,
  source      text NOT NULL DEFAULT 'genieacs',
  vendor      text,
  brand       text,
  device_kind text,
  device_label text,
  identity_confidence text,
  mac_randomized boolean,
  presence    text,
  first_seen_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at  timestamptz,
  miss_count    integer NOT NULL DEFAULT 0,
  captured_at timestamptz NOT NULL DEFAULT now()
);
-- Idempotent upgrade for databases created before device identification existed.
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS vendor text;
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS brand text;
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS device_kind text;
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS device_label text;
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS identity_confidence text;
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS mac_randomized boolean;
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS presence text;
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS first_seen_at timestamptz NOT NULL DEFAULT now();
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS last_seen_at timestamptz;
ALTER TABLE wifi_clients ADD COLUMN IF NOT EXISTS miss_count integer NOT NULL DEFAULT 0;
-- Satu baris per (ONT, MAC): snapshot berikutnya meng-update baris yang sama, bukan menggandakan.
DELETE FROM wifi_clients a USING wifi_clients b
 WHERE a.ont_id = b.ont_id AND a.mac = b.mac AND a.id < b.id;
CREATE UNIQUE INDEX IF NOT EXISTS wifi_clients_ont_mac_key ON wifi_clients (ont_id, mac);
CREATE INDEX IF NOT EXISTS wifi_clients_ont_idx ON wifi_clients (ont_id, captured_at DESC);
CREATE INDEX IF NOT EXISTS wifi_clients_kind_idx ON wifi_clients (device_kind);

CREATE TABLE IF NOT EXISTS traffic_samples (
  id               bigserial PRIMARY KEY,
  ont_id           uuid NOT NULL REFERENCES ont_devices(id) ON DELETE CASCADE,
  source           text NOT NULL CHECK (source IN ('mikrotik','genieacs')),
  scope            text NOT NULL,
  rx_bps           bigint,
  tx_bps           bigint,
  rx_bytes         bigint,
  tx_bytes         bigint,
  interval_seconds integer,
  recorded_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS traffic_ont_idx ON traffic_samples (ont_id, recorded_at DESC);

CREATE TABLE IF NOT EXISTS operation_tasks (
  id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  ont_id            uuid NOT NULL REFERENCES ont_devices(id) ON DELETE CASCADE,
  operation         text NOT NULL CHECK (operation IN ('wifi.update','reboot','wifi.verify')),
  slot              integer,
  state             text NOT NULL DEFAULT 'queued'
                    CHECK (state IN ('queued','dispatched','pending','verifying','success','fault','timeout','unknown','rejected')),
  requested_by      uuid REFERENCES users(id) ON DELETE SET NULL,
  requested_by_email text NOT NULL,
  request           jsonb NOT NULL DEFAULT '{}'::jsonb,
  result            jsonb,
  verification      jsonb,
  acs_task_id       text,
  attempts          integer NOT NULL DEFAULT 0,
  error_code        text,
  error_message     text,
  created_at        timestamptz NOT NULL DEFAULT now(),
  updated_at        timestamptz NOT NULL DEFAULT now(),
  dispatched_at     timestamptz,
  deadline_at       timestamptz,
  finished_at       timestamptz
);
CREATE INDEX IF NOT EXISTS tasks_state_idx ON operation_tasks (state, created_at);
CREATE INDEX IF NOT EXISTS tasks_ont_idx ON operation_tasks (ont_id, created_at DESC);

CREATE TABLE IF NOT EXISTS audit_logs (
  id          bigserial PRIMARY KEY,
  actor_id    uuid,
  actor_email text NOT NULL,
  action      text NOT NULL,
  target_type text,
  target_id   text,
  target_label text,
  before      jsonb,
  after       jsonb,
  result      text NOT NULL DEFAULT 'ok' CHECK (result IN ('ok','denied','error')),
  ip          text,
  user_agent  text,
  created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS audit_created_idx ON audit_logs (created_at DESC);
CREATE INDEX IF NOT EXISTS audit_action_idx ON audit_logs (action);
CREATE INDEX IF NOT EXISTS audit_target_idx ON audit_logs (target_id);

CREATE TABLE IF NOT EXISTS rate_events (
  id         bigserial PRIMARY KEY,
  bucket     text NOT NULL,
  subject    text NOT NULL,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX IF NOT EXISTS rate_events_idx ON rate_events (bucket, subject, created_at DESC);

CREATE TABLE IF NOT EXISTS app_settings (
  key        text PRIMARY KEY,
  value      jsonb NOT NULL,
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- Pembatasan akses per pengguna: hanya ONT yang di-assign yang boleh dibaca/diubah.
CREATE TABLE IF NOT EXISTS user_ont_assignments (
  user_id    uuid NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  ont_id     uuid NOT NULL REFERENCES ont_devices(id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (user_id, ont_id)
);
CREATE INDEX IF NOT EXISTS user_ont_assignments_ont_idx ON user_ont_assignments (ont_id);
`;
