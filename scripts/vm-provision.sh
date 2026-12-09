#!/usr/bin/env bash
# Base provisioning of the Ubuntu VM. RUN ON THE VM as ops (uses sudo).
#   bash scripts/vm-provision.sh
# Installs nginx + tools, Node.js v24.22.2 from the official tarball with
# SHASUMS256 verification, and enables a persistent journal.
set -euo pipefail
NODE_VERSION=v24.22.2

sudo apt-get update
sudo apt-get install -y nginx curl ca-certificates xz-utils

cd /tmp
curl -fsSLO "https://nodejs.org/dist/${NODE_VERSION}/node-${NODE_VERSION}-linux-x64.tar.xz"
curl -fsSLO "https://nodejs.org/dist/${NODE_VERSION}/SHASUMS256.txt"
grep " node-${NODE_VERSION}-linux-x64.tar.xz$" SHASUMS256.txt | sha256sum -c -
sudo tar -xJf "node-${NODE_VERSION}-linux-x64.tar.xz" -C /usr/local --strip-components=1
/usr/local/bin/node --version
/usr/local/bin/npm --version

# Persistent journal so evidence survives reboots (audit and trials).
sudo mkdir -p /var/log/journal
sudo systemd-tmpfiles --create --prefix /var/log/journal
sudo systemctl restart systemd-journald

echo PROVISION_OK
