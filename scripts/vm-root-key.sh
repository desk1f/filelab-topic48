#!/usr/bin/env bash
# Enable root SSH BY KEY ONLY for the teacher. RUN ON THE VM as ops (sudo).
# Requires the teacher's PUBLIC key as the single argument (one line).
# Approved by the user on 2026-12-10 ("Да, по ключу"). No password is set.
#   bash scripts/vm-root-key.sh 'ssh-ed25519 AAAA... teacher'
set -euo pipefail
PUB="${1:?usage: vm-root-key.sh '<teacher public key line>'}"
case "$PUB" in
  ssh-ed25519\ *|ssh-rsa\ *|ecdsa-sha2-*\ *) ;;
  *) echo "ERROR: argument must be a public key line (ssh-ed25519/ssh-rsa/ecdsa)"; exit 2;;
esac

sudo install -d -m 700 /root/.ssh
# Append only if absent; never overwrite existing keys.
if ! sudo grep -qF "$PUB" /root/.ssh/authorized_keys 2>/dev/null; then
  echo "$PUB" | sudo tee -a /root/.ssh/authorized_keys >/dev/null
fi
sudo chmod 600 /root/.ssh/authorized_keys
sudo chown root:root /root/.ssh/authorized_keys

# Key-only root login; password root login stays disabled.
echo 'PermitRootLogin prohibit-password' | sudo tee /etc/ssh/sshd_config.d/99-root.conf >/dev/null
sudo sshd -t
sudo systemctl restart ssh
systemctl is-active ssh ssh.socket
echo ROOT_KEY_SSH_READY
