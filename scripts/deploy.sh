#!/usr/bin/env sh
# Updates the test server (T20). Run on the server in the repository folder:
#   ./scripts/deploy.sh               the current main
#   ./scripts/deploy.sh previous      back to the version deployed before the current one
#   ./scripts/deploy.sh <commit>      any commit of main whose images CI has built
# Audit items 25 and 47: the server builds nothing. CI publishes the images of every commit of
# main (ghcr.io, .github/workflows/ci.yml); this script waits for them, downloads them and
# restarts the services; Caddy holds the requests while the backend restarts. The versions put on
# the server are listed in .deploy-history. Migrations run when the backend starts; going back
# does not undo them, so a version older than a migration that removed something may not start:
# before a version with migrations the database is copied (audit item 24, below).
# Needs .env.prod (template: deploy/env.prod.example).
set -eu
cd "$(dirname "$0")/.."

[ -f .env.prod ] || { echo ".env.prod is missing: copy deploy/env.prod.example and fill it in"; exit 1; }

# The scripts and settings of the server always come from the current main.
git fetch -q origin main
git checkout -q main
git merge -q --ff-only origin/main

case "${1:-}" in
  "") version="$(git rev-parse HEAD)" ;;
  previous)
    version="$(tail -n 2 .deploy-history 2>/dev/null | head -n 1)"
    [ -n "$version" ] && [ "$(wc -l < .deploy-history)" -ge 2 ] \
      || { echo "No earlier version in .deploy-history"; exit 1; }
    ;;
  *) version="$(git rev-parse --verify "$1^{commit}")" ;;
esac

# Audit item 38: the password of the application database role, made once and never printed.
if ! grep -q '^C4R_DB_APP_PASSWORD=.' .env.prod; then
  sed -i '/^C4R_DB_APP_PASSWORD=/d' .env.prod
  echo "C4R_DB_APP_PASSWORD=$(openssl rand -hex 24)" >> .env.prod
fi

C4R_VERSION="$version"
# The interface image is tagged by the content of frontend/ (CI): Caddy restarts only when it changed.
C4R_WEB_VERSION="tree-$(git rev-parse "$version:frontend")"
# The version of the code in the reports of errors (audit item 21).
C4R_RELEASE="$(echo "$version" | cut -c1-7)"
export C4R_VERSION C4R_WEB_VERSION C4R_RELEASE
compose="docker compose -f docker-compose.prod.yml --env-file .env.prod"

# CI needs a few minutes after a push to publish the images.
tries=0
until $compose pull -q backend web; do
  tries=$((tries + 1))
  [ "$tries" -lt 40 ] || { echo "No images of $C4R_RELEASE after 20 minutes: is CI green?"; exit 1; }
  echo "Waiting for the images of $C4R_RELEASE from CI..."
  sleep 30
done

# Audit item 38: Caddy runs as caddy (uid 1000); volumes made while it ran as root are handed over.
# DAC_OVERRIDE: the folders already handed over are closed to everyone but caddy.
$compose run --rm --no-deps -T --user root --cap-add CHOWN --cap-add DAC_OVERRIDE \
  --entrypoint chown web -R 1000:1000 /data /config
$compose up -d --no-build --wait db

# Audit item 24: a version that brings migrations gets a copy of the database and files first,
# taken when the background loops have stopped; the backend keeps serving until it restarts, so
# what is entered in those seconds is not in the copy. A failed start then names the way back.
running="$(tail -n 1 .deploy-history 2>/dev/null || true)"
copy=""
if [ -n "$running" ] && [ "$running" != "$version" ] \
  && ! $compose run --rm --no-deps -T backend python manage.py migrate --check --noinput \
    > /dev/null 2>&1 < /dev/null; then
  echo "$C4R_RELEASE brings migrations: copying the database first"
  $compose stop rates deposits schedule recognition
  label="before-$C4R_RELEASE"
  C4R_BACKUP_LABEL="$label" ./scripts/backup.sh || {
    $compose start rates deposits schedule
    $compose start recognition || true
    echo "No copy, so $C4R_RELEASE is not deployed; the current version keeps running"
    exit 1
  }
  copy="$(ls -d "${C4R_BACKUP_DIR:-/var/backups/c4rsys}"/20*-"$label" | tail -n 1)"
  # Audit item 46: the migrations first run on this copy; if they fail there, the working
  # database is never touched and the current version keeps running.
  ./scripts/migration-rehearsal.sh "$copy" || {
    $compose start rates deposits schedule
    $compose start recognition || true
    echo "The migrations of $C4R_RELEASE failed on a copy of the data, so it is not deployed;"
    echo "the current version keeps running and the database is unchanged"
    exit 1
  }
fi
way_back() {
  status=$?
  [ "$status" -eq 0 ] || [ -z "$copy" ] || cat <<EOF
$C4R_RELEASE did not start. The previous version and the database as it was before the deploy:
  ./scripts/deploy.sh $running
  C4R_RESTORE_VERSION=$running ./scripts/restore.sh $copy
The first is enough when the old version starts on the migrated database (deploy/RECOVERY.md, case 1).
EOF
}
trap way_back EXIT

# Two steps: compose recreates the services that depend on a recreated one, so in one step a new
# backend would restart Caddy too. Caddy is recreated only when its own image changed (item 47).
$compose up -d --no-build --wait --no-deps db-role backend rates deposits schedule
# Apart: a version older than the queue of documents has no such worker (ТЗ § 25.9.4).
$compose up -d --no-build --wait --no-deps recognition \
  || echo "The worker of documents did not start: see docker compose logs recognition"
$compose up -d --no-build --wait --no-deps web
$compose ps
echo "$version" >> .deploy-history
# Images of versions no longer listed among the last ten are removed (audit item 48: disk).
keep="$(tail -n 10 .deploy-history | cut -c1-40 | sort -u)"
keep="$keep
$(echo "$keep" | while read -r v; do echo "tree-$(git rev-parse "$v:frontend" 2>/dev/null)"; done)"
docker images --format '{{.Repository}}:{{.Tag}}' \
  | grep -E '/c4rsys-(backend|web):(tree-)?[0-9a-f]{40}$' \
  | while read -r image; do
      echo "$keep" | grep -qx "${image##*:}" || docker rmi "$image" >/dev/null 2>&1 || true
    done
echo "Deployed $C4R_RELEASE"
