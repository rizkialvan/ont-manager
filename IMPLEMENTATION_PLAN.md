# Implementation Plan — ONT Manager

**Status:** executing (non-production work proceeds without approval; deployment is a separate, reviewed step)
**Target host:** Docker LXC `10.243.255.50` → `/opt/stacks/ont-manager`, app port `3005` (free), NPM entry added manually by owner.
**Working copy:** `/root/ont-manager` (git repo), synced to the LXC for building.

## 1. Recon facts (measured, not assumed)

| Item | Value |
|---|---|
| Docker host | `10.243.255.50`, Docker 29.4.3, RAM 2 GB total, rootfs 9.8 G with **3.9 G free** |
| Existing containers | undangan-pernikahan `:3000`, undangan-nginx `:3001`, metronet-landing `:3003`, portainer `:8000/:9443`, undangan-app, wa-gateway, undangan-db |
| Ports free | `3005`, `3006` |
| GenieACS | `10.243.255.246` — NBI `:7557`, CWMP `:7547`, UI `:3000`, **version 1.2.13**, no auth on NBI (network-scoped) |
| Devices in ACS | **25**, all TR-098 (`InternetGatewayDevice`) |
| MikroTik | `10.243.255.1:8728` + `:8291` open (silent on connect = RouterOS API signature), `10.243.255.253:8728/:8729` open. **Credentials not provided → adapter built but integration unverified** |
| NPM | `10.243.255.10` (`:80/:443`, admin `:81`) |

### Capability findings from live device trees (drives requirement #4)

| Product class | OUI | WLAN slots | Notes |
|---|---|---|---|
| GM630 | 1C25E1 (ZTE) | `1`, `5` | 2 SSIDs, non-contiguous indices |
| GM220-S | 1C25E1 / 814E9A | `1` **or** `1-4` | **Same model, different slot counts by firmware/HW** (`V9.0.10` → 4, `V1.0` HW → 1, `TM-V2.0.6` → 4) |
| F477V2 EPON | 6CD2B5 | `1-4` | Nokia; `X_CU_SerialNumber` = MAC |
| HG8245H5 | 00259E (Huawei) | `1` or `1-3` | Only model exposing RSSI (`X_HW_RSSI`, `X_HW_SingalQuality`) |
| ZX-F609V9 (XPON) | A4F33B | `1` | ZTE |
| SIGMA ZX-F609V9 | 28C01B | **none** | No `LANDevice` → **unsupported for WiFi**, must fail explicitly |
| ZoneFlex ZF7372 | 001392 (Ruckus) | `1-8` × 2 LANDevices | AP, not ONT; per-station RSSI/throughput |

Other measured facts:
- `KeyPassphrase` is **never** populated in informs → passwords are unreadable by design. UI/API must never expose them; readback verification is impossible for passwords (report honestly).
- `DeviceInfo.Manufacturer/ModelName/SerialNumber` are empty on most ONT → derive vendor/model/serial from `_id` (OUI + ProductClass + serial) and vendor params (`X_CU_SerialNumber`).
- PPPoE username is exposed on **all 25** devices (`WANPPPConnection.*.Username`) → this is the reliable MikroTik mapping key (not IP).
- No usable WAN byte counters; `WLANConfiguration.N.TotalBytes*` present on 2 devices only → **bandwidth must come from MikroTik**, otherwise "unavailable".
- Optional optical power: `VirtualParameters.RXPower` (e.g. `-11.95`) on some models, vendor paths `X_CT-COM_EponInterfaceConfig.RXPower` etc.
- WiFi client data: `WLANConfiguration.N.AssociatedDevice.*` (MAC/IP universal, RSSI model-specific) **and** `LANDevice.1.Hosts.Host.*` with `InterfaceType=WLAN` → two sources, must dedupe by MAC.

## 2. Tech stack decision

