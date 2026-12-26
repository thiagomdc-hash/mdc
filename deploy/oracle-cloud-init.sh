#!/bin/bash
# =============================================================================
# Ponto — instalação automática numa VM Oracle Cloud (Ubuntu 22.04/24.04,
# ARM64 A1.Flex ou AMD64 E2.1.Micro).
#
# Uso: ao criar a instância, em "Mostrar opções avançadas → Gerenciamento →
# Script cloud-init", cole este arquivo inteiro (depois de ajustar o bloco abaixo).
# Também pode ser rodado manualmente numa VM já criada:  sudo bash oracle-cloud-init.sh
#
# Acompanhe o progresso na VM com:  sudo tail -f /var/log/ponto-install.log
# =============================================================================

# ---------------------------- AJUSTE AQUI ------------------------------------
DOMAIN=""                   # vazio = usa <ip>.sslip.io automaticamente (HTTPS grátis)
GOOGLE_CLIENT_ID=""         # sem o login com Google ninguém entra (README, seção 3.4)
GOOGLE_CLIENT_SECRET=""
ADMIN_EMAILS=""             # ex.: voce@gmail.com
REPO_URL="https://github.com/thiagomdc-hash/mdc.git"
REPO_BRANCH="claude/ecstatic-ramanujan-m7cj3n"
# -----------------------------------------------------------------------------

set -euo pipefail
exec > >(tee -a /var/log/ponto-install.log) 2>&1
echo "==> Ponto: início da instalação $(date -Is)"

if ! grep -qi ubuntu /etc/os-release; then
  echo "ERRO: este script foi feito para imagens Canonical Ubuntu." >&2
  exit 1
fi

APP_USER="$(id -un 1000 2>/dev/null || echo ubuntu)"
APP_DIR="/home/${APP_USER}/ponto"
export DEBIAN_FRONTEND=noninteractive

# --- 1. Swap (a E2.1.Micro tem só 1 GB de RAM; ajuda no build da imagem) ------
if ! grep -q /swapfile <<<"$(swapon --show)"; then
  echo "==> Criando swap de 2 GB"
  fallocate -l 2G /swapfile && chmod 600 /swapfile && mkswap /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

# --- 2. Docker ----------------------------------------------------------------
if ! command -v docker >/dev/null; then
  echo "==> Instalando Docker"
  apt-get update -y
  apt-get install -y ca-certificates curl git
  curl -fsSL https://get.docker.com | sh
fi
usermod -aG docker "$APP_USER" || true
systemctl enable --now docker

# --- 3. Firewall da VM (as imagens Ubuntu da Oracle bloqueiam tudo via iptables)
echo "==> Liberando portas 80 e 443 no iptables"
allow() {  # insere ANTES da regra REJECT padrão da Oracle (ou no fim, se não houver)
  iptables -C INPUT -p "$1" --dport "$2" -m state --state NEW -j ACCEPT 2>/dev/null && return 0
  local pos
  pos="$(iptables -L INPUT --line-numbers -n | awk '$2 == "REJECT" {print $1; exit}')"
  if [ -n "$pos" ]; then
    iptables -I INPUT "$pos" -p "$1" --dport "$2" -m state --state NEW -j ACCEPT
  else
    iptables -A INPUT -p "$1" --dport "$2" -m state --state NEW -j ACCEPT
  fi
}
allow tcp 80; allow tcp 443; allow udp 443
if command -v netfilter-persistent >/dev/null; then
  netfilter-persistent save
else
  apt-get install -y iptables-persistent && netfilter-persistent save
fi

# --- 4. Código ------------------------------------------------------------------
if [ -d "$APP_DIR/.git" ]; then
  echo "==> Atualizando código"
  git -C "$APP_DIR" fetch origin "$REPO_BRANCH" && git -C "$APP_DIR" checkout -B "$REPO_BRANCH" FETCH_HEAD
else
  echo "==> Clonando $REPO_URL ($REPO_BRANCH)"
  git clone --branch "$REPO_BRANCH" --depth 1 "$REPO_URL" "$APP_DIR"
fi

# --- 5. Domínio -------------------------------------------------------------------
if [ -z "$DOMAIN" ]; then
  PUBLIC_IP="$(curl -fsS --max-time 10 https://api.ipify.org || curl -fsS --max-time 10 https://ifconfig.me)"
  DOMAIN="${PUBLIC_IP//./-}.sslip.io"
fi
echo "==> Domínio: $DOMAIN"

# --- 6. .env (gerado só na primeira vez; segredos aleatórios) -----------------
ENV_FILE="$APP_DIR/.env"
if [ ! -f "$ENV_FILE" ]; then
  echo "==> Gerando .env"
  cat > "$ENV_FILE" <<EOF
API_TOKEN=$(openssl rand -hex 24)
STATUS_TOKEN=$(openssl rand -hex 16)
SECRET_KEY=$(openssl rand -hex 32)
COOKIE_SECURE=true
SESSION_DAYS=90
TZ=America/Sao_Paulo
DOMAIN=${DOMAIN}
PUBLIC_URL=https://${DOMAIN}
GOOGLE_CLIENT_ID=${GOOGLE_CLIENT_ID}
GOOGLE_CLIENT_SECRET=${GOOGLE_CLIENT_SECRET}
ADMIN_EMAILS=${ADMIN_EMAILS}
WEBHOOK_URL=
WEBHOOK_FORMAT=ntfy
ALERT_CHECK_SECONDS=60
EOF
  chmod 600 "$ENV_FILE"
fi
chown -R "$APP_USER:$APP_USER" "$APP_DIR"

# --- 7. Subir -------------------------------------------------------------------------
echo "==> Construindo e subindo os containers (pode levar alguns minutos)"
cd "$APP_DIR"
docker compose --profile https up -d --build

# --- 8. Backup diário às 23h (mantém 30 dias) ----------------------------------
mkdir -p "/home/${APP_USER}/backups"
chown "$APP_USER:$APP_USER" "/home/${APP_USER}/backups"
cat > /etc/cron.d/ponto-backup <<EOF
0 23 * * * ${APP_USER} docker exec ponto python -c "import sqlite3; s=sqlite3.connect('/data/ponto.db'); d=sqlite3.connect('/tmp/b.db'); s.backup(d); d.close()" && docker cp ponto:/tmp/b.db /home/${APP_USER}/backups/ponto-\$(date +\%F).db && find /home/${APP_USER}/backups -name 'ponto-*.db' -mtime +30 -delete
EOF

echo "==> Pronto! Acesse: https://${DOMAIN}"
if [ -z "$GOOGLE_CLIENT_ID" ] || [ -z "$GOOGLE_CLIENT_SECRET" ] || [ -z "$ADMIN_EMAILS" ]; then
  echo "    FALTA o login com Google: preencha GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET e ADMIN_EMAILS em ${ENV_FILE}"
  echo "    (URI de redirecionamento: https://${DOMAIN}/api/auth/google/callback) e rode: cd ${APP_DIR} && docker compose --profile https up -d"
fi
echo "    Segredos (API_TOKEN para widgets etc.): sudo cat ${ENV_FILE}"
echo "==> Fim da instalação $(date -Is)"
