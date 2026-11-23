# Konfigurasi

Semua konfigurasi melalui environment (`.env`). Tidak ada rahasia yang disimpan di database
kecuali hash password pengguna aplikasi.

## Aplikasi

| Variable | Default | Arti |
|---|---|---|
| `PORT` | `8080` | Port internal container web |
| `APP_PORT` | `3005` | Port yang dipublikasikan ke host |
| `PUBLIC_URL` | `http://localhost:8080` | URL publik (dipakai untuk referensi/log) |
| `SESSION_COOKIE_SECURE` | `false` | Set `true` bila diakses via HTTPS |
| `SESSION_TTL_HOURS` | `12` | Umur absolut sesi |
| `SESSION_IDLE_MINUTES` | `120` | Sesi berakhir bila idle |
| `LOG_LEVEL` | `info` | Level log pino |
| `DATABASE_URL` | — | DSN PostgreSQL |
| `DATABASE_POOL_MAX` | `5` | Ukuran pool (2 GB RAM: biarkan kecil) |
| `APP_ENCRYPTION_KEY` | — | Kunci 32 byte (base64/hex) untuk enkripsi kredensial integrasi di DB. **Wajib** bila mengisi kredensial MikroTik dari UI. Generate: `openssl rand -base64 32` |

## Bootstrap admin

| Variable | Arti |
|---|---|
| `BOOTSTRAP_ADMIN_EMAIL` | Email admin pertama (hanya dipakai bila tabel `users` kosong) |
| `BOOTSTRAP_ADMIN_PASSWORD` | Password awal; aplikasi memaksa ganti setelah login |
| `BOOTSTRAP_ADMIN_NAME` | Nama tampilan |

## GenieACS

| Variable | Default | Arti |
|---|---|---|
| `GENIEACS_URL` | `http://127.0.0.1:7557` | Base URL NBI |
| `GENIEACS_TIMEOUT_MS` | `15000` | Timeout request NBI |
| `GENIEACS_USER` / `GENIEACS_PASSWORD` | — | Basic auth bila NBI diproteksi |
| `GENIEACS_CONNECTION_REQUEST` | `true` | Kirim task dengan connection request (eksekusi segera) |

Aplikasi hanya memakai endpoint NBI: `GET /devices/`, `POST /devices/:id/tasks`,
`GET /tasks/`, `GET /faults/`. Tidak ada akses langsung ke MongoDB.

## MikroTik

| Variable | Default | Arti |
|---|---|---|
| `MIKROTIK_ENABLED` | `false` | Aktifkan integrasi telemetry |
| `MIKROTIK_HOST` / `MIKROTIK_PORT` | — / `8728` | Alamat RouterOS |
| `MIKROTIK_TLS` | `false` | Pakai api-ssl (port 8729) |
| `MIKROTIK_USER` / `MIKROTIK_PASSWORD` | — | Akun read-only |
| `MIKROTIK_TIMEOUT_MS` | `8000` | Timeout socket |
| `MIKROTIK_PPPOE_PREFIX` | `pppoe-` | Prefix interface dinamis (`<pppoe-USER>`) |

### Dua sumber konfigurasi

1. **Halaman Integrasi MikroTik di aplikasi** (disarankan): host/port/TLS/user/password/prefix disimpan di tabel
   `integration_configs`, password dienkripsi AES-256-GCM dengan `APP_ENCRYPTION_KEY`. Bila record aktif, nilai inilah
   yang dipakai dan mengalahkan environment.
2. **Environment** (`MIKROTIK_*`): fallback/bootstrap untuk deployment tanpa UI.

Password tidak pernah dikembalikan ke browser; kolom password di UI bersifat write-only. Menonaktifkan integrasi
menghapus ciphertext dari database. Mengganti `APP_ENCRYPTION_KEY` membuat secret lama tidak dapat didekripsi —
simpan kuncinya di tempat aman (mis. bersama password DB).

Perintah yang diizinkan (allowlist di kode): `/system/resource/print`, `/system/identity/print`,
`/interface/print`, `/ppp/active/print`, `/ppp/secret/print`, `/queue/simple/print`, `/ip/address/print`.
Perintah tulis apa pun ditolak sebelum dikirim.

## Monitoring & ambang status

