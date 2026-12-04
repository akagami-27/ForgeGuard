#!/usr/bin/env bash
set -Eeuo pipefail
die() { printf 'ForgeGuard PKI: ERROR: %s\n' "$*" >&2; exit 1; }
[[ $# == 4 ]] || die "Usage: $0 <broker.crt> <broker.key> <ca-trust-bundle.pem> <verified-endpoint>"
CERT="$1"; KEY="$2"; CA="$3"; ENDPOINT="$4"
for file in "$CERT" "$KEY" "$CA"; do [[ -f "$file" ]] || die "Required file is missing: $file"; done
openssl verify -purpose sslserver -CAfile "$CA" "$CERT" >/dev/null || die "Certificate chain or serverAuth purpose check failed."
openssl x509 -in "$CERT" -noout -checkend 2592000 >/dev/null || die "Broker certificate is expired or expires within 30 days."
openssl x509 -in "$CERT" -noout -ext basicConstraints | grep -q 'CA:FALSE' || die "Broker certificate must be CA:FALSE."
openssl x509 -in "$CERT" -noout -ext extendedKeyUsage | grep -q 'TLS Web Server Authentication' || die "Broker certificate lacks serverAuth EKU."
san="$(openssl x509 -in "$CERT" -noout -ext subjectAltName)" || die "Broker SAN extension could not be read."
printf '%s' "$san" | grep -Fq 'DNS:mosquitto' || die "Broker SAN extension must explicitly contain DNS:mosquitto."
openssl x509 -in "$CERT" -noout -checkhost mosquitto >/dev/null || die "Broker SAN does not include DNS:mosquitto."
if python3 - "$ENDPOINT" <<'PY'
import ipaddress, sys
try: ipaddress.ip_address(sys.argv[1])
except ValueError: raise SystemExit(1)
raise SystemExit(0)
PY
then
    python3 - "$ENDPOINT" <<'PY'
import ipaddress, sys
ip = ipaddress.ip_address(sys.argv[1])
if not isinstance(ip, ipaddress.IPv4Address) or not ip.is_private or ip.is_loopback or ip.is_link_local:
    raise SystemExit('ForgeGuard PKI: ERROR: IP endpoint must be a private LAN IPv4 address.')
PY
    printf '%s' "$san" | grep -Fq "IP Address:$ENDPOINT" || die "Broker SAN extension does not explicitly contain the endpoint IP."
    openssl x509 -in "$CERT" -noout -checkip "$ENDPOINT" >/dev/null || die "Broker certificate SAN does not match the endpoint IP."
else
    printf '%s' "$san" | grep -Fq "DNS:$ENDPOINT" || die "Broker SAN extension does not explicitly contain the endpoint DNS name."
    openssl x509 -in "$CERT" -noout -checkhost "$ENDPOINT" >/dev/null || die "Broker certificate SAN does not match the endpoint DNS name."
fi
cert_pub="$(openssl x509 -in "$CERT" -pubkey -noout | openssl pkey -pubin -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" || die "Could not read certificate public key."
key_pub="$(openssl pkey -in "$KEY" -passin pass: -pubout -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)" || die "Could not read private-key public component."
[[ "$cert_pub" == "$key_pub" ]] || die "Broker certificate does not match its private key."
openssl x509 -in "$CERT" -noout -dates >/dev/null || die "Certificate validity dates could not be read."
printf 'Broker certificate verification: PASS (chain, SANs, serverAuth, CA:FALSE, key match, validity >30 days).\n'
