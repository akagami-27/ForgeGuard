'use strict';
// Contract of the core module that reads conf.json and sets the globals.
//
// For this test to exist, conf loading must live outside mobius.js, whose last line is require('./app') and would connect to the DB, fork and open ports on load.
//
// cwd is not changed. The repository root has a real conf.json; the test passes a file in a temporary directory as opts.file. Reading the root conf.json would make the test lie.
const test = require('node:test');
const assert = require('node:assert');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');

const ROOT = path.join(__dirname, '..');
const conf_load = require('../mobius/conf_load');
const conf_seal = require('../mobius/conf_seal');

function tmpDir() { return fs.mkdtempSync(path.join(os.tmpdir(), 'confload-')); }
function tmpConf(text) {
    const file = path.join(tmpDir(), 'conf.json');
    if (text !== null) { fs.writeFileSync(file, text, 'utf8'); }
    return file;
}
function stripComments(src) {
    return src.replace(/\/\*[\s\S]*?\*\//g, ' ').replace(/(^|[^:])\/\/[^\n]*/g, '$1');
}
function validBaseConf(extra) {
    return Object.assign({
        db: 'mysql',
        dbpass: 'test-db-credential',
        superUser: 'test-superuser-origin'
    }, extra || {});
}

test('C1 필수 자격증명이 있는 최소 conf.json 은 비자격증명 기본값을 유지한다', function (t, done) {
    const file = tmpConf(JSON.stringify(validBaseConf()));
    conf_load({ file: file }, function (err, applied) {
        assert.ifError(err);
        assert.strictEqual(global.usecsebase, 'Mobius');
        assert.strictEqual(global.usecseid, '/Mobius2');
        assert.strictEqual(global.use_mqtt_broker, 'localhost');
        assert.strictEqual(global.use_secure, 'disable');
        assert.strictEqual(global.use_mqtt_port, '1883');
        assert.strictEqual(global.uservi, '2a');
        assert.deepStrictEqual(global.allowed_ae_ids, []);
        assert.deepStrictEqual(global.allowed_app_ids, []);
        assert.strictEqual(global.usesuperuser, 'test-superuser-origin');
        assert.strictEqual(global.usecsebaseport, '7579');
        assert.strictEqual(global.use_db_connection_limit, 25);
        assert.strictEqual(global.use_db_queue_limit, 50);
        assert.strictEqual(global.acp_observe_mode, 'off');
        assert.strictEqual(global.useaccesscontrolpolicy, 'disable');
        assert.strictEqual(applied.csebaseport, '7579');
        assert.strictEqual(applied.dbConnectionLimit, 25);
        assert.strictEqual(applied.acpDenyLog, 'sample');
        assert.strictEqual(applied.acpDenyLogRate, 5);
        assert.ok(!('dbpass' in applied), '어댑터 키가 applied 에 들어갔다');
        done();
    });
});

test('C1 파일 값이 전역과 applied 에 같이 실린다', function (t, done) {
    const file = tmpConf(JSON.stringify(validBaseConf({ csebaseport: '7580', dbConnectionLimit: 40, acpObserveMode: 'observe' })));
    conf_load({ file: file }, function (err, applied) {
        assert.ifError(err);
        assert.strictEqual(global.usecsebaseport, '7580');
        assert.strictEqual(applied.csebaseport, '7580');
        assert.strictEqual(global.use_db_connection_limit, 40);
        assert.strictEqual(applied.dbConnectionLimit, 40);
        assert.strictEqual(applied.acpObserveMode, 'observe');
        done();
    });
});

test('C11 깨진 conf.json 은 덮어쓰지 않고 fail-closed(BAD_CONF) 로 거부한다', function (t, done) {
    const broken = '{"csebaseport": "7580", "dbpass": "SECRET_DO_NOT_LEAK"';   // a half file
    const file = tmpConf(broken);
    const prevPort = global.usecsebaseport;
    const prevSuper = global.usesuperuser;
    const logged = [];
    t.mock.method(console, 'error', (...args) => { logged.push(args.join(' ')); });
    conf_load({ file: file }, function (err) {
        assert.ok(err && err.code === 'BAD_CONF', 'expected BAD_CONF, got: ' + (err && err.code));
        assert.strictEqual(fs.readFileSync(file, 'utf8'), broken, '파일이 바뀌었다 — 읽기 실패를 쓰기로 갚으면 안 된다');
        assert.strictEqual(global.usecsebaseport, prevPort, '파싱 실패 시 전역 포트를 바꾸면 안 된다');
        assert.strictEqual(global.usesuperuser, prevSuper, '파싱 실패 시 전역 수퍼유저를 바꾸면 안 된다');
        const allText = logged.join('\n') + '\n' + String(err.message);
        assert.strictEqual(allText.includes('SECRET_DO_NOT_LEAK'), false, '오류나 로그에 자격증명 조각이 노출되었다');
        done();
    });
});

test('문법 오류 메시지에 입력 조각이 섞이는 경우에도 로그·예외가 자격증명을 노출하지 않는다', function (t, done) {
    const broken = '{"dbpass": SECRET_UNQUOTED_TOKEN}';
    const file = tmpConf(broken);
    const logged = [];
    t.mock.method(console, 'error', (...args) => { logged.push(args.join(' ')); });
    conf_load({ file: file }, function (err) {
        assert.ok(err && err.code === 'BAD_CONF');
        const allText = logged.join('\n') + '\n' + String(err.message);
        assert.strictEqual(allText.includes('SECRET_UNQUOTED_TOKEN'), false, 'SyntaxError 메시지가 비밀 조각을 노출했다');
        done();
    });
});

test('opts.file 이 가리키는 파일이 없으면 만들지 않고 NO_CONF 오류다', function (t, done) {
    const file = path.join(tmpDir(), 'conf.json');
    conf_load({ file: file }, function (err) {
        assert.ok(err && err.code === 'NO_CONF', 'NO_CONF 오류가 아니다');
        assert.strictEqual(fs.existsSync(file), false, '시험 경로에 파일을 만들었다');
        done();
    });
});

test('비객체 JSON 설정(배열, null, 문자열, 숫자)은 BAD_CONF 로 거부한다', function (t, done) {
    const payloads = ['[]', 'null', '"string"', '123', 'true'];
    let idx = 0;
    function next() {
        if (idx >= payloads.length) { return done(); }
        const file = tmpConf(payloads[idx++]);
        conf_load({ file: file }, function (err) {
            assert.ok(err && err.code === 'BAD_CONF', 'expected BAD_CONF for non-object JSON');
            next();
        });
    }
    next();
});

test('필수 자격증명(superUser 또는 mysql dbpass)이 없거나 비어 있으면 fail-closed 로 거부한다', function (t, done) {
    const prevSuper = global.usesuperuser;
    const cases = [
        {},
        { db: 'mysql', dbpass: 'test-db-pass' },
        { db: 'mysql', dbpass: 'test-db-pass', superUser: '' },
        { db: 'mysql', dbpass: 'test-db-pass', superUser: '   ' },
        { db: 'mysql', superUser: 'test-super' },
        { db: 'mysql', dbpass: '', superUser: 'test-super' },
        { db: 'mysql', dbpass: '   ', superUser: 'test-super' }
    ];
    let idx = 0;
    function next() {
        if (idx >= cases.length) { return done(); }
        const cfg = cases[idx++];
        const file = tmpConf(JSON.stringify(cfg));
        conf_load({ file: file }, function (err) {
            assert.ok(err && err.code === 'MISSING_CREDENTIAL',
                'expected MISSING_CREDENTIAL for ' + JSON.stringify(Object.keys(cfg)) + ', got ' + (err && err.code));
            assert.strictEqual(global.usesuperuser, prevSuper);
            if (cfg.dbpass) {
                assert.strictEqual(String(err.message).includes(cfg.dbpass), false);
            }
            if (cfg.superUser && cfg.superUser.trim()) {
                assert.strictEqual(String(err.message).includes(cfg.superUser), false);
            }
            next();
        });
    }
    next();
});

test('sqlite 백엔드는 superUser 가 있으면 dbpass 없이 정상 기동한다', function () {
    const dir = tmpDir();
    const file = path.join(dir, 'conf.json');
    fs.writeFileSync(file, JSON.stringify({ db: 'sqlite', superUser: 'sqlite-super' }), 'utf8');
    conf_seal.seal(file, JSON.parse(fs.readFileSync(file, 'utf8')));
    const script = 'require(' + JSON.stringify(path.join(ROOT, 'mobius', 'conf_load.js')) + ')({file:' +
        JSON.stringify(file) + ', seal:true}, function (err, applied) {' +
        'if (err) { console.error(err); process.exit(1); }' +
        'process.stdout.write(JSON.stringify({ db: applied.db, superUser: applied.superUser })); });';
    const out = execFileSync(process.execPath, ['-e', script], {
        encoding: 'utf8',
        env: Object.assign({}, process.env, { MOBIUS_SQLITE_PATH: path.join(dir, 'x.db') })
    });
    assert.deepStrictEqual(JSON.parse(out), { db: 'sqlite', superUser: 'sqlite-super' });
});

test('conf_load 는 어떤 경로에서도 process.exit 을 하지 않으며 하드코딩된 자격증명을 갖지 않는다', function () {
    const src = stripComments(fs.readFileSync(path.join(ROOT, 'mobius', 'conf_load.js'), 'utf8'));
    assert.ok(!/process\.exit/.test(src), 'conf_load 가 exit 한다 — 시험 러너가 통째로 죽는다');
    assert.ok(!/DEFAULT_CONF/.test(src), 'DEFAULT_CONF fallback 이 남아 있다');
    assert.ok(!/Sponde/.test(src), '하드코딩된 Sponde fallback 이 남아 있다');
});

test('경로는 저장소 루트 기준이다 — cwd 가 아니다', function () {
    assert.strictEqual(conf_load.DEFAULT_FILE, path.join(ROOT, 'conf.json'));
});

test('resolve_opts — seal·wizard 기본값은 opts.file 유무로 갈린다', function () {
    assert.strictEqual(conf_load.resolve_opts({}).seal, true);
    assert.strictEqual(conf_load.resolve_opts({ file: 'x' }).seal, false);
    assert.strictEqual(conf_load.resolve_opts({ file: 'x', seal: true }).seal, true);
    assert.strictEqual(conf_load.resolve_opts({}).wizard, true);
    assert.strictEqual(conf_load.resolve_opts({ file: 'x' }).wizard, false);
});

test('mobius.js 는 conf 를 직접 읽지 않는다 — 순서만 잡는다', function () {
    const src = stripComments(fs.readFileSync(path.join(ROOT, 'mobius.js'), 'utf8'));
    assert.ok(/require\(['"]\.\/mobius\/conf_load['"]\)/.test(src), 'mobius.js 가 conf_load 를 부르지 않는다');
    assert.ok(!/conf\.json/.test(src), 'mobius.js 가 conf.json 을 직접 읽는다');
    assert.ok(!/global\.usedb\s*=/.test(src), 'mobius.js 가 global.usedb 를 세운다 — conf_load 의 일이다');
    assert.ok(/require\(['"]\.\/app['"]\)/.test(src), 'mobius.js 가 app 을 띄우지 않는다 — 순서의 마지막 줄이 없다');
});

test('C2 spId 를 conf_load 가 세운다 — app.js 는 세우지 않는다', function (t, done) {
    const file = tmpConf(JSON.stringify(validBaseConf({ spId: '//example.com', cseBase: 'Vita', cseId: '/Vita1' })));
    conf_load({ file: file }, function (err, applied) {
        assert.ifError(err);
        assert.strictEqual(global.usespid, '//example.com');
        assert.strictEqual(global.usecsebase, 'Vita');
        assert.strictEqual(global.usecseid, '/Vita1');
        assert.strictEqual(applied.spId, '//example.com');
        assert.strictEqual(applied.cseBase, 'Vita');
        const app = stripComments(fs.readFileSync(path.join(ROOT, 'app.js'), 'utf8'));
        assert.ok(!/global\.usespid\s*=/.test(app), 'app.js 가 아직 usespid 를 세운다');
        done();
    });
});

test('C1 spId 기본값 — spId 생략 시 //keti.re.kr', function (t, done) {
    conf_load({ file: tmpConf(JSON.stringify(validBaseConf())) }, function (err) {
        assert.ifError(err);
        assert.strictEqual(global.usespid, '//keti.re.kr');
        done();
    });
});

test('C3 useSecure=enable 이면 mqttPort 가 8883 으로 덮인다 — applied 에도 유도값이 실린다', function (t, done) {
    const file = tmpConf(JSON.stringify(validBaseConf({ useSecure: 'enable', mqttPort: '1884' })));
    conf_load({ file: file }, function (err, applied) {
        assert.ifError(err);
        assert.strictEqual(global.use_secure, 'enable');
        assert.strictEqual(global.use_mqtt_port, '8883');
        assert.strictEqual(applied.mqttPort, '8883');
        assert.strictEqual(applied.useSecure, 'enable');
        conf_load({ file: tmpConf(JSON.stringify(validBaseConf({ useSecure: 'yes', mqttPort: '1884' }))) }, function (err2) {
            assert.ifError(err2);
            assert.strictEqual(global.use_secure, 'disable');
            assert.strictEqual(global.use_mqtt_port, '1884');
            done();
        });
    });
});

test('접근 제한 목록은 배열일 때만 받는다', function (t, done) {
    conf_load({ file: tmpConf(JSON.stringify(validBaseConf({ allowedAeIds: ['a', 'b'], allowedAppIds: 'oops' }))) }, function (err, applied) {
        assert.ifError(err);
        assert.deepStrictEqual(global.allowed_ae_ids, ['a', 'b']);
        assert.deepStrictEqual(global.allowed_app_ids, []);
        assert.deepStrictEqual(applied.allowedAeIds, ['a', 'b']);
        done();
    });
});

test('S2/S3 유효한 봉인 설정은 정상 로드되고, 봉인이 없거나 변조되면 BAD_SEAL 로 거부한다', function (t, done) {
    const file = tmpConf(JSON.stringify({ db: 'mysql', dbpass: 'p-valid', superUser: 'S-valid', csebaseport: '7581', creatorBypassPolicy: 'restricted' }));
    conf_load({ file, seal: true }, function (err) {
        assert.ok(err && err.code === 'BAD_SEAL', String(err && err.message));
        assert.match(err.message, /npm run setup -- --superuser/);
        conf_seal.seal(file, JSON.parse(fs.readFileSync(file, 'utf8')));
        conf_load({ file, seal: true }, function (err2, applied) {
            assert.ifError(err2);
            assert.strictEqual(applied.csebaseport, '7581');
            assert.strictEqual(applied.creatorBypassPolicy, 'restricted');
            assert.strictEqual(global.usesuperuser, 'S-valid');
            fs.writeFileSync(file, JSON.stringify({ db: 'mysql', dbpass: 'hacked', superUser: 'S-valid', csebaseport: '7581' }), 'utf8');
            const before = fs.readFileSync(file, 'utf8');
            conf_load({ file, seal: true }, function (err3) {
                assert.ok(err3 && err3.code === 'BAD_SEAL');
                assert.strictEqual(fs.readFileSync(file, 'utf8'), before);
                done();
            });
        });
    });
});

test('깨진 conf.json 은 seal:true 에서도 폴백 없이 BAD_CONF 로 거부한다', function (t, done) {
    t.mock.method(console, 'error', () => {});
    conf_load({ file: tmpConf('{"dbpass": "x"'), seal: true }, function (err) {
        assert.ok(err && err.code === 'BAD_CONF');
        done();
    });
});

test('conf_load 는 opts.file 이면 봉인을 기본으로 보지 않는다 — 시험이 임시 파일을 쓰므로', function (t, done) {
    conf_load({ file: tmpConf(JSON.stringify(validBaseConf())) }, function (err) { assert.ifError(err); done(); });
});
