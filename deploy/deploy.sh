#!/usr/bin/env bash
# Installs or updates Misty's containers with plain Docker (no Compose needed).
# The app listens on 127.0.0.1:${MISTY_PORT:-8080}; Apache terminates HTTPS for 35.203.11.80 and forwards to it.
# Run from the unpacked bundle:  sudo ./deploy.sh
set -euo pipefail
cd "$(dirname "$0")"
command -v docker >/dev/null || { echo "Install Docker first: apt-get install docker.io"; exit 1; }

if [ ! -f .env ]; then
  echo "== First run: making secrets"
  rnd() { head -c 64 /dev/urandom | base64 | tr -dc 'A-Za-z0-9' | head -c "$1"; }
  cat > .env <<ENV
MISTY_PORT=8080
DB_PASSWORD=$(rnd 32)
SECRET=$(rnd 48)
ADMIN_CODE=ADMN
ADMIN_PIN=$(shuf -i 100000-999999 -n 1)
ADMIN_NAME=Administrator
LIFT_USER=liftaccess-$(rnd 4 | tr 'A-Z' 'a-z')
LIFT_PASSWORD=$(rnd 24)
ENV
  chmod 600 .env
fi
set -a; . ./.env; set +a

docker network inspect misty >/dev/null 2>&1 || docker network create misty >/dev/null
docker volume create misty-db >/dev/null; docker volume create misty-audio >/dev/null

if [ -z "$(docker ps -q -f name=^misty-db$)" ]; then
  echo "== Starting Postgres"
  docker rm -f misty-db >/dev/null 2>&1 || true
  docker run -d --name misty-db --network misty --restart unless-stopped \
    -e POSTGRES_USER=misty -e POSTGRES_DB=misty -e POSTGRES_PASSWORD="$DB_PASSWORD" \
    -v misty-db:/var/lib/postgresql/data postgres:16-alpine >/dev/null
fi
for i in $(seq 1 30); do docker exec misty-db pg_isready -U misty >/dev/null 2>&1 && break; sleep 2; done

echo "== Building the app image (first time takes a few minutes)"
docker build -q -t misty-app . >/dev/null
docker rm -f misty-app >/dev/null 2>&1 || true
docker run -d --name misty-app --network misty --restart unless-stopped -p "127.0.0.1:$MISTY_PORT:8080" \
  -e DATABASE_URL="postgres://misty:$DB_PASSWORD@misty-db:5432/misty" -e SECRET="$SECRET" \
  -e ADMIN_CODE="$ADMIN_CODE" -e ADMIN_PIN="$ADMIN_PIN" -e ADMIN_NAME="$ADMIN_NAME" \
  -e LIFT_USER="$LIFT_USER" -e LIFT_PASSWORD="$LIFT_PASSWORD" \
  -e MISTY_NAMES="${MISTY_NAMES:-preuat}" \
  -v misty-audio:/data/audio misty-app >/dev/null

echo "== Waiting for the API on 127.0.0.1:$MISTY_PORT"
for i in $(seq 1 60); do curl -fsS "http://127.0.0.1:$MISTY_PORT/api/health" >/dev/null 2>&1 && OK=1 && break; sleep 2; done
docker ps --filter name=misty --format '{{.Names}}  {{.Status}}'
[ "${OK:-}" = 1 ] || { echo "The API did not answer. Logs:"; docker logs --tail 40 misty-app; exit 1; }
echo "MISTY-UP on 127.0.0.1:$MISTY_PORT"
