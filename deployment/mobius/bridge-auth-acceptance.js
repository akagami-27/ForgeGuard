'use strict';

// Disposable authorization acceptance checks against a provisioned Mobius
// bridge AE/CNT/ACP. Uses the admin origin only for setup verification and
// cleanup; the bridge origin is read from a file and never logged.

const fs = require('node:fs');

const config = JSON.parse(fs.readFileSync('/config/conf.json', 'utf8'));
const adminOrigin = config.superUser;
const bridgeOrigin = fs.readFileSync(
    process.env.FORGEGUARD_BRIDGE_ORIGIN_FILE || '/run/secrets/mobius_bridge_origin', 'utf8'
).trim();
const host = process.env.FORGEGUARD_CSE_HOST || 'mobius';
const port = Number(process.env.FORGEGUARD_CSE_PORT || 7579);
const base = config.cseBase || 'ForgeGuard';
const root = 'http://' + host + ':' + port + '/' + encodeURIComponent(base);
const collection = root + '/forgeguard-telemetry-bridge/machine-a-telemetry';
const outsider = 'Cforgeguard-unauthorized-acceptance';

if (!adminOrigin || !bridgeOrigin || bridgeOrigin === adminOrigin) {
    console.error('Dedicated Mobius test identities are missing or not separated.');
    process.exit(2);
}

async function request(method, url, origin, body, type) {
    const headers = {
        Accept: 'application/json',
        'X-M2M-Origin': origin,
        'X-M2M-RI': 'fg-authz-' + Date.now() + '-' + Math.random().toString(16).slice(2),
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

function cinOf(result) {
    return result.json && (result.json['m2m:cin'] ||
        (result.json['m2m:rce'] && result.json['m2m:rce']['m2m:cin']));
}

function cntOf(result) {
    return result.json && (result.json['m2m:cnt'] ||
        (result.json['m2m:rce'] && result.json['m2m:rce']['m2m:cnt']));
}

function expect(result, status, rsc, label) {
    if (result.status !== status || result.rsc !== rsc) {
        throw new Error(label + ': expected HTTP ' + status + '/RSC ' + rsc +
                        ', got HTTP ' + result.status + '/RSC ' + (result.rsc || 'absent'));
    }
}

async function expectDenied(result, label) {
    if (![403, 404].includes(result.status) || !['4103', '4004'].includes(result.rsc)) {
        throw new Error(label + ': unauthorized operation was not denied (HTTP ' +
                        result.status + '/RSC ' + (result.rsc || 'absent') + ')');
    }
}

async function run() {
    const rn = 'fg-authz-' + Date.now().toString(36);
    let target = '';
    try {
        const createCnt = await request('POST', collection, bridgeOrigin, {
            'm2m:cnt': { rn: rn + '-cnt', mni: 5, mbs: 16384 }
        }, 3);
        expect(createCnt, 201, '2001', 'bridge CREATE of child container');
        const childCnt = cntOf(createCnt);
        if (!childCnt || !childCnt.rn) { throw new Error('bridge CREATE returned no container name'); }
        target = collection + '/' + encodeURIComponent(childCnt.rn);

        const create = await request('POST', target, bridgeOrigin, {
            'm2m:cin': { rn: rn + '-cin', con: 'forgeguard-local-authorization-test-' + rn, cnf: 'text/plain:0' }
        }, 4);
        expect(create, 201, '2001', 'bridge CREATE of inherited-policy CIN');
        const cin = cinOf(create);
        if (!cin || !cin.rn) { throw new Error('bridge CREATE returned no ContentInstance name'); }
        const item = target + '/' + encodeURIComponent(cin.rn);

        const ownRead = await request('GET', item, bridgeOrigin);
        expect(ownRead, 200, '2000', 'bridge RETRIEVE');

        const deniedUpdate = await request('PUT', target, bridgeOrigin, {
            'm2m:cnt': { lbl: ['unauthorized-update'] }
        });
        await expectDenied(deniedUpdate, 'bridge UPDATE of its own child CNT');
        const afterDeniedUpdate = await request('GET', target, bridgeOrigin);
        expect(afterDeniedUpdate, 200, '2000', 'bridge RETRIEVE after denied UPDATE');
        const unchangedCnt = cntOf(afterDeniedUpdate);
        if (unchangedCnt && Array.isArray(unchangedCnt.lbl) && unchangedCnt.lbl.includes('unauthorized-update')) {
            throw new Error('denied bridge UPDATE changed the stored container');
        }

        const deniedDelete = await request('DELETE', item, bridgeOrigin);
        await expectDenied(deniedDelete, 'bridge DELETE of its own CIN');
        expect(await request('GET', item, bridgeOrigin), 200, '2000',
               'bridge RETRIEVE after denied CIN DELETE');

        for (const operation of ['GET', 'PUT', 'DELETE']) {
            const result = await request(operation, target, outsider,
                operation === 'PUT' ? { 'm2m:cnt': { lbl: ['outsider-update'] } } : undefined);
            await expectDenied(result, 'unrelated origin ' + operation);
        }

        const adminRead = await request('GET', target, adminOrigin);
        expect(adminRead, 200, '2000', 'administrator RETRIEVE');
        const adminUpdate = await request('PUT', target, adminOrigin, {
            'm2m:cnt': { lbl: ['administrator-acceptance'] }
        });
        expect(adminUpdate, 200, '2004', 'administrator UPDATE');
        const adminVerify = await request('GET', target, adminOrigin);
        expect(adminVerify, 200, '2000', 'administrator RETRIEVE after UPDATE');
        const updatedCnt = cntOf(adminVerify);
        if (!updatedCnt || !Array.isArray(updatedCnt.lbl) || !updatedCnt.lbl.includes('administrator-acceptance')) {
            throw new Error('administrator UPDATE was not persisted');
        }
        console.log('Bridge CREATE/RETRIEVE passed; bridge UPDATE and CIN DELETE were denied; unrelated-origin GET/UPDATE/DELETE were denied; administrator RETRIEVE/UPDATE passed.');
    } finally {
        if (target) {
            const cleanup = await request('DELETE', target, adminOrigin);
            if (cleanup.status !== 200 && cleanup.status !== 202 && cleanup.status !== 204 &&
                cleanup.rsc !== '2002' && cleanup.rsc !== '4004') {
                throw new Error('administrator test-resource cleanup failed (HTTP ' + cleanup.status +
                                '/RSC ' + (cleanup.rsc || 'absent') + ')');
            }
        }
    }
}

run().catch((error) => {
    console.error(error && error.message ? error.message : 'Mobius authorization acceptance failed.');
    process.exitCode = 1;
});
