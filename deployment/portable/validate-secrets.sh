#!/usr/bin/env bash
set -Eeuo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ROOT="$(cd "$HERE/../.." && pwd)"
ENV_FILE="$HERE/.env"
DOCKER_CHECK=0
[[ "${1:-}" == --docker-check ]] && DOCKER_CHECK=1
die() { printf 'ForgeGuard secret check: ERROR: %s\n' "$*" >&2; exit 1; }
value() { awk -F= -v k="$1" '$1==k {sub(/^[^=]*=/, ""); print; exit}' "$ENV_FILE"; }
[[ -f "$ENV_FILE" ]] || die 'portable .env is missing; run setup first.'
PKI_DIR="$(value FORGEGUARD_PKI_DIR)"
SECRET_DIR="$(value FORGEGUARD_SECRET_DIR)"
[[ -n "$PKI_DIR" && -d "$PKI_DIR" ]] || die 'external PKI directory is missing.'
[[ -n "$SECRET_DIR" && -d "$SECRET_DIR" ]] || die 'external protected secret directory is missing.'
MYSQL_DIR="$ROOT/deployment/mysql/secrets"
MOBIUS_CONF="$ROOT/deployment/mobius/config"

python3 - "$PKI_DIR" "$SECRET_DIR" "$MYSQL_DIR" "$MOBIUS_CONF" <<'PY'
import os, stat, sys
pki, secrets, mysql, mobius = sys.argv[1:]
checks = [
    (pki + '/broker.key', 1883, 'broker private key'),
    (pki + '/bridge.key', 10001, 'bridge private key'),
    (secrets + '/mobius_bridge_origin', 10001, 'Mobius bridge origin'),
    (secrets + '/grafana_admin_password', 472, 'Grafana administrator secret'),
    (mysql + '/mysql_root_password', 999, 'MySQL administrator secret'),
    (mysql + '/mobius_runtime_password', 999, 'MySQL runtime secret'),
    (mysql + '/mobius_migrator_password', 999, 'MySQL migration secret'),
]
directories = [
    (pki, None, 'external deployment PKI directory'),
    (secrets, None, 'external protected secret directory'),
    (mysql, 999, 'MySQL secret directory'),
]
for path, gid, label in directories:
    try: st = os.stat(path)
    except FileNotFoundError: raise SystemExit(f'ERROR: required {label} is missing.')
    mode = stat.S_IMODE(st.st_mode)
    if not stat.S_ISDIR(st.st_mode) or mode & 0o022:
        raise SystemExit(f'ERROR: {label} must be a directory without group/world write permission.')
    if gid is not None and (st.st_uid != 0 or st.st_gid != gid or not mode & stat.S_IXGRP):
        raise SystemExit(f'ERROR: {label} must be root-owned, group {gid}, with group traversal permission.')
    if gid is None and not mode & 0o011:
        raise SystemExit(f'ERROR: {label} must allow service traversal (group or other execute) while files remain individually restricted.')
    print(f'PASS: {label} directory metadata is restrictive; contents were not listed.')
for path, gid, label in checks:
    try: st = os.stat(path)
    except FileNotFoundError: raise SystemExit(f'ERROR: required {label} file is missing.')
    mode = stat.S_IMODE(st.st_mode)
    if not stat.S_ISREG(st.st_mode): raise SystemExit(f'ERROR: {label} is not a regular file.')
    if st.st_uid != 0 or st.st_gid != gid or mode & 0o137 or not mode & stat.S_IRGRP:
        raise SystemExit(f'ERROR: {label} must be root-owned, group {gid}, group-readable, and have no group/world write or world access (recommended 0640).')
    print(f'PASS: {label} metadata is restricted for container GID {gid}; contents were not read.')
for name, label in [('ca-trust-bundle.pem', 'public CA trust bundle'),
                    ('broker.crt', 'public broker certificate'),
                    ('bridge.crt', 'public bridge certificate')]:
    path = os.path.join(pki, name)
    try: st = os.stat(path)
    except FileNotFoundError: raise SystemExit(f'ERROR: required {label} is missing.')
    if not stat.S_ISREG(st.st_mode) or stat.S_IMODE(st.st_mode) & 0o022:
        raise SystemExit(f'ERROR: {label} must be a regular file and not group/world writable.')
    print(f'PASS: {label} exists and is not group/world writable.')
for name in ('ca.key', 'ca-v2.key', 'ca-v2-passphrase', 'machine-a.key', 'machine-a.crt'):
    if os.path.exists(os.path.join(pki, name)):
        raise SystemExit(f'ERROR: deployment PKI package contains forbidden CA or Machine A material: {name}')
for name in ('conf.json', 'conf.seal.json'):
    path = os.path.join(mobius, name)
    try: st = os.stat(path)
    except FileNotFoundError: raise SystemExit(f'ERROR: Mobius configuration file is missing: {name}')
    if stat.S_IMODE(st.st_mode) & 0o077:
        raise SystemExit(f'ERROR: Mobius configuration file must not be accessible to group/other users: {name}')
    print(f'PASS: {name} permissions are owner-only; contents were not read.')
PY

if (( DOCKER_CHECK )); then
    command -v docker >/dev/null 2>&1 || die 'Docker CLI is unavailable.'
    probe() {
        local path="$1" uidgid="$2" image="$3" label="$4"
        docker image inspect "$image" >/dev/null 2>&1 || die "Pinned image is not already present; container access was not verified for $label ($image)."
        docker run --rm --network none --read-only --cap-drop ALL --security-opt no-new-privileges \
          --user "$uidgid" --mount "type=bind,src=$path,dst=/run/fg-secret,readonly" \
          --entrypoint /bin/sh "$image" -c 'test -r /run/fg-secret' >/dev/null \
          || die "Read access check failed for $label as $uidgid; no secret content was printed."
        printf 'PASS: pinned image identity can read %s (content not read).\n' "$label"
    }
    probe "$PKI_DIR/broker.key" 1883:1883 eclipse-mosquitto:2.0.23 'broker private key'
    probe "$PKI_DIR/bridge.key" 10001:10001 python:3.12.16-slim-bookworm 'bridge private key'
    probe "$SECRET_DIR/mobius_bridge_origin" 10001:10001 python:3.12.16-slim-bookworm 'bridge origin'
    probe "$SECRET_DIR/grafana_admin_password" 472:472 grafana/grafana:13.2.7 'Grafana secret'
    probe "$MYSQL_DIR/mysql_root_password" 999:999 mysql:8.4.13 'MySQL administrator secret'
    probe "$MYSQL_DIR/mobius_runtime_password" 999:999 mysql:8.4.13 'MySQL runtime secret'
    probe "$MYSQL_DIR/mobius_migrator_password" 999:999 mysql:8.4.13 'MySQL migration secret'
fi
printf 'Secret metadata validation complete. No secret values were read or printed.\n'
