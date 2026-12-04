'use strict';
var assert = require('assert');
var test = require('node:test');
// This suite targets the pure authorization evaluator. Stub infrastructure
// modules so it runs without installing drivers or connecting to a database.
var Module = require('module');
var originalLoad = Module._load;
var sqlStub = {
    select_acp_in: function () {}, select_acp_cnt: function () {},
    select_lookup_acpi_in: function () {}, fold_acpi_list: function (list) { return list; }
};
Module._load = function (request, parent, isMain) {
    if (request === './sql_action' && /mobius[\\/](security|acp_filter)\.js$/.test(parent.filename)) {
        return sqlStub;
    }
    if (request === './acp_observe' && /mobius[\\/]security\.js$/.test(parent.filename)) {
        return { record_decision: function (req, code) { return code; } };
    }
    if (request === 'moment' && /mobius[\\/]security\.js$/.test(parent.filename)) {
        return function () { return { utc: function () { return {
            day: function () { return 0; }, month: function () { return 0; },
            date: function () { return 1; }, hour: function () { return 0; },
            minute: function () { return 0; }, second: function () { return 0; }
        }; } }; };
    }
    if (request === 'ip' && /mobius[\\/]security\.js$/.test(parent.filename)) {
        return { isV4Format: function () { return false; } };
    }
    return originalLoad.call(this, request, parent, isMain);
};
var security = require('../mobius/security');
var acpFilter = require('../mobius/acp_filter');
Module._load = originalLoad;

test('compatibility mode retains creator bypass for ordinary resources', function () {
    global.creator_bypass_policy = 'compatibility';
    assert.strictEqual(security._creator_bypasses('4', 'Cbridge', 'Cbridge'), true);
});

test('restricted mode disables creator bypass for ordinary resources', function () {
    global.creator_bypass_policy = 'restricted';
    assert.strictEqual(security._creator_bypasses('4', 'Cbridge', 'Cbridge'), false);
    assert.strictEqual(security._creator_bypasses('3', 'Cbridge', 'Cbridge'), false);
});

test('restricted mode never bypasses ACP resource pvs checks', function () {
    global.creator_bypass_policy = 'restricted';
    assert.strictEqual(security._creator_bypasses('1', 'Coperator', 'Coperator'), false);
});

test('leading-slash origin remains compatible in identity normalization policy', function () {
    global.creator_bypass_policy = 'compatibility';
    assert.strictEqual(security._creator_bypasses('4', 'Cbridge', '/Cbridge'), false);
});

test('missing policy preserves compatibility and unsupported values fail closed', function () {
    delete global.creator_bypass_policy;
    assert.strictEqual(security._creator_bypasses('4', 'Cowner', 'Cowner'), true);
    global.creator_bypass_policy = 'invalid';
    assert.strictEqual(security._creator_bypasses('4', 'Cowner', 'Cowner'), false);
});

function evaluate(policy, origin, operation, rows, field, fallback) {
    global.creator_bypass_policy = policy;
    return security._evaluate_acp_rows(rows, {
        headers: { 'x-m2m-origin': origin },
        connection: { remoteAddress: '127.0.0.1' }
    }, 'Cbridge', operation, field || 'pv', false, fallback !== false);
}

function check(policy, origin, operation, rows, type, creator) {
    global.creator_bypass_policy = policy;
    global.usesuperuser = 'Croot';
    global.make_internal_ri = function () {};
    sqlStub.select_acp_in = function (connection, acpi, callback) { callback(null, rows); };
    return new Promise(function (resolve) {
        security.check({
            headers: { 'x-m2m-origin': origin },
            url: '/Mobius/ae/cnt/cin',
            db_connection: {}
        }, {}, type || '4', ['acp-bridge'], operation, creator || 'Cbridge', function (code, trace) {
            resolve({ code: code, trace: trace });
        });
    });
}

var bridgeCreateRetrieve = [{ ri: 'acp-bridge', pv: { acr: [
    { acor: ['Cbridge'], acop: 3 }
] }, pvs: { acr: [{ acor: ['Cbridge'], acop: 63 }] } }];

test('restricted bridge can create and retrieve under explicit ACP bits', function () {
    assert.strictEqual(evaluate('restricted', 'Cbridge', '1', bridgeCreateRetrieve).code, '1');
    assert.strictEqual(evaluate('restricted', 'Cbridge', '2', bridgeCreateRetrieve).code, '1');
});

