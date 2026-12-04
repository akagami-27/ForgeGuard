# ForgeGuard PKI v2 preparation

The separate CA v2 was generated on 2026-12-04. Its RSA-4096 encrypted key,
root certificate, signing database, and two issued client certificates are
outside Git at `~/ForgeGuard-secrets/ca-v2/`. The broker CSR is prepared but
unsigned until the friend's actual LAN hostname or reserved IP is confirmed.
The original `~/ForgeGuard-secrets/ca/` and its configuration remain untouched.

## Layout

The external directory is initialized with mode `700`; its database files use
mode `600`.

```text
~/ForgeGuard-secrets/ca-v2/
├── ca.crt                 # public root certificate
├── index.txt              # two issued client identities
├── serial                 # next value 2002
├── crlnumber              # next CRL number 2000
├── certs/
├── crl/
├── csr/                   # three verified CSRs
├── issued/                # issued public leaf certificates
├── newcerts/              # OpenSSL CA database copies
└── private/
    └── ca-v2.key          # encrypted private CA key; never distribute
```

The passphrase file is also under `private/` at
`ca-v2/private/ca-v2-passphrase` (mode `600`).

The repository holds only the CA configuration and public extension policy:

- `openssl.cnf`: v2-only OpenSSL CA database and root settings.
- `extensions/broker-server.cnf`: server-auth certificate policy; SAN is
  intentionally unfinished until the friend's LAN endpoint is verified.
- `extensions/machine-a-client.cnf`: client-auth certificate for CN
  `machine-a`.
- `extensions/telemetry-bridge-client.cnf`: distinct client-auth certificate
  for CN `telemetry-bridge`.

The legacy `pki/broker/broker-ext.cnf` profile contains the earlier lab DNS
name and loopback address. It is not used by the portable deployment and must
not be used for the friend's broker certificate. The v2 issuance script builds
a temporary reviewed extension file containing `DNS:mosquitto` and only the
confirmed endpoint SAN.

## CA generation (completed; do not rerun)

Run on the trusted CA operator's machine, not the ESP32 or broker service host.
The encrypted private key and its passphrase must never enter Git. The
passphrase remains in the owner-only external file at
`~/ForgeGuard-secrets/ca-v2/private/ca-v2-passphrase` for operator signing.

```bash
export FORGEGUARD_CA_V2="$HOME/ForgeGuard-secrets/ca-v2"
umask 077
openssl genpkey -algorithm RSA -pkeyopt rsa_keygen_bits:4096 \
  -aes-256-cbc -pass file:"$FORGEGUARD_CA_V2/private/ca-v2-passphrase" \
  -out "$FORGEGUARD_CA_V2/private/ca-v2.key"
chmod 600 "$FORGEGUARD_CA_V2/private/ca-v2.key"
openssl req -config pki/ca-v2/openssl.cnf \
  -key "$FORGEGUARD_CA_V2/private/ca-v2.key" \
  -passin file:"$FORGEGUARD_CA_V2/private/ca-v2-passphrase" -new -x509 \
  -days 3650 -sha256 -extensions v3_ca \
  -out "$FORGEGUARD_CA_V2/ca.crt"
chmod 644 "$FORGEGUARD_CA_V2/ca.crt"
```

The commands above document the completed setup; do not rerun them over the
existing CA files. The `openssl.cnf` file resolves database, serial,
certificate, CRL, and private-key paths from `FORGEGUARD_CA_V2`, which must
point exactly to the v2 directory.

## Generated leaf identities

Each identity has an independent RSA-2048 key with mode `600`; each CSR is
mode `600`. Private keys are outside Git on the trusted operator's current
machine. Protect them during transfer to the friend/device; never transfer the
CA key. Do not rerun key-generation commands over these files.

| Identity | Private key | CSR | Certificate |
|---|---|---|---|
| Broker | `~/ForgeGuard-secrets/broker-v2/broker.key` | `ca-v2/csr/broker.csr` | Pending SAN |
| Machine A | `~/ForgeGuard-secrets/clients-v2/machine-a.key` | `ca-v2/csr/machine-a.csr` | `ca-v2/issued/machine-a.crt` |
| Telemetry Bridge | `~/ForgeGuard-secrets/clients-v2/telemetry-bridge.key` | `ca-v2/csr/telemetry-bridge.csr` | `ca-v2/issued/telemetry-bridge.crt` |

Machine A and bridge certificates are CA-signed with `clientAuth`, distinct
CNs, and their configured DNS SANs. The broker signing profile uses
`serverAuth`; its SAN list is intentionally still empty. No firmware or runtime
configuration was changed.

