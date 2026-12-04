# ForgeGuard Mobius MySQL connection settings

Mobius accepts these optional environment variables for MySQL connection coordinates:

| Variable | Default | Purpose |
| --- | --- | --- |
| `FORGEGUARD_DB_HOST` | `localhost` | MySQL service hostname |
| `FORGEGUARD_DB_PORT` | `3306` | MySQL TCP port (integer 1-65535) |
| `FORGEGUARD_DB_USER` | `root` | MySQL username |

Example service environment in Docker Compose:

```yaml
environment:
  FORGEGUARD_DB_HOST: mysql
  FORGEGUARD_DB_PORT: "3306"
  FORGEGUARD_DB_USER: mobius_runtime
```

The database name (`dbName`) and normal runtime password (`dbpass`) remain managed through Mobius configuration. In particular, the runtime ignores `FORGEGUARD_DB_PASSWORD` and continues to use the sealed `dbpass` value. If the host, port, or user variables are absent, the existing `localhost:3306` and `root` defaults apply.

## Separate migration operator credentials

`tools/migrate.js` is an explicit operator command. It reads the sealed Mobius configuration, then makes an in-memory copy for that invocation. If `FORGEGUARD_DB_PASSWORD` is set, it overrides `dbpass` only in that copy. The existing host, port, and username variables also apply to the migration process. The runtime process does not apply the migration password override. No configuration or seal files are rewritten, and the operator password is not stored by the command after it exits.

Supply operator credentials only to the one-shot command through a secret manager. For example, with a secret manager that injects the four environment variables into the child process:

```sh
secret-manager exec --env FORGEGUARD_DB_HOST --env FORGEGUARD_DB_PORT \
  --env FORGEGUARD_DB_USER --env FORGEGUARD_DB_PASSWORD \
  -- node tools/migrate.js --check mysql
```

For an approved migration, use the same scoped environment with `--apply mysql` and optionally `--only <migration-id>`. Do not put operator passwords in Docker Compose files, shell history, scripts, source control, or command-line arguments. Do not set the operator username in the Mobius runtime service environment; scope operator variables to the one-shot migration command. Host, port, and username are ordinary environment values; password is used only by the explicit migration CLI overlay.

## Runtime and migration separation

The Mobius runtime reads the existing `schema_migrations` ledger to select its safe data-switch behavior. It does not create the ledger, apply pending migrations, or change MySQL server variables. If the ledger is missing or cannot be read, startup logs a diagnostic and uses the safe fallback; it does not mark migrations complete.

The initial schema import creates and seeds `schema_migrations`. Import `mobius/db/mobiusdb.sql` only into a newly provisioned, empty Mobius database. **Do not import it into an existing database:** the SQL drops and recreates tables. The SQLite schema also initializes its ledger as part of its own database setup.

### Creator ID width correction

Mobius stores the oneM2M creator ID (`cr`) from `X-M2M-Origin`. The ForgeGuard configuration uses a 64-character `superUser`, while the original Mobius schema limited creator columns to 45 characters. Migration `020-widen-creator-id` widens every MySQL `cr` column to `VARCHAR(200)`, matching Mobius's configured identifier limit, and preserves existing rows and nullability. Fresh-install schema reflects the same width and seeds migration 020 in the ledger. Existing databases must apply this migration explicitly with the migration operator before creating resources under a creator ID longer than 45 characters.

If the ledger is missing, an operator must initialize it with the explicit migration command (which creates the ledger if necessary), then inspect and apply pending migrations:

```sh
node tools/migrate.js --check mysql
node tools/migrate.js --apply mysql
```

Run migrations with the operator credentials described above, not the restricted runtime account. The runtime account needs read access to `schema_migrations` and normal Mobius data access; it does not need DDL or server-variable privileges for bootstrap. MySQL administrators must configure `max_connections` adequately before starting Mobius.
