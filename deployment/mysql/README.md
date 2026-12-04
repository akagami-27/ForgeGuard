# ForgeGuard MySQL deployment assets

This directory defines a standalone MySQL service for the ForgeGuard Mobius instance. It is preparation only: no container has been started.

## Architecture

- MySQL uses the pinned `mysql:8.4.13` image.
- MySQL has no published host port. Its named `internal` network is for server-side services only; do not attach IoT devices or the IoT network to it.
- The named volume is `forgeguard_mysql84_data`, dedicated to this database. It does not reference or reuse lab volumes.
- `mobius_runtime` gets database-scoped `SELECT`, `INSERT`, `UPDATE`, and `DELETE` only.
- `mobius_migrator` gets database-scoped DML and schema migration privileges. It receives no permanent global system-variable privilege.
- The Docker root account is for initial provisioning and database administration. Mobius must not use it.

When the future Mobius service is added, attach it to the external network named `forgeguard_mysql_backend` and set `FORGEGUARD_DB_HOST=mysql`, `FORGEGUARD_DB_PORT=3306`, and `FORGEGUARD_DB_USER=mobius_runtime`. Do not connect the IoT network to this backend network.

## Files

- `compose.yaml`: isolated MySQL service, named persistent volume, internal network, and file-backed secret references. No `ports` mapping is defined.
- `mysql.conf.d/forgeguard.cnf`: administrator-controlled durability, isolation, and connection-ceiling settings.
- `init/10-provision.sh`: first-initialization guard, checksum and schema verification, account creation, grants, and final completion marker. It must remain non-executable so the official image entrypoint sources it.
- `.gitignore`: excludes the local `secrets/` directory. Secret values are also covered by the repository-level ignore rule.

## Secrets

Before starting the service, create protected local files:

- `secrets/mysql_root_password`
- `secrets/mobius_runtime_password`
- `secrets/mobius_migrator_password`

Use distinct random values with at least 32 URL-safe characters. The init script validates runtime/operator secret syntax and difference. Never place values in Compose YAML, tracked `.env` files, source control, scripts, shell history, or command-line arguments. The application runtime password must also be entered into Mobius’s existing sealed `dbpass` configuration through its supported configuration workflow.

The official `mysql:8.4.13` image runs its `mysql` OS account as UID/GID `999:999`. Its init entrypoint reads `MYSQL_ROOT_PASSWORD_FILE` while privileged, then switches to `mysql` before it sources `10-provision.sh`; that sourced script reads both Mobius account secrets. For a native Linux host, keep the deployment operator as file owner, set the group to numeric GID `999`, and mode to `0640` for all three files (owner read/write, container group read). For example, after creating the files yourself: `sudo chgrp 999 deployment/mysql/secrets/*` and `chmod 0640 deployment/mysql/secrets/*`. Confirm numerically with `ls -ln`; do not make files world-readable. File-backed Compose secrets are bind mounts, so Compose cannot remap their UID, GID, or mode. On Docker Desktop/WSL, keep them on the WSL Linux filesystem and verify the mounted files are readable by UID/GID 999 before relying on initialization; Windows ACL translation can differ.

## Initial setup

1. Review the secret files, image tag, and MySQL settings. Confirm the named volume and network do not conflict with unrelated Docker resources.
2. Calculate the connection ceiling for the actual Mobius host and configuration (formula below). Update `max_connections` if the assumptions do not hold.
3. Start only this standalone service using this directory as the Compose project directory.
4. On first initialization, the official MySQL image creates the `mobiusdb` database. The provisioning script verifies it has no tables or views, verifies the vendored SQL file checksum, imports the schema, checks all 19 expected tables, all 3 views, and the exact 19 ledger IDs seeded by the dump, then creates the runtime and migration accounts. The fresh-install schema uses `VARCHAR(200)` for every persisted creator ID (`cr`), matching Mobius's identifier limit.
5. Verify account grants and the server variables with an administrator session before attaching Mobius.
6. Configure Mobius with the runtime username and sealed runtime password. Do not put the migration operator username/password in the runtime service environment.

