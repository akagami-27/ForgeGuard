#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
REPO_ROOT="$(cd "$SCRIPT_DIR/../.." && pwd)"
ENV_FILE="$SCRIPT_DIR/.env"
MYSQL_COMPOSE="$REPO_ROOT/deployment/mysql/compose.yaml"
MOBIUS_COMPOSE="$REPO_ROOT/deployment/mobius/compose.yaml"
PORTABLE_COMPOSE="$SCRIPT_DIR/compose.yaml"
PORTABLE_WAS_STOPPED=0
. "$SCRIPT_DIR/lib/certificate_san.sh"

die() { printf 'ForgeGuard: ERROR: %s\n' "$*" >&2; exit 1; }
info() { printf 'ForgeGuard: %s\n' "$*"; }

dc_mysql() { docker compose -f "$MYSQL_COMPOSE" "$@"; }
dc_mobius() { docker compose -f "$MOBIUS_COMPOSE" "$@"; }
dc_portable() { docker compose --env-file "$ENV_FILE" -f "$PORTABLE_COMPOSE" "$@"; }

set_env_value() {
    local key="$1" value="$2" tmp
    tmp="$(mktemp "$SCRIPT_DIR/.env.XXXXXX")" || die "Could not create a temporary deployment settings file."
    awk -F= -v key="$key" -v value="$value" '
        BEGIN { found = 0 }
        $1 == key { print key "=" value; found = 1; next }
        { print }
        END { if (!found) print key "=" value }
    ' "$ENV_FILE" > "$tmp" || { rm -f "$tmp"; die "Could not update local deployment settings."; }
    chmod 600 "$tmp"
    mv -f "$tmp" "$ENV_FILE"
}

detect_windows_lan_candidates() {
    local ps_file win_ps_file json
    command -v powershell.exe >/dev/null 2>&1 || die "Windows PowerShell is unavailable from WSL; enable Docker Desktop WSL integration and Windows interop."
    command -v wslpath >/dev/null 2>&1 || die "wslpath is required to query Windows network adapters from WSL."
    ps_file="$(mktemp "$SCRIPT_DIR/.lan-detect.XXXXXX.ps1")" || die "Could not create temporary network detection script."
    cat > "$ps_file" <<'POWERSHELL'
$ErrorActionPreference = 'Stop'
$excluded = '(?i)(virtual|hyper-v|docker|wsl|vpn|tunnel|tap|tun|wireguard|vmware|virtualbox|bluetooth|loopback|wi-fi direct|npcap)'
$candidates = @()
foreach ($adapter in (Get-NetAdapter -Physical | Where-Object { $_.Status -eq 'Up' })) {
    if ($adapter.Name -match $excluded -or $adapter.InterfaceDescription -match $excluded) { continue }
    $config = Get-NetIPConfiguration -InterfaceIndex $adapter.ifIndex -ErrorAction SilentlyContinue
    if ($null -eq $config -or $null -eq $config.IPv4DefaultGateway) { continue }
    $profile = Get-NetConnectionProfile -InterfaceIndex $adapter.ifIndex -ErrorAction SilentlyContinue | Select-Object -First 1
    $networkCategory = if ($null -ne $profile) { [string]$profile.NetworkCategory } else { 'Unknown' }
    foreach ($entry in (Get-NetIPAddress -InterfaceIndex $adapter.ifIndex -AddressFamily IPv4 -AddressState Preferred -ErrorAction SilentlyContinue)) {
        if ($entry.SkipAsSource) { continue }
        $octets = $entry.IPAddress.Split('.') | ForEach-Object { [int]$_ }
        if ($octets.Count -ne 4) { continue }
        $private = ($octets[0] -eq 10) -or
                   ($octets[0] -eq 172 -and $octets[1] -ge 16 -and $octets[1] -le 31) -or
                   ($octets[0] -eq 192 -and $octets[1] -eq 168)
        if (-not $private) { continue }
        $candidates += [pscustomobject]@{
            InterfaceAlias = $adapter.Name
            InterfaceDescription = $adapter.InterfaceDescription
            IPv4 = $entry.IPAddress
            PrefixLength = $entry.PrefixLength
            Gateway = $config.IPv4DefaultGateway[0].NextHop
            NetworkCategory = $networkCategory
        }
    }
}
ConvertTo-Json -InputObject @($candidates) -Compress -Depth 3
POWERSHELL
    chmod 600 "$ps_file"
    win_ps_file="$(wslpath -w "$ps_file")" || { rm -f "$ps_file"; die "Could not map the temporary network query into Windows."
    }
    json="$(powershell.exe -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "$win_ps_file" 2>/dev/null)" || {
        rm -f "$ps_file"
        die "Windows network discovery failed; check WSL integration and run setup again."
    }
    rm -f "$ps_file"
    [[ -n "$json" ]] || die "Windows network discovery returned no candidate data."
    printf '%s' "$json"
}

