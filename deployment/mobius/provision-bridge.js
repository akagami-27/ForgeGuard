'use strict';

// Operator-only, one-time provisioning for the production Machine A bridge.
// Reads the admin origin from Mobius configuration, never prints it, and writes
// the generated bridge AE-ID only to a protected external secret directory.

const fs = require('node:fs');

const config = JSON.parse(fs.readFileSync('/config/conf.json', 'utf8'));
const adminOrigin = config.superUser;
const host = process.env.FORGEGUARD_CSE_HOST || 'mobius';
const port = Number(process.env.FORGEGUARD_CSE_PORT || 7579);
const base = config.cseBase || 'ForgeGuard';
const root = 'http://' + host + ':' + port + '/' + encodeURIComponent(base);
const aeName = 'forgeguard-telemetry-bridge';
const acpName = 'forgeguard-machine-a-telemetry-acp';
const cntName = 'machine-a-telemetry';
const originFile = process.env.FORGEGUARD_BRIDGE_ORIGIN_OUTPUT || '/secrets/mobius_bridge_origin';

if (typeof adminOrigin !== 'string' || !adminOrigin) {
    console.error('Mobius operator credential is unavailable.');
    process.exit(2);
}
if (!Number.isInteger(port) || port < 1 || port > 65535) {
    console.error('Mobius CSE port is invalid.');
    process.exit(2);
}

function bodyOf(json, type) {
    if (!json) { return null; }
    return json['m2m:' + type] ||
        (json['m2m:rce'] && json['m2m:rce']['m2m:' + type]) || null;
}

async function request(method, url, origin, body, type) {
    const headers = {
        Accept: 'application/json',
        'X-M2M-Origin': origin,
        'X-M2M-RI': 'fg-provision-' + Date.now() + '-' + Math.random().toString(16).slice(2),
        'X-M2M-RVI': '2a'
    };
    const options = { method, headers };
    if (body !== undefined) {
        headers['Content-Type'] = 'application/json;ty=' + type;
        options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) {}
    return { status: response.status, rsc: response.headers.get('x-m2m-rsc') || '', json };
}

async function run() {
    const secretDirectory = require('node:path').dirname(originFile);
    if (!fs.statSync(secretDirectory).isDirectory()) {
        throw new Error('protected bridge secret directory is unavailable');
    }
    if (fs.existsSync(originFile)) {
        throw new Error('bridge origin secret already exists; refusing to overwrite it');
    }

    const names = [aeName, acpName, cntName];
    for (const name of names) {
        const path = name === cntName
            ? root + '/' + encodeURIComponent(aeName) + '/' + encodeURIComponent(name)
            : root + '/' + encodeURIComponent(name);
        const existing = await request('GET', path, adminOrigin);
        if (existing.status >= 200 && existing.status < 300) {
            throw new Error('a planned Mobius resource already exists; refusing to modify it');
        }
        if (existing.status !== 404 && existing.rsc !== '4004') {
            throw new Error('could not safely establish that a planned Mobius resource is absent');
        }
    }

    let aeCreated = false;
    let acpRi = '';
    let cntCreated = false;
    try {
        const aeResult = await request('POST', root, 'C', {
            'm2m:ae': { rn: aeName, api: 'N.forgeguard.machine-a.bridge', rr: true, poa: [], srv: ['2a'] }
        }, 2);
        const ae = bodyOf(aeResult.json, 'ae');
        const bridgeOrigin = ae && ae.aei;
        if (![200, 201].includes(aeResult.status) || !bridgeOrigin || aeResult.rsc !== '2001') {
            throw new Error('Mobius did not register the dedicated bridge AE');
        }
        aeCreated = true;

        const acpResult = await request('POST', root, adminOrigin, {
            'm2m:acp': {
                rn: acpName,
                pv: { acr: [{ acor: [bridgeOrigin], acop: 3 }] },
                pvs: { acr: [{ acor: [adminOrigin], acop: 14 }] }
            }
        }, 1);
        const acp = bodyOf(acpResult.json, 'acp');
        acpRi = acp && acp.ri;
        if (![200, 201].includes(acpResult.status) || !acpRi || acpResult.rsc !== '2001') {
            throw new Error('Mobius did not create the reviewed telemetry ACP');
        }

        const cntPath = root + '/' + encodeURIComponent(aeName);
        const cntResult = await request('POST', cntPath, adminOrigin, {
            'm2m:cnt': { rn: cntName, mni: 1000, mbs: 1048576, acpi: [acpRi] }
        }, 3);
        if (![200, 201].includes(cntResult.status) || cntResult.rsc !== '2001' || !bodyOf(cntResult.json, 'cnt')) {
            throw new Error('Mobius did not create the ACP-protected telemetry container');
        }
        cntCreated = true;

        fs.writeFileSync(originFile, bridgeOrigin, { flag: 'wx', mode: 0o640 });
        const secretUid = Number(process.env.FORGEGUARD_BRIDGE_SECRET_UID || 0);
        if (!Number.isInteger(secretUid) || secretUid < 0) {
            throw new Error('bridge secret owner UID is invalid');
        }
        // The portable secret validator requires root ownership and group-read
        // access for the bridge's dedicated GID 10001.
        fs.chownSync(originFile, secretUid, 10001);
        fs.chmodSync(originFile, 0o640);
        console.log('Dedicated Machine A bridge AE, CREATE/RETRIEVE ACP, and protected telemetry container provisioned.');
        console.log('Bridge origin written to the configured external secret file; value was not displayed.');
    } catch (error) {
        if (cntCreated) {
            await request('DELETE', root + '/' + encodeURIComponent(aeName), adminOrigin).catch(() => {});
        } else if (aeCreated) {
            await request('DELETE', root + '/' + encodeURIComponent(aeName), adminOrigin).catch(() => {});
        }
        await request('DELETE', root + '/' + encodeURIComponent(acpName), adminOrigin).catch(() => {});
        if (fs.existsSync(originFile)) { fs.unlinkSync(originFile); }
        throw error;
    }
}

run().catch((error) => {
    console.error(error && error.message ? error.message : 'Mobius bridge provisioning failed.');
    process.exitCode = 1;
});
