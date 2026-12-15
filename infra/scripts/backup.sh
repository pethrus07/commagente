#!/usr/bin/env bash
# Backup do banco do Commagente (Postgres no Docker), um arquivo por dia, com rotação.
#
# Uso no servidor:   infra/scripts/backup.sh
# Agendar às 3h:     (crontab -l 2>/dev/null; echo "0 3 * * * /root/commagente/infra/scripts/backup.sh >> /root/backups/backup.log 2>&1") | crontab -
#
# Variáveis (todas opcionais):
#   CONTAINER  container do Postgres         (padrão: zapagente-db)
#   PGUSUARIO  usuário do banco              (padrão: zapagente)
#   BANCO      banco do app                  (padrão: zapagente)
#   DESTINO    pasta dos backups             (padrão: /root/backups)
#   DIAS       quantos dias de backup manter (padrão: 14)
#
# Formato: pg_dump "custom" (-Fc), comprimido, restaurável com infra/scripts/restaurar.sh.
# O arquivo tem dados de clientes (LGPD): a pasta fica só para o root, e cópia fora do
# servidor deve ir criptografada.
set -euo pipefail

CONTAINER="${CONTAINER:-zapagente-db}"
PGUSUARIO="${PGUSUARIO:-zapagente}"
BANCO="${BANCO:-zapagente}"
DESTINO="${DESTINO:-/root/backups}"
DIAS="${DIAS:-14}"

mkdir -p "$DESTINO"
chmod 700 "$DESTINO" 2>/dev/null || true
arquivo="$DESTINO/${BANCO}-$(date +%F-%H%M).dump"
parcial="$arquivo.parcial"

# grava num arquivo provisório e só renomeia se o pg_dump terminou bem:
# backup pela metade nunca fica com cara de backup bom
docker exec "$CONTAINER" pg_dump -U "$PGUSUARIO" -Fc "$BANCO" > "$parcial"
if [ ! -s "$parcial" ]; then
  echo "$(date '+%F %T') ERRO: backup vazio de $BANCO" >&2
  rm -f "$parcial"
  exit 1
fi
mv "$parcial" "$arquivo"
chmod 600 "$arquivo" 2>/dev/null || true
echo "$(date '+%F %T') ok: $arquivo ($(du -h "$arquivo" | cut -f1))"

# rotação: apaga os backups mais velhos que DIAS dias
find "$DESTINO" -maxdepth 1 -name "${BANCO}-*.dump" -mtime +"$DIAS" -print -delete
