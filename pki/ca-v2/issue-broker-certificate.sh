#!/usr/bin/env bash
set -Eeuo pipefail
umask 077
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)"
CA_DIR="${FORGEGUARD_CA_V2:-$HOME/ForgeGuard-secrets/ca-v2}"
export FORGEGUARD_CA_V2="$CA_DIR"
PASS_FILE="$CA_DIR/private/ca-v2-passphrase"
CA_KEY="$CA_DIR/private/ca-v2.key"
CA_CERT="$CA_DIR/ca.crt"
CSR="$CA_DIR/csr/broker.csr"
BROKER_KEY="${FORGEGUARD_BROKER_KEY:-$HOME/ForgeGuard-secrets/broker-v2/broker.key}"
OUT="${FORGEGUARD_BROKER_CERT_OUT:-$CA_DIR/issued/broker.crt}"
[[ "$(dirname "$OUT")" == "$CA_DIR/issued" ]] || { printf '%s\n' 'ForgeGuard PKI: ERROR: replacement output must be inside the CA issued directory.' >&2; exit 1; }
die() { printf 'ForgeGuard PKI: ERROR: %s\n' "$*" >&2; exit 1; }
[[ $# == 1 ]] || die "Usage: $0 <confirmed-reserved-private-IPv4-or-private-DNS-name>"
ENDPOINT="$1"
[[ "${FORGEGUARD_ENDPOINT_VERIFIED:-}" == YES ]] || die "Set FORGEGUARD_ENDPOINT_VERIFIED=YES only after confirming this exact private endpoint is currently assigned to the intended Wi-Fi interface and the ESP32 will use that same network."
for file in "$PASS_FILE" "$CA_KEY" "$CA_CERT" "$CSR" "$BROKER_KEY"; do [[ -f "$file" ]] || die "A required CA/CSR/key file is missing; no certificate was issued."; done
[[ "$(stat -c '%a' "$PASS_FILE")" == 600 && "$(stat -c '%a' "$CA_KEY")" == 600 && "$(stat -c '%a' "$BROKER_KEY")" == 600 ]] || die "Passphrase and private-key files must each have mode 600."
[[ ! -e "$OUT" ]] || die "Refusing to overwrite an existing broker certificate."
if python3 - "$ENDPOINT" <<'PY'
import ipaddress, sys
try: value = ipaddress.ip_address(sys.argv[1])
except ValueError: raise SystemExit(1)
if not isinstance(value, ipaddress.IPv4Address) or not value.is_private: raise SystemExit(2)
PY
then
    SAN="IP.1 = $ENDPOINT"
else
    result=$?
    [[ $result == 1 ]] || die "Endpoint must be an RFC1918 IPv4 address or DNS name."
    python3 - "$ENDPOINT" <<'PY'
import re, sys
name = sys.argv[1].rstrip('.')
if len(name) > 253 or not re.fullmatch(r'(?i)[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)*', name):
    raise SystemExit('ForgeGuard PKI: ERROR: endpoint is not a valid DNS name.')
PY
    SAN="DNS.2 = $ENDPOINT"
fi
openssl req -in "$CSR" -noout -verify >/dev/null 2>&1 || die "Broker CSR signature verification failed."
csr_pub="$(openssl req -in "$CSR" -pubkey -noout | openssl pkey -pubin -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" || die "Could not read broker CSR public key."
key_pub="$(openssl pkey -in "$BROKER_KEY" -passin pass: -pubout -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" || die "Could not read broker key public component."
[[ "$csr_pub" == "$key_pub" ]] || die "Broker CSR does not match its private key."
openssl pkey -in "$CA_KEY" -passin "file:$PASS_FILE" -check -noout >/dev/null 2>&1 || die "CA key could not be unlocked using the protected passphrase file."
ca_pub="$(openssl x509 -in "$CA_CERT" -pubkey -noout | openssl pkey -pubin -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" || die "Could not read CA certificate public key."
key_ca_pub="$(openssl pkey -in "$CA_KEY" -passin "file:$PASS_FILE" -pubout -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" || die "Could not read CA key public component."
[[ "$ca_pub" == "$key_ca_pub" ]] || die "CA certificate does not match the v2 CA key."
TMP_EXT="$(mktemp "$CA_DIR/private/broker-ext.XXXXXX")"
TMP_CERT="$(mktemp "$CA_DIR/issued/.$(basename "$OUT").XXXXXX")"
cleanup() { rm -f -- "$TMP_EXT" "$TMP_CERT"; }
trap cleanup EXIT
{
  printf '%s\n' '[ v3_server ]' 'basicConstraints = critical,CA:FALSE' 'subjectKeyIdentifier = hash' 'authorityKeyIdentifier = keyid,issuer' 'keyUsage = critical,digitalSignature,keyEncipherment' 'extendedKeyUsage = serverAuth' 'subjectAltName = @broker_san' '' '[ broker_san ]' 'DNS.1 = mosquitto' "$SAN"
} > "$TMP_EXT"
chmod 600 "$TMP_EXT" "$TMP_CERT"
openssl ca -config "$ROOT/pki/ca-v2/openssl.cnf" -batch -notext -md sha256 -days 365 \
  -extensions v3_server -extfile "$TMP_EXT" -passin "file:$PASS_FILE" \
  -in "$CSR" -out "$TMP_CERT" >/dev/null || die "OpenSSL CA issuance failed; inspect CA database state before retrying."
"$ROOT/pki/ca-v2/verify-broker-certificate.sh" "$TMP_CERT" "$BROKER_KEY" "$CA_CERT" "$ENDPOINT"
mv -n -- "$TMP_CERT" "$OUT" || die "Refusing to overwrite a broker certificate created concurrently."
printf 'Broker certificate issued and verified: %s\n' "$OUT"
printf 'CA key and passphrase remain in the CA operator workspace.\n'
