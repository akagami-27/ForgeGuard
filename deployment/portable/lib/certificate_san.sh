#!/usr/bin/env bash

# OpenSSL's x509 -checkhost/-checkip can return status 0 even when it prints a
# mismatch. Match the explicit positive result and reject the negative phrase.
fg_certificate_san_matches() {
    local cert_file="$1" san_kind="$2" endpoint="$3" result
    [[ -r "$cert_file" ]] || return 1
    case "$san_kind" in
        ip) result="$(openssl x509 -in "$cert_file" -noout -checkip "$endpoint" 2>&1)" || return 1 ;;
        dns) result="$(openssl x509 -in "$cert_file" -noout -checkhost "$endpoint" 2>&1)" || return 1 ;;
        *) return 1 ;;
    esac
    [[ "$result" == *"does match certificate"* && "$result" != *"does NOT match certificate"* ]]
}
