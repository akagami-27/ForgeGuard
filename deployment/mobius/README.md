# Mobius deployment connection settings

Mobius connects to MySQL over the private `forgeguard_mysql_backend` Docker network using the least-privilege `mobius_runtime` account. MySQL 8.4 provisions this account with `caching_sha2_password`.

The Mobius service pins the MySQL server RSA public key through `FORGEGUARD_DB_SERVER_PUBLIC_KEY_FILE`. This allows mysql2 to complete full authentication without retrieving a replaceable key over an unencrypted connection. The PEM file mounted at `/run/forgeguard/mysql-server-public-key.pem` is public material; never copy `private_key.pem` or a CA signing key into this deployment.

The deployment key file in this workspace is copied from the current MySQL data directory. A new or restored MySQL instance can have a different generated RSA key. Before starting Mobius against such an instance, replace `mysql-server-public-key.pem` with that server's `public_key.pem`, verify it is a PEM public key, and record its SHA-256 fingerprint through a trusted operator channel. Do not set `allowPublicKeyRetrieval=true` as a substitute for pinning. Do not use MySQL's auto-generated TLS certificate for strict hostname verification: the current certificate has no `mysql` DNS SAN. A future TLS deployment should provision a server certificate with the correct SAN and distribute its trusted CA certificate to Mobius.

The adapter reads the optional key file path from `FORGEGUARD_DB_SERVER_PUBLIC_KEY_FILE`. Compose configures that path and mounts the public key read-only. The adapter preserves the legacy `500-5` failure callback; acquisition failures continue to log only the structured driver code, errno, and SQL state.
