import argparse
import json
import ssl
import sys
import threading
import time
from pathlib import Path

import paho.mqtt.client as mqtt


# Broker configuration
BROKER_HOST = "broker.forgeguard.local"
BROKER_PORT = 8883

# External certificate storage
SECRETS_DIR = Path.home() / "ForgeGuard-secrets"
CA_CERT = SECRETS_DIR / "ca" / "ca.crt"


def main():
    parser = argparse.ArgumentParser(
        description="ForgeGuard secure MQTT sensor client"
    )
    parser.add_argument(
        "sensor",
        choices=["sensor01", "sensor02"],
        help="Sensor identity to authenticate as"
    )
    args = parser.parse_args()

    sensor_id = args.sensor

    client_cert = SECRETS_DIR / "clients" / f"{sensor_id}.crt"
    client_key = SECRETS_DIR / "clients" / f"{sensor_id}.key"

    # Check required certificate files
    for cert_file in [CA_CERT, client_cert, client_key]:
        if not cert_file.is_file():
            print(f"[ERROR] Required certificate file not found: {cert_file}")
            return 1

    topic = f"devices/{sensor_id}/telemetry"
    subscription = f"devices/{sensor_id}/#"

    connected = threading.Event()
    subscribed = threading.Event()
    message_received = threading.Event()

    connection_error = []
    subscription_error = []

    def on_connect(client, userdata, flags, reason_code, properties):
        if reason_code.is_failure:
            connection_error.append(str(reason_code))
            print(f"[ERROR] MQTT connection rejected: {reason_code}")
        else:
            print(f"[PASS] Connected to {BROKER_HOST}:{BROKER_PORT}")
            print(f"[PASS] Authenticated identity: {sensor_id}")

        connected.set()

    def on_subscribe(client, userdata, mid, reason_code_list, properties):
        if any(code.is_failure for code in reason_code_list):
            subscription_error.append(str(reason_code_list))
            print(f"[ERROR] Subscription rejected: {reason_code_list}")
        else:
            print(f"[PASS] Subscription accepted: {subscription}")
        subscribed.set()

    def on_message(client, userdata, message):
        print(f"[PASS] Received message on: {message.topic}")
        print(f"[DATA] {message.payload.decode('utf-8')}")
        message_received.set()

    # MQTT client using Paho callback API v2
    client = mqtt.Client(
        mqtt.CallbackAPIVersion.VERSION2,
        client_id=f"forgeguard-{sensor_id}-python"
    )

    client.on_connect = on_connect
    client.on_subscribe = on_subscribe
    client.on_message = on_message

    # Configure mutual TLS
    client.tls_set(
        ca_certs=str(CA_CERT),
        certfile=str(client_cert),
        keyfile=str(client_key),
        cert_reqs=ssl.CERT_REQUIRED,
        tls_version=ssl.PROTOCOL_TLS_CLIENT
    )
    client.tls_insecure_set(False)

    try:
        print(f"\n===== ForgeGuard {sensor_id} =====")
        print("[INFO] Establishing mutual TLS connection...")

        client.connect(BROKER_HOST, BROKER_PORT, keepalive=60)
        client.loop_start()

        if not connected.wait(timeout=10):
            raise TimeoutError("Timed out waiting for MQTT connection")

        if connection_error:
            raise ConnectionError(connection_error[0])

        # Subscribe to this sensor's own namespace
        result, _ = client.subscribe(subscription, qos=1)

        if result != mqtt.MQTT_ERR_SUCCESS:
            raise RuntimeError("Failed to send subscription request")

        if not subscribed.wait(timeout=10):
            raise TimeoutError("Timed out waiting for subscription acknowledgement")

        if subscription_error:
            raise PermissionError(subscription_error[0])

        # Publish sample telemetry
        payload = {
            "sensor": sensor_id,
            "temperature_c": 28.5,
            "vibration": 0.42,
            "status": "normal",
            "timestamp": int(time.time())
        }

        print(f"[INFO] Publishing telemetry to: {topic}")

        info = client.publish(
            topic,
            json.dumps(payload),
            qos=1
        )

        if info.rc != mqtt.MQTT_ERR_SUCCESS:
            raise RuntimeError(f"Publish failed: return code {info.rc}")

        info.wait_for_publish(timeout=10)

        if not info.is_published():
            raise TimeoutError("Telemetry publish was not acknowledged")

        print("[PASS] Telemetry publish acknowledged")

        # Verify the sensor can read its own namespace
        if not message_received.wait(timeout=10):
            raise TimeoutError("Did not receive the published telemetry message")

        print(f"\n[RESULT] {sensor_id}: ALL TESTS PASSED")

    except Exception as error:
        print(f"\n[FAIL] {error}")
        return 1

    finally:
        if client.is_connected():
            client.disconnect()

        client.loop_stop()

    return 0


if __name__ == "__main__":
    sys.exit(main())
