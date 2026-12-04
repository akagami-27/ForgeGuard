# Disposable ForgeGuard backup/restore test

This procedure is for a maintenance window on an operator-controlled host. It
uses unique disposable Docker names and never attaches to the ForgeGuard
production volumes or networks. Do not use a production Compose project name.
The full test requires Docker Engine, `mysql:8.4.13`, a recent SQLite-capable
bridge image, and a completed `forgeguard.sh backup` output directory. The
backup directory must reside on encrypted storage because the credential
archive contains private deployment keys and secret files (but never the CA
signing key/passphrase).

## Preflight and integrity

1. Copy one backup set to a protected disposable-test staging directory.
2. Verify it without printing file contents:

   ```sh
   cd /protected/staging/forgeguard-<timestamp>
   sha256sum -c SHA256SUMS
   gzip -t mobiusdb.sql.gz forgeguard-sensitive-config.tar.gz
   tar -tzf forgeguard-sensitive-config.tar.gz >/dev/null
   ```

3. Check that the database dump is non-empty and that its header identifies
   `mobiusdb`. Do not pipe the dump to terminal output.
4. Generate a unique suffix and confirm that no Docker object with the chosen
   `fg-restore-test-<suffix>` name exists. Abort on any collision.

## MySQL logical restore

Use a new named volume with the unique restore-test prefix, no published ports,
and a temporary root secret file mode `600`. Never reuse
`forgeguard_mysql84_data` or `forgeguard_mysql_backend`.

1. Create the disposable volume and a one-shot MySQL 8.4.13 container attached
   only to that volume. Mount the root secret read-only at
   `/run/secrets/root`; do not put its value in environment variables or a
   command argument. Wait for the temporary server's local socket to respond.
2. Inside the disposable container, create a mode-`600` client option file by
   concatenating the mounted secret into the protected file. Use that file with
   `mysqldump`/`mysql`; remove it with a shell trap. Do not echo it.
3. Restore `mobiusdb.sql.gz` into the empty disposable MySQL instance using
   `gzip -dc ... | docker exec -i <disposable-container> mysql
   --defaults-extra-file=/run/restore/client.cnf`. The dump was created with
   `--databases mobiusdb`, so it should recreate that database only inside this
   new isolated instance.
4. Verify with read-only SQL that `schema_migrations` exists, migration rows
   are present, expected tables/views exist, and a representative record count
   is non-zero. Record counts only; do not print telemetry or credentials.
5. Take a second logical dump and compare schema/data checksums or normalized
   counts to the original restore. Preserve both logs and `sha256sum` output in
   the protected test record.

Do not run the destructive `mobiusdb.sql` vendor bootstrap against a populated
database. This procedure restores a backup into a fresh disposable instance.

## Portable volume archives

For each archive named in `MANIFEST.txt`, create a new unique disposable volume
and extract the archive into it using a pinned, already available utility
image. Verify the archive checksum before extraction and list its paths before
writing. Inspect bridge SQLite state with `PRAGMA integrity_check` in
read-only mode. For Node-RED, Grafana, and Mosquitto, verify expected files and
permissions without modifying the original archive. A full application-level
restore acceptance additionally requires a disposable Compose override that
renames every volume and network and supplies temporary certificates and
secrets; do not use the production Compose names or production `.env`.

## Cleanup and acceptance record

Only after recording results, remove the exact disposable container and volume
names created for this procedure. Inspect each name before removal; never run
`docker volume prune`, `docker compose down -v`, wildcard deletion, or any
cleanup against a ForgeGuard production resource. If any step fails, preserve
the disposable artifacts for diagnosis and mark restore acceptance failed.

Record the date, image digest, archive checksum result, restored schema
counts, SQLite integrity result, container/volume names, and limitations. A
successful file checksum alone is not restore acceptance. No restore test has
been performed as part of the repository-only remediation unless explicit
runtime evidence is recorded here.
