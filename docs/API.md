# API internal

Semua endpoint memakai cookie sesi (`ont_session`) + header `X-CSRF-Token` untuk mutasi.
Error selalu berbentuk `{ "error": { "code", "message", "details" } }`.

## Auth

| Method | Path | Izin | Keterangan |
|---|---|---|---|
| POST | `/api/auth/login` | — | `{email,password}`; set cookie + csrf; rate limited |
| POST | `/api/auth/logout` | sesi | revoke sesi |
| GET | `/api/auth/me` | sesi | identitas + csrf token |
| POST | `/api/auth/password` | sesi | ganti password sendiri, revoke sesi lain |

Login dan `/api/auth/me` mengembalikan scope akun:

```jsonc
{
  "user": {
    "id": "…", "email": "user@…", "name": "user", "role": "technician",
    "mustChangePassword": true,
    "ontScope": "assigned",            // "all" = semua ONT
    "ontIds": ["<uuid-ont>"],
    "landingPath": "/onts/<uuid-ont>"  // akun scoped 1 ONT langsung ke halamannya
  },
  "csrfToken": "…"
}
```

Akun `ontScope=assigned` ditolak (403) pada dashboard, direktori pelanggan, pengaturan, integrasi, dan
semua endpoint ONT di luar `ontIds`. Lihat `guards.ts` (`assertOntAccess`, `denyScopedPlugin`).

## Monitoring

| Method | Path | Izin |
|---|---|---|
| GET | `/api/dashboard` | `ont.read` |
| GET | `/api/onts?q=&status=&vendor=&model=&area=&unsupported=&limit=&offset=` | `ont.read` |
| GET | `/api/onts/meta` | `ont.read` |
| GET | `/api/onts/:id` | `ont.read` |
| GET | `/api/onts/:id/clients` | `ont.read` |
| POST | `/api/onts/:id/clients/refresh` | `wifi.read` | minta ONT baca ulang tabel LAN sekarang (refreshObject, read-only) |
| GET | `/api/onts/:id/traffic?hours=6` | `traffic.read` |
| GET | `/api/onts/:id/wifi` | `wifi.read` |
| GET | `/api/onts/:id/history` | `ont.read` |

### `GET /api/onts/:id/clients`

Snapshot client WiFi terakhir untuk satu ONT (sumber GenieACS), dideduplikasi per MAC.

```jsonc
{
  "clients": [{
    "mac": "6e:74:b7:dc:0b:78",
    "ip": "192.168.1.3",
    "hostname": "OPPO-A3x",
    "ssid": "Villa", "slot": 1,
    "rssi": null,
    "interface_type": "WLAN",          // atau "802.11" (Huawei/ZTE), null bila hanya dari tabel asosiasi
    "source": "hosts-table",           // | "associated-device"
    "vendor": null,                    // OUI IEEE MA-L; null bila MAC diacak
    "brand": "OPPO",
    "device_kind": "phone",            // phone|tablet|computer|tv|router|camera|printer|iot|console|unknown
    "device_label": "OPPO A3x",
    "identity_confidence": "high",     // high (hostname) | medium (OUI) | low | none
    "mac_randomized": true,
    "presence": "lease",               // associated | host-active | host-inactive | lease | absent
    "first_seen_at": "2026-11-23T10:00:00Z",
    "last_seen_at": "2026-11-23T13:32:53.247Z",
    "miss_count": 0,
    "captured_at": "2026-11-23T13:32:53.247Z"
  }],
  "total": 8,                          // jumlah yang benar-benar aktif (associated + host-active)
  "perSsid": [{ "ssid": "Villa", "count": 8 }],
  "perKind": [{ "kind": "phone", "count": 4 }, { "kind": "unknown", "count": 4 }],
  "perPresence": { "associated": 5, "host-active": 1, "host-inactive": 1, "lease": 3, "absent": 2 },
  "capturedAt": "2026-11-23T13:32:53.247Z",
  "source": "genieacs",
  "identityNote": "…",
  "presenceNote": "…"
}
```

`vendor` sengaja `null` untuk MAC acak (locally administered): MAC tersebut tidak membawa identitas vendor,
jadi nilainya tidak ditebak. `identity_confidence` menjelaskan seberapa kuat label perangkat.

**Arti `presence`** (ini yang menjawab "client-nya masih aktif atau tidak"):