refresh_mqtt_bind_address() {
    local json preferred selected interface_alias detected_ip current_ip device_host
    json="$(detect_windows_lan_candidates)"
    preferred="$(env_value FORGEGUARD_MQTT_INTERFACE_ALIAS)"
    selected="$(python3 - "$json" "$preferred" <<'PY'
import json, sys
try:
    candidates = json.loads(sys.argv[1])
except json.JSONDecodeError:
    raise SystemExit("ForgeGuard: ERROR: Windows returned invalid network discovery data.")
if isinstance(candidates, dict):
    candidates = [candidates]
if not isinstance(candidates, list):
    raise SystemExit("ForgeGuard: ERROR: Windows returned an unexpected network discovery result.")
preferred = sys.argv[2]
if preferred:
    candidates = [item for item in candidates if item.get("InterfaceAlias") == preferred]
if not candidates:
    if preferred:
        raise SystemExit(f"ForgeGuard: ERROR: no eligible active private LAN IPv4 address found on interface {preferred!r}.")
    raise SystemExit("ForgeGuard: ERROR: no eligible active physical Wi-Fi/Ethernet private IPv4 address was found.")
if len(candidates) != 1:
    print("ForgeGuard: ERROR: multiple eligible LAN addresses were found; refusing to choose automatically:", file=sys.stderr)
    for item in candidates:
        print(f"  {item.get('InterfaceAlias')}: {item.get('IPv4')}/{item.get('PrefixLength')} via {item.get('Gateway')} ({item.get('NetworkCategory')})", file=sys.stderr)
    print("Set FORGEGUARD_MQTT_INTERFACE_ALIAS in the local .env to one listed interface name, then rerun.", file=sys.stderr)
    raise SystemExit(2)
item = candidates[0]
if item.get("NetworkCategory") != "Private":
    raise SystemExit(f"ForgeGuard: ERROR: detected {item.get('IPv4')} on interface {item.get('InterfaceAlias')!r}, but its Windows profile is {item.get('NetworkCategory')!r}, not Private. Mark only the trusted home Wi-Fi/Ethernet network as Private, then rerun.")
print(f"{item['InterfaceAlias']}\t{item['IPv4']}\t{item.get('NetworkCategory')}")
PY
)" || die "Private LAN address selection failed; no services were started."
    local network_category
    IFS=$'\t' read -r interface_alias detected_ip network_category <<< "$selected"
    [[ -n "$interface_alias" && -n "$detected_ip" ]] || die "Windows network discovery did not return an interface and address."
    current_ip="$(env_value FORGEGUARD_MQTT_BIND_ADDRESS)"
    device_host="$(env_value FORGEGUARD_MQTT_DEVICE_HOST)"

    if [[ -n "$device_host" ]] && ! python3 - "$device_host" <<'PY'
import ipaddress, sys
try:
    ipaddress.ip_address(sys.argv[1])
except ValueError:
    raise SystemExit(0)
raise SystemExit(1)
PY
    then
        python3 - "$device_host" "$detected_ip" <<'PY'
import socket, sys
host, expected = sys.argv[1], sys.argv[2]
try:
    resolved = {item[4][0] for item in socket.getaddrinfo(host, None, socket.AF_INET)}
except OSError as exc:
    raise SystemExit(f"ForgeGuard: ERROR: DNS certificate endpoint {host!r} could not be resolved; refusing to use or change the MQTT bind address: {exc}.")
if expected not in resolved:
    raise SystemExit(f"ForgeGuard: ERROR: DNS certificate endpoint {host!r} resolves to {', '.join(sorted(resolved)) or 'no IPv4 addresses'}, not the detected host address. Update the trusted LAN DNS record and retry; the MQTT bind address was not changed.")
