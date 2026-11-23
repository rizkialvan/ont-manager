# Architecture — ONT Customer Monitoring & Management

## 1. Overview
Web app uses GenieACS NBI as the principal ONT management interface and MikroTik API as an optional complementary telemetry/mapping source. The web browser communicates only with the application backend.

```mermaid
flowchart LR
  ONT[Customer ONTs / TR-069] -->|CWMP| ACS[GenieACS CWMP]
  ACS --> DBACS[(GenieACS MongoDB)]
  APP[Web UI] --> API[Application Backend]
  API -->|NBI REST| NBI[GenieACS NBI]
  NBI --> DBACS
  API -->|RouterOS API, optional| MT[MikroTik]
  API --> DBAPP[(Application DB)]
  API --> Q[Task Queue / Worker]
  Q --> NBI
  API --> CACHE[(Cache / telemetry)]
```

## 2. Components
- Frontend: responsive web UI, inventory, dashboard, ONT detail, WiFi editor, task/audit view.
- Backend API: authentication, RBAC, validation, domain logic, orchestration and redaction.
- Worker: background refresh, queued configuration/reboot tasks, task polling and telemetry processing.
- Application database: customer mapping, user/roles, integration settings references, audit records, traffic history and task metadata.
- Cache/queue: optional Redis for cache, rate limits and background jobs.
- GenieACS: CWMP, NBI, FS, UI services and MongoDB as deployed by ACS.
- MikroTik: RouterOS API integration; telemetry collection should be scoped to needed data and use least privilege.

## 3. Integration boundaries
### GenieACS NBI
Use NBI REST endpoints for device query, parameter retrieval, task creation and task status where supported. Consult the installed GenieACS version's API documentation before implementation. Do not assume a single API shape across versions.

Use validated parameter paths and per-model capability profiles. Common TR-181 WiFi structures may include `Device.WiFi.AccessPoint`, `Device.WiFi.SSID`, and `Device.WiFi.Radio`; TR-098 and vendor-specific models may expose different structures. Discover and verify paths on real test devices before writes.

### MikroTik
Optional source for:
- Interface/PPPoE session mapping.
- Queue/interface counters or other traffic metrics.
- Network reachability context.

Use a dedicated restricted API account, TLS where available, management-network ACLs, and read-only permissions for telemetry. If write permissions are needed for a specific feature, isolate and document them. Do not use RouterOS as the assumed universal source of per-ONT WiFi client data.

### Mapping strategy
Maintain explicit mapping between app customer, GenieACS device ID/serial, and MikroTik entity (PPPoE username, IP, queue, interface or other key). Do not match solely by IP if it can change or be shared. Mapping must be verified and editable.

## 4. Data flow
### Read / refresh
1. UI requests backend inventory.
2. Backend reads cache or queries GenieACS NBI.
3. Worker refreshes relevant device attributes as needed.
4. Backend normalizes fields using model capability profiles.
5. App stores customer mapping and operational metadata; device data can be cached with freshness timestamps.
6. UI renders source and timestamp.

### WiFi change
1. Operator opens device and selects slot (1–4).
2. Backend checks permissions, device support and parameter allowlist.
3. Backend validates submitted SSID/security/password.
4. Backend creates task or validated parameter set via NBI.
5. Worker monitors task; serializes writes per ONT.
6. Worker/read endpoint verifies resulting parameters where supported.
7. UI shows result; audit record excludes secret values.

### Reboot
1. Operator selects reboot and confirms target.
2. Backend RBAC/rate-limit validation.
3. Worker sends reboot task through NBI.
4. Task status and outcome are recorded; no blind retries.
5. UI displays status and last-known inform.

### Traffic
1. Worker reads supported counter/telemetry source.
2. Normalize device/customer mapping and timestamps.
3. Compute rates from counter delta if needed; handle wrap/reset.
4. Store history according to retention policy.
5. UI charts values and labels source, interval, freshness.

## 5. Suggested technology stack
A reasonable initial stack (final choices subject to repo conventions):
- Frontend: Next.js/React + TypeScript.
- Backend: Next.js server/API or separate Node.js service; choose one deployment model and avoid duplicated API layers.
- DB: PostgreSQL.
- Queue/cache: Redis + worker if background polling/operations are substantial; otherwise start with a lightweight job system and evolve.
- Deployment: Docker Compose on existing Docker LXC; reverse proxy through existing NPM.
- Observability: structured logs, health endpoints, metrics and uptime checks.

## 6. Data model (logical)
- `users`: account, password hash/identity, role, enabled.
- `roles/permissions`: RBAC policy.
- `customers`: customer ID, name, address/area, contact optional, notes.
- `ont_devices`: ACS device ID, serial, manufacturer, model, firmware, last inform, cached status, customer ID, discovered metadata.
- `ont_mappings`: links ONT to MikroTik identifier(s), mapping type and verification state.
- `ont_capabilities`: model/firmware profile, supported WiFi slots, parameter paths, feature flags.
- `wifi_snapshots`: normalized WiFi config metadata; secret values excluded.
- `wifi_clients_snapshots`: client attributes, capture timestamp and source.
- `traffic_samples`: entity, source, rx/tx counters/rates, timestamp.
- `operation_tasks`: task ID, device, operation, state, requested by, timestamps, non-secret request metadata.
- `audit_logs`: actor, action, target, sanitized before/after, timestamp.
- `integration_configs`: endpoint and configuration metadata; secret material referenced securely and not stored as plaintext in ordinary DB fields.

## 7. Security and network design
- Browser -> app only.
- App -> GenieACS NBI and MikroTik API over restricted management network.
- Do not expose NBI/RouterOS API to public internet.
- TLS for browser and integrations where feasible; otherwise network isolation and compensating controls.
- Store secrets in environment variables or secret management system; restrict access and rotation.
- Parameter-path allowlist; prevent arbitrary ACS parameter writes.
- RBAC, rate limits, audit trail, CSRF protection, secure session handling.
- Never log WiFi password, tokens or integration secrets.
- Reboot and configuration confirmation; protect against mass operations.
- Back up app database and configuration; document recovery.

## 8. Deployment (Docker Compose)
Suggested services:
- `web`: UI and backend.
- `worker`: asynchronous task execution and refresh (can be same codebase).
- `postgres`: application database.
- `redis`: optional queue/cache.
- No ACS or MikroTik containers required if existing systems are used.

Expose web only through NPM. Keep Postgres/Redis internal Compose networks. Application container reaches GenieACS NBI and MikroTik through approved management paths. Provide healthchecks, persistent volumes, restart policy, backup and update plan.

## 9. Failure modes
- ACS unavailable: display last cached snapshot and stale badge; disable write/reboot.
- ONT offline: queue only actions if policy explicitly allows; default to reject/avoid blind queued changes.
- Unsupported model/path: mark unsupported and avoid writing.
- Task timeout: outcome unknown; inspect task/device state before retry.
- MikroTik unavailable: ACS features remain usable; traffic/mapping shows unavailable.
- DB/queue failure: fail closed for write actions and show service error.

## 10. Validation plan
- Test read-only ACS access first.
- Validate parameter paths for each pilot vendor/model/firmware.
- Test SSID update and password update on lab ONT; verify persistence/readback.
- Test reboot and offline/fault scenarios.
- Validate client table support and deduplication.
- Validate traffic mapping against known clients and counters.
- Test RBAC, audit redaction, API exposure, rate limits and backup restore.
