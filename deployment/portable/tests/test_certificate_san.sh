#!/usr/bin/env bash
set -Eeuo pipefail
umask 077

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
. "$SCRIPT_DIR/lib/certificate_san.sh"
tmp="$(mktemp -d "${TMPDIR:-/tmp}/forgeguard-san-test.XXXXXX")"
trap 'rm -rf -- "$tmp"' EXIT

openssl req -x509 -newkey rsa:2048 -nodes -days 1 \
    -keyout "$tmp/test.key" -out "$tmp/test.crt" \
    -subj '/CN=forgeguard-san-test' \
    -addext 'subjectAltName=DNS:broker.test.invalid,IP:192.0.2.10' \
    >/dev/null 2>&1

fg_certificate_san_matches "$tmp/test.crt" dns broker.test.invalid
fg_certificate_san_matches "$tmp/test.crt" ip 192.0.2.10
if fg_certificate_san_matches "$tmp/test.crt" ip 192.0.2.11; then
    echo 'FAIL: mismatched IP SAN was accepted' >&2
    exit 1
fi
if fg_certificate_san_matches "$tmp/test.crt" dns wrong.test.invalid; then
    echo 'FAIL: mismatched DNS SAN was accepted' >&2
    exit 1
fi
if fg_certificate_san_matches "$tmp/test.crt" unsupported broker.test.invalid; then
    echo 'FAIL: unsupported SAN kind was accepted' >&2
    exit 1
fi
echo 'PASS: matching DNS/IP SANs accepted; mismatches and unsupported SAN kind rejected'
