'use strict';

// oneM2M creator IDs come from X-M2M-Origin. Mobius accepts IDs up to 200
// characters (name_limits.ID_MAX), while the original schema capped persisted
// cr columns at 45. Widen every creator column so all resource types follow
// the same identifier limit. This migration is explicit and idempotent so a
// partially completed sequence can safely be resumed.

var TARGET = 'varchar(200)';

function readColumns(ctx, cb) {
    ctx.db.run(ctx.db.raw(
        "SELECT table_name AS t, column_name AS c, column_type AS ty, " +
        "is_nullable AS nul, collation_name AS coll " +
        "FROM information_schema.columns " +
        "WHERE table_schema = DATABASE() AND column_name = 'cr' " +
        "AND data_type = 'varchar' ORDER BY table_name"), ctx.conn,
        function (err, rows) {
            if (err) { return cb(err, rows); }
            cb(null, (rows || []).map(function (r) {
                return {
                    table: r.t || r.T,
                    type: String(r.ty || r.TY).toLowerCase(),
                    nullable: String(r.nul || r.NUL).toUpperCase() === 'YES',
                    coll: String(r.coll || r.COLL || '')
                };
            }));
        });
}

function plan(columns) {
    return columns.filter(function (column) {
        return column.type !== TARGET;
    }).map(function (column) {
        var table = '`' + String(column.table).replace(/`/g, '``') + '`';
        return {
            table: column.table,
            sql: 'ALTER TABLE ' + table + ' MODIFY `cr` ' + TARGET +
                 ' CHARACTER SET utf8mb3 COLLATE utf8mb3_bin ' +
                 (column.nullable ? 'NULL DEFAULT NULL' : 'NOT NULL')
        };
    });
}

module.exports = {
    id: '020-widen-creator-id',
    description: 'Widen every persisted creator ID column to varchar(200)',
    backends: ['mysql'],

    inspect: function (ctx, cb) {
        readColumns(ctx, function (err, columns) {
            if (err) { return cb(err, null); }
            var changes = plan(columns);
            if (changes.length === 0) {
                return cb(null, 'All cr columns are already varchar(200)');
            }
            cb(null, changes.map(function (change) {
                return change.table + '.cr ' + TARGET;
            }).join(', '));
        });
    },

    up: function (ctx, cb) {
        readColumns(ctx, function (err, columns) {
            if (err) { return cb(err, columns); }
            var changes = plan(columns);
            (function next(index, done) {
                if (index >= changes.length) { return cb(null, { affectedRows: done }); }
                ctx.db.run(ctx.db.raw(changes[index].sql), ctx.conn,
                    function (alterErr, result) {
                        if (alterErr) { return cb(alterErr, result); }
                        next(index + 1, done + 1);
                    }, { timeoutMs: 0 });
            })(0, 0);
        });
    },

    // Exported for database-free tests; this computes statements only.
    plan: plan
};
