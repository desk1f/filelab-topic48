#!/usr/bin/env bash
# Prepare the autoinstall seed for the FileLab Ubuntu VM.
# Generates a dedicated SSH keypair under vm/keys (gitignored, never committed)
# and a random console password whose HASH goes into the seed; the plaintext is
# discarded immediately. SSH password login is disabled; access is key-only.
set -euo pipefail
cd "$(dirname "$0")/.."
mkdir -p vm/keys vm/seed
if [ ! -f vm/keys/filelab_ed25519 ]; then
  ssh-keygen -t ed25519 -f vm/keys/filelab_ed25519 -N '' -C filelab-vm -q
fi
PUB=$(cat vm/keys/filelab_ed25519.pub)
HASH=$(openssl passwd -6 "$(head -c 24 /dev/urandom | base64)")
cat > vm/seed/user-data <<EOF
#cloud-config
autoinstall:
  version: 1
  interactive-sections: []
  locale: en_US.UTF-8
  keyboard: {layout: us}
  timezone: Etc/UTC
  identity:
    hostname: filelab
    username: ops
    password: "$HASH"
  ssh:
    install-server: true
    allow-pw: false
    authorized-keys:
      - $PUB
  storage:
    layout: {name: direct}
  packages:
    - openssh-server
  late-commands:
    - echo 'ops ALL=(ALL) NOPASSWD:ALL' > /target/etc/sudoers.d/90-ops
    - chmod 440 /target/etc/sudoers.d/90-ops
    - install -d -m 700 /target/home/ops/.ssh
    - echo '$PUB' > /target/home/ops/.ssh/authorized_keys
    - chmod 600 /target/home/ops/.ssh/authorized_keys
    - chown -R 1000:1000 /target/home/ops/.ssh
  user-data:
    ssh_authorized_keys:
      - $PUB
EOF
printf 'instance-id: filelab-seed\nlocal-hostname: filelab\n' > vm/seed/meta-data
python -I scripts/make-seed-iso.py vm/seed vm/seed.iso
echo "seed ready: vm/seed.iso (key: vm/keys/filelab_ed25519)"
