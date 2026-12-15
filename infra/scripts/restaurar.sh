#!/usr/bin/env bash
# Restaura um backup feito por infra/scripts/backup.sh.
#
# Uso:  infra/scripts/restaurar.sh <arquivo.dump> [banco-destino]
#
# Por padrão restaura num banco NOVO (zapagente_restauro) e não mexe no banco em uso: dá para
# conferir os dados antes. Para trocar o banco em uso, pare a API (pm2 stop commagente-api),
# rode com o destino "zapagente" e SUBSTITUIR=1, e suba a API de novo.
#
# Variáveis: CONTAINER (zapagente-db), PGUSUARIO (zapagente), SUBSTITUIR (0)
set -euo pipefail

arquivo="${1:?informe o arquivo .dump}"
destino="${2:-zapagente_restauro}"
CONTAINER="${CONTAINER:-zapagente-db}"
PGUSUARIO="${PGUSUARIO:-zapagente}"
SUBSTITUIR="${SUBSTITUIR:-0}"

[ -s "$arquivo" ] || { echo "arquivo não encontrado ou vazio: $arquivo" >&2; exit 1; }
case "$destino" in *[!a-zA-Z0-9_]*) echo "nome de banco inválido: $destino" >&2; exit 1 ;; esac

psql() { docker exec -i "$CONTAINER" psql -U "$PGUSUARIO" -d postgres -v ON_ERROR_STOP=1 -qtAc "$1"; }

existe="$(psql "SELECT 1 FROM pg_database WHERE datname = '$destino'")"
if [ "$existe" = "1" ]; then
  if [ "$SUBSTITUIR" != "1" ]; then
    echo "o banco $destino já existe. Use outro nome, ou SUBSTITUIR=1 para apagar e restaurar por cima." >&2
    exit 1
  fi
  psql "SELECT pg_terminate_backend(pid) FROM pg_stat_activity WHERE datname = '$destino' AND pid <> pg_backend_pid()" > /dev/null
  psql "DROP DATABASE \"$destino\""
fi
psql "CREATE DATABASE \"$destino\""
docker exec -i "$CONTAINER" pg_restore -U "$PGUSUARIO" -d "$destino" --no-owner --exit-on-error < "$arquivo"
echo "restaurado em $destino. Confira: contas, contatos e mensagens:"
docker exec -i "$CONTAINER" psql -U "$PGUSUARIO" -d "$destino" -qtAc \
  "SELECT 'contas=' || (SELECT count(*) FROM tenants) || ' contatos=' || (SELECT count(*) FROM contatos) || ' mensagens=' || (SELECT count(*) FROM mensagens)"
