'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const Module = require('node:module');
const path = require('node:path');

const SGN_MAN_PATH = path.resolve(__dirname, '../mobius/sgn_man.js');

function loadSgnManWithMqttFlag(flag) {
    let connectCalls = 0;
    const origLoad = Module._load;
    const prevNoti = global.use_mqtt_notification;
    const prevBroker = global.use_mqtt_broker;
    const prevPort = global.use_mqtt_port;
    const prevSecure = global.use_secure;

    global.use_mqtt_notification = flag;
    global.use_mqtt_broker = 'localhost';
    global.use_mqtt_port = '1883';
    global.use_secure = 'disable';

    delete require.cache[SGN_MAN_PATH];
    Module._load = function (request, parent, isMain) {
        if (request === 'mqtt') {
            return {
                connect() {
                    connectCalls += 1;
                    return { on() {}, publish() {} };
                }
            };
        }
        if (request === './outbound') {
            return { record() {} };
        }
        return origLoad.apply(this, arguments);
    };

    try {
        require(SGN_MAN_PATH);
    } finally {
        Module._load = origLoad;
        delete require.cache[SGN_MAN_PATH];
        global.use_mqtt_notification = prevNoti;
        global.use_mqtt_broker = prevBroker;
        global.use_mqtt_port = prevPort;
        global.use_secure = prevSecure;
    }

    return connectCalls;
}

test('sgn_man skips mqtt.connect when use_mqtt_notification is disable', () => {
    const calls = loadSgnManWithMqttFlag('disable');
    assert.equal(calls, 0);
});

test('sgn_man calls mqtt.connect when use_mqtt_notification is enable', () => {
    const calls = loadSgnManWithMqttFlag('enable');
    assert.equal(calls, 1);
});
