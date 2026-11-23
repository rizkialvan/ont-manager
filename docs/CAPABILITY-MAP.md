# Capability map per model ONT

Diambil dari **pohon parameter nyata** 25 perangkat pada GenieACS produksi (`10.243.255.246`, v1.2.13).
Aplikasi tidak memakai tabel ini untuk menentukan slot — tabel ini menjelaskan apa yang *diamati*,
sedangkan slot aktual selalu dideteksi ulang dari perangkat saat refresh.

## Ringkasan

| Product class | OUI | Vendor | Slot WLAN | Catatan penting |
|---|---|---|---|---|
| GM630 | 1C25E1 | ZTE | `1`, `5` | Indeks tidak berurutan (2.4 & 5 GHz); 2 SSID |
| GM220-S | 1C25E1 / 814E9A | ZTE | `1` **atau** `1–4` | **Model sama, beda firmware/HW**: `V9.0.10`+HW V9.0 → 4 slot; HW V1.0 → 1 slot; `TM-V2.0.6`/`TM-V8.0.6` → 4 slot |
| F477V2 EPON | 6CD2B5 | Nokia | `1–4` | `DeviceInfo.SerialNumber` kosong → pakai `X_CU_SerialNumber` |
| HG8245H5 | 00259E | Huawei | `1` atau `1–3` | Satu-satunya yang melaporkan RSSI (`X_HW_RSSI`, `X_HW_SingalQuality`) |
| ZX-F609V9 XPON | A4F33B | ZTE | `1` | — |
| SIGMA ZX-F609V9 | 28C01B | ZTE | **tidak ada** | Tidak mengekspos `LANDevice` → WiFi tidak dapat dikelola via ACS |
| ZoneFlex ZF7372 | 001392 | Ruckus | `1–8` × 2 LANDevice | AP, bukan ONT. Slot menjadi `101–108`, `201–208` agar unik |

## Parameter yang dipakai (TR-098)

```
InternetGatewayDevice.LANDevice.<L>.WLANConfiguration.<N>.
  SSID                      (write, xsd:string)
  Enable                    (write, xsd:boolean)
  KeyPassphrase             (write, xsd:string, tidak pernah dibaca)
  SSIDAdvertisementEnabled  (read; write bila writable)
  BeaconType                (read-only, mode keamanan)
  BSSID                     (read-only)
  TotalAssociations         (read, tidak semua model)
  AssociatedDevice.<i>.AssociatedDeviceMACAddress / AssociatedDeviceIPAddress
  AssociatedDevice.<i>.X_HW_RSSI            (Huawei)
  AssociatedDevice.<i>.X_001392_STA_RX_RSSI (Ruckus)
LANDevice.<L>.Hosts.Host.<i>  InterfaceType=WLAN **atau 802.11**, HostName, IPAddress, MACAddress
WANDevice.<W>.WANConnectionDevice.<C>.WANPPPConnection.<P>.Username  → mapping PPPoE
VirtualParameters.RXPower / WANDevice.*.RXPower                      → redaman optik
```

**Label interface wireless berbeda per vendor** (diukur pada jaringan ini): Nokia F477V2 mengirim
`InterfaceType = WLAN`, sedangkan Huawei HG8245H5 dan ZTE GM630/GM220-S mengirim `802.11`. Filter yang
hanya menerima `WLAN` membuang mayoritas client — total client terdeteksi naik dari 45 menjadi 105 setelah
`802.11` diterima. Host berkabel tetap dilaporkan `Ethernet` dan tidak dihitung sebagai client WiFi.

## Bukti keberadaan client (active vs tidak)

Tidak ada ping/ARP di jalur data ini, dan itu bukan kelalaian: ONT melakukan NAT, sehingga perangkat pelanggan
(`192.168.x.x`) tidak dapat dijangkau dari server aplikasi di jaringan inti. ARP pun hanya berlaku per
broadcast domain — harus dijalankan **di ONT/router pelanggan**, dan TR-069 tidak menstandarkan tabel ARP.
Di jaringan ini `X_HW_Arp` (Huawei) ada tapi kosong; satu-satunya cara mengisinya adalah `refreshObject` vendor-specific.

Yang dipakai, berurutan menurut kekuatan bukti (`presence`):

| Presence | Sumber | Arti |
|---|---|---|
| `associated` | `WLANConfiguration.N.AssociatedDevice.i` | station sedang terasosiasi ke SSID → **aktif** |
| `host-active` | `Hosts.Host.i.Active = true` (ZTE) | ONT menyatakan host aktif |
| `host-inactive` | `Hosts.Host.i.Active = false` (ZTE) | ONT menyatakan host tidak aktif |
| `lease` | `Hosts.Host.i` tanpa flag (Nokia/Huawei/F460) | hanya sisa sewa DHCP → **tidak dapat dipastikan** |
| `absent` | tidak ada di snapshot terbaru | hilang, `last_seen_at` disimpan |

