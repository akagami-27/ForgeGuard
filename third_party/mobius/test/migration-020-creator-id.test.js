'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const migration = require('../migrations/020-widen-creator-id');

function columns() {
    return [
        { table: 'cnt', type: 'varchar(45)', nullable: false, coll: 'utf8mb3_bin' },
        { table: 'cin', type: 'varchar(45)', nullable: false, coll: 'utf8mb3_bin' },
        { table: 'acp_audit', type: 'varchar(45)', nullable: true, coll: 'utf8mb3_bin' },
        { table: 'mms', type: 'varchar(200)', nullable: true, coll: 'utf8mb3_bin' }
    ];
}

function catalogRows() {
    return [
        { t: 'cnt', ty: 'varchar(45)', nul: 'NO', coll: 'utf8mb3_bin' },
        { t: 'cin', ty: 'varchar(45)', nul: 'NO', coll: 'utf8mb3_bin' },
        { t: 'acp_audit', ty: 'varchar(45)', nul: 'YES', coll: 'utf8mb3_bin' },
        { t: 'mms', ty: 'varchar(200)', nul: 'YES', coll: 'utf8mb3_bin' }
    ];
}

test('020 plans a forward-only widening for every undersized cr column', () => {
    const plan = migration.plan(columns());
    assert.deepEqual(plan.map((entry) => entry.table), ['cnt', 'cin', 'acp_audit']);
    assert.match(plan[0].sql, /ALTER TABLE `cnt` MODIFY `cr` varchar\(200\).*NOT NULL/);
    assert.match(plan[2].sql, /ALTER TABLE `acp_audit` MODIFY `cr` varchar\(200\).*NULL DEFAULT NULL/);
    assert.ok(plan.every((entry) => /utf8mb3_bin/.test(entry.sql)));
});

test('020 inspects without DDL and reports existing schema drift', async () => {
    const calls = [];
    const ctx = { conn: {}, db: {
        raw: (sql) => sql,
        run: (sql, conn, cb) => {
            calls.push(sql);
            cb(null, catalogRows());
        }
    } };
    const note = await new Promise((resolve, reject) =>
        migration.inspect(ctx, (err, value) => err ? reject(value) : resolve(value)));
    assert.match(note, /cnt\.cr varchar\(200\)/);
    assert.equal(calls.length, 1);
    assert.match(calls[0], /information_schema\.columns/i);
});

test('020 up resumes partial state and executes only missing ALTER statements', async () => {
    const calls = [];
    const ctx = { conn: {}, db: {
        raw: (sql) => sql,
        run: (sql, conn, cb) => {
            calls.push(sql);
            if (/^SELECT/i.test(sql)) { return cb(null, catalogRows()); }
            cb(null, { affectedRows: 0 });
        }
    } };
    const result = await new Promise((resolve, reject) =>
        migration.up(ctx, (err, value) => err ? reject(value) : resolve(value)));
    assert.deepEqual(result, { affectedRows: 3 });
    assert.equal(calls.filter((sql) => /^ALTER TABLE/i.test(sql)).length, 3);
    assert.equal(calls.some((sql) => /mms/.test(sql)), false, 'already widened column was altered again');
});

test('020 quotes catalog identifiers before placing them in ALTER statements', () => {
    const [entry] = migration.plan([
        { table: 'cnt`; DROP TABLE lookup; --', type: 'varchar(45)', nullable: false }
    ]);
    assert.match(entry.sql, /^ALTER TABLE `cnt``; DROP TABLE lookup; --` MODIFY/);
});