The vendored `mobiusdb.sql` drops and recreates tables and views. The script refuses to import it if the database contains any table or view. Do not run the dump manually against an existing database. It also refuses a changed/truncated schema file by checksum and only writes `.forgeguard-mobius-provisioned` in the data directory after schema checks and all account/grant statements succeed.

### Interrupted initialization and recovery

The official image runs `/docker-entrypoint-initdb.d` scripts only while initializing a new data directory. The healthcheck requires both a valid completion marker and a responsive TCP MySQL server. If initialization stops before the marker is written, the container remains unhealthy; restarting it does not rerun the init script. The empty-database guard remains in place, so do not try to recover by rerunning the schema import against partially created objects.

For a non-disposable database, preserve the named volume. Inspect container logs and health, then use a privileged administrative session to inspect table/view counts, `schema_migrations`, account existence and `SHOW GRANTS`. Reconcile missing accounts or grants manually under review, or restore a verified backup into a separate fresh database. Do not create the completion marker by hand; it represents successful schema verification and provisioning. Do not delete/reset a volume as an automatic recovery step.

Only for a database explicitly confirmed disposable development data may an operator stop this service, inspect the exact `forgeguard_mysql84_data` volume, and remove that one volume after confirming no data must be retained. The fresh-database import guard and schema checksum then apply again on the next initialization. Never use broad volume cleanup.

## Connection ceiling assumptions

Mobius forks `os.cpus().length` workers plus one primary process. Each process creates its own connection pool. `dbConnectionLimit` defaults to 25 per process. `pool_sizing.js` computes:

```text
ceil(connectionLimit * processCount * 1.2 / 100) * 100
```

The configured `max_connections=700` uses the current laptop’s 20 logical CPUs: 20 workers plus one primary means 21 processes. With the default pool cap of 25 per process, the theoretical application maximum is `21 × 25 = 525` connections. `pool_sizing.js` adds 20% headroom (`630`) and rounds up to the next 100 (`700`). This leaves capacity for administration, explicit migration commands, backups, and other clients, though the exact amount depends on concurrent use. Pools open connections on demand, so 525 is a maximum, not the expected steady-state count.

Before deployment, check CPU visibility inside the actual Mobius container and its effective `dbConnectionLimit`; this repository has no `conf.json`, so 25 is the source default. The app uses `os.cpus().length`; a Docker CPU quota may not reduce the reported count. Recompute the formula if CPU count, pool size, replicas, or other client demand differs. MySQL must be configured before Mobius starts; runtime does not raise this value.

The file also sets `innodb_flush_log_at_trx_commit=1` and `transaction_isolation=REPEATABLE-READ`, matching the audited Mobius server settings. These are server administrator responsibilities, not runtime privileges.

## Healthcheck

Compose checks for a well-formed provisioning marker with a 64-character schema checksum, then runs `mysqladmin ping` over TCP to `127.0.0.1:3306`. It accepts markers from prior verified schema imports so operator-applied forward migrations do not invalidate the healthcheck when the persistent container is recreated. The official MySQL image includes `mysqladmin`. The check uses no password or credential-bearing argument. MySQL documents that `mysqladmin ping` exits successfully when the server is running even if authentication is denied; here that is intentional—the check verifies the TCP server is responsive, while the persistent marker separately verifies ForgeGuard provisioning completed. The temporary MySQL init server uses `--skip-networking`, so it cannot pass the TCP part during schema initialization. Healthcheck intervals and grace period allow the first initialization time to complete.

## Runtime and migration privileges

The init script grants runtime only `SELECT, INSERT, UPDATE, DELETE` on `mobiusdb.*`. It grants the migration account those privileges plus `CREATE, ALTER, DROP, INDEX` on `mobiusdb.*`, and selected diagnostic reads for migration checks. These grants are not global. Review actual MySQL `SHOW GRANTS` output during setup.

