#!/usr/bin/env bash
# FileLab topic 48 — explicit install/update script. RUN AS ROOT ON THE UBUNTU VM.
# Idempotent: safe to re-run for updates (stops services, syncs code, restarts).
# Never use kit/demo/install-demo.sh for this project.
#
#   sudo bash deploy/install.sh
#
# Layout enforced here:
#   /opt/filelab        root-owned code, NOT writable by the service user
#   /var/www/filelab    static UI served by nginx
#   /var/lib/filelab    SQLite, inputs, results (owned by filelab)
#   /etc/filelab.env    production environment (root-only)
set -euo pipefail

APP_DIR=/opt/filelab
WWW_DIR=/var/www/filelab
DATA_DIR=/var/lib/filelab
ENV_FILE=/etc/filelab.env
SRC_DIR="$(cd "$(dirname "$0")/.." && pwd)"   # release tree containing this script
NODE_BIN=/usr/local/bin/node

log() { printf '\n== %s\n' "$*"; }
die() { printf 'ERROR: %s\n' "$*" >&2; exit 1; }

[ "$(id -u)" = 0 ] || die "must run as root on the VM"
[ -x "$NODE_BIN" ] || die "$NODE_BIN not found; install Node.js 24 LTS first"
command -v nginx >/dev/null || die "nginx not installed"
for f in server.mjs worker.mjs VERSION package.json package-lock.json src/anonymize48.mjs public/index.html; do
  [ -f "$SRC_DIR/$f" ] || die "release tree incomplete: missing $f"
done

log "Node version on VM"
"$NODE_BIN" --version

log "Service user"
if ! id filelab >/dev/null 2>&1; then
  useradd --system --home-dir "$DATA_DIR" --shell /usr/sbin/nologin filelab
fi
id filelab

log "Directories and ownership"
install -d -o root -g root -m 0755 "$APP_DIR" "$WWW_DIR"
install -d -o filelab -g filelab -m 0750 "$DATA_DIR"
install -d -o filelab -g filelab -m 0750 "$DATA_DIR/jobs" "$DATA_DIR/tmp"

log "Stop services for a clean update (no-op on first install)"
systemctl stop filelab-worker.service 2>/dev/null || true
systemctl stop filelab-api.service 2>/dev/null || true

log "Code -> $APP_DIR (root-owned, read-only for filelab)"
install -d -o root -g root -m 0755 "$APP_DIR/src"
install -o root -g root -m 0644 "$SRC_DIR/server.mjs" "$SRC_DIR/worker.mjs" "$SRC_DIR/VERSION" \
  "$SRC_DIR/package.json" "$SRC_DIR/package-lock.json" "$APP_DIR/"
install -o root -g root -m 0644 "$SRC_DIR"/src/*.mjs "$APP_DIR/src/"
(cd "$APP_DIR" && npm ci --omit=dev --no-audit --no-fund)
# root:root ownership + 0755/0644 modes already deny write access to filelab.
chown -R root:root "$APP_DIR"

log "Static UI -> $WWW_DIR"
install -d -o root -g root -m 0755 "$WWW_DIR"
install -o root -g root -m 0644 "$SRC_DIR"/public/* "$WWW_DIR/"

log "Environment file"
if [ ! -f "$ENV_FILE" ]; then
  install -o root -g root -m 0600 "$SRC_DIR/deploy/filelab.env.example" "$ENV_FILE"
else
  echo "keeping existing $ENV_FILE"
fi

log "systemd units"
install -o root -g root -m 0644 "$SRC_DIR/deploy/filelab-api.service" "$SRC_DIR/deploy/filelab-worker.service" /etc/systemd/system/
systemctl daemon-reload
systemctl enable filelab-api.service filelab-worker.service

log "nginx site"
install -o root -g root -m 0644 "$SRC_DIR/deploy/filelab.nginx" /etc/nginx/sites-available/filelab
ln -sf /etc/nginx/sites-available/filelab /etc/nginx/sites-enabled/filelab
rm -f /etc/nginx/sites-enabled/default
nginx -t
systemctl reload nginx

log "Start services"
systemctl restart filelab-api.service
systemctl restart filelab-worker.service
sleep 2
# Hard gate: every required service must be active, otherwise the install fails.
# The informational status output below never replaces this check.
for svc in filelab-api.service filelab-worker.service nginx.service; do
  if ! systemctl is-active --quiet "$svc"; then
    systemctl --no-pager --lines=20 status "$svc" || true
    die "$svc is not active after start"
  fi
done
systemctl --no-pager --lines=0 status filelab-api.service filelab-worker.service || true

log "Verification"
test -r "$APP_DIR/VERSION"
API_VERSION="$(curl --max-time 5 --fail --silent http://127.0.0.1:3000/api/health)"
echo "$API_VERSION"
FILE_VERSION="$(cat "$APP_DIR/VERSION")"
echo "$API_VERSION" | grep -q "\"version\":\"$FILE_VERSION\"" || die "VERSION file and /api/health disagree"
curl --max-time 5 --fail --silent http://127.0.0.1/api/health >/dev/null || die "nginx proxy to API failed"
curl --max-time 5 --fail --silent http://127.0.0.1/ | grep -q FileLab || die "nginx static page failed"
# The service user must NOT be able to write the code directory.
if su -s /bin/sh filelab -c "test -w $APP_DIR"; then die "$APP_DIR is writable by filelab"; fi
su -s /bin/sh filelab -c "test -w $DATA_DIR" || die "$DATA_DIR is not writable by filelab"

log "INSTALL OK"
echo "code:      $APP_DIR (root:root, read-only for filelab)"
echo "ui:        $WWW_DIR"
echo "data:      $DATA_DIR (filelab:filelab)"
echo "env:       $ENV_FILE"
echo "services:  filelab-api, filelab-worker (journalctl -u ...)"
