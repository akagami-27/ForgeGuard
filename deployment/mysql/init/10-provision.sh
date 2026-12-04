#!/bin/bash
# This file must remain non-executable so the MySQL official entrypoint
# sources it and provides docker_process_sql with the root connection.
# Do not set shell options here: the official entrypoint sources this file.
# Its parent shell already enables errexit and pipefail; changing options here
# would affect the rest of the MySQL entrypoint.

die() {
    echo "[forgeguard-mysql-init] $*" >&2
    exit 1
}

: "${MYSQL_DATABASE:?MYSQL_DATABASE must be set by compose}"
: "${MYSQL_ROOT_PASSWORD:?MYSQL_ROOT_PASSWORD_FILE must be configured}"

runtime_password_file=/run/secrets/mobius_runtime_password
migrator_password_file=/run/secrets/mobius_migrator_password
schema_file=/opt/forgeguard/mobiusdb.sql
marker_file=/var/lib/mysql/.forgeguard-mobius-provisioned
schema_sha256=b827c57d1f0d024407165ce80ea0ab0d0fd05c69befb04cbf5382ebf9dcf1418
completion_token="forgeguard-mobius-provisioned:${schema_sha256}"

[[ -r "$runtime_password_file" ]] || die "runtime password secret is unreadable"
[[ -r "$migrator_password_file" ]] || die "migration password secret is unreadable"
[[ -r "$schema_file" ]] || die "Mobius schema file is unreadable"
[[ ! -e "$marker_file" ]] || die "provisioning completion marker already exists; refusing to rerun"

actual_schema_sha256=$(sha256sum "$schema_file" | awk '{print $1}')
[[ "$actual_schema_sha256" == "$schema_sha256" ]] || die "Mobius schema checksum mismatch; refusing import"

runtime_password=$(<"$runtime_password_file")
migrator_password=$(<"$migrator_password_file")

# Hex/base64url-like secrets avoid SQL quoting ambiguity. These values never
# appear in command arguments or emitted logs; SQL is piped to mysql on stdin.
[[ "$runtime_password" =~ ^[A-Za-z0-9_-]{32,}$ ]] || die "runtime secret must be at least 32 URL-safe characters"
[[ "$migrator_password" =~ ^[A-Za-z0-9_-]{32,}$ ]] || die "migration secret must be at least 32 URL-safe characters"
[[ "$runtime_password" != "$migrator_password" ]] || die "runtime and migration secrets must differ"

# mobiusdb.sql contains DROP TABLE statements. Refuse to import unless the
# database has no tables or views, so a rerun cannot overwrite an existing DB.
object_count=$(docker_process_sql --database="$MYSQL_DATABASE" --batch --skip-column-names <<'SQL'
SELECT COUNT(*)
FROM information_schema.tables
WHERE table_schema = DATABASE();
SQL
)
[[ "$object_count" == "0" ]] || die "target database is not empty; refusing Mobius schema import"

docker_process_sql --database="$MYSQL_DATABASE" < "$schema_file"

ledger_count=$(docker_process_sql --database="$MYSQL_DATABASE" --batch --skip-column-names <<'SQL'
SELECT COUNT(*)
FROM schema_migrations;
SQL
)
[[ "$ledger_count" == "19" ]] || die "schema_migrations has an unexpected row count; expected the 19 seeded IDs"

expected_table_count=$(docker_process_sql --database="$MYSQL_DATABASE" --batch --skip-column-names <<'SQL'
SELECT COUNT(*)
FROM information_schema.tables
WHERE table_schema = DATABASE()
  AND table_type = 'BASE TABLE'
  AND table_name IN (
    'acp','acp_audit','ae','cb','cin','cnt','csr','fcnt','grp','hit',
    'lcp','lookup','mgo','mms','nod','schema_migrations','smd','sri','sub'
  );
SQL
)
[[ "$expected_table_count" == "19" ]] || die "schema import is incomplete: expected all 19 Mobius tables"

total_table_count=$(docker_process_sql --database="$MYSQL_DATABASE" --batch --skip-column-names <<'SQL'
SELECT COUNT(*)
FROM information_schema.tables
WHERE table_schema = DATABASE() AND table_type = 'BASE TABLE';
SQL
)
[[ "$total_table_count" == "19" ]] || die "schema import has an unexpected table count; refusing provisioning"

expected_view_count=$(docker_process_sql --database="$MYSQL_DATABASE" --batch --skip-column-names <<'SQL'
SELECT COUNT(*)
FROM information_schema.views
WHERE table_schema = DATABASE()
  AND table_name IN ('cur_info','cur_info2','cur_info3');
SQL
)
[[ "$expected_view_count" == "3" ]] || die "schema import is incomplete: expected all 3 Mobius views"

total_view_count=$(docker_process_sql --database="$MYSQL_DATABASE" --batch --skip-column-names <<'SQL'
SELECT COUNT(*) FROM information_schema.views WHERE table_schema = DATABASE();
SQL
)
[[ "$total_view_count" == "3" ]] || die "schema import has an unexpected view count; refusing provisioning"

expected_ledger_count=$(docker_process_sql --database="$MYSQL_DATABASE" --batch --skip-column-names <<'SQL'
SELECT COUNT(*)
FROM schema_migrations
WHERE id IN (
  '001-lookup-pi-ty-ct-index','002-drop-lookup-pi-index','003-drop-req-table',
  '004-lookup-pi-notcin-index','005-lookup-ct-index-invisible','006-drop-lookup-ct-index',
  '007-acp-audit-table','008-drop-tm-tr-tables','009-widen-cb-srt',
  '011-lookup-cin-attrs','012-lookup-cin-attrs-filled','013-sub-pi-index',
  '014-sub-widen-nu-enc','015-drop-lookup-subl','016-drop-orphan-csr-lookup',
  '017-dedupe-lookup-sri','018-id-columns-collation-bin','019-lookup-sri-unique',
  '020-widen-creator-id'
);
SQL
)
[[ "$expected_ledger_count" == "19" ]] || die "schema_migrations is missing expected IDs or contains an unexpected seed state"

docker_process_sql <<SQL
CREATE USER 'mobius_runtime'@'%' IDENTIFIED BY '${runtime_password}';
GRANT SELECT, INSERT, UPDATE, DELETE ON \`${MYSQL_DATABASE}\`.* TO 'mobius_runtime'@'%';

CREATE USER 'mobius_migrator'@'%' IDENTIFIED BY '${migrator_password}';
GRANT SELECT, INSERT, UPDATE, DELETE, CREATE, ALTER, DROP, INDEX
    ON \`${MYSQL_DATABASE}\`.* TO 'mobius_migrator'@'%';

GRANT SELECT ON performance_schema.global_variables TO 'mobius_migrator'@'%';
GRANT SELECT ON performance_schema.table_io_waits_summary_by_index_usage TO 'mobius_migrator'@'%';
GRANT SELECT ON performance_schema.metadata_locks TO 'mobius_migrator'@'%';
GRANT SELECT ON performance_schema.threads TO 'mobius_migrator'@'%';
GRANT SELECT ON mysql.innodb_index_stats TO 'mobius_migrator'@'%';
SQL

unset runtime_password migrator_password
printf '%s\n' "$completion_token" > "$marker_file"
echo "[forgeguard-mysql-init] schema imported and least-privilege accounts provisioned"
