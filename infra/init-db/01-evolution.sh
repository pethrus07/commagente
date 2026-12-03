#!/bin/sh
# Cria o banco da Evolution DENTRO do mesmo Postgres do app (setup enxuto para VPS pequena).
# Roda só na 1ª inicialização do Postgres (pasta de dados vazia), via /docker-entrypoint-initdb.d.
# A senha vem da variável EVOLUTION_DB_PASSWORD (infra/.env): nada de senha fixa no repositório.
set -e

if [ -z "${EVOLUTION_DB_PASSWORD:-}" ]; then
  echo "EVOLUTION_DB_PASSWORD não definida: recusei criar o usuário da Evolution sem senha." >&2
  exit 1
fi

# `:'senha'` deixa o psql escapar o valor: a senha pode ter aspas e outros símbolos.
psql -v ON_ERROR_STOP=1 -v senha="$EVOLUTION_DB_PASSWORD" --username "$POSTGRES_USER" --dbname "$POSTGRES_DB" <<'SQL'
CREATE USER evolution WITH PASSWORD :'senha';
CREATE DATABASE evolution OWNER evolution;
\connect evolution
GRANT ALL ON SCHEMA public TO evolution;
SQL
