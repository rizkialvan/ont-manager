# Testing

## Ringkasan hasil

```
Test Files  7 passed | 2 skipped (9)
     Tests  103 passed | 43 skipped (146)     # tanpa DATABASE_URL (suite DB di-skip)
```

Dengan `DATABASE_URL` menunjuk Postgres, seluruh 146 test berjalan.

| Suite | Jumlah | Cakupan |
|---|---|---|
| `tests/domain.test.ts` | 29 | Discovery capability pada 7 dokumen ACS nyata, status/freshness, normalisasi identitas, optical power, ekstraksi & dedup client, validasi SSID/password, allowlist path, perhitungan rate |
| `tests/security.test.ts` | 13 | scrypt hash/verify, kebijakan password, matriks RBAC, redaksi rahasia bersarang, ringkasan perubahan WiFi bebas password, sha256/safeEqual, framing protokol RouterOS |
| `tests/adapters.test.ts` | 14 | GenieACS NBI (list/get/task/202/404/penolakan/fault) dengan server tiruan; RouterOS: login modern & legacy, baca identity/resource/PPPoE/interface, penolakan perintah tulis, kegagalan koneksi |
| `tests/task-lifecycle.test.ts` | 13 | **Postgres nyata + ACS tiruan**: alur sukses antrean→dispatch→verifikasi, penolakan slot tidak ada, ONT offline, perangkat tanpa WiFi, rate limit & serialisasi task, fault, timeout, reboot sukses, reboot unknown, konfirmasi serial, redaksi audit, status dari freshness |
| `tests/integrations.test.ts` | 14 | Enkripsi AES-256-GCM (round-trip, tamper, kunci salah/invalid) + API halaman integrasi: simpan tanpa membocorkan password, ciphertext di DB, penolakan host publik, error koneksi terpetakan, RBAC viewer, CSRF, audit tanpa password, nonaktifkan menghapus secret |
| `tests/realtime.test.ts` | 9 | Matematika rate (delta, reset, baseline, interval pendek, counter hilang) + integrasi DB & RouterOS tiruan: baseline→rate, **pemetaan perspektif counter (download = tx-byte router)**, map username→ONT, **cache TTL terbukti hanya 1 poll router untuk 3 permintaan**, kegagalan router → alasan bukan angka palsu |
| `tests/api.test.ts` | 16 | **HTTP nyata** (Fastify inject): 401 tanpa sesi, login & cookie httpOnly, CSRF wajib, konsistensi dashboard, filter inventory, detail tanpa path internal/password, flag writable, RBAC viewer, validasi 400, task + audit tanpa password, ekspor audit admin-only, manajemen user, healthcheck, 404 tanpa stack trace |

## Menjalankan

```bash
npm install
npm test                    # unit + adapter (tanpa DB; suite DB otomatis di-skip)
DATABASE_URL=postgres://user:<password>@host:5432/db npm test   # seluruh 146 test
```

Untuk menjalankan suite DB tanpa menyentuh produksi, pakai database sementara:

```bash
docker run -d --rm --name ont-test-pg -e POSTGRES_PASSWORD=testpass -p 127.0.0.1:55432:5432 postgres:16-alpine
DATABASE_URL=postgres://postgres:testpass@127.0.0.1:55432/postgres npm test
docker rm -f ont-test-pg
```

Frontend: `cd web && npx tsc -b && node build.mjs` (build divalidasi tanpa error TypeScript).

## Yang sudah diuji terhadap sistem nyata

- **GenieACS produksi (`:7557`, v1.2.13)**: pembacaan 25 perangkat, struktur TR-098, slot WLAN,
  tabel client, mapping PPPoE, redaman optik — semuanya dipakai sebagai fixture test dan diverifikasi
  lewat `readyz` serta endpoint aplikasi setelah deploy.
- **Aplikasi hasil deploy**: login, dashboard, inventory, detail, WiFi tab, audit — diuji di browser
  nyata (Playwright) terhadap stack Docker yang berjalan.
- **Identifikasi perangkat client**: 91 unit test lulus, termasuk 27 test baru terhadap hostname nyata
  (`Galaxy-A10`, `Joses-Galaxy-S9`, `V2039`, `POCO-M7-Pro-5G`, `Smart_Camera`, `TL-WR840N`, MAC acak dari
  jaringan ini). Hasil deploy terverifikasi di browser: client terdeteksi naik 45 → 105 setelah tabel host
  `802.11` ikut dibaca, 52 di antaranya teridentifikasi sebagai ponsel.
- **Keberadaan client (presence) & refresh on-demand**: diverifikasi pada stack produksi. Snapshot awal
  menandai 44 `associated`, 64 `lease`, 1 `host-inactive` (109 baris, 0 `absent`). `POST
  /api/onts/:id/clients/refresh` pada ONT HG8245H5 milik sendiri: `refreshed=true`, ONT inform ulang dalam
  6,6 detik (`_lastInform` 14:33:50 → 14:34:43), snapshot DB ikut bergerak, dan tabel client menyusut dari 8
  menjadi 1 — dikonfirmasi ONT sendiri: `TotalAssociations=1`. Artinya entri lama memang basi dan refresh
  memaksa bacaan nyata. Dua task `refreshObject` dengan trailing dot sebelumnya ditolak
  (`Invalid parameter path`) dan sudah dihapus dari koleksi task agar tidak di-retry tiap inform.
- **Kebijakan password bebas**: diuji pada stack produksi — user dibuat dengan password `123`, login `200`,
  ganti password menjadi `x` lewat `/api/auth/password` → `200`, login ulang dengan `x` → `200`; password
  kosong tetap ditolak `400` (skema `min(1)`), dan >200 karakter ditolak karena skema login membatasi 200.
- **Akses per-ONT (`ont_scope=assigned`)**: diuji dengan akun `operator` sungguhan pada stack produksi —
  login diarahkan ke `/onts/<id>` ONT-nya, `/api/onts` hanya 1 perangkat, ONT lain `403` (detail + WiFi),
  `/api/dashboard`, `/api/customers`, `/api/settings/*`, `/api/integrations/*`, `/api/audit` semua `403`,
  `/api/tasks` hanya task ONT miliknya, `/api/traffic/live` difilter, dan percobaan `PUT wifi` ke ONT lain
  ditolak **sebelum** menyentuh perangkat. Sidebar akun hanya menampilkan Inventaris ONT + Task Operasi.

## Yang BELUM diverifikasi (jujur)

| Area | Status | Alasan |
|---|---|---|
| Menulis SSID/password ke ONT pelanggan | **belum** | Tidak boleh ada perubahan pada layanan pelanggan tanpa persetujuan; hanya diuji terhadap ACS tiruan |
| Reboot ONT pelanggan | **belum** | Sama seperti di atas |
| MikroTik API live | **sebagian** | Adapter + framing diuji terhadap server tiruan **dan** terhadap router nyata (`10.243.255.1:8728`) — koneksi TCP & login berhasil ditolak dengan pesan auth, membuktikan framing cocok dengan RouterOS v7. Pembacaan sesi PPPoE nyata menunggu kredensial |
| Perangkat TR-181 | **belum** | Tidak ada di jaringan (semua 25 perangkat TR-098) |
| Failover/HA database | tidak dirancang | Single node, sesuai skala |

Rencana uji tulis yang disarankan (butuh persetujuan): pilih 1 ONT pilot yang pelanggannya diberi tahu,
ubah SSID slot 2 (yang tidak dipakai), verifikasi readback + koneksi client, lalu kembalikan.
