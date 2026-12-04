'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const migrate = require('../tools/migrate');

function withEnv(values, fn) {
    const names = ['FORGEGUARD_DB_HOST', 'FORGEGUARD_DB_PORT', 'FORGEGUARD_DB_USER', 'FORGEGUARD_DB_PASSWORD'];
    const before = {};
    names.forEach((name) => {
        before[name] = process.env[name];
        if (Object.prototype.hasOwnProperty.call(values, name)) { process.env[name] = values[name]; }
        else { delete process.env[name]; }
    });
    try { return fn(); }
    finally {
        names.forEach((name) => {
            if (before[name] === undefined) { delete process.env[name]; }
            else { process.env[name] = before[name]; }
        });
    }
}

function poolConfig(conf, env, migrationOnly) {
    const originalLoad = Module._load;
    const originalLog = console.log;
    const originalError = console.error;
    const logs = [];
    let captured = null;
    let callbackCode;
    Module._load = function (request, parent, isMain) {
        if (request === 'mysql2') {
            return { createPool: (cfg) => { captured = cfg; return { getConnection() {} }; } };
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    console.log = (...args) => logs.push(args.join(' '));
    console.error = (...args) => logs.push(args.join(' '));
    try {
        delete require.cache[require.resolve('../mobius/db/mysql')];
        const adapter = require('../mobius/db/mysql');
        adapter.applyConf(migrationOnly ? migrate.migrationConf(conf, env) : conf);
        const oldEnv = {};
        ['FORGEGUARD_DB_HOST', 'FORGEGUARD_DB_PORT', 'FORGEGUARD_DB_USER'].forEach((key) => {
            oldEnv[key] = process.env[key];
            if (env[key] === undefined) { delete process.env[key]; }
            else { process.env[key] = env[key]; }
        });
        try { adapter.connect((code) => { callbackCode = code; }); }
        finally {
            ['FORGEGUARD_DB_HOST', 'FORGEGUARD_DB_PORT', 'FORGEGUARD_DB_USER'].forEach((key) => {
                if (oldEnv[key] === undefined) { delete process.env[key]; }
                else { process.env[key] = oldEnv[key]; }
            });
        }
    } finally {
        Module._load = originalLoad;
        console.log = originalLog;
        console.error = originalError;
    }
    return { config: captured, callbackCode, logs };
}

test('runtime continues using sealed dbpass even when migration password is present', () => {
    withEnv({}, () => {
        const result = poolConfig({ dbpass: 'sealed-runtime-secret' },
            { FORGEGUARD_DB_PASSWORD: 'operator-secret' }, false);
        assert.equal(result.config.password, 'sealed-runtime-secret');
        assert.equal(result.config.user, 'root');
    });
});

test('migration-only configuration overlays operator password without changing sealed config', () => {
    withEnv({}, () => {
        const sealed = { db: 'mysql', dbpass: 'sealed-runtime-secret', dbName: 'mobiusdb' };
        const copy = migrate.migrationConf(sealed, { FORGEGUARD_DB_PASSWORD: 'operator-secret' });
        assert.notEqual(copy, sealed);
        assert.equal(copy.dbpass, 'operator-secret');
        assert.equal(sealed.dbpass, 'sealed-runtime-secret');
        const result = poolConfig(sealed, { FORGEGUARD_DB_PASSWORD: 'operator-secret' }, true);
        assert.equal(result.config.password, 'operator-secret');
        assert.equal(sealed.dbpass, 'sealed-runtime-secret');
    });
});

test('migration command host, port and username overrides reach the driver', () => {
    const env = {
        FORGEGUARD_DB_HOST: 'mysql-service',
        FORGEGUARD_DB_PORT: '3307',
        FORGEGUARD_DB_USER: 'mobius_migrator',
        FORGEGUARD_DB_PASSWORD: 'operator-secret'
    };
    const result = poolConfig({ dbpass: 'sealed-runtime-secret' }, env, true);
    assert.equal(result.config.host, 'mysql-service');
    assert.equal(result.config.port, 3307);
    assert.equal(result.config.user, 'mobius_migrator');
    assert.equal(result.config.password, 'operator-secret');
});

test('invalid migration port is rejected before creating a pool', () => {
    const result = poolConfig({ dbpass: 'sealed-runtime-secret' },
        { FORGEGUARD_DB_PORT: '3306x' }, true);
    assert.equal(result.callbackCode, '500-5');
    assert.equal(result.config, null);
});

test('connection diagnostics never contain runtime or operator passwords', () => {
    const result = poolConfig({ dbpass: 'sealed-runtime-secret' }, {
            FORGEGUARD_DB_USER: 'mobius_migrator', FORGEGUARD_DB_PASSWORD: 'operator-secret'
        }, true);
    const output = result.logs.join('\n');
    assert.equal(output.includes('sealed-runtime-secret'), false);
    assert.equal(output.includes('operator-secret'), false);
});

test('migration CLI retains --check, --apply, backend and --only arguments', () => {
    assert.deepEqual(migrate.parseArgs(['--check', 'mysql']),
        { mode: 'check', backend: 'mysql', only: null });
    assert.deepEqual(migrate.parseArgs(['--apply', 'mysql', '--only', '010-server-durability']),
        { mode: 'apply', backend: 'mysql', only: '010-server-durability' });
    assert.equal(migrate.parseArgs(['--apply', '--unknown']), null);
});
