'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..');
const boot = fs.readFileSync(path.join(ROOT, 'mobius', 'db_bootstrap.js'), 'utf8');
const migrate = fs.readFileSync(path.join(ROOT, 'tools', 'migrate.js'), 'utf8');
const facade = fs.readFileSync(path.join(ROOT, 'mobius', 'db', 'index.js'), 'utf8');
const contract = fs.readFileSync(path.join(__dirname, 'db-adapter-contract.test.js'), 'utf8');

test('runtime bootstrap reads existing ledger without DDL or migration execution', () => {
    assert.match(boot, /migrate\.readAppliedIds\(/);
    assert.doesNotMatch(boot, /ensureTable|CREATE\s+TABLE|ALTER\s+TABLE|migrate\.apply\s*\(/i);
    assert.doesNotMatch(boot, /SET\s+PERSIST/i);
});

test('ledger read failure reports diagnostic and leaves safe data-switch fallback', () => {
    assert.match(boot, /migration ledger unavailable; using safe discovery fallback/);
    assert.match(boot, /lookup_has_cin_attrs\s*=\s*applied\.indexOf\('012-lookup-cin-attrs-filled'\)\s*>=\s*0/);
});

test('pending migrations are reported by ID and name for explicit operator application', () => {
    assert.match(boot, /pending\.forEach\(function\s*\(m\)\s*\{\s*console\.log\(\s*'\s*'\s*\+\s*m\.id/);
    assert.match(boot, /m\.description/);
    assert.match(boot, /tools\/migrate\.js --check/);
    assert.doesNotMatch(boot, /migrate\.apply\s*\(/);
});

test('explicit migration engine retains ledger creation and ordering', () => {
    assert.match(migrate, /exports\.ensureTable\s*=\s*function/);
    assert.match(migrate, /CREATE TABLE IF NOT EXISTS schema_migrations/);
    assert.match(migrate, /exports\.apply\s*=\s*function/);
    assert.match(migrate, /exports\.ensureTable\(ctx/);
    assert.match(migrate, /\.sort\(\)/);
});

test('obsolete connection-ceiling API is no longer exposed or required', () => {
    const facadeCode = facade.split('\n').filter((line) => !/^\s*\/\//.test(line)).join('\n');
    assert.doesNotMatch(facadeCode, /ensureConnectionCeiling/);
    assert.doesNotMatch(contract, /ensureConnectionCeiling/);
    const mysql = fs.readFileSync(path.join(ROOT, 'mobius', 'db', 'mysql.js'), 'utf8');
    const sqlite = fs.readFileSync(path.join(ROOT, 'mobius', 'db', 'sqlite.js'), 'utf8');
    assert.doesNotMatch(mysql, /ensureConnectionCeiling|SET\s+PERSIST\s+max_connections/i);
    assert.doesNotMatch(sqlite, /ensureConnectionCeiling/);
});

test('MySQL schema contains and seeds the migration ledger for initial setup', () => {
    const sql = fs.readFileSync(path.join(ROOT, 'mobius', 'db', 'mobiusdb.sql'), 'utf8');
    assert.match(sql, /CREATE TABLE `schema_migrations`/);
    assert.match(sql, /INSERT INTO `schema_migrations`/);
});
