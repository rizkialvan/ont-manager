# Deployment record

| Item | Value |
|---|---|
| Host | Docker LXC `10.243.255.50` |
| Path | `/opt/stacks/ont-manager` |
| Compose project | `ont-manager` (network `ont-manager-internal`, volume `ont-manager-db`) |
| Containers | `ont-web` (host `:3005` → container `:8080`), `ont-worker`, `ont-db` |
| Image | `ont-manager:latest` (build lokal, multi-stage) |
| Database | PostgreSQL 16, volume `ont-manager-db`, tidak dipublikasikan |
| GenieACS | `http://10.243.255.246:7557` (v1.2.13), 25 perangkat tersinkron |
| MikroTik | belum aktif; dikonfigurasi dari halaman **Integrasi MikroTik** (kredensial terenkripsi) atau `MIKROTIK_*` di `.env` |
| APP_ENCRYPTION_KEY | diset di `.env` (32 byte) — wajib untuk menyimpan kredensial dari UI |
| Reverse proxy | belum didaftarkan di NPM `10.243.255.10` |
| Health | `/healthz` → `{"ok":true}`, `/readyz` → `{"ok":true,"db":true,"genieacs":{"ok":true,...}}` |

## Perintah operasional

```bash
cd /opt/stacks/ont-manager
docker compose ps
docker compose logs -f worker
./scripts/backup.sh
docker compose restart web worker
```

## Akun & akses

| Akun | Peran | Scope | Catatan |
|---|---|---|---|
| `admin@metronetwork.my.id` | admin | semua ONT | pemilik |
| `user@metronetwork.my.id` | operator | 1 ONT (PPPoE `Testing`, HG8245H5) | hanya ganti SSID + reboot; landing langsung ke halaman ONT-nya |

Scope diatur di **Pengaturan → Pengguna & peran** (`ontScope` + `ontIds`), bukan lewat SQL.

## Sisa langkah (butuh keputusan pemilik)

1. Tambah Proxy Host di NPM (`:81`) → `10.243.255.50:3005`, aktifkan SSL, lalu set
   `SESSION_COOKIE_SECURE=true` + `PUBLIC_URL=https://<domain>` dan `docker compose up -d web`.
2. Isi kredensial MikroTik read-only → `MIKROTIK_*` di `.env` → `docker compose up -d web worker`.
3. Ganti password admin saat login pertama (aplikasi memaksa).
4. Tambah user teknisi/viewer.
5. Uji tulis pada 1 ONT pilot (SSID slot cadangan), setelah itu baru rollout.
