'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const lane = require('./_lane');
const migration = require(path.join(lane.ROOT, 'migrations', '020-widen-creator-id.js'));

let f;
let c;
const ctx = () => ({ db: f.db, conn: f.conn, backend: 'mysql' });
const p = (fn) => new Promise((resolve, reject) => fn((err, result) => err ? reject(result) : resolve(result)));

test.before(async () => {
    await lane.fresh();
    f = await lane.facade();
    c = lane.rawConnection(lane.DB_NAME);
});

test.after(async () => {
    if (c) { c.end(); }
    if (f) { await f.close(); }
});

test('020 upgrades 45-character creator columns without losing existing rows and accepts 64 characters', async () => {
    const creatorColumns = await lane.q(c,
        "SELECT table_name FROM information_schema.columns WHERE table_schema=? AND column_name='cr' ORDER BY table_name",
        [lane.DB_NAME]);
    assert.equal(creatorColumns.length, 11);

    for (const row of creatorColumns) {
        const table = row.table_name || row.TABLE_NAME;
        await lane.q(c, 'ALTER TABLE `' + table.replace(/`/g, '``') +
            '` MODIFY `cr` varchar(45) CHARACTER SET utf8mb3 COLLATE utf8mb3_bin ' +
            (['acp_audit', 'fcnt', 'mgo', 'mms', 'nod', 'smd', 'sub'].includes(table)
                ? 'NULL DEFAULT NULL' : 'NOT NULL'));
    }

    const oldCreator = 'c'.repeat(45);
    await lane.q(c, "INSERT INTO lookup (pi,ri,ty,ct,st,rn,lt,et,acpi,lbl,at,aa,sri,spi) " +
        "VALUES ('/Test','fg020-root',3,'20261204T000000',0,'fg020-root','20261204T000000',''," +
        "'[]','[]','[]','[]','fg020-short','/Test')");
    await lane.q(c, "INSERT INTO cnt (ri,cr,mni,mbs,mia,cni,cbs,li,`or`) " +
        "VALUES ('fg020-root',?,10,65536,0,0,0,'','')", [oldCreator]);

    const applied = await p((cb) => migration.up(ctx(), cb));
    assert.equal(applied.affectedRows, creatorColumns.length);

    const preserved = await lane.q(c, "SELECT cr FROM cnt WHERE ri='fg020-root'");
    assert.equal(preserved[0].cr, oldCreator, 'existing creator data changed during widening');
    const type = await lane.q(c,
        "SELECT column_type FROM information_schema.columns WHERE table_schema=? AND table_name='cnt' AND column_name='cr'",
        [lane.DB_NAME]);
    assert.equal(String(type[0].column_type || type[0].COLUMN_TYPE).toLowerCase(), 'varchar(200)');

    const creator64 = 's'.repeat(64);
    await lane.q(c, "UPDATE cnt SET cr=? WHERE ri='fg020-root'", [creator64]);
    const accepted = await lane.q(c, "SELECT cr,CHAR_LENGTH(cr) AS chars FROM cnt WHERE ri='fg020-root'");
    assert.equal(accepted[0].cr, creator64);
    assert.equal(Number(accepted[0].chars), 64);

    await assert.rejects(
        lane.q(c, "UPDATE cnt SET cr=? WHERE ri='fg020-root'", ['x'.repeat(201)]),
        (err) => err && (err.errno === 1406 || err.code === 'ER_DATA_TOO_LONG') && err.sqlState === '22001'
    );

    await lane.q(c, "DELETE FROM lookup WHERE ri='fg020-root'");
});