Kesegaran data = kesegaran *inform* ONT, bukan momen kita membaca ACS. Karena itu:

- Snapshot disimpan per (ONT, MAC) dengan `first_seen_at`/`last_seen_at`/`miss_count`, bukan
  `DELETE`+`INSERT`; client yang hilang tetap tampil sebagai "tidak aktif" dan dipangkas setelah 7 hari.
- Tombol **Cek sekarang** mengirim `refreshObject` (object path **tanpa titik di akhir**, harus instance
  nyata seperti `InternetGatewayDevice.LANDevice.1`) + `connection_request`; ONT melapor ulang dalam ~1 detik.
  Endpoint `…/tasks` menolak path dengan trailing dot sebagai `Invalid parameter path`, dan task yang gagal
  akan dicoba ulang setiap inform — hapus task-nya kalau sudah salah bentuk.
- Tab client menyegarkan sendiri tiap 60 detik, tetapi angka tetap berubah hanya bila ONT mengirim inform baru.

## Identitas perangkat client

Jenis perangkat diturunkan (bukan ditebak) dari dua sumber:

1. **Hostname DHCP** yang dilaporkan ONT (`HostName`, Huawei: `X_HW_AssociatedDevicedescriptions`).
   Pola model konsumen dikenali: `Galaxy-A10`, `Redmi-9T`, `POCO-M7-Pro-5G`, `OPPO-A15s`, `V2039` (vivo),
   `realme-C11`, `Infinix-*`, `itel-*`, `TL-WR840N`/`Tenda` (router), `Smart_Camera`, `android-xxxxxxxx`.
2. **OUI MAC** dari registri IEEE MA-L yang dibundel (`data/oui-vendors.json`, 40.535 prefix).

Batas yang harus ditampilkan apa adanya: **MAC acak (locally administered, bit `0x02`)** tidak membawa
informasi vendor. Pada snapshot jaringan ini 78 dari 105 client memakai MAC acak, sehingga OUI sering tidak
berguna dan hostname menjadi satu-satunya sinyal — bila ONT juga tidak melaporkan hostname, perangkat tetap
"Tidak diketahui". Ini fakta lapangan, bukan kegagalan lookup.

Untuk perangkat TR-181 (`Device.WiFi.SSID.<i>`, `Device.WiFi.AccessPoint.<i>.Security.KeyPassphrase`)
deteksi juga tersedia, tetapi **belum ada perangkat TR-181** di jaringan ini sehingga belum diuji lapangan.

## Aturan tulis (ditegakkan di backend)

Sebuah nilai hanya dikirim bila **keempat** syarat benar:

1. Slot ada pada hasil discovery perangkat.
2. Path parameter ada di pohon perangkat (bukan hasil tebakan).
3. Node parameter bertanda `_writable: true` pada inform terakhir.
4. Path cocok dengan allowlist capability perangkat (exact match).
5. Perangkat online (kecuali `ALLOW_OFFLINE_WRITE=true`).

## Hal yang tidak dapat dilakukan (dan tidak dipalsukan UI)

| Keterbatasan | Alasan | Perilaku aplikasi |
|---|---|---|
| Membaca password WiFi | `KeyPassphrase` tidak pernah diisi pada inform | Ditampilkan sebagai "tidak dapat dibaca"; verifikasi password = "terkirim", bukan "terbaca" |
| Menambah SSID baru | Slot ditentukan firmware | Slot yang tidak ada tidak ditampilkan |
| Mengubah mode keamanan | Tidak diekspos konsisten | Tidak disediakan di UI MVP (tidak ada penurunan keamanan) |
| Bandwidth dari ACS | Counter WAN tidak tersedia; WLAN counter hanya 2 perangkat | Sumber bandwidth = MikroTik; bila tidak ada → status "tidak tersedia" |

### Perspektif counter RouterOS (penting)

Interface PPPoE dinamis `<pppoe-USER>` menghitung dari sisi **router**:

| Counter | Arti | Label di aplikasi |
|---|---|---|
| `tx-byte` | byte yang dikirim router **ke** pelanggan | **Download** |
| `rx-byte` | byte yang diterima router **dari** pelanggan | **Upload** |

Aplikasi selalu menyimpan/menampilkan dari perspektif pelanggan (rx = download). Membalik pemetaan ini
membuat grafik terlihat "upload lebih besar dari download" — gejala khas salah perspektif.
| Menampilkan RSSI di semua model | Hanya Huawei & Ruckus | Kolom menampilkan `n/a` dengan label sumber |

## Cara memperbarui profil

Profil di `src/db/seed-profiles.ts` hanya menyimpan **hint** (label, band, catatan) dan di-`UPSERT`
saat migrasi. Menambah model baru: tambahkan entri lalu `docker compose up -d --force-recreate web`
(migrasi berjalan). Slot & path tetap dideteksi otomatis — tidak perlu menulis path manual.
