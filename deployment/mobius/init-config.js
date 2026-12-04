'use strict';

// One-time operator helper. It uses Mobius's ConfStore so conf.json and its
// HMAC seal are created together through the supported configuration path.
// Run it in a disposable root-owned container with the runtime DB secret
// mounted read-only at /run/secrets/mobius_runtime_password and /config
// bind-mounted to deployment/mobius/config.

const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');

const configFile = '/config/conf.json';
const sealFile = '/config/conf.seal.json';
const passwordFile = '/run/secrets/mobius_runtime_password';

if (fs.existsSync(configFile) || fs.existsSync(sealFile)) {
    console.error('Mobius config already exists; refusing to overwrite it.');
    process.exit(1);
}

let dbpass;
try {
    dbpass = fs.readFileSync(passwordFile, 'utf8').replace(/[\r\n]+$/, '');
} catch (_) {
    console.error('Runtime DB password secret is not readable.');
    process.exit(1);
}
if (!dbpass) {
    console.error('Runtime DB password secret is empty.');
    process.exit(1);
}

global.usedb = 'mysql';
const ConfStore = require('/opt/mobius/tools/conf_store').ConfStore;
const config = {
    db: 'mysql',
    dbpass,
    cseBase: 'ForgeGuard',
    cseId: '/ForgeGuard',
    spId: '//forgeguard.local',
    superUser: crypto.randomBytes(32).toString('hex'),
    csebaseport: '7579',
    acpObserveMode: 'off',
    acpAudit: 'on',
    acpDiscoveryFilter: 'on',
    acpiAttachPolicy: 'creator'
};

process.umask(0o077);
const result = new ConfStore(configFile).create(config);
if (!result.ok) {
    console.error('Mobius config creation failed validation.');
    process.exit(1);
}

try {
    for (const file of [configFile, sealFile]) {
        fs.chownSync(file, 0, 1000);
        fs.chmodSync(file, 0o640);
    }
    fs.chmodSync(path.dirname(configFile), 0o750);
} catch (_) {
    console.error('Mobius config was created but its file permissions could not be secured.');
    process.exit(1);
}

console.log('Created sealed Mobius configuration with protected permissions.');