Migration 010 uses `SET PERSIST` for `innodb_flush_log_at_trx_commit` and `transaction_isolation`. It is not granted automatically. A database administrator must temporarily grant the migration account `SYSTEM_VARIABLES_ADMIN` globally only when deliberately applying migration 010, then revoke it immediately after success. Do not grant `SYSTEM_VARIABLES_ADMIN` or `PERSIST_RO_VARIABLES_ADMIN` to the runtime account or keep temporary migration privileges permanently. Validate the exact MySQL 8.4 privilege behavior before applying migration 010.

Because this service publishes no host port and its network is internal, run explicit migrations inside a Mobius/operator container attached to `forgeguard_mysql_backend` (or the future Mobius service after it joins that network). Inject operator secrets into that one-shot process through a secret manager; do not store them in Compose or Git:

```sh
secret-manager exec --env FORGEGUARD_DB_HOST --env FORGEGUARD_DB_PORT \
  --env FORGEGUARD_DB_USER --env FORGEGUARD_DB_PASSWORD \
  -- node tools/migrate.js --check mysql
```

After reviewing the check output, use `--apply mysql` and optionally `--only <migration-id>`. The CLI overlays `FORGEGUARD_DB_PASSWORD` in an in-memory configuration copy; it does not rewrite `conf.json` or `conf.seal.json`. Scope `FORGEGUARD_DB_USER` to this operator command rather than setting the operator identity in the Mobius runtime service.

Migration `020-widen-creator-id` upgrades existing MySQL databases by widening all `cr` columns to `VARCHAR(200)` while preserving stored values and nullability. Apply it explicitly before using a creator ID longer than the original 45-character limit. It is safe to resume after a partial DDL run because it checks each column and alters only columns that still need widening.

## Backup and restore

The portable operator command `deployment/portable/forgeguard.sh backup` creates a MySQL logical dump, validates its gzip stream, archives the portable persistent volumes, archives runtime configuration and mounted deployment credentials, and writes SHA-256 checksums. The credential/config archive includes the broker and bridge leaf keys and service secrets, so the destination must be encrypted storage with owner-only directory/file permissions. The CA signing key/passphrase and Machine A private-key package are excluded. The MySQL data volume itself is not archived; the logical dump is the MySQL recovery source. Do not pass a password as a command-line argument or print secrets.

For a manual logical backup, create a temporary mode-0600 client option file inside the container from the mounted root secret, run `mysqldump --defaults-extra-file=<temp-file> --single-transaction mobiusdb`, remove the temp file with a shell trap, and redirect stdout to encrypted storage outside the container. Validate the compressed dump and checksums. Test restoration into a separate fresh disposable database/volume using `deployment/portable/RESTORE-TEST.md` before relying on a backup.

For restore, stop or isolate Mobius, create an empty dedicated restore database, and pipe the backup to `mysql --defaults-extra-file=<protected-temp-file> <restore-database>` using the same temporary-option-file pattern. Verify the restored ledger and application data before reconnecting Mobius. A container recreation preserves data when it reuses `forgeguard_mysql84_data`; deleting that volume destroys the database. Keep backups independent of the volume.

For logical restore, restore into an empty dedicated database using an administrator/restore account with the privileges required by the dump. Never restore `mobiusdb.sql` into a live or existing database: it contains `DROP TABLE` and view operations. Coordinate restore downtime and ensure Mobius is stopped or isolated during replacement.

## Safe fresh-development reset

Only reset the dedicated `forgeguard_mysql84_data` volume after confirming the Compose project and exact volume name with `docker volume inspect forgeguard_mysql84_data`. Stop this MySQL service, then remove only that exact volume with `docker volume rm forgeguard_mysql84_data`; do not use `docker compose down -v`, broad `docker volume prune`, wildcard removal, or commands that target other volumes. A reset irreversibly deletes this MySQL database; take and verify a backup first if any data matters. The next first initialization will import the schema again. Never reset IoT lab or unrelated project volumes as part of this workflow.

## Verification limits

These assets have not been tested against a live MySQL server or Docker daemon. In particular, verify MySQL 8.4 grants on the selected `performance_schema` and `mysql.innodb_index_stats` tables, init-entrypoint sourcing behavior, the actual worker count, and migration 010 privileges before deployment.