| Variable | Default | Arti |
|---|---|---|
| `REFRESH_INTERVAL_SECONDS` | `300` | Interval refresh inventory dari ACS |
| `STATUS_ONLINE_MAX_AGE_SECONDS` | `900` | Inform ≤ 15 menit → **Online** |
| `STATUS_STALE_MAX_AGE_SECONDS` | `86400` | Inform ≤ 24 jam → **Delayed**, lebih dari itu → **Offline** |
| `TRAFFIC_INTERVAL_SECONDS` | `180` | Interval sampling MikroTik |
| `TRAFFIC_RETENTION_HOURS` | `72` | Retensi sampel trafik |
| `REALTIME_TTL_SECONDS` | `3` | Cache trafik realtime. UI polling ≈3 detik; satu poll router per TTL, berapa pun jumlah tab |
| `REALTIME_MAX_AGE_SECONDS` | `15` | Bila router putus sesaat, data sampai umur ini disajikan dengan tanda tertunda |
| `ALLOW_OFFLINE_WRITE` | `false` | Bila `false`, perubahan ditolak saat ONT offline |
| `WIFI_READBACK_TIMEOUT_SECONDS` | `90` | Batas waktu verifikasi readback |
| `REBOOT_TIMEOUT_SECONDS` | `180` | Batas waktu konfirmasi reboot |

## Batas keamanan

| Variable | Default | Arti |
|---|---|---|
| `LOGIN_MAX_ATTEMPTS` / `LOGIN_WINDOW_MINUTES` | `8` / `10` | Rate limit login per IP |
| `WIFI_MIN_INTERVAL_SECONDS` | `120` | Jeda minimum per slot SSID |
| `REBOOT_MIN_INTERVAL_SECONDS` | `300` | Jeda minimum reboot per perangkat |

## Peran

Password akun aplikasi **bebas** — tanpa panjang minimum atau kriteria karakter (hanya menolak kosong dan
>200 karakter, sesuai batas skema login). Perlindungan yang tersisa: hash scrypt, sesi httpOnly + CSRF, dan
rate limit login per IP (`LOGIN_MAX_ATTEMPTS`). Konsekuensinya, kekuatan password sepenuhnya tanggung jawab
operator: untuk akun yang bisa diakses dari internet, pakai password panjang.

| Peran | Izin |
|---|---|
| `admin` | Semua, termasuk audit, user, pengaturan |
| `technician` | Baca, ubah WiFi, reboot, kelola pelanggan; **tanpa** audit/user |
| `operator` | Hanya operasi lapangan: baca ONT/trafik, **ganti SSID**, **reboot**; tanpa pelanggan/audit/pengaturan |
| `viewer` | Hanya baca |

Semua peran kecuali `admin` tetap tunduk pada `ont_scope`. Akun `operator` biasanya dibuat dengan
`ont_scope = assigned` sehingga hanya bisa menyentuh ONT yang di-assign (lihat bagian *Akses per-ONT*).

## Akses per-ONT (`ont_scope`)

| Nilai | Arti |
|---|---|
| `all` | Akun melihat seluruh ONT (perilaku default, untuk admin/teknisi jaringan) |
| `assigned` | Akun hanya melihat ONT pada tabel `user_ont_assignments`; daftar kosong = tidak ada akses |

Konsekuensi yang ditegakkan server (bukan hanya UI):

- `/api/onts` hanya mengembalikan ONT milik akun; `/api/onts/meta` ikut terfilter.
- Semua endpoint `/api/onts/:id/*` (detail, clients, wifi, traffic, history, reboot, mappings) menolak
  ONT di luar daftar dengan `403`.
- `/api/tasks` hanya berisi task ONT milik akun; `/api/tasks/:id` dan `recheck` ikut dijaga.
- `/api/dashboard`, `/api/customers`, `/api/settings/*`, `/api/integrations/*` → `403` untuk akun scoped.
- `/api/traffic/live` difilter ke ONT milik akun.
- Perubahan assignment me-revoke sesi aktif akun tersebut, jadi perubahan berlaku segera.
- Login mengembalikan `landingPath`; akun dengan satu ONT langsung diarahkan ke halaman ONT-nya.

Mengelola lewat UI: **Pengaturan → Pengguna & peran → Kelola/Pengguna** → pilih *Hanya ONT tertentu* lalu
centang ONT-nya. Lewat API: `POST/PATCH /api/settings/users` dengan `ontScope` dan `ontIds`.

## Transport RouterOS

Klien memakai `node-routeros-v2` (fork aktif dari `node-routeros`). Library ini memakai framing **API biner**
RouterOS 6.43+ yang juga dipakai RouterOS v7, mendukung login plaintext maupun challenge legacy, serta `api-ssl`.
Koneksi dicek dulu dengan TCP preflight agar pesan error akurat (`econnrefused`, `timeout`, `auth_failed`, `tls`).

## Konsekuensi perubahan konfigurasi

- Mengubah ambang status langsung mengubah filter & angka dashboard (dihitung di SQL).
- Mengaktifkan `ALLOW_OFFLINE_WRITE` membuat perubahan menunggu inform berikutnya; risiko diterapkan
  saat perangkat kembali tanpa pengawasan teknisi — tidak disarankan.
- Rotasi `MIKROTIK_PASSWORD` hanya perlu recreate `worker` dan `web` (env dibaca saat start).
