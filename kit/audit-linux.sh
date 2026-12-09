#!/usr/bin/env bash
# Read-only observations of the agreed teaching paths. Run as root; collects observations without changing settings.
# Run a trusted local copy, not a script downloaded from the reviewed server.
set -u
export SYSTEMD_PAGER=cat PAGER=cat SYSTEMD_COLORS=0
section() { printf '\n## %s\n' "$1"; }
observe() { "$@" 2>&1 || printf '[NOT VERIFIED] command failed with code %s\n' "$?"; }
section 'Time and account'
observe date -u '+%Y-%m-%dT%H:%M:%SZ'
observe id
section 'OS and runtime'
observe cat /etc/os-release
observe uname -m
observe /usr/local/bin/node --version
section 'Paths and version'
observe ls -ld /opt/filelab /var/www/filelab /var/lib/filelab
observe cat /opt/filelab/VERSION
for target in /opt/filelab/server.mjs /opt/filelab/worker.mjs /var/lib/filelab; do
  if [[ -r "$target" ]]; then readable=yes; else readable=no; fi
  if [[ -w "$target" ]]; then writable=yes; else writable=no; fi
  printf '%s readable=%s writable=%s\n' "$target" "$readable" "$writable"
done
observe sha256sum /opt/filelab/server.mjs /opt/filelab/worker.mjs
section 'Service effective properties'
for unit in filelab-api filelab-worker nginx ssh; do
  printf '\n-- %s --\n' "$unit"
  observe systemctl show "$unit" --no-pager --property=LoadState,ActiveState,SubState,UnitFileState,User,Group,MainPID,ExecStart,WorkingDirectory,Restart,KillMode,UMask,FragmentPath
done
section 'SSH socket activation'
observe systemctl show ssh.socket --no-pager --property=LoadState,ActiveState,SubState,UnitFileState,Listen,Triggers
printf '%s\n' 'A disabled ssh.service can be started by an enabled ssh.socket. Judge boot availability from both units and an actual connection after reboot.'
section 'Process identities'
observe ps -eo user,pid,ppid,comm
section 'Listening TCP ports'
observe ss -ltnp
section 'Application health on VM loopback'
observe curl --max-time 5 --fail --silent --show-error http://127.0.0.1/api/health
printf '\n'
section 'Recent application journals only'
observe journalctl --no-pager -u filelab-api -u filelab-worker -n 80
printf '%s\n' 'An empty journal is NOT VERIFIED: check journal access and whether the services produced records.'
section 'Scope'
printf '%s\n' 'No settings changed. No restarts performed. Environment files and private keys were not read.'
printf '%s\n' 'A successful snapshot is not proof of code correctness, external access or reboot persistence.'
