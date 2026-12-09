#!/usr/bin/env bash
# Install only on a dedicated teaching Ubuntu VM after reading this file.
set -euo pipefail
if [[ ${EUID} -ne 0 ]]; then
  echo 'Run with sudo bash install-demo.sh' >&2
  exit 1
fi
SOURCE_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
if [[ ! -x /usr/local/bin/node ]]; then
  echo 'Install Node at /usr/local/bin/node as described in the guide.' >&2
  exit 1
fi
if [[ -d /opt/filelab && ! -f /opt/filelab/.infrastructure-demo ]]; then
  echo '/opt/filelab already exists and is not marked as this demo. No changes made.' >&2
  exit 1
fi
command -v nginx >/dev/null
command -v systemctl >/dev/null
command -v curl >/dev/null
for name in server.mjs worker.mjs package.json public/index.html deploy/filelab-api.service deploy/filelab-worker.service deploy/filelab.nginx deploy/filelab.env; do
  test -f "$SOURCE_DIR/$name"
done
if ! id filelab >/dev/null 2>&1; then
  useradd --system --user-group --home-dir /var/lib/filelab --shell /usr/sbin/nologin filelab
fi
install -d -m 755 -o root -g root /opt/filelab /var/www/filelab
install -d -m 750 -o filelab -g filelab /var/lib/filelab
install -m 644 -o root -g root "$SOURCE_DIR/server.mjs" "$SOURCE_DIR/worker.mjs" "$SOURCE_DIR/package.json" /opt/filelab/
install -m 644 -o root -g root "$SOURCE_DIR/public/index.html" /var/www/filelab/index.html
install -m 600 -o root -g root "$SOURCE_DIR/deploy/filelab.env" /etc/filelab.env
install -m 644 -o root -g root "$SOURCE_DIR/deploy/filelab-api.service" /etc/systemd/system/filelab-api.service
install -m 644 -o root -g root "$SOURCE_DIR/deploy/filelab-worker.service" /etc/systemd/system/filelab-worker.service
install -m 644 -o root -g root "$SOURCE_DIR/deploy/filelab.nginx" /etc/nginx/sites-available/filelab
# Only the standard enabled-site symlink is removed. Its original file is retained.
if [[ -L /etc/nginx/sites-enabled/default ]]; then
  unlink /etc/nginx/sites-enabled/default
fi
ln -sfn /etc/nginx/sites-available/filelab /etc/nginx/sites-enabled/filelab
nginx -t
printf '%s\n' 'infrastructure-demo' > /opt/filelab/VERSION
touch /opt/filelab/.infrastructure-demo
systemctl daemon-reload
systemctl enable --now filelab-api filelab-worker nginx
systemctl restart filelab-api filelab-worker
systemctl reload nginx
ready=false
for attempt in {1..30}; do
  if curl --max-time 1 --fail --silent http://127.0.0.1/api/health >/dev/null; then
    ready=true
    break
  fi
  sleep 1
done
if [[ "$ready" != true ]]; then
  echo 'Services were installed, but HTTP is not ready. Inspect journalctl -u filelab-api and nginx -t.' >&2
  exit 1
fi
echo 'Demo installed. Check /api/health and read the service journals.'
echo 'The demo intentionally does not implement a job queue.'
