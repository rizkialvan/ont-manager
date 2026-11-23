# PRD — ONT Customer Monitoring & Management

## 1. Ringkasan
Aplikasi web internal ISP/RTRWNet untuk memonitor ONT pelanggan dan melakukan remote management. Sistem terintegrasi dengan GenieACS (TR-069) sebagai sumber inventory, status, parameter, konfigurasi WiFi, dan reboot; serta MikroTik untuk data jaringan/bandwidth bila tersedia.

## 2. Tujuan
- Menampilkan kondisi ONT dan pelanggan secara terpusat.
- Memudahkan teknisi menemukan ONT offline, perangkat, WiFi client, dan bandwidth.
- Mengubah konfigurasi hingga 4 SSID (SSID dan password) melalui workflow yang aman.
- Melakukan reboot ONT secara remote.
- Menyediakan audit trail untuk perubahan dan tindakan operasional.

## 3. Target pengguna
- Admin ISP: mengakses seluruh inventory dan konfigurasi.
- Teknisi: monitoring, perubahan WiFi, reboot sesuai hak akses.
- Read-only/operator: melihat dashboard dan detail tanpa tindakan konfigurasi.

## 4. Scope MVP
### Dashboard
- Total ONT terdaftar.
- Online/offline/unknown (status berdasarkan definisi dan freshness data GenieACS).
- Jumlah WiFi client, jika parameter didukung perangkat.
- Distribusi vendor dan model.
- Daftar ONT yang terakhir offline / terakhir inform.
- Ringkasan trafik bandwidth (jika sumber dan definisi metrik tersedia).

### Inventory ONT
- Tabel dengan pencarian dan filter: nama pelanggan, serial number, MAC, IP, vendor, model, status, last inform.
- Detail ONT: identitas, serial number, manufacturer, model, firmware, IP/connection info yang tersedia, waktu inform terakhir, status.
- Identitas pelanggan: customer ID, nama, alamat/area, kontak opsional, notes. Data pelanggan disimpan di aplikasi, tidak diasumsikan tersedia dari ACS.
- Link/relationship ke record GenieACS menggunakan device ID yang konsisten.

### WiFi client monitoring
- Menampilkan client yang terhubung bila ONT melaporkan data WiFi association/client table.
- MAC address, SSID/radio, status, signal/RSSI dan hostname bila tersedia.
- Jumlah client per SSID dan total; deduplicate bila parameter/vendor membuat tabel tidak konsisten.
- Jelaskan di UI bahwa data client bergantung pada model, firmware, dan parameter yang diekspos ONT.

### Bandwidth monitoring
- Tampilkan download/upload (rate) dan/atau histori.
- MVP: gunakan data yang tersedia dan teruji dari GenieACS atau MikroTik; definisi metrik wajib jelas (per ONT/per IP/per PPPoE session).
- MikroTik integration: opsi membaca interface/PPPoE counters, queue counters, atau traffic data melalui API. Jangan menganggap rate per ONT tersedia hanya dari router tanpa mapping yang valid.
- Jika hanya counter byte kumulatif tersedia, backend menghitung rate dengan selisih counter dan timestamp, menangani reset counter serta interval sampling.
- Jangan menyajikan aggregate uplink sebagai bandwidth pelanggan individual.

### WiFi configuration
- Mendukung maksimal 4 slot SSID configurable (SSID 1–4); tidak mengasumsikan keempat slot tersedia pada semua ONT.
- Per slot, tampilkan: radio/band, SSID, enable state, security mode (jika dapat dibaca), dan status kemampuan.
- Aksi: edit SSID, edit password, enable/disable slot (jika didukung), save/apply.
- Password tidak ditampilkan kembali dalam plaintext setelah disimpan. UI dapat menggunakan input password dan tombol reveal selama sesi edit.
- Validasi: panjang dan karakter mengikuti kemampuan/security profile ONT; minimum baseline WPA2-Personal/AES jika perangkat mendukung. Jangan menurunkan security tanpa konfirmasi eksplisit.
- Sebelum submit, tampilkan ringkasan perubahan dan target ONT. Perubahan dilakukan per slot, bukan menulis seluruh konfigurasi WiFi secara membabi buta.
- Parameter TR-069 berbeda antara TR-098, TR-181 dan vendor extensions. Implementasi memakai capability mapping per model/firmware dan path yang tervalidasi.

