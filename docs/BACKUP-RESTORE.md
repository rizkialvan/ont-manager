# Backup & Restore

## Apa yang perlu dibackup

| Data | Lokasi | Kriteria |
|---|---|---|
| Database aplikasi (pelanggan, mapping, audit, task, user) | volume `ont-manager-db` | **wajib** |
| File `.env` (kredensial) | `/opt/stacks/ont-manager/.env` | wajib, simpan terpisah & terenkripsi |
| Compose + image | repo & registry lokal | bisa dibangun ulang |

Data perangkat (inventory, WiFi state, client) **dapat dibangun ulang** dari GenieACS — tetapi audit log
dan mapping pelanggan tidak, sehingga database tetap wajib dibackup.

## Backup manual

```bash
cd /opt/stacks/ont-manager
./scripts/backup.sh                 # → ./backups/ontmanager-YYYYmmdd-HHMMSS.dump
./scripts/backup.sh /mnt/nas/ont    # tujuan lain
```

Format `pg_dump -Fc` (terkompresi, bisa di-restore selektif). Skrip menyimpan 14 file terakhir.

## Backup terjadwal (cron host)

```cron
15 2 * * * cd /opt/stacks/ont-manager && ./scripts/backup.sh >> /var/log/ont-backup.log 2>&1
```

## Restore

```bash
cd /opt/stacks/ont-manager
docker compose stop web worker
./scripts/restore.sh backups/ontmanager-20261123-021500.dump   # ketik "restore" untuk konfirmasi
docker compose start web worker
curl -s http://127.0.0.1:3005/readyz
```

`pg_restore --clean --if-exists` mengganti objek yang ada. Skema versi lama otomatis dimigrasikan
saat `web` start (DDL idempotent).

## Recovery total (host hilang)

1. Siapkan Docker + Compose di host baru.
2. Salin repo dan `.env` (atau buat `.env` baru dengan password DB **sama** seperti saat backup —
   jika berbeda, restore tetap bisa asal `POSTGRES_PASSWORD` disesuaikan sebelum start DB).
3. `docker compose up -d db` lalu tunggu sehat.
4. `./scripts/restore.sh <dump>`.
5. `docker compose up -d` (web + worker).
6. Arahkan ulang proxy NPM ke host/port baru.

## Uji restore berkala

Disarankan tiap kuartal: restore dump terbaru ke stack sementara dengan nama project berbeda
(`docker compose -p ont-test up -d db`) dan pastikan `readyz` OK serta login berhasil.