PY
    fi

    if [[ -z "$current_ip" ]]; then
        set_env_value FORGEGUARD_MQTT_BIND_ADDRESS "$detected_ip"
        info "Detected private LAN address $detected_ip on '$interface_alias' ($network_category profile) and saved it as the MQTT bind address."
        info "The certificate endpoint remains unset until its SAN is approved and issued."
        return
    fi
    if [[ "$current_ip" == "$detected_ip" ]]; then
        info "Private LAN address $detected_ip on '$interface_alias' ($network_category profile) matches the saved MQTT bind address."
        return
    fi

    if python3 - "$device_host" <<'PY'
import ipaddress, sys
try:
    parsed = ipaddress.ip_address(sys.argv[1])
except ValueError:
    raise SystemExit(1)
raise SystemExit(0 if isinstance(parsed, ipaddress.IPv4Address) else 1)
PY
    then
        [[ "$device_host" == "$detected_ip" ]] || die "Detected LAN address changed from $current_ip to $detected_ip on '$interface_alias', but the configured certificate endpoint is an IP. No .env endpoint was changed. Restore the DHCP reservation or have the CA operator issue a certificate for the verified new address."
    elif [[ -z "$device_host" ]]; then
        info "Detected LAN address changed to $detected_ip on '$interface_alias'; saving the bind address. No certificate endpoint is configured yet."
    else
        info "Detected LAN bind address changed from $current_ip to $detected_ip on '$interface_alias'. DNS certificate endpoint '$device_host' resolves to the new address."
    fi
    set_env_value FORGEGUARD_MQTT_BIND_ADDRESS "$detected_ip"
}

restore_portable_after_backup() {
    if [[ "$PORTABLE_WAS_STOPPED" == 1 ]]; then
        dc_portable start || printf 'ForgeGuard: WARNING: portable services did not restart; run ./forgeguard.sh start.\n' >&2
    fi
}

env_value() {
    local key="$1"
    awk -F= -v key="$key" '$1 == key { sub(/^[^=]*=/, ""); print; exit }' "$ENV_FILE"
}

check_software() {
    command -v docker >/dev/null 2>&1 || die "Docker Engine/Desktop is not installed or unavailable."
    docker info >/dev/null 2>&1 || die "Docker Engine is not reachable; start it and retry."
    local compose_version
    compose_version="$(docker compose version --short 2>/dev/null)" || die "Docker Compose v2 is unavailable."
    python3 - "$compose_version" <<'PY'
import sys
try:
    version = tuple(int(part) for part in sys.argv[1].split(".")[:2])
except ValueError:
    raise SystemExit(f"ForgeGuard: ERROR: cannot parse Docker Compose version '{sys.argv[1]}'.")
if version < (2, 20):
    raise SystemExit(f"ForgeGuard: ERROR: Docker Compose 2.20 or later is required; found '{sys.argv[1]}'.")
PY
    command -v python3 >/dev/null 2>&1 || die "Python 3 is required for local address validation."
    command -v openssl >/dev/null 2>&1 || die "OpenSSL is required to verify the installed public certificates."
    for tool in awk stat install gzip sha256sum realpath; do
        command -v "$tool" >/dev/null 2>&1 || die "Required operator command '$tool' is unavailable."
    done
    command -v powershell.exe >/dev/null 2>&1 || die "Windows PowerShell is required for safe Windows host LAN detection from WSL."
    command -v wslpath >/dev/null 2>&1 || die "wslpath is required for Windows host LAN detection."
}

check_group_secret() {
    local path="$1" expected_gid="$2" label="$3"
    [[ -f "$path" ]] || die "Missing $label file: $path"
    python3 - "$path" "$expected_gid" "$label" <<'PY'
import os, stat, sys
p, expected_gid, label = sys.argv[1], int(sys.argv[2]), sys.argv[3]
s = os.stat(p)
mode = stat.S_IMODE(s.st_mode)
if s.st_gid != expected_gid or not (mode & stat.S_IRGRP) or mode & (stat.S_IROTH | stat.S_IWGRP | stat.S_IXGRP | stat.S_IWOTH | stat.S_IXOTH):
    raise SystemExit(f"ForgeGuard: ERROR: {label} must be group-readable only (mode 640 or stricter) for numeric GID {expected_gid}: {p}")
if s.st_uid != 0:
    raise SystemExit(f"ForgeGuard: ERROR: {label} must be owned by root before being mounted into a service: {p}")
PY
}

