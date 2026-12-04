#!/usr/bin/env python3
"""Disposable MQTT ACL acceptance test; test payloads are synthetic only."""
import argparse
import ssl
import threading
import time

import paho.mqtt.client as mqtt


def expect(event: threading.Event, label: str) -> None:
    if not event.wait(8):
        raise AssertionError(f"timed out waiting for {label}")


def connect_client(host: str, port: int, client_id: str, ca: str,
                   cert: str, key: str):
    connected = threading.Event()
    errors = []
    client = mqtt.Client(mqtt.CallbackAPIVersion.VERSION2,
                         client_id=client_id, protocol=mqtt.MQTTv5)

    def on_connect(_client, _userdata, _flags, reason, _properties):
        if reason.is_failure:
            errors.append(f"connection refused ({int(reason)})")
        else:
            connected.set()

    client.on_connect = on_connect
    client.tls_set(ca_certs=ca, certfile=cert, keyfile=key,
                   tls_version=ssl.PROTOCOL_TLS_CLIENT)
    client.tls_insecure_set(False)
    client.connect(host, port, keepalive=10)
    client.loop_start()
    expect(connected, f"{client_id} mTLS connection")
    if errors:
        raise AssertionError(errors[0])
    return client


def subscribe(client, topic: str) -> int:
    result = threading.Event()
    observed = []

    def on_subscribe(_client, _userdata, _mid, reason_codes, _properties):
        observed.extend(reason.value for reason in reason_codes)
        result.set()

    client.on_subscribe = on_subscribe
    rc, _mid = client.subscribe(topic, qos=0)
    if rc != mqtt.MQTT_ERR_SUCCESS:
        raise AssertionError(f"local subscribe call failed ({rc})")
    expect(result, f"SUBACK for {topic}")
    if len(observed) != 1:
        raise AssertionError(f"unexpected SUBACK result count for {topic}")
    return observed[0]


def publish(client, topic: str, payload: bytes) -> int:
    result = threading.Event()
    observed = []

    def on_publish(_client, _userdata, _mid, reason, _properties):
        observed.append(reason.value)
        result.set()

    client.on_publish = on_publish
    info = client.publish(topic, payload, qos=1)
    if info.rc != mqtt.MQTT_ERR_SUCCESS:
        raise AssertionError("local publish call failed")
    expect(result, f"PUBACK for {topic}")
    if not observed:
        raise AssertionError("broker returned no PUBACK result")
    return observed[-1]


def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--host", default="broker.forgeguard.local")
    parser.add_argument("--port", type=int, default=8883)
    parser.add_argument("--ca", required=True)
    parser.add_argument("--machine-a-cert", required=True)
    parser.add_argument("--machine-a-key", required=True)
    parser.add_argument("--bridge-cert", required=True)
    parser.add_argument("--bridge-key", required=True)
    args = parser.parse_args()

    received = []
    machine_a = connect_client(args.host, args.port, "fg-acl-machine-a",
                               args.ca, args.machine_a_cert, args.machine_a_key)
    bridge = connect_client(args.host, args.port, "fg-acl-bridge",
                            args.ca, args.bridge_cert, args.bridge_key)
    bridge.on_message = lambda _client, _userdata, message: received.append(
        (message.topic, bytes(message.payload)))
    try:
        assert subscribe(bridge, "devices/machine-a/telemetry") == 0, \
            "bridge's exact telemetry subscription must be authorized"
        assert subscribe(bridge, "devices/machine-b/telemetry") == 135, \
            "bridge cross-device subscription must receive MQTTv5 Not Authorized"
        assert subscribe(bridge, "devices/+/telemetry") == 135, \
            "bridge wildcard subscription must receive MQTTv5 Not Authorized"
        assert subscribe(machine_a, "devices/machine-b/telemetry") == 135, \
            "Machine A cross-device subscription must receive MQTTv5 Not Authorized"
        assert subscribe(machine_a, "devices/machine-a/telemetry") == 135, \
            "Machine A has publish-only access and must not subscribe"

        payload = b'{"test":"forgeguard-subscription-acl","is_mock":true}'
        if publish(machine_a, "devices/machine-a/telemetry", payload) != 0:
            raise AssertionError("Machine A publish to its own topic was denied")
        if publish(machine_a, "devices/machine-b/telemetry", payload) != 135:
            raise AssertionError("Machine A cross-device publish was not rejected")
        if publish(bridge, "devices/machine-a/telemetry", payload) != 135:
            raise AssertionError("bridge publish was not rejected by the static ACL")
        deadline = time.monotonic() + 3
        while not received and time.monotonic() < deadline:
            time.sleep(0.05)
        if received != [("devices/machine-a/telemetry", payload)]:
            raise AssertionError("authorized bridge did not receive exactly the test message")

        # The unauthorized subscriptions were rejected in their SUBACKs. Allow
        # a bounded interval for any accidental delivery to surface.
        time.sleep(0.4)
        if received != [("devices/machine-a/telemetry", payload)]:
            raise AssertionError("unexpected message delivered after rejected subscriptions")
        print("PASS: bridge exact subscription allowed; unauthorized subscriptions and publishes rejected; only authorized synthetic test message delivered")
    finally:
        machine_a.disconnect()
        bridge.disconnect()
        machine_a.loop_stop()
        bridge.loop_stop()


if __name__ == "__main__":
    main()
