# Deploy — produção (always-on)

Guia pra subir o Commagente num VPS **Ubuntu 22.04/24.04 LTS**. Serve pra qualquer provedor
(Hostinger, Hetzner, Contabo…). Complementa o [SETUP.md](SETUP.md) (ambiente de dev).

> **Escolha do servidor (2026-07):** parceiro optou pela **Hostinger** (data center **São Paulo**),
> plano **4 GB (KVM1)** ciente de que é apertado. Por isso este guia tem um **caminho enxuto**
> (1 Postgres) e um passo **obrigatório de swap**. Em plano maior (≥ 8 GB) o caminho é o mesmo,
> só que dá pra usar o compose cheio (`infra/docker-compose.yml`).

**Pré-requisito:** um domínio (ou subdomínio) apontando pro IP do server (registro **A**) —
é o que dá HTTPS no painel. Na Hostinger dá pra usar o hostname temporário `srvXXXX.hstgr.cloud`.

---

## 0. Criar o server
- **Hostinger** → VPS → **Ubuntu 24.04 (64-bit), SEM painel** (nada de CyberPanel/cPanel/Plesk); localização **São Paulo**. (Se houver template "Ubuntu 24.04 + Docker", pode usar.)
- **Hetzner:** [console.hetzner.com](https://console.hetzner.com/) → New Server → Ubuntu 24.04 → CX33.
- Adicione sua **chave SSH** (ou defina a senha de root).

## 1. Acesso + SWAP (crítico no 4 GB) + firewall
```bash
ssh root@SEU_IP
apt update && apt -y upgrade

# SWAP — segura picos de RAM (Evolution/Baileys é faminto). Pule só se tiver >= 8 GB.
fallocate -l 4G /swapfile && chmod 600 /swapfile
mkswap /swapfile && swapon /swapfile
echo '/swapfile none swap sw 0 0' >> /etc/fstab
sysctl vm.swappiness=10 && echo 'vm.swappiness=10' >> /etc/sysctl.conf
free -h   # confirmar 4 Gi de swap

# firewall: so 22/80/443
ufw allow 22 && ufw allow 80 && ufw allow 443 && ufw --force enable
```

## 2. Docker + Node + Caddy + pm2
```bash
curl -fsSL https://get.docker.com | sh          # pule se o template ja traz Docker
curl -fsSL https://deb.nodesource.com/setup_22.x | bash - && apt -y install nodejs
apt -y install caddy
npm i -g pm2
```

## 3. Código + segredos
```bash
# repositório público: clone sem token (token na URL fica gravado no .git/config e no histórico do shell).
# A pasta continua "zapagente" porque o Caddyfile, o cron do backup e o pm2 apontam para ela.
git clone https://github.com/pethrus07/commagente.git ~/zapagente
cd ~/zapagente/apps/api && cp .env.example .env && chmod 600 .env && nano .env
```
No `.env` de produção troque **todos** os segredos:
- `DATABASE_URL="postgresql://zapagente:<senha>@localhost:5432/zapagente?schema=public"` (a `<senha>` = `POSTGRES_PASSWORD` do passo 4).
- `JWT_SECRET` — `openssl rand -hex 32`.
- `EVOLUTION_API_KEY` — forte (bate com o compose).
- `OPENAI_API_KEY` — a chave do parceiro. `IA_PROVIDER=openai`, `EMBEDDINGS_PROVIDER=openai`.
- `WEBHOOK_SECRET` — `openssl rand -hex 16`.
- `WEBHOOK_URL="http://host.docker.internal:3000/webhook/<WEBHOOK_SECRET>"` (o mesmo segredo).
- `CORS_ORIGIN="https://seu-dominio"`.
- `NODE_ENV=production` (recusa segredo fraco no boot) e `TRUST_PROXY=loopback` (o limite de tentativas de login enxerga o IP real atrás do Caddy).
- As demais variáveis são opcionais; a lista completa, com o padrão de cada uma, está em `apps/api/.env.example`.

## 4. Infra (caminho ENXUTO — 4 GB) + banco + RAG
```bash
cd ~/zapagente
# senha do Postgres do app (defina uma forte); o mesmo valor vai no DATABASE_URL
export POSTGRES_PASSWORD='troque-forte'
docker compose -f infra/docker-compose.demo.yml up -d   # 1 Postgres (app + evolution) + evolution + redis

cd apps/api && npm ci
npx prisma migrate deploy && npx prisma generate
npx tsx scripts/backfill-rag.mts    # indexa o conhecimento p/ o RAG
```
> Em VPS **>= 8 GB**, use `infra/docker-compose.yml` (Postgres separado da Evolution) no lugar do `.demo.yml`.

## 5. Build — de preferência LOCAL (não no server de 1 vCPU)
O build (`tsc`/`vite`) é pesado pra 1 núcleo. **Recomendado:** buíde no seu PC e suba o `dist`.
- **API:** no server, `npm run build` funciona (só é lento) — com swap ativo, ok. Ou buíde local e `scp` o `apps/api/dist`.
- **Painel:** `cd apps/painel && npm ci && npm run build` → serve `apps/painel/dist` (ou buíde local e `scp`).

## 6. Subir a API (reinicia sozinha, sobe no boot)
```bash
cd ~/zapagente/apps/api
npm run build                                              # tsc → dist/
pm2 start dist/server.js --name commagente-api              # Node puro, sem tsx em produção
pm2 startup && pm2 save
```
A API já inicia o **worker anti-bloqueio** + o **agendador** de missões programadas.

## 7. Painel + HTTPS (Caddy)
Antes: o registro **A** do domínio já aponta para o IP do servidor e as portas 80 e 443 estão
abertas no ufw (passo 1). Sem isso o Let's Encrypt não emite o certificado.
```bash
cp ~/zapagente/infra/Caddyfile /etc/caddy/Caddyfile
nano /etc/caddy/Caddyfile     # troque painel.seudominio.com pelo seu domínio/hostname (e o root, se a pasta for outra)
caddy validate --config /etc/caddy/Caddyfile
systemctl reload caddy        # HTTPS automático (Let's Encrypt)
```
Conferir de fora do servidor:
```bash
curl -sI http://SEU_DOMINIO | head -3          # 308 para https
curl -sI https://SEU_DOMINIO | grep -i strict  # Strict-Transport-Security presente
curl -s https://SEU_DOMINIO/api/health         # {"ok":true,...,"versao":"..."}
curl -s https://SEU_DOMINIO/api/ready          # 200 com db "up"; 503 se banco ou worker parou
```
`/api/health` diz só que a API está de pé; `/api/ready` confere o banco (prazo de 3 s) e se a
fila, o agendador e o vigia de turnos estão batendo. Um monitor externo gratuito (UptimeRobot ou
similar) apontado para `/api/ready` avisa quando o atendimento para.

## 8. Conectar o WhatsApp
Abra `https://SEU_DOMINIO` → login super-admin → **troque a senha** → **Números** → cadastra o chip → **QR** → escaneia. Manda uma mensagem de teste e vê a IA responder.

---

## P0 de segurança / operação (não pular)
- **Postgres/Evolution só em `127.0.0.1`** (já no compose). Confirme: `ss -tlnp | grep -E '8080|5432'` → deve mostrar `127.0.0.1`.
- **Webhook com segredo:** `WEBHOOK_URL` tem que ter o `/<WEBHOOK_SECRET>` no fim.
- **⚠️ ufw x webhook de entrada (CRÍTICO — descoberto 2026-07-28):** o Evolution (container) entrega o inbound na API do **host** via `host.docker.internal:3000`. Com **ufw ativo (default-deny)** esse tráfego container→host:3000 é **DROPADO silenciosamente** → **as mensagens recebidas não aparecem no painel** (sem erro visível). **Fix permanente:** liberar a rede interna do Docker pra porta da API:
  ```bash
  ufw allow from 172.16.0.0/12 to any port 3000 proto tcp   # só bridges internas do Docker; nada público
  ```
  Diagnóstico rápido (o container não tem curl — use node): `docker exec zapagente-evolution node -e "fetch('http://host.docker.internal:3000/health').then(r=>r.text()).then(console.log).catch(e=>console.log('FAIL',e.message))"` — tem que responder `{"ok":true,...}`.
- **"aguardando esta mensagem" (Baileys/não-oficial):** se o WhatsApp do remetente/destinatário mostra *"aguardando esta mensagem"*, a sessão **Baileys não conseguiu DECIFRAR** (E2E/Signal) e o Evolution **não emite `messages.upsert`** → o inbound **nunca chega na API** (não é bug nosso; agrava com sessão nova/reconexão). Mitiga reconectando a sessão; **fix definitivo = degrau 1 da escada (WhatsApp Cloud API oficial)** — ver [escada-api-oficial.md](escada-api-oficial.md).
- **Backup do Postgres:** `infra/scripts/backup.sh` grava um `pg_dump` por dia em `/root/backups`
  (pasta só do root, 14 dias de histórico; backup pela metade nunca fica com nome de backup bom).
  ```bash
  mkdir -p /root/backups
  (crontab -l 2>/dev/null; echo "0 3 * * * /root/zapagente/infra/scripts/backup.sh >> /root/backups/backup.log 2>&1") | crontab -
  /root/zapagente/infra/scripts/backup.sh   # roda uma vez agora para conferir
  ```
  O arquivo tem dados de clientes (LGPD): cópia para fora do servidor vai criptografada.
- **Restaurar** (testado em 03/12/2026 com Postgres 16: contagens de contas, contatos, mensagens,
  missões e usuários iguais à origem, e a API subiu e aceitou login no banco restaurado):
  ```bash
  # 1) restaura num banco NOVO, sem tocar no que está em uso, e mostra as contagens
  /root/zapagente/infra/scripts/restaurar.sh /root/backups/zapagente-AAAA-MM-DD-HHMM.dump
  # 2) se estiver certo e for para trocar o banco em uso:
  pm2 stop commagente-api
  SUBSTITUIR=1 /root/zapagente/infra/scripts/restaurar.sh /root/backups/zapagente-AAAA-MM-DD-HHMM.dump zapagente
  pm2 start commagente-api && curl -s localhost:3000/ready
  ```
  O backup cobre o banco do app. A sessão do WhatsApp (Evolution) não entra: depois de um
  desastre, reconecte pelo QR Code.
- **Teto de gasto na OpenAI** (a key é única do parceiro) — limite + alerta na conta.
- **Segredos:** nenhum default (JWT / Postgres / Evolution / webhook).

## No 4 GB — o que monitorar
- `free -h` e `docker stats` nas primeiras horas. Se a RAM+swap encostar no teto, o sintoma é lentidão ou um container reiniciando (`docker ps` mostra `Restarting`).
- 1 chip só. Não rode builds pesados com o sistema no ar.

## Atualizar depois
```bash
cd ~/zapagente && git pull
cd apps/api && npm ci && npx prisma migrate deploy && npm run build && pm2 restart commagente-api
cd ../painel && npm ci && npm run build   # Caddy já serve o dist novo
```
