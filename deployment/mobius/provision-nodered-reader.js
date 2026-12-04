'use strict';

// Operator-only provisioning of a dedicated Mobius read-only identity for the
// Node-RED snapshot flow. The identity is never printed or placed in Git.

const fs = require('node:fs');
const path = require('node:path');

const config = JSON.parse(fs.readFileSync('/config/conf.json', 'utf8'));
const adminOrigin = config.superUser;
const host = process.env.FORGEGUARD_CSE_HOST || 'mobius';
const port = Number(process.env.FORGEGUARD_CSE_PORT || 7579);
const base = config.cseBase || 'ForgeGuard';
const root = 'http://' + host + ':' + port + '/' + encodeURIComponent(base);
const aeName = 'forgeguard-nodered-reader';
const acpName = 'forgeguard-machine-a-nodered-acp';
const collection = root + '/forgeguard-telemetry-bridge/machine-a-telemetry';
const originFile = process.env.FORGEGUARD_NODERED_ORIGIN_OUTPUT || '/secrets/nodered_mobius_origin';

function bodyOf(json, type) {
    return json && (json['m2m:' + type] ||
        (json['m2m:rce'] && json['m2m:rce']['m2m:' + type])) || null;
}

async function request(method, url, origin, body, type) {
    const headers = {
        Accept: 'application/json',
        'X-M2M-Origin': origin,
        'X-M2M-RI': 'fg-nodered-provision-' + Date.now() + '-' + Math.random().toString(16).slice(2),
        'X-M2M-RVI': '2a'
    };
    const options = { method, headers };
    if (body !== undefined) {
        headers['Content-Type'] = type ? 'application/json;ty=' + type : 'application/json';
        options.body = JSON.stringify(body);
    }
    const response = await fetch(url, options);
    const text = await response.text();
    let json = null;
    try { json = text ? JSON.parse(text) : null; } catch (_) {}
    return { status: response.status, rsc: response.headers.get('x-m2m-rsc') || '', json };
}

async function run() {
    if (typeof adminOrigin !== 'string' || !adminOrigin || !Number.isInteger(port) || port < 1 || port > 65535) {
        throw new Error('Mobius operator configuration is unavailable.');
    }
    if (fs.existsSync(originFile)) { throw new Error('Node-RED origin secret already exists; refusing to overwrite it.'); }
    fs.statSync(path.dirname(originFile));

    const absentAe = await request('GET', root + '/' + encodeURIComponent(aeName), adminOrigin);
    const absentAcp = await request('GET', root + '/' + encodeURIComponent(acpName), adminOrigin);
    if ((absentAe.status >= 200 && absentAe.status < 300) ||
        (absentAcp.status >= 200 && absentAcp.status < 300)) {
        throw new Error('A planned Node-RED Mobius resource already exists; refusing to modify it.');
    }
    if (![404].includes(absentAe.status) && absentAe.rsc !== '4004') {
        throw new Error('Could not safely establish that the Node-RED AE is absent.');
    }
    if (![404].includes(absentAcp.status) && absentAcp.rsc !== '4004') {
        throw new Error('Could not safely establish that the Node-RED ACP is absent.');
    }

    const currentCntResult = await request('GET', collection, adminOrigin);
    const currentCnt = bodyOf(currentCntResult.json, 'cnt');
    if (currentCntResult.status !== 200 || currentCntResult.rsc !== '2000' || !currentCnt) {
        throw new Error('The provisioned Machine A telemetry container is unavailable.');
    }
    const oldAcpi = Array.isArray(currentCnt.acpi) ? currentCnt.acpi.slice() : [];
    if (!oldAcpi.length) { throw new Error('The telemetry container has no existing ACP; refusing to broaden access.'); }

    let aeCreated = false;
    let acpCreated = false;
    let attached = false;
    try {
        const aeResult = await request('POST', root, 'C', {
            'm2m:ae': { rn: aeName, api: 'N.forgeguard.nodered.reader', rr: true, poa: [], srv: ['2a'] }
        }, 2);
        const ae = bodyOf(aeResult.json, 'ae');
        if (aeResult.status !== 201 || aeResult.rsc !== '2001' || !ae || !ae.aei) {
            throw new Error('Mobius did not register the Node-RED read-only AE.');
        }
        aeCreated = true;

        const acpResult = await request('POST', root, adminOrigin, {
            'm2m:acp': {
                rn: acpName,
                pv: { acr: [{ acor: [ae.aei], acop: 2 }] },
                pvs: { acr: [{ acor: [adminOrigin], acop: 14 }] }
            }
        }, 1);
        const acp = bodyOf(acpResult.json, 'acp');
        if (acpResult.status !== 201 || acpResult.rsc !== '2001' || !acp || !acp.ri) {
            throw new Error('Mobius did not create the Node-RED RETRIEVE-only ACP.');
        }
        acpCreated = true;

        const newAcpi = Array.from(new Set(oldAcpi.concat([acp.ri])));
        const update = await request('PUT', collection, adminOrigin, { 'm2m:cnt': { acpi: newAcpi } });
        if (update.status !== 200 || update.rsc !== '2004') {
            throw new Error('Mobius did not attach the Node-RED read-only ACP to the telemetry container.');
        }
        attached = true;

        fs.writeFileSync(originFile, ae.aei, { flag: 'wx', mode: 0o600 });
        const ownerUid = Number(process.env.FORGEGUARD_NODERED_SECRET_UID || 1000);
        if (!Number.isInteger(ownerUid) || ownerUid < 1) { throw new Error('Node-RED secret owner UID is invalid.'); }
        fs.chownSync(originFile, ownerUid, ownerUid);
        fs.chmodSync(originFile, 0o600);
        console.log('Dedicated Node-RED RETRIEVE-only AE and ACP provisioned and attached to the Machine A telemetry container.');
        console.log('Node-RED origin written to the external secret file; value was not displayed.');
    } catch (error) {
        if (attached) {
            await request('PUT', collection, adminOrigin, { 'm2m:cnt': { acpi: oldAcpi } }).catch(() => {});
        }
        if (acpCreated) { await request('DELETE', root + '/' + encodeURIComponent(acpName), adminOrigin).catch(() => {}); }
        if (aeCreated) { await request('DELETE', root + '/' + encodeURIComponent(aeName), adminOrigin).catch(() => {}); }
        if (fs.existsSync(originFile)) { fs.unlinkSync(originFile); }
        throw error;
    }
}

run().catch((error) => {
    console.error(error && error.message ? error.message : 'Node-RED Mobius provisioning failed.');
    process.exitCode = 1;
});