### Reboot
- Tombol reboot dengan dialog konfirmasi dan nama/serial ONT.
- Task reboot dikirim melalui GenieACS.
- Status task: queued, pending, success, fault, timeout/unknown.
- Tampilkan timestamp, operator, dan hasil task.
- Rate limit dan permission khusus; tidak ada reboot massal pada MVP.

### Audit & history
- Log login, perubahan SSID/password (jangan simpan password dalam log), enable/disable, reboot, task result, user, timestamp, target device, before/after non-secret fields.
- Filter dan export audit log (role admin).
- Password WiFi, API secrets, tokens, dan credential tidak boleh masuk log.

## 5. Non-goals (MVP)
- Provisioning massal / campaign.
- Firmware upgrade massal.
- Peta geografis otomatis.
- Billing, payment, CRM penuh.
- Mengubah konfigurasi optical/ONT WAN yang berisiko.
- Menjamin fitur/parameter identik untuk semua vendor.

## 6. UX / halaman
1. Login.
2. Dashboard overview.
3. ONT inventory.
4. ONT detail (overview, WiFi clients, bandwidth, WiFi settings, history).
5. Customer records / mapping.
6. Task history.
7. Audit log.
8. Settings: ACS/MikroTik integration, model capability profiles, users/roles.

## 7. API requirements (aplikasi)
Contoh endpoint internal (rancangan):
- `GET /api/dashboard`
- `GET /api/onts`
- `GET /api/onts/:id`
- `GET /api/onts/:id/clients`
- `GET /api/onts/:id/traffic`
- `GET /api/onts/:id/wifi`
- `PUT /api/onts/:id/wifi/:slot` (validasi dan submit perubahan)
- `POST /api/onts/:id/reboot`
- `GET /api/tasks/:taskId`
- `GET /api/audit`

Endpoint harus memakai auth, RBAC, validasi input, rate limits, dan audit.

## 8. Security
- Backend-only connectivity to GenieACS NBI and MikroTik API; never expose these directly to browser.
- Secrets stored in environment/secret store, not source code.
- RBAC, session security, CSRF protection (if cookie-based), TLS, secure headers.
- Protect against SSRF, command injection, and arbitrary parameter paths.
- Allowlist permitted GenieACS parameters and operations.
- Passwords and secret WiFi fields never returned from backend to frontend except write flow; redact logs.
- Confirm destructive/impactful operations; restrict reboot and WiFi write actions.
- Network ACL restrict backend access to ACS/MikroTik management endpoints.

## 9. Reliability
- Device polling/inventory refresh is asynchronous.
- UI shows data timestamp and stale indicator.
- Task operations use timeout, retries only where safe, and task correlation IDs.
- Avoid retrying reboot or password changes blindly when outcome is uncertain.
- Queue write operations and serialize conflicting changes per ONT.
- Graceful handling for ONT offline, unsupported parameter, ACS fault, timeout, and MikroTik data unavailable.

## 10. Acceptance criteria
- Inventory and dashboard counts reconcile against GenieACS query results for a defined test set.
- ONT status shows last-inform freshness and does not label stale devices as confidently online.
- Supported models show SSID slots up to four where capability exists.
- SSID/password change is read-back verified where possible and task status is visible.
- Reboot task status is visible; unavailable devices are handled without false success.
- WiFi client count and traffic values display source and update timestamp.
- Unsupported parameters/models display a clear unsupported state rather than silently failing.
- All write and reboot actions are auditable with secrets redacted.
- Role permissions are tested.

## 11. Rollout
Phase 1: Read-only inventory and dashboard, data model and customer mapping.
Phase 2: WiFi clients and traffic integration, validate source/model coverage.
Phase 3: WiFi write operations for a pilot set of ONT models.
Phase 4: Reboot, task tracking, audit hardening and production rollout.
