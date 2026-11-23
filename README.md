# ONT Manager

Aplikasi operasional ISP untuk **monitoring dan remote management ONT pelanggan**, terintegrasi dengan
**GenieACS** (TR-069) dan **MikroTik** (RouterOS API). Dibangun untuk dipakai teknisi, bukan demo:
setiap parameter yang ditulis divalidasi terhadap kemampuan perangkat yang sebenarnya.

`Node 22` · `Fastify 5` · `React 18 + Vite` · `PostgreSQL 16` · `Docker Compose` · `TR-098` · `RouterOS v6.43+/v7`

## Fitur

**Monitoring**

- Dashboard kondisi ONT (`online` / `delayed` / `offline` / `unknown`) dengan timestamp dan definisi ambang yang eksplisit.
- Inventaris ONT: pelanggan, serial, vendor/model, firmware, PPPoE, redaman optik, jumlah client.
- Status dihitung dari freshness `_lastInform`, bukan dari flag yang diasumsikan.

**WiFi client & identifikasi perangkat**

- Sumber: tabel asosiasi + tabel host `WLAN`/`802.11`, dideduplikasi per MAC.
- Identifikasi: brand/model dari hostname DHCP, vendor dari OUI IEEE MA-L, jenis perangkat
  (ponsel/tablet/router/kamera/…) dan penanda MAC acak.
- **Keberadaan client yang jujur**: `associated` / `host-active` / `host-inactive` / `lease` / `absent`
  — bukan `active=true` untuk semua — plus `first_seen_at` / `last_seen_at`.
- Tombol **Cek sekarang** memaksa ONT membaca ulang tabel LAN (`refreshObject`, read-only).

**Operasi**

- Manajemen hingga 4 slot SSID, hanya slot yang benar-benar ada dan writable di perangkat.
- Remote reboot dengan konfirmasi serial.
- Task tracking yang jujur: `queued → success / fault / timeout / unknown`, dengan recheck tanpa kirim ulang.

**Trafik**

- Bandwidth per pelanggan dari counter interface PPPoE MikroTik — histori (sampler 180 s) dan
  realtime (poll ≈3 s, cache TTL di server, tanpa menulis DB).

**Integrasi MikroTik**

- Halaman integrasi: host/port/TLS/user/password diatur dari UI, terenkripsi AES-256-GCM.
- Uji koneksi langsung, pratinjau sesi PPPoE, dan status mapping ke ONT.
- Transport `node-routeros-v2` (RouterOS v6.43+ dan v7).

**Keamanan & akses**

- RBAC 4 peran: `admin` / `technician` / `operator` / `viewer`.
- Sesi cookie httpOnly + CSRF, rate limit login, redaksi rahasia di audit log.
- **Akses per-akun terbatas ONT** (`ont_scope=assigned`): semua endpoint ONT (detail, client, WiFi, reboot,
  traffic, history, task) menolak ONT di luar daftar; inventaris terfilter otomatis; akun dengan satu ONT
  langsung diarahkan ke halaman ONT itu setelah login.
- Audit log dengan redaksi rahasia dan ekspor CSV (admin).

## Stack

| Komponen | Teknologi | Catatan |
|---|---|---|
| Web + API | Node 22, Fastify 5, TypeScript | Satu container menyajikan SPA dan REST API |
| Frontend | React 18, Vite, Tailwind | Bundle ~300 KB, tanpa dependensi chart eksternal |
| Database | PostgreSQL 16 | JSONB untuk capability, queue di tabel (tanpa Redis) |
| Worker | Proses terpisah (image sama) | Refresh inventory, task pipeline, sampling trafik |
| Deploy | Docker Compose | 3 service: `web`, `worker`, `db` |
| RouterOS client | `node-routeros-v2` 1.6.12 (MIT) | Fork aktif dari `node-routeros` |

## Arsitektur

![Alur data ONT Manager — operator → web/worker → PostgreSQL, dengan GenieACS dan MikroTik sebagai sumber data](docs/diagrams/flow.png)

Operator hanya berbicara ke `web`. Semua state (inventaris, snapshot client, queue task, audit) tinggal di
PostgreSQL; proses `worker` yang menarik data dari GenieACS dan MikroTik lalu menulisnya ke database,
sementara `web` membaca database dan mem-poll MikroTik hanya untuk trafik realtime.

Hanya port web (`APP_PORT`, default `3005`) yang dipublikasikan. Database, GenieACS NBI, dan RouterOS API
tetap di jaringan internal. Detail alur data dan keputusan desain ada di `ARCHITECTURE.md`; sumber diagram
(HTML + SVG inline, bisa diedit ulang) di `docs/diagrams/flow.html`.

## Struktur repo

```
src/                 API Fastify, domain (capability/status/identitas), services, integrasi GenieACS & MikroTik
web/                 SPA React + Vite + Tailwind
tests/               Vitest: unit, adapter, security, scope, task lifecycle (mock ACS & RouterOS)
data/oui-vendors.json  Database OUI IEEE MA-L untuk identifikasi vendor client
docs/                Dokumentasi instalasi, konfigurasi, API, testing, backup, capability map
docs/diagrams/       Sumber diagram alur (flow.html) + render PNG untuk README
scripts/             backup.sh · restore.sh · healthcheck.sh
Dockerfile           Multi-stage: build web → bundle server → runtime non-root
docker-compose.yml   web + worker + db, network internal, mem_limit per service
```

## Mulai cepat (di Docker host)