| Nilai | Bukti | `active` |
|---|---|---|
| `associated` | muncul di `AssociatedDevice` (terasosiasi ke SSID sekarang) | `true` |
| `host-active` | tabel host ONT menandai `Active=true` (ZTE) | `true` |
| `host-inactive` | tabel host ONT menandai `Active=false` | `false` |
| `lease` | hanya ada di tabel host/DHCP, tanpa flag → bisa sisa sewa | `null` (tidak diketahui) |
| `absent` | tidak lagi muncul di snapshot terbaru; baris disimpan agar `last_seen_at` tetap terlihat | `false` |

### `POST /api/onts/:id/clients/refresh`

Memaksa ONT membaca ulang tabel LAN-nya **sekarang** (task `refreshObject` + `connection_request` di
GenieACS — read-only, tidak menulis parameter). Response: `{ refreshed, waitedMs, lastInformBefore,
lastInformAfter, reason, data: <payload clients> }`. Dibatasi 6 permintaan/menit per user+ONT.

## Operasi

| Method | Path | Izin | Keterangan |
|---|---|---|---|
| PUT | `/api/onts/:id/wifi/:slot` | `wifi.write` | `{ssid?,password?,enabled?}` → task `queued` |
| POST | `/api/onts/:id/reboot` | `reboot` | `{confirmSerial, reason?}` |
| GET | `/api/tasks?state=&ontId=` | `task.read` | |
| GET | `/api/tasks/:id` | `task.read` | |
| POST | `/api/tasks/:id/recheck` | `task.read` | periksa ulang task unknown/timeout/fault (tanpa mengirim ulang) |

## Integrasi

| Method | Path | Izin | Keterangan |
|---|---|---|---|
| GET | `/api/integrations/mikrotik` | `settings.read` | Konfigurasi tersimpan (tanpa secret), sumber efektif, status uji terakhir |
| PUT | `/api/integrations/mikrotik` | `settings.write` | Simpan host/port/TLS/user/password/prefix; password write-only |
| DELETE | `/api/integrations/mikrotik` | `settings.write` | Nonaktifkan + hapus ciphertext |
| POST | `/api/integrations/mikrotik/test` | `settings.write` | Uji koneksi (boleh memakai nilai form yang belum disimpan); rate limit 6/5 menit |
| POST | `/api/integrations/mikrotik/sync` | `settings.write` | Ambil sampel trafik sekarang |
| GET | `/api/integrations/mikrotik/sessions` | `settings.read` | Pratinjau sesi PPPoE + status mapping |

## Data & admin

| Method | Path | Izin |
|---|---|---|
| GET/POST | `/api/customers` | `customer.read` / `customer.write` |
| PATCH | `/api/customers/:id` | `customer.write` |
| POST | `/api/onts/:id/customer` | `customer.write` |
| POST/DELETE | `/api/onts/:id/mappings[/:mappingId]` | `customer.write` |
| GET | `/api/audit?action=&actor=&targetId=&from=&to=` | `audit.read` |
| GET | `/api/audit/export.csv` | admin |
| GET | `/api/settings/integrations?live=1` | `settings.read` |
| GET/POST | `/api/settings/app`, `/api/settings/profiles` | `settings.read` / `settings.write` |
| GET/POST/PATCH | `/api/settings/users` | `users.manage` | `ontScope` (`all`\|`assigned`) + `ontIds[]` |
| GET | `/api/settings/users/:id/onts` | `users.manage` | ONT yang di-assign ke user |
| POST | `/api/admin/refresh` | `settings.write` |
| GET | `/healthz`, `/readyz` | — |

## Contoh

```bash
# login (simpan cookie)
curl -c /tmp/c.txt -X POST http://127.0.0.1:3005/api/auth/login \
  -H 'content-type: application/json' -d '{"email":"admin@x","password":"..."}'

# ambil csrf dari cookie ont_csrf lalu kirim perubahan
CSRF=$(awk '/ont_csrf/{print $7}' /tmp/c.txt)
curl -b /tmp/c.txt -X PUT http://127.0.0.1:3005/api/onts/<id>/wifi/1 \
  -H "x-csrf-token: $CSRF" -H 'content-type: application/json' \
  -d '{"ssid":"Rumah Baru","password":"rahasia12345"}'
```
