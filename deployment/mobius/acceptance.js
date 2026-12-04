'use strict';

// Run in a disposable Node container attached only to forgeguard_mysql_backend.
// The client reads the sealed config for its oneM2M test origin and never logs it.

const fs = require('node:fs');

const phase = process.argv[2];
const stateFile = '/state/state.json';
const config = JSON.parse(fs.readFileSync('/config/conf.json', 'utf8'));
const origin = config.superUser;
const base = config.cseBase || 'ForgeGuard';
const host = process.env.FORGEGUARD_CSE_HOST || 'mobius';
const port = Number(process.env.FORGEGUARD_CSE_PORT || 7579);
const root = 'http://' + host + ':' + port + '/' + encodeURIComponent(base);

if (!origin) {
    console.error('Mobius superUser is missing from sealed config.');
    process.exit(1);
}

function request(method, resourcePath, body, type) {
    const headers = {
        Accept: 'application/json',
        'X-M2M-Origin': origin,
        'X-M2M-RI': 'fg-' + Date.now() + '-' + Math.random().toString(16).slice(2),
        'X-M2M-RVI': '2a'
    };
    const options = { method, headers };
    if (body !== undefined) {
        headers['Content-Type'] = 'application/json;ty=' + type;
        options.body = JSON.stringify(body);
    }
    return fetch(resourcePath, options).then(async (response) => {
        const text = await response.text();
        let json = null;
        try { json = text ? JSON.parse(text) : null; } catch (_) {}
        const rsc = response.headers.get('x-m2m-rsc') || '';
        if (!response.ok) {
            throw new Error(method + ' ' + resourcePath + ': HTTP ' + response.status +
                            ', RSC ' + (rsc || 'absent'));
        }
        return { response, json, rsc };
    });
}

function assertOk(value, expected, label) {
    if (expected && expected.indexOf(value.rsc) < 0) {
        throw new Error(label + ': unexpected oneM2M RSC ' + (value.rsc || 'absent'));
    }
}

function bodyFor(json, type) {
    if (!json) { return null; }
    if (json['m2m:' + type]) { return json['m2m:' + type]; }
    if (json['m2m:rce'] && json['m2m:rce']['m2m:' + type]) {
        return json['m2m:rce']['m2m:' + type];
    }
    return null;
}

function resourcePath(state) {
    return root + '/' + encodeURIComponent(state.ae) + '/' +
        encodeURIComponent(state.cnt) + '/' + encodeURIComponent(state.cin || '');
}

async function removeAeIfPresent(state) {
    if (!state.createdAe) { return; }
    try { await request('DELETE', root + '/' + encodeURIComponent(state.ae)); } catch (_) {}
}

async function prepare() {
    const stamp = Date.now().toString(36);
    const state = {
        ae: 'fgphase1ae' + stamp,
        cnt: 'fgphase1cnt' + stamp,
        con: 'forgeguard-phase1-persistence-' + stamp,
        createdAe: false
    };
    fs.mkdirSync('/state', { recursive: true });
    fs.writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });

    try {
        const cse = await request('GET', root);
        assertOk(cse, ['2000'], 'CSE reachability');
        if (!bodyFor(cse.json, 'cb')) {
            throw new Error('CSE reachability: m2m:cb representation missing');
        }
        console.log('CSE reachability and m2m:cb representation passed');

        const ae = await request('POST', root, {
            'm2m:ae': { rn: state.ae, api: 'N.forgeguard.acceptance', rr: true, poa: [], srv: ['2a'] }
        }, 2);
        assertOk(ae, ['2001'], 'AE registration');
        if (!bodyFor(ae.json, 'ae')) {
            throw new Error('AE registration: m2m:ae representation missing');
        }
        state.createdAe = true;
        fs.writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });
        console.log('AE registration passed (' + state.ae + ')');

        const discovery = await request('GET', root + '?fu=1&ty=2');
        assertOk(discovery, ['2000'], 'CSE discovery');
        const uris = bodyFor(discovery.json, 'uril');
        if (!Array.isArray(uris) || !uris.some((uri) => String(uri).endsWith('/' + state.ae))) {
            throw new Error('CSE discovery did not include the registered AE');
        }
        console.log('CSE discovery passed');

        const aePath = root + '/' + encodeURIComponent(state.ae);
        const cnt = await request('POST', aePath, {
            'm2m:cnt': { rn: state.cnt, mni: 10, mbs: 65536 }
        }, 3);
        assertOk(cnt, ['2001'], 'container creation');
        if (!bodyFor(cnt.json, 'cnt')) {
            throw new Error('container creation: m2m:cnt representation missing');
        }
        console.log('container creation passed (' + state.cnt + ')');

        const cntPath = aePath + '/' + encodeURIComponent(state.cnt);
        const cin = await request('POST', cntPath, {
            'm2m:cin': { con: state.con, cnf: 'text/plain:0' }
        }, 4);
        assertOk(cin, ['2001'], 'contentInstance creation');
        const createdCin = bodyFor(cin.json, 'cin');
        if (!createdCin || !createdCin.rn) {
            throw new Error('contentInstance creation: representation or rn missing');
        }
        // ri is the full hierarchical ID; child request URLs need the resource name.
        state.cin = createdCin.rn;
        fs.writeFileSync(stateFile, JSON.stringify(state), { mode: 0o600 });
        console.log('contentInstance creation passed (' + state.cin + ')');

        const retrieved = await request('GET', resourcePath(state));
        assertOk(retrieved, ['2000'], 'contentInstance retrieval');
        const retrievedCin = bodyFor(retrieved.json, 'cin');
        if (!retrievedCin || retrievedCin.con !== state.con || retrievedCin.rn !== state.cin) {
            throw new Error('contentInstance retrieval returned mismatched content or metadata');
        }
        console.log('contentInstance retrieval and metadata passed');
    } catch (err) {
        await removeAeIfPresent(state);
        throw err;
    }
}

async function verifyAndCleanup() {
    const state = JSON.parse(fs.readFileSync(stateFile, 'utf8'));
    const cse = await request('GET', root);
    assertOk(cse, ['2000'], 'post-recreation CSE reachability');
    const retrieved = await request('GET', resourcePath(state));
    assertOk(retrieved, ['2000'], 'post-recreation contentInstance retrieval');
    const cin = bodyFor(retrieved.json, 'cin');
    if (!cin || cin.con !== state.con || cin.rn !== state.cin) {
        throw new Error('contentInstance did not persist across Mobius container recreation');
    }
    console.log('database-backed contentInstance persisted across Mobius container recreation');

    const deleted = await request('DELETE', root + '/' + encodeURIComponent(state.ae));
    assertOk(deleted, ['2002'], 'test AE deletion');
    const after = await request('GET', resourcePath(state)).catch((err) => err);
    if (!(after instanceof Error) && after.rsc !== '4004') {
        throw new Error('test resources remain retrievable after AE deletion');
    }
    fs.unlinkSync(stateFile);
    console.log('test AE and descendants deleted; follow-up retrieval returned not found');
}

Promise.resolve().then(() => {
    if (phase === 'prepare') { return prepare(); }
    if (phase === 'verify-cleanup') { return verifyAndCleanup(); }
    throw new Error('usage: acceptance.js prepare|verify-cleanup');
}).catch((err) => {
    console.error(err.message || 'oneM2M acceptance test failed');
    process.exitCode = 1;
});
