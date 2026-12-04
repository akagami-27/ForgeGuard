'use strict';

// Database-backed acceptance for the dedicated Node-RED RETRIEVE-only origin.
// The only created object is a disposable child CNT and it is cleaned up by
// the Mobius administrator in finally. No origin values are logged.

const fs = require('node:fs');
const config = JSON.parse(fs.readFileSync('/config/conf.json', 'utf8'));
const adminOrigin = config.superUser;
const readerOrigin = fs.readFileSync(
    process.env.FORGEGUARD_NODERED_ORIGIN_FILE || '/run/secrets/nodered_mobius_origin', 'utf8'
).trim();
const host = process.env.FORGEGUARD_CSE_HOST || 'mobius';
const port = Number(process.env.FORGEGUARD_CSE_PORT || 7579);
const base = config.cseBase || 'ForgeGuard';
const root = 'http://' + host + ':' + port + '/' + encodeURIComponent(base);
const collection = root + '/forgeguard-telemetry-bridge/machine-a-telemetry';

async function request(method, url, origin, body, type) {
    const headers = {Accept:'application/json','X-M2M-Origin':origin,'X-M2M-RI':'fg-nodered-acp-'+Date.now()+'-'+Math.random().toString(16).slice(2),'X-M2M-RVI':'2a'};
    const options = {method,headers};
    if (body !== undefined) { headers['Content-Type'] = type ? 'application/json;ty='+type : 'application/json'; options.body = JSON.stringify(body); }
    const response = await fetch(url, options);
    return {status:response.status,rsc:response.headers.get('x-m2m-rsc')||'',body:await response.text()};
}

function expect(result, status, rsc, label) {
    if (result.status !== status || result.rsc !== rsc) throw new Error(label+' expected HTTP '+status+'/RSC '+rsc+', got HTTP '+result.status+'/RSC '+(result.rsc||'absent'));
}

async function run() {
    if (!adminOrigin || !readerOrigin || readerOrigin === adminOrigin) throw new Error('Mobius identities are not separated.');
    const rn = 'fg-nodered-acp-' + Date.now().toString(36);
    let childUrl = '';
    try {
        const created = await request('POST', collection, adminOrigin, {'m2m:cnt':{rn:rn,mni:2,mbs:4096}}, 3);
        expect(created, 201, '2001', 'administrator CREATE of disposable child container');
        childUrl = collection + '/' + encodeURIComponent(rn);
        expect(await request('GET', childUrl, readerOrigin), 200, '2000', 'Node-RED RETRIEVE');
        const update = await request('PUT', childUrl, readerOrigin, {'m2m:cnt':{lbl:['forbidden']} });
        expect(update, 403, '4103', 'Node-RED UPDATE denial');
        const deletion = await request('DELETE', childUrl, readerOrigin);
        expect(deletion, 403, '4103', 'Node-RED DELETE denial');
        expect(await request('GET', childUrl, readerOrigin), 200, '2000', 'Node-RED RETRIEVE after denied writes');
        console.log('Node-RED identity RETRIEVE passed; UPDATE and DELETE were denied by the inherited ACP.');
    } finally {
        if (childUrl) {
            const removed = await request('DELETE', childUrl, adminOrigin);
            if (removed.status !== 200 && removed.rsc !== '2002' && removed.rsc !== '4004') {
                throw new Error('administrator could not clean up the disposable Node-RED ACP test resource');
            }
        }
    }
}

run().catch(error => { console.error(error && error.message ? error.message : 'Node-RED ACP acceptance failed.'); process.exitCode = 1; });