```bash
git clone https://github.com/rizkialvan/ont-manager.git /opt/stacks/ont-manager
cd /opt/stacks/ont-manager
cp .env.example .env
# isi POSTGRES_PASSWORD, DATABASE_URL, BOOTSTRAP_ADMIN_PASSWORD, GENIEACS_URL,
# dan APP_ENCRYPTION_KEY (openssl rand -base64 32)
docker compose up -d --build
curl -s http://127.0.0.1:3005/healthz
curl -s http://127.0.0.1:3005/readyz
```

Buka `http://<host>:3005`, login dengan akun bootstrap, lalu ganti password saat diminta.
Migrasi skema berjalan otomatis dan idempotent saat container `web` start.

Build pada 1 vCPU membutuhkan sekitar 2–4 menit. Setelah build selesai di host dengan disk terbatas,
bersihkan cache: `docker builder prune -f`.

## Development

```bash
npm install
npm run dev            # API + watch (tsx) di :8080
npm run build:web      # SPA → web/dist
npm run typecheck      # tsc --noEmit (backend)
npm test               # 103 test tanpa DB; suite DB otomatis di-skip
```

Menjalankan seluruh suite (butuh Postgres nyata untuk suite task lifecycle, realtime, dan API):

```bash
docker run -d --rm --name ont-test-pg -e POSTGRES_PASSWORD=testpass \
  -p 127.0.0.1:55432:5432 postgres:16-alpine
DATABASE_URL=postgres://postgres:testpass@127.0.0.1:55432/postgres npm test
docker rm -f ont-test-pg
```

Migrasi manual: `npm run migrate`. Build image produksi: `docker compose build`.

## Konfigurasi

Semua konfigurasi lewat environment variable; daftar lengkap beserta perilakunya ada di
`docs/CONFIGURATION.md` dan template di `.env.example`.

| Variabel | Default | Keterangan |
|---|---|---|
| `APP_PORT` | `3005` | Port publik web (compose) |
| `PUBLIC_URL` | `http://localhost:3005` | Basis URL untuk cookie & redirect |
| `DATABASE_URL` | — | DSN PostgreSQL (wajib) |
| `APP_ENCRYPTION_KEY` | — | Kunci 32 byte AES-256-GCM untuk credential integrasi |
| `BOOTSTRAP_ADMIN_*` | — | Akun admin awal, hanya dipakai saat tabel `users` kosong |
| `GENIEACS_URL` | `http://10.243.255.246:7557` | NBI ACS, wajib, internal only |
| `MIKROTIK_ENABLED` / `MIKROTIK_*` | `false` | Telemetri PPPoE, opsional |
| `STATUS_ONLINE_MAX_AGE_SECONDS` | `900` | Batas freshness untuk status `online` |
| `STATUS_STALE_MAX_AGE_SECONDS` | `86400` | Batas untuk status `delayed` |
| `REALTIME_TTL_SECONDS` | `3` | Cache poll realtime (2–30) |
| `ALLOW_OFFLINE_WRITE` | `false` | Antrikan tulis untuk ONT offline |

Rahasia integrasi yang disimpan dari UI dienkripsi dengan `APP_ENCRYPTION_KEY`; password tidak pernah
dikembalikan ke browser (write-only) dan diredaksi dari audit log.

## API

REST di bawah `/api/*`, autentikasi cookie sesi `ont_session` + header `X-CSRF-Token` untuk mutasi.
Error selalu `{ "error": { "code", "message", "details" } }`.

Kelompok endpoint: `auth` · `dashboard` · `onts` (detail, clients, wifi, reboot, traffic, history, mappings)
· `tasks` · `customers` · `integrations/mikrotik` · `settings` (app, profiles, users) · `audit`.
Health: `/healthz` (liveness) dan `/readyz` (DB + ACS).

Daftar lengkap method, izin, dan contoh payload: `docs/API.md`.

## Status kesiapan

Read-only (inventory, dashboard, client, trafik) sudah diuji terhadap ACS produksi (GenieACS 1.2.13,
25 perangkat TR-098) dan dipakai di jaringan sendiri.

Jalur tulis (WiFi/reboot) diuji penuh terhadap **ACS tiruan** — state machine, fault, timeout, readback —
**belum pernah dikirim ke ONT pelanggan**. MikroTik API sudah diverifikasi sampai framing & login terhadap
RouterOS v7 nyata; pembacaan PPPoE live menunggu kredensial.

Rincian apa yang diuji, apa yang belum, dan rencana uji tulis: `docs/TESTING.md`.

## Dokumentasi

- `docs/INSTALL.md` — instalasi, reverse proxy (Nginx Proxy Manager), troubleshooting.
- `docs/CONFIGURATION.md` — semua environment variable + perilaku integrasi.
- `docs/API.md` — endpoint internal, skema payload, izin.
- `docs/CAPABILITY-MAP.md` — hasil pengamatan nyata per model ONT di jaringan ini.
- `docs/BACKUP-RESTORE.md` — backup, restore, recovery.
- `docs/TESTING.md` — apa yang diuji, cara menjalankannya, apa yang belum.
- `docs/DEPLOYMENT-RECORD.md` — catatan deploy yang sedang berjalan.
- `ARCHITECTURE.md`, `PRD.md`, `IMPLEMENTATION_PLAN.md` — desain, kebutuhan, dan rencana implementasi.

## Lisensi

Internal Metro Network — bukan untuk distribusi publik.