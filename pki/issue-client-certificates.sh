#!/usr/bin/env bash
set -euo pipefail
umask 077

repo_root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
secret_root="${FORGEGUARD_SECRET_ROOT:-$HOME/ForgeGuard-secrets}"
secret_dir="$secret_root/clients"
ca_dir="$secret_root/ca"
passphrase_file="${FORGEGUARD_CA_PASSPHRASE_FILE:-}"

if [[ -z "$passphrase_file" || ! -f "$passphrase_file" || ! -r "$passphrase_file" ]]; then
    echo "Set FORGEGUARD_CA_PASSPHRASE_FILE to a readable local secret file." >&2
    exit 2
fi
if [[ "$(stat -c '%a' "$passphrase_file")" != "600" || "$(stat -c '%u' "$passphrase_file")" != "$EUID" ]]; then
    echo "The CA passphrase file must be owned by this user and have mode 600." >&2
    exit 2
fi
if [[ ! -f "$ca_dir/ca.key" || ! -f "$ca_dir/ca.crt" ]]; then
    echo "The protected ForgeGuard CA key and certificate are unavailable." >&2
    exit 2
fi
mkdir -p "$secret_dir"
chmod 700 "$secret_dir"

for identity in machine-a telemetry-bridge; do
    key="$secret_dir/$identity.key"
    csr="$secret_dir/$identity.csr"
    cert="$secret_dir/$identity.crt"
    extensions="$repo_root/pki/clients/$identity-ext.cnf"

    if [[ -e "$cert" ]]; then
        if [[ ! -f "$key" || ! -f "$csr" ]]; then
            echo "Existing $identity certificate lacks its expected local key/CSR pair." >&2
            exit 2
        fi
        openssl verify -CAfile "$ca_dir/ca.crt" "$cert" >/dev/null
        subject="$(openssl x509 -in "$cert" -noout -subject -nameopt RFC2253)"
        if ! grep -q "CN=$identity\(,\|$\)" <<<"$subject"; then
            echo "Existing certificate identity does not match $identity." >&2
            exit 2
        fi
        key_digest="$(openssl pkey -in "$key" -pubout -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)"
        cert_digest="$(openssl x509 -in "$cert" -pubkey -noout 2>/dev/null | openssl pkey -pubin -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)"
        if [[ "$key_digest" != "$cert_digest" ]]; then
            echo "Existing $identity certificate does not match its private key." >&2
            exit 1
        fi
        echo "$identity client certificate and key pair already verify."
        continue
    fi
    if [[ ! -e "$key" && ! -e "$csr" ]]; then
        openssl req -new -newkey rsa:2048 -nodes \
            -keyout "$key" -out "$csr" \
            -subj "/C=MY/ST=Selangor/O=ForgeGuard/OU=IoT Security Laboratory/CN=$identity" \
            >/dev/null 2>&1
    elif [[ ! -f "$key" || ! -f "$csr" ]]; then
        echo "Incomplete $identity key/CSR pair; inspect it before retrying." >&2
        exit 2
    fi
    chmod 600 "$key" "$csr"

    openssl ca -config "$repo_root/pki/ca/openssl.cnf" \
        -extensions v3_client -extfile "$extensions" -days 365 \
        -batch -notext -passin "file:$passphrase_file" \
        -in "$csr" -out "$cert" >/dev/null 2>&1
    chmod 600 "$cert"
    openssl verify -CAfile "$ca_dir/ca.crt" "$cert" >/dev/null

    key_digest="$(openssl pkey -in "$key" -pubout -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)"
    cert_digest="$(openssl x509 -in "$cert" -pubkey -noout 2>/dev/null | openssl pkey -pubin -outform DER 2>/dev/null | sha256sum | cut -d' ' -f1)"
    if [[ "$key_digest" != "$cert_digest" ]]; then
        echo "The $identity certificate does not match its private key." >&2
        exit 1
    fi
    echo "$identity client certificate verified; private key remains in the protected secrets directory."
done