## Broker SAN decision required before signing

Do not sign `broker-server.cnf` while its `[broker_san]` section is empty.
First verify the friend's actual network and configure either:

- a stable private DNS name resolvable by the ESP32, then add its exact name as
  `DNS.1`; or
- a DHCP-reserved private LAN address, then add that exact address as `IP.1`
  and configure the ESP32 to connect to it.

If both are used, include both verified SAN entries. Do not use the current
laptop's address, a public IP, a guessed hostname, or a wildcard. Do not add a
router port-forward; allow MQTT only from the trusted private LAN.

## Broker signing (blocked pending verified LAN endpoint)

The endpoint has not been provided or verified, so broker issuance is **BLOCKED
BY EXTERNAL INPUT**. Do not edit the existing portable deployment settings or
sign using a guessed SAN. After the friend confirms a DHCP reservation or
private DNS record, the trusted CA operator can run the checked issuance
workflow on the CA operator's machine. The script reads the passphrase from
the existing mode-`600` file; it never asks for the value on the command line
or copies the CA key to the deployment laptop.

After independent endpoint confirmation, first inspect the existing CSR and
key metadata without printing their contents. Then explicitly acknowledge the
verification and invoke the script with the exact endpoint (replace the
placeholder only after confirmation):

```bash
FORGEGUARD_ENDPOINT_VERIFIED=YES ./pki/ca-v2/issue-broker-certificate.sh '<confirmed-reserved-private-IP-or-private-DNS-name>'
```

The script refuses to overwrite a previously issued broker certificate. It
checks the CA and broker key/CSR matches, CSR signature, passphrase unlock,
endpoint format, and emits `DNS:mosquitto` plus the confirmed endpoint SAN,
`serverAuth`, and `CA:FALSE`. It writes to the v2 CA `issued/` directory. Do
not alter the old CA, existing broker profiles or deployment configuration.
The signing transaction updates the v2 CA database and serial as expected.

After issuance and again after copying the leaf package, verify it without
printing key material:

```bash
./pki/ca-v2/verify-broker-certificate.sh \
  "$HOME/ForgeGuard-secrets/ca-v2/issued/broker.crt" \
  "$HOME/ForgeGuard-secrets/broker-v2/broker.key" \
  "$HOME/ForgeGuard-secrets/ca-v2/ca.crt" \
  '<same-confirmed-endpoint>'
```

The verification script checks chain/purpose, `DNS:mosquitto`, endpoint SAN,
serverAuth, CA:FALSE, certificate/private-key correspondence and more than 30
days of remaining validity. Do not run either script until the actual endpoint
is supplied and verified.

`copy_extensions = none` in the CA profile prevents CSR-supplied extensions
from overriding the reviewed extension file used by the issuance script.

## Coexistence, migration, and rollback

Keep the old CA and its files unchanged. During an approved overlap, a separate
trust bundle may contain both public CA certificates. Clients use that bundle
to verify the broker; Mosquitto uses it to verify old and v2 client
certificates. Keep the existing lab profile untouched and prepare a separate
v2 Mosquitto profile. After Machine A and the bridge are verified on v2, remove
the old root from the production trust bundle.

Back up the complete v2 CA state (private key, certificate, database, serial,
CRL state, and `newcerts`) before issuance and after each signing operation.
Back up leaf keys and the exact broker/bridge configuration separately. Store
backups encrypted and offline. Record checksums without printing key material
and verify a test restore before migration.

For rollback, disable the v2 listener and restore the saved broker
configuration and trust bundle. Keep all v2 files for diagnosis; do not delete
or overwrite the old CA. Existing old certificates can restore lab tests, but
they cannot authenticate v2 Machine A or bridge credentials. Do not claim a
production rollback to old credentials unless those clients were explicitly
issued under the old CA.

## Files to update only after certificate verification and separate approval

- Add a new Mosquitto v2 profile with the verified broker SAN, v2 broker
  certificate/key paths, trust bundle, and the existing restricted ACL.
- Set the bridge MQTT hostname, port, CA bundle, bridge certificate, and bridge
  key through protected local environment settings.
- Populate the ignored local Machine A secrets header with the v2 public CA,
  Machine A certificate/key, and the verified broker endpoint. Do not edit
  Machine A V3/V4 source as part of CA preparation.
- Keep Mobius ingestion on a dedicated non-superuser origin with a reviewed
  ACP policy.

No runtime configuration, firmware, or service was changed. The CA v2 files
and signing database were intentionally created/updated as described above.