test('central request authorization grants bridge CREATE/RETRIEVE and denies UPDATE/DELETE', async function () {
    // Creating a CIN is authorized against its parent container (type 3).
    assert.strictEqual((await check('restricted', 'Cbridge', '1', bridgeCreateRetrieve, '3', 'Cowner')).code, '1');
    // The resulting CIN (type 4) inherits the same ACP for later operations.
    assert.strictEqual((await check('restricted', 'Cbridge', '2', bridgeCreateRetrieve)).code, '1');
    assert.strictEqual((await check('restricted', 'Cbridge', '4', bridgeCreateRetrieve)).code, '0');
    assert.strictEqual((await check('restricted', 'Cbridge', '8', bridgeCreateRetrieve)).code, '0');
});

test('central authorization preserves superuser bypass and compatibility creator bypass', async function () {
    assert.strictEqual((await check('restricted', 'Croot', '8', [])).code, '1');
    assert.strictEqual((await check('restricted', '/Croot', '8', [])).code, '1');
    assert.strictEqual((await check('compatibility', 'Cbridge', '8', [])).code, '1');
});

test('central authorization applies inherited ACP permissions to ContentInstances', async function () {
    global.creator_bypass_policy = 'restricted';
    global.usesuperuser = 'Croot';
    global.make_internal_ri = function () {};
    sqlStub.select_acp_cnt = function (connection, loop, path, callback) {
        callback(null, ['acp-bridge'], '/Mobius/ae/cnt');
    };
    sqlStub.select_acp_in = function (connection, acpi, callback) { callback(null, bridgeCreateRetrieve); };
    function inheritedCheck(operation) {
        return new Promise(function (resolve) {
            security.check({ headers: { 'x-m2m-origin': 'Cbridge' },
                url: '/Mobius/ae/cnt/cin', db_connection: {} }, {}, '4', [], operation,
                'Cbridge', function (code, trace) { resolve({ code: code, trace: trace }); });
        });
    }
    var retrieve = await inheritedCheck('2');
    var update = await inheritedCheck('4');
    assert.strictEqual(retrieve.code, '1');
    assert.strictEqual(retrieve.trace.source, 'inherited');
    assert.strictEqual(update.code, '0');
    assert.strictEqual(update.trace.source, 'inherited');
});

test('restricted mode cannot regain creator UPDATE/DELETE through the no-ACP default path', async function () {
    global.creator_bypass_policy = 'restricted';
    global.usesuperuser = 'Croot';
    global.useaccesscontrolpolicy = 'disable';
    global.make_internal_ri = function () {};
    sqlStub.select_acp_cnt = function (connection, loop, path, callback) { callback(null, [], null); };
    function noAcp(operation, policy) {
        global.creator_bypass_policy = policy;
        return new Promise(function (resolve) {
            security.check({ headers: { 'x-m2m-origin': 'Cbridge' },
                url: '/Mobius/ae/cnt/cin', db_connection: {} }, {}, '4', [], operation,
                'Cbridge', function (code) { resolve(code); });
        });
    }
    assert.strictEqual(await noAcp('1', 'restricted'), '1');
    assert.strictEqual(await noAcp('2', 'restricted'), '1');
    assert.strictEqual(await noAcp('4', 'restricted'), '0');
    assert.strictEqual(await noAcp('8', 'restricted'), '0');
    assert.strictEqual(await noAcp('8', 'compatibility'), '1');
    global.useaccesscontrolpolicy = 'enable';
    assert.strictEqual(await noAcp('2', 'restricted'), '0');
    assert.strictEqual(await noAcp('2', 'compatibility'), '1');
});

test('ACP creator is still evaluated through pvs, not ordinary creator bypass', async function () {
    var rows = [{ ri: 'acp-self', pv: { acr: [] },
        pvs: { acr: [{ acor: ['Cowner'], acop: 3 }] } }];
    assert.strictEqual((await check('compatibility', 'Cowner', '2', rows, '1', 'Cowner')).code, '1');
    assert.strictEqual((await check('compatibility', 'Cowner', '4', rows, '1', 'Cowner')).code, '0');
});

test('restricted bridge creator cannot update or delete without those ACP bits', function () {
    assert.strictEqual(evaluate('restricted', 'Cbridge', '4', bridgeCreateRetrieve).code, '0');
    assert.strictEqual(evaluate('restricted', 'Cbridge', '8', bridgeCreateRetrieve).code, '0');
});

test('unrelated origin is denied while an explicitly authorized operator is allowed', function () {
    assert.strictEqual(evaluate('restricted', 'Cother', '2', bridgeCreateRetrieve).code, '0');
    var admin = [{ ri: 'acp-admin', pv: { acr: [{ acor: ['Cadmin'], acop: 63 }] } }];
    assert.strictEqual(evaluate('restricted', 'Cadmin', '4', admin).code, '1');
});

test('compatibility mode preserves the ACP creator fallback for rules without acr', function () {
    var noAcr = [{ ri: 'acp-legacy', pv: {} }];
    assert.strictEqual(evaluate('compatibility', 'Cbridge', '8', noAcr).code, '1');
    assert.strictEqual(evaluate('restricted', 'Cbridge', '8', noAcr).code, '0');
});

