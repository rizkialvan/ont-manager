#!/usr/bin/env bash
# Backup database ONT Manager (format custom pg_dump, terkompresi).
# Pemakaian: ./scripts/backup.sh [direktori-tujuan]
set -euo pipefail

STACK_DIR="${STACK_DIR:-/opt/stacks/ont-manager}"
DEST="${1:-${STACK_DIR}/backups}"
STAMP="$(date +%Y%m%d-%H%M%S)"
mkdir -p "$DEST"

cd "$STACK_DIR"
# shellcheck disable=SC1091
set -a; . ./.env; set +a

FILE="$DEST/ontmanager-${STAMP}.dump"
docker compose exec -T db pg_dump -U "${POSTGRES_USER:-ont}" -d "${POSTGRES_DB:-ontmanager}" -Fc > "$FILE"
SIZE="$(du -h "$FILE" | cut -f1)"

# Retensi: simpan 14 backup terakhir
ls -1t "$DEST"/ontmanager-*.dump 2>/dev/null | tail -n +15 | xargs -r rm -f

echo "Backup selesai: $FILE ($SIZE)"
