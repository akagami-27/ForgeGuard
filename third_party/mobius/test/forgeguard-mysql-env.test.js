'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');

const ENV_KEYS = ['FORGEGUARD_DB_HOST', 'FORGEGUARD_DB_PORT', 'FORGEGUARD_DB_USER'];
const DRIVER = 'mysql2';

function withPoolCapture(env, conf, fn) {
    const savedEnv = Object.fromEntries(ENV_KEYS.map((key) => [key, process.env[key]]));
    for (const key of ENV_KEYS) {
        if (Object.prototype.hasOwnProperty.call(env, key)) process.env[key] = env[key];
        else delete process.env[key];
    }

    const mysql = { createPool: null };
    const originalLoad = Module._load;
    let captured = null;
    let createCount = 0;
    mysql.createPool = (config) => { createCount++; captured = config; return { fake: true }; };
    Module._load = function (request, parent, isMain) {
        return request === DRIVER ? mysql : originalLoad.call(this, request, parent, isMain);
    };

    try {
        const adapterPath = require.resolve('../mobius/db/mysql');
        delete require.cache[adapterPath];
        const adapter = require(adapterPath);
        adapter.applyConf(conf || {});
        let result;
        adapter.connect((code) => { result = code; });
        fn({ captured, createCount, result });
    } finally {
        Module._load = originalLoad;
        delete require.cache[require.resolve('../mobius/db/mysql')];
        for (const key of ENV_KEYS) {
            if (savedEnv[key] === undefined) delete process.env[key];
            else process.env[key] = savedEnv[key];
        }
    }
}

test('uses backward-compatible defaults when ForgeGuard environment is absent', () => {
    withPoolCapture({}, {}, ({ captured }) => {
        assert.equal(captured.host, 'localhost');
        assert.equal(captured.port, 3306);
        assert.equal(captured.user, 'root');
        assert.equal(captured.database, 'mobiusdb');
    });
});

test('empty port environment value retains the default', () => {
    withPoolCapture({ FORGEGUARD_DB_PORT: '' }, {}, ({ captured }) => {
        assert.equal(captured.port, 3306);
    });
});

test('uses custom ForgeGuard host, port, and user', () => {
    withPoolCapture({
        FORGEGUARD_DB_HOST: 'mysql-service',
        FORGEGUARD_DB_PORT: '3307',
        FORGEGUARD_DB_USER: 'mobius_app'
    }, {}, ({ captured }) => {
        assert.equal(captured.host, 'mysql-service');
        assert.equal(captured.port, 3307);
        assert.equal(captured.user, 'mobius_app');
    });
});

test('rejects malformed and out-of-range ports before creating a pool', async (t) => {
    for (const port of ['abc', '3306x', '0', '-1', '65536', '1.5', ' 3306', '3306 ']) {
        await t.test(JSON.stringify(port), () => {
            withPoolCapture({ FORGEGUARD_DB_PORT: port }, {}, ({ captured, createCount, result }) => {
                assert.equal(captured, null);
                assert.equal(createCount, 0);
                assert.equal(result, '500-5');
            });
        });
    }
});

test('preserves dbName, dbpass, and pool behavior from Mobius configuration', () => {
    withPoolCapture({ FORGEGUARD_DB_HOST: 'db.internal' }, {
        dbName: 'forgeguard_mobius',
        dbpass: 'private-test-value'
    }, ({ captured }) => {
        assert.equal(captured.host, 'db.internal');
        assert.equal(captured.database, 'forgeguard_mobius');
        assert.equal(captured.password === 'private-test-value', true);
        assert.equal(captured.connectionLimit, 100);
        assert.equal(captured.queueLimit, 0);
    });
});