preflight() {
    check_software
    [[ -f "$ENV_FILE" ]] || die "Run './forgeguard.sh setup' first to create the local .env file."
    [[ "$(stat -c '%a' "$ENV_FILE")" == 600 ]] || die "deployment/portable/.env must have mode 600."
    refresh_mqtt_bind_address

    local mqtt_ip device_host pki_dir secret_dir backup_dir mobius_url
    mqtt_ip="$(env_value FORGEGUARD_MQTT_BIND_ADDRESS)"
    device_host="$(env_value FORGEGUARD_MQTT_DEVICE_HOST)"
    pki_dir="$(env_value FORGEGUARD_PKI_DIR)"
    secret_dir="$(env_value FORGEGUARD_SECRET_DIR)"
    backup_dir="$(env_value FORGEGUARD_BACKUP_DIR)"
    mobius_url="$(env_value FORGEGUARD_MOBIUS_CIN_URL)"
    [[ -n "$mqtt_ip" ]] || die "Windows LAN discovery did not set FORGEGUARD_MQTT_BIND_ADDRESS."
    python3 - "$mqtt_ip" <<'PY'
import ipaddress, sys
try:
    ip = ipaddress.ip_address(sys.argv[1])
except ValueError:
    raise SystemExit("ForgeGuard: ERROR: MQTT bind address must be a valid private IPv4 address.")
if not isinstance(ip, ipaddress.IPv4Address) or not ip.is_private or ip.is_loopback or ip.is_link_local:
    raise SystemExit("ForgeGuard: ERROR: MQTT bind address must be a verified private LAN IPv4 address, not loopback/link-local.")
PY
    [[ -n "$device_host" ]] || die "Set FORGEGUARD_MQTT_DEVICE_HOST to the exact private host name or IP the ESP32 will use."
    python3 - "$device_host" "$mqtt_ip" <<'PY'
import ipaddress, sys
try:
    endpoint = ipaddress.ip_address(sys.argv[1])
except ValueError:
    endpoint = None
if endpoint is not None:
    bind = ipaddress.ip_address(sys.argv[2])
    if endpoint != bind:
        raise SystemExit("ForgeGuard: ERROR: when the ESP32 uses an IP, it must equal the MQTT bind address.")
PY
    [[ -n "$pki_dir" && "$pki_dir" == /* ]] || die "Set FORGEGUARD_PKI_DIR to an absolute external PKI package directory."
    [[ -n "$secret_dir" && "$secret_dir" == /* ]] || die "Set FORGEGUARD_SECRET_DIR to an absolute protected secret directory."
    [[ -n "$backup_dir" && "$backup_dir" == /* ]] || die "Set FORGEGUARD_BACKUP_DIR to an absolute encrypted backup directory."
    [[ -n "$mobius_url" && "$mobius_url" == http://mobius:7579/* ]] || die "Set FORGEGUARD_MOBIUS_CIN_URL to the operator-provisioned internal Mobius collection URL on mobius:7579."
    pki_dir="$(realpath -e "$pki_dir")" || die "PKI package directory does not exist."
    secret_dir="$(realpath -e "$secret_dir")" || die "Protected secret directory does not exist."
    backup_dir="$(realpath -m "$backup_dir")" || die "Backup directory path could not be resolved."
    case "$pki_dir/" in "$REPO_ROOT/"*) die "PKI package must be outside the Git repository." ;; esac
    case "$secret_dir/" in "$REPO_ROOT/"*) die "Secret directory must be outside the Git repository." ;; esac
    case "$backup_dir/" in "$REPO_ROOT/"*) die "Backup directory must be outside the Git repository." ;; esac

    for file in ca-trust-bundle.pem broker.crt bridge.crt broker.key bridge.key; do
        [[ -f "$pki_dir/$file" ]] || die "Missing v2 deployment PKI file: $pki_dir/$file"
    done
    python3 - "$pki_dir" <<'PY'
import os, sys
root = sys.argv[1]
allowed = {"ca-trust-bundle.pem", "broker.crt", "bridge.crt", "broker.key", "bridge.key"}
found = set()
for base, dirs, files in os.walk(root):
    if dirs:
        raise SystemExit("ForgeGuard: ERROR: the deployment PKI package must not contain nested directories or a CA private-key directory.")
    found.update(files)
if found != allowed:
    extra = sorted(found - allowed)
    missing = sorted(allowed - found)
    raise SystemExit(f"ForgeGuard: ERROR: PKI package must contain only the approved public CA bundle and broker/bridge files; extra={extra}, missing={missing}")
PY
    [[ ! -e "$pki_dir/ca.key" && ! -e "$pki_dir/ca-v2.key" ]] || die "Never copy the CA private key to the deployment laptop."
    [[ ! -e "$pki_dir/machine-a.key" && ! -e "$pki_dir/machine-a.crt" ]] || die "Machine A credentials must be packaged separately from server/bridge credentials."
    [[ -f "$secret_dir/mobius_bridge_origin" ]] || die "Missing protected Mobius bridge origin file."
    [[ -f "$secret_dir/grafana_admin_password" ]] || die "Missing protected Grafana administrator password file."

    check_group_secret "$pki_dir/broker.key" 1883 "Mosquitto broker private key"
    check_group_secret "$pki_dir/bridge.key" 10001 "bridge private key"
    check_group_secret "$secret_dir/mobius_bridge_origin" 10001 "Mobius bridge origin"
    check_group_secret "$secret_dir/grafana_admin_password" 472 "Grafana administrator password"

    openssl verify -CAfile "$pki_dir/ca-trust-bundle.pem" -purpose sslserver "$pki_dir/broker.crt" >/dev/null \
        || die "Broker certificate does not verify as a server certificate under the supplied CA trust bundle."
    openssl verify -CAfile "$pki_dir/ca-trust-bundle.pem" -purpose sslclient "$pki_dir/bridge.crt" >/dev/null \
        || die "Bridge certificate does not verify as a client certificate under the supplied CA trust bundle."
    openssl x509 -in "$pki_dir/broker.crt" -noout -checkhost mosquitto >/dev/null \
        || die "Broker certificate SAN must include DNS:mosquitto for the bridge's internal TLS connection."
    openssl x509 -in "$pki_dir/bridge.crt" -noout -subject -nameopt RFC2253 \
        | grep -Eq '(^|,)CN=telemetry-bridge(,|$)' \
        || die "Bridge certificate subject CN must be telemetry-bridge to match the ACL."
    if python3 - "$device_host" <<'PY'
import ipaddress, sys
try: ipaddress.ip_address(sys.argv[1])
except ValueError: raise SystemExit(1)
raise SystemExit(0)
PY
    then
        fg_certificate_san_matches "$pki_dir/broker.crt" ip "$device_host" \
            || die "Broker certificate SAN does not match the ESP32 private IP endpoint."
    else
        fg_certificate_san_matches "$pki_dir/broker.crt" dns "$device_host" \
            || die "Broker certificate SAN does not match FORGEGUARD_MQTT_DEVICE_HOST."
    fi

    local broker_key_digest broker_cert_digest bridge_key_digest bridge_cert_digest
    broker_key_digest="$(openssl pkey -in "$pki_dir/broker.key" -passin pass: -pubout -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" \
        || die "Broker private key could not be read."
    broker_cert_digest="$(openssl x509 -in "$pki_dir/broker.crt" -pubkey -noout 2>/dev/null | openssl pkey -pubin -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" \
        || die "Broker certificate public key could not be read."
    bridge_key_digest="$(openssl pkey -in "$pki_dir/bridge.key" -passin pass: -pubout -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" \
        || die "Bridge private key could not be read."
    bridge_cert_digest="$(openssl x509 -in "$pki_dir/bridge.crt" -pubkey -noout 2>/dev/null | openssl pkey -pubin -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" \
        || die "Bridge certificate public key could not be read."
    [[ "$broker_key_digest" == "$broker_cert_digest" ]] || die "Broker certificate does not match broker.key."
    [[ "$bridge_key_digest" == "$bridge_cert_digest" ]] || die "Bridge certificate does not match bridge.key."

    local mysql_secrets="$REPO_ROOT/deployment/mysql/secrets"
    for file in mysql_root_password mobius_runtime_password mobius_migrator_password; do
        check_group_secret "$mysql_secrets/$file" 999 "MySQL $file"
    done
    for file in conf.json conf.seal.json; do
        [[ -f "$REPO_ROOT/deployment/mobius/config/$file" ]] || die "Missing Mobius configuration: deployment/mobius/config/$file"
    done

    dc_mysql config -q || die "MySQL Compose validation failed; review deployment/mysql/compose.yaml and required local files."
    dc_mobius config -q || die "Mobius Compose validation failed; review deployment/mobius/compose.yaml and local configuration."
    dc_portable config -q || die "Portable Compose validation failed; review .env, certificate paths, secret paths, and deployment/portable/compose.yaml."
}

setup() {
    check_software
    if [[ ! -e "$ENV_FILE" ]]; then
        cp "$SCRIPT_DIR/.env.example" "$ENV_FILE"
        chmod 600 "$ENV_FILE"
        info "Created deployment/portable/.env with placeholders only. No passwords or certificates were generated."
    fi
    preflight
    info "Prerequisite files and all three Compose configurations are ready. No services were started."
}

start_services() {
    preflight
    info "Starting the existing MySQL deployment."
    dc_mysql up -d --wait --wait-timeout 300
    info "Building images and creating the isolated Mobius API network and portable containers without starting them."
    dc_portable up --no-start --build
    info "Starting Mobius after MySQL is healthy and the Mobius API network exists."
    dc_mobius up -d --wait --wait-timeout 180
    info "Starting portable MQTT, bridge, Node-RED, Grafana, and dashboard services."
    dc_portable up -d --no-build --wait --wait-timeout 240
}

stop_services() {
    check_software
    [[ -f "$ENV_FILE" ]] || die "Local .env is missing; run setup first."
    dc_portable stop
    dc_mobius stop
    dc_mysql stop
    info "Services stopped. Persistent volumes were retained."
}

show_status() {
    check_software
    [[ -f "$ENV_FILE" ]] || die "Local .env is missing; run setup first."
    dc_mysql ps
    dc_mobius ps
    dc_portable ps
}

show_logs() {
    check_software
    [[ -f "$ENV_FILE" ]] || die "Local .env is missing; run setup first."
    dc_mysql logs --tail=100
    dc_mobius logs --tail=100
    dc_portable logs --tail=100
}

backup_services() {
    preflight
    local backup_dir timestamp mysql_id bridge_id out_dir bridge_image answer pki_dir secret_dir
    backup_dir="$(env_value FORGEGUARD_BACKUP_DIR)"
    pki_dir="$(env_value FORGEGUARD_PKI_DIR)"
    secret_dir="$(env_value FORGEGUARD_SECRET_DIR)"
    case "$backup_dir/" in "$REPO_ROOT/"*) die "Backup directory must be outside the repository." ;; esac
    [[ -t 0 ]] || die "Backup requires an interactive confirmation because it pauses MQTT ingestion."
    printf 'This backup pauses MQTT ingestion briefly to archive persistent portable volumes. Continue? [y/N] '
    read -r answer
    [[ "$answer" == y || "$answer" == Y ]] || die "Backup cancelled; services were not stopped."

    install -d -m 700 "$backup_dir"
    timestamp="$(date -u +%Y%m%dT%H%M%SZ)"
    out_dir="$backup_dir/forgeguard-$timestamp"
    install -d -m 700 "$out_dir"
    info "Archiving deployment configuration and mounted credential files to the protected backup directory."
    tar -czf "$out_dir/forgeguard-sensitive-config.tar.gz.partial" \
      -C "$REPO_ROOT" deployment/portable/.env deployment/portable/compose.yaml \
      deployment/mysql/compose.yaml deployment/mysql/mysql.conf.d/forgeguard.cnf \
      deployment/mysql/init/10-provision.sh deployment/mysql/secrets \
      deployment/mobius/compose.yaml deployment/mobius/config \
      -C "$(dirname "$pki_dir")" "$(basename "$pki_dir")" \
      -C "$(dirname "$secret_dir")" "$(basename "$secret_dir")" \
      || die "Sensitive configuration archive failed; services were not stopped."
    gzip -t "$out_dir/forgeguard-sensitive-config.tar.gz.partial" \
      || die "Sensitive configuration archive integrity check failed."
    mv "$out_dir/forgeguard-sensitive-config.tar.gz.partial" "$out_dir/forgeguard-sensitive-config.tar.gz"
    mysql_id="$(dc_mysql ps -q mysql)"
    [[ -n "$mysql_id" ]] || die "MySQL container is not running; cannot back up the database."
    bridge_id="$(dc_portable ps -q telemetry_bridge)"
    [[ -n "$bridge_id" ]] || die "Telemetry bridge is not running; cannot archive portable volumes."
    bridge_image="$(docker inspect --format '{{.Image}}' "$bridge_id")"

    info "Writing logical Mobius database dump to protected backup storage."
    docker exec "$mysql_id" sh -ec '
        umask 077
        options="$(mktemp)"
        trap '\''rm -f "$options"'\'' EXIT
        { printf "[client]\nuser=root\npassword="; cat /run/secrets/mysql_root_password; printf "\n"; } > "$options"
        chmod 600 "$options"
        mysqldump --defaults-extra-file="$options" --protocol=socket \
          --single-transaction --routines --triggers --events --databases mobiusdb
    ' | gzip -c > "$out_dir/mobiusdb.sql.gz.partial"
    gzip -t "$out_dir/mobiusdb.sql.gz.partial" || die "MySQL dump verification failed."
    mv "$out_dir/mobiusdb.sql.gz.partial" "$out_dir/mobiusdb.sql.gz"

    trap restore_portable_after_backup EXIT
    PORTABLE_WAS_STOPPED=1
    dc_portable stop

    local volume
    for volume in forgeguard_portable_mosquitto_data forgeguard_portable_mosquitto_logs forgeguard_portable_bridge_state forgeguard_portable_nodered_data forgeguard_portable_grafana_data; do
        docker volume inspect "$volume" >/dev/null 2>&1 || continue
        docker run --rm --network none --user 0:0 \
          --mount "type=volume,src=$volume,dst=/source,readonly" \
          --mount "type=bind,src=$out_dir,dst=/backup" \
          "$bridge_image" python -c 'import os,sys,tarfile; out="/backup/"+sys.argv[1]+".partial"; final="/backup/"+sys.argv[1]; t=tarfile.open(out,"w:gz"); t.add("/source",arcname="."); t.close(); os.chmod(out,0o600); os.replace(out,final)' "$volume.tar.gz"
    done
    for archive in "$out_dir"/*.gz; do
        [[ -f "$archive" ]] || die "No backup archives were produced."
        gzip -t "$archive" || die "Backup archive failed gzip integrity validation: $(basename "$archive")."
    done
    dc_portable start
    PORTABLE_WAS_STOPPED=0
    trap - EXIT
    cat > "$out_dir/MANIFEST.txt" <<EOF
ForgeGuard backup created UTC: $timestamp
Database logical dump: mobiusdb.sql.gz
Sensitive runtime configuration and credentials: forgeguard-sensitive-config.tar.gz
Portable volumes: forgeguard_portable_mosquitto_data, forgeguard_portable_mosquitto_logs, forgeguard_portable_bridge_state, forgeguard_portable_nodered_data, forgeguard_portable_grafana_data
MySQL storage recovery source: logical dump only (the MySQL data volume is not archived).
CA signing key/passphrase and separate Machine A package: intentionally excluded.
EOF
    (cd "$out_dir" && sha256sum -- *.gz > SHA256SUMS)
    (cd "$out_dir" && sha256sum -c SHA256SUMS >/dev/null) || die "Backup checksum self-verification failed."
    chmod 600 "$out_dir"/*
    info "Backups created in $out_dir. Keep this directory on encrypted storage."
}

case "${1:-}" in
    setup) setup ;;
    start) start_services ;;
    stop) stop_services ;;
    status) show_status ;;
    logs) show_logs ;;
    backup) backup_services ;;
    *)
        printf 'Usage: %s {setup|start|stop|status|logs|backup}\n' "$0" >&2
        exit 2
        ;;
esac