| Layer | Choice | Why |
|---|---|---|
| Backend | Node 22 + TypeScript + Fastify 5 | Small footprint (fits 2 GB / 3.9 G), first-class async for ACS/API fan-out, one process serves API + SPA |
| DB | PostgreSQL 16 (image already cached on host) | Zero pull cost, JSONB for profiles/payloads, `FOR UPDATE SKIP LOCKED` queue |
| Queue | Postgres-backed (`operation_tasks` + advisory locks) | Removes Redis container (~30 MB RAM + image) — ARCHITECTURE marks Redis optional |
| Frontend | React 18 + Vite + TS + Tailwind | Static build served by the API container → 1 web container |
| Charts | Hand-rolled SVG | Avoids recharts (~100 KB) |
| Auth | Opaque session tokens in DB, scrypt (node:crypto) | No native build deps, instant revocation, no JWT pitfalls |
| Tests | Vitest + mock GenieACS NBI + mock RouterOS socket server | Write paths must be proven without touching production ONTs |

Total: **3 containers** (`web` Node serving SPA+API, `worker`, `postgres`).

## 3. Phases

**P0 — Scaffold & schema.** Repo, config, DB schema/migrations, seed admin + capability profiles.
**P1 — Auth/RBAC/audit core.** Sessions, scrypt, CSRF, rate limits, role→permission map, audit writer with redaction.
**P2 — GenieACS adapter + inventory.** NBI client, device tree → normalized ONT, capability discovery from live tree, status/freshness model, upsert, dashboard aggregation.
**P3 — Worker.** Inventory refresh loop, WiFi write/reboot task executor with per-ONT serialization, task polling + readback verification, traffic sampler, retention cleanup.
**P4 — MikroTik adapter.** RouterOS API over TCP (legacy + 6.43+ login), read-only commands, PPPoE↔ONT mapping, rate computation. Gated by env; unavailable = explicit UI state.
**P5 — Frontend.** Login, dashboard, inventory, ONT detail (5 tabs), customers/mapping, tasks, audit, settings/users. Indonesian UI, responsive, accessible.
**P6 — Packaging.** Multi-stage Dockerfile, compose with healthchecks, `.env.example`, backup/restore scripts, docs.
**P7 — Testing.** Unit (validators, capability discovery, status, RBAC, redaction), integration (adapters against mocks, task state machine, DB), E2E against real ACS **read-only**, SPA smoke test in a real browser.
**P8 — Deploy.** Rsync → build on `.50` → `up -d` on `:3005` → verify → hand NPM steps to owner.

## 4. Anti-assumption rules baked into code

1. **Capability discovery is per device from the live tree**, not per model. Model profiles only supply labels/defaults.
2. **Write gate = 4 conditions**: slot discovered on device · path in allowlist · parameter `_writable === true` · device online (unless `ALLOW_OFFLINE_WRITE=true`).
3. **No arbitrary parameter paths**: paths are built from the discovered node structure, never from user input.
4. **Unsupported is a first-class state** (`capability: "unsupported"`), never a silent fallback to another parameter.
5. **Passwords**: write-only. Never in API responses, logs, audit payloads, or task payloads (task payload stores `passwordChanged: true` + length class only).
6. **Task outcomes**: `queued → dispatched → pending → verifying → success|fault|timeout|unknown`. No blind retry; `unknown` stays `unknown` until an operator re-checks.

## 5. Risk & rollback

- Build on `.50` may temporarily consume ~1 GB; `docker builder prune -f` after build (known past issue: 3 GB build cache).
- New stack gets its own compose project name, own network, own volume → cannot collide with existing stacks.
- Rollback = `docker compose down` in `/opt/stacks/ont-manager`; nothing else on the host is modified.
- No production ONT writes during testing. Pilot writes require owner approval + one named ONT.

## 6. Open decisions for the owner (not blocking build)

1. MikroTik API credentials (dedicated read-only RouterOS user recommended) — needed to activate bandwidth monitoring.
2. What is `10.243.255.253` (RouterOS with `:8729` open)?
3. NPM proxy hostname for the app (e.g. `ont.metronetwork.my.id`) + TLS.
4. Initial user accounts (email + role).