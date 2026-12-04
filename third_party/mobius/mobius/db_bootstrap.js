'use strict';
// Startup reads migration state only. Schema migrations are applied explicitly with tools/migrate.js.

var migrate = require('../tools/migrate');
var db = require('./db');

// Sets data-state switches from the migration ledger. Workers call this too because run() is primary-only.
function set_data_switches(applied) {
    global.lookup_has_cin_attrs = applied.indexOf('012-lookup-cin-attrs-filled') >= 0;
    if (global.lookup_has_cin_attrs) {
        console.log('[db_bootstrap] lookup CIN attributes backfill is recorded as complete');
    }
}

// Read only the migration state; an unreadable ledger leaves the safe, slower path selected.
exports.readDataSwitches = function (callback) {
    var done = function () { if (callback) { callback(null); } };

    db.getConnection(function (code, connection) {
        if (code !== '200' || !connection) { return done(); }
        var ctx = { db: db, conn: connection, backend: db.backendName() };
        migrate.readAppliedIds(ctx, function (aerr, applied) {
                if (!aerr) { set_data_switches(applied || []); }
                db.release(connection);
                done();
        });
    });
};

// Primary startup hook. It never applies migrations or changes server variables.
exports.run = function (callback) {
    var all;
    try { all = migrate.loadMigrations(); }
    catch (e) {
        console.error('[db_bootstrap] migrations could not be read: ' + ((e && e.message) || e));
        return callback(null);
    }

    db.getConnection(function (code, connection) {
        if (code !== '200' || !connection) {
            console.error('[db_bootstrap] connection unavailable; migration startup check skipped');
            return callback(null);
        }

        var ctx = { db: db, conn: connection, backend: db.backendName() };
        migrate.readAppliedIds(ctx, function (aerr, applied) {
                if (aerr) {
                    console.error('[db_bootstrap] migration ledger unavailable; using safe discovery fallback');
                    db.release(connection);
                    return callback(null);
                }
                applied = applied || [];
                set_data_switches(applied);
                var pending = migrate.pending(all, applied, ctx.backend);
                if (pending.length > 0) {
                    console.log('[db_bootstrap] pending migrations; review and apply explicitly as operator:');
                    pending.forEach(function (m) { console.log('    ' + m.id + ' — ' + m.description); });
                    console.log('    node tools/migrate.js --check ' + ctx.backend + ' then --apply ' + ctx.backend);
                }
                db.release(connection);
                callback(null);
        });
    });
};