test('missing mode preserves fallback; malformed mode does not', function () {
    var noAcr = [{ ri: 'acp-legacy', pv: {} }];
    delete global.creator_bypass_policy;
    assert.strictEqual(security._evaluate_acp_rows(noAcr, {
        headers: { 'x-m2m-origin': 'Cbridge' }
    }, 'Cbridge', '8', 'pv', false, true).code, '1');
    global.creator_bypass_policy = 'unexpected';
    assert.strictEqual(security._evaluate_acp_rows(noAcr, {
        headers: { 'x-m2m-origin': 'Cbridge' }
    }, 'Cbridge', '8', 'pv', false, true).code, '0');
});

test('restricted mode denies creator fallback when an ACP reference is missing', function () {
    assert.strictEqual(evaluate('restricted', 'Cbridge', '2', [], 'pv', true).code, '0');
    assert.strictEqual(evaluate('compatibility', 'Cbridge', '2', [], 'pv', true).code, '1');
});

test('ACP self-privileges remain governed by pvs, including for its creator', function () {
    var pvs = [{ ri: 'acp-self', pvs: { acr: [{ acor: ['Cowner'], acop: 3 }] } }];
    assert.strictEqual(evaluate('restricted', 'Cowner', '1', pvs, 'pvs', false).code, '1');
    assert.strictEqual(evaluate('restricted', 'Cowner', '4', pvs, 'pvs', false).code, '0');
});

test('leading-slash origin does not accidentally match a stored creator or ACP origin', function () {
    assert.strictEqual(evaluate('restricted', '/Cbridge', '2', bridgeCreateRetrieve).code, '0');
});

test('discovery ACP filtering cannot re-add a creator denied by restricted policy', async function () {
    global.creator_bypass_policy = 'restricted';
    sqlStub.fold_acpi_list = function (list) { return list; };
    sqlStub.select_acp_in = function (connection, acpi, callback) {
        callback(null, [{ ri: 'acp-bridge', pv: { acr: [{ acor: ['Cbridge'], acop: 3 }] } }]);
    };
    var found = {
        '/Mobius/ae/cnt/cin-1': { ty: '4', cr: 'Cbridge', acpi: ['acp-bridge'] }
    };
    await new Promise(function (resolve, reject) {
        acpFilter.filter_found({}, { headers: { 'x-m2m-origin': 'Cbridge' } }, '/Mobius/ae', found,
            function (err) { if (err) { reject(err); } else { resolve(); } });
    });
    assert.strictEqual(found['/Mobius/ae/cnt/cin-1'], undefined);
});

function applyConfig(config) {
    var fs = require('fs');
    var os = require('os');
    var path = require('path');
    var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'mobius-creator-policy-'));
    var file = path.join(dir, 'conf.json');
    var effectiveConfig = Object.assign({ superUser: 'Croot' }, config);
    fs.writeFileSync(file, JSON.stringify(effectiveConfig));
    var dbStub = { applyConf: function () {}, confSchema: function () { return {}; } };
    Module._load = function (request, parent, isMain) {
        if (parent && /mobius[\\/]conf_load\.js$/.test(parent.filename)) {
            if (request === './db') { return dbStub; }
            if (request === './acp_observe') { return { configure: function () {} }; }
        }
        return originalLoad.call(this, request, parent, isMain);
    };
    delete require.cache[require.resolve('../mobius/conf_load')];
    var load = require('../mobius/conf_load');
    return new Promise(function (resolve, reject) {
        load({ file: file, seal: false }, function (err, applied) {
            Module._load = originalLoad;
            fs.rmSync(dir, { recursive: true, force: true });
            if (err) { reject(err); } else { resolve(applied); }
        });
    });
}

test('configuration loader applies compatibility default and explicit restricted mode', async function () {
    var defaults = await applyConfig({});
    assert.strictEqual(defaults.creatorBypassPolicy, 'compatibility');
    assert.strictEqual(global.creator_bypass_policy, 'compatibility');
    var restricted = await applyConfig({ creatorBypassPolicy: 'restricted' });
    assert.strictEqual(restricted.creatorBypassPolicy, 'restricted');
    assert.strictEqual(global.creator_bypass_policy, 'restricted');
});

test('configuration loader maps unsupported policy values to restricted behavior', async function () {
    var applied = await applyConfig({ creatorBypassPolicy: 'unsupported' });
    assert.strictEqual(applied.creatorBypassPolicy, 'restricted');
    assert.strictEqual(global.creator_bypass_policy, 'restricted');
    assert.strictEqual(security._creator_bypasses('4', 'Cbridge', 'Cbridge'), false);
});
