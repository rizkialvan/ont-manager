# Instalasi

## 1. Prasyarat

- Docker Engine 24+ dan Docker Compose v2 di LXC/VM.
- Akses jaringan dari host aplikasi ke:
  - GenieACS NBI (`http://<acs>:7557`) — wajib.
  - MikroTik API (`<router>:8728`, atau `8729` untuk API-SSL) — opsional untuk bandwidth.
- Port TCP bebas (default `3005`) untuk web.
- DNS + reverse proxy (Nginx Proxy Manager) bila akan diakses dari internet/VPN.

## 2. Ambil kode & konfigurasi

```bash
mkdir -p /opt/stacks && cd /opt/stacks
# dari mesin ini: rsync -a --exclude node_modules --exclude dist ./ root@HOST:/opt/stacks/ont-manager/
cp .env.example .env
$EDITOR .env
```

Minimal yang wajib diisi:

```ini
POSTGRES_PASSWORD=<password kuat>
DATABASE_URL=postgres://ont:<password kuat>@db:5432/ontmanager
BOOTSTRAP_ADMIN_EMAIL=admin@metronetwork.my.id
BOOTSTRAP_ADMIN_PASSWORD=<password admin, bebas (tanpa kriteria khusus)>
GENIEACS_URL=http://10.243.255.246:7557
```

## 3. Build & jalankan

```bash
docker compose build          # ~2-4 menit pada 1 vCPU
docker compose up -d
docker compose ps
curl -s http://127.0.0.1:3005/healthz
curl -s http://127.0.0.1:3005/readyz
```

`readyz` mengembalikan `{"ok":true,"db":true,"genieacs":{"ok":true,...}}` bila DB dan ACS terjangkau.

Migrasi skema berjalan otomatis saat container `web` start (idempotent).

## 4. Reverse proxy (Nginx Proxy Manager)

1. NPM → **Hosts → Proxy Hosts → Add Proxy Host**.
2. Domain: mis. `ont.metronetwork.my.id`.
3. Forward Hostname/IP: `10.243.255.50`, Forward Port: `3005`.
4. **Block Common Exploits: ON**, **Websockets Support: ON**.
5. SSL → Request certificate (Let's Encrypt) + Force SSL + HTTP/2.
6. Set `SESSION_COOKIE_SECURE=true` dan `PUBLIC_URL=https://ont.metronetwork.my.id` di `.env`,
   lalu `docker compose up -d web`.

Jangan publish port Postgres atau GenieACS NBI ke internet.

## 5. Akun awal

- Login dengan `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD`.
- Aplikasi memaksa ganti password (`must_change_password`).
- Tambah teknisi/viewer di **Pengaturan → Pengguna & peran**.

## 6. MikroTik (opsional, untuk bandwidth)

Buat user read-only di RouterOS:

```
/user group add name=ont-telemetry policy=api,read,test,api-ssl
/user add name=ont-telemetry group=ont-telemetry password=<password kuat> address=<IP host aplikasi>/32
```

Lalu di `.env`:

```ini
MIKROTIK_ENABLED=true
MIKROTIK_HOST=10.243.255.1
MIKROTIK_PORT=8728
MIKROTIK_USER=ont-telemetry
MIKROTIK_PASSWORD=<password>
```

`docker compose up -d web worker`. Cek **Pengaturan → Uji koneksi**; status harus `terhubung`.

## 7. Troubleshooting

| Gejala | Penyebab umum | Tindakan |
|---|---|---|
| `readyz` → `db:false` | password/DSN salah, container db belum sehat | `docker compose logs db`; cek `POSTGRES_PASSWORD` vs `DATABASE_URL` |
| `readyz` → `genieacs.ok:false` | IP/port NBI salah, firewall | `curl http://ACS:7557/devices/?projection=_id` dari host |
| Dashboard kosong | inventory belum jalan | `docker compose logs worker`; atau **Sinkronkan inventaris** di Pengaturan |
| Semua status `unknown` | `_lastInform` tidak terbaca | cek izin NBI & versi GenieACS |
| Bandwidth "tidak tersedia" | MikroTik belum dikonfigurasi / mapping PPPoE kosong | isi `.env`, tambahkan mapping di detail ONT |
| Tombol WiFi disabled | parameter read-only / slot tidak ada | lihat catatan kuning di kartu slot (bukan bug) |
| Login selalu 429 | rate limit login | tunggu 10 menit atau naikkan `LOGIN_MAX_ATTEMPTS` |

## 8. Update

```bash
cd /opt/stacks/ont-manager
./scripts/backup.sh
git pull   # atau rsync ulang
docker compose build && docker compose up -d
```
