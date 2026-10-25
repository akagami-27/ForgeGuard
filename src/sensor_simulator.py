import json
import random
import time
from datetime import datetime, timezone

import paho.mqtt.client as mqtt

BROKER_HOST = "127.0.0.1"
BROKER_PORT = 1883
PUBLISH_INTERVAL = 5

SENSORS = {
    "sensor01": {
        "machine_id": "machine01",
        "base_temperature": 48.0,
        "base_vibration": 2.0,
    },
    "sensor02": {
        "machine_id": "machine02",
        "base_temperature": 52.0,
        "base_vibration": 2.8,
    },
}


def generate_reading(sensor_id, settings):
    """Generate simulated machine temperature and vibration telemetry."""
    temperature = round(
        settings["base_temperature"] + random.uniform(-1.5, 1.5), 2
    )
    vibration = round(
        settings["base_vibration"] + random.uniform(-0.4, 0.4), 2
    )

    return {
        "sensor_id": sensor_id,
        "machine_id": settings["machine_id"],
        "temperature_c": temperature,
        "vibration": vibration,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


def main():
    import sys

    sensor_id = sys.argv[1] if len(sys.argv) > 1 else "sensor01"

    if sensor_id not in SENSORS:
        print("Unknown sensor. Choose sensor01 or sensor02.")
        sys.exit(1)

    settings = SENSORS[sensor_id]
    topic = f"campus/{sensor_id}/telemetry"

    client = mqtt.Client(
        callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
        client_id=f"forgeguard-{sensor_id}",
    )

    try:
        client.connect(BROKER_HOST, BROKER_PORT, keepalive=60)
        client.loop_start()

        print(f"Starting {sensor_id} for {settings['machine_id']}")
        print(f"Publishing to {topic} every {PUBLISH_INTERVAL} seconds")
        print("Press Ctrl+C to stop.")

        while True:
            reading = generate_reading(sensor_id, settings)
            payload = json.dumps(reading)

            result = client.publish(topic, payload, qos=0)

            if result.rc == mqtt.MQTT_ERR_SUCCESS:
                print(f"Published: {payload}")
            else:
                print(f"Publish failed: MQTT error {result.rc}")

            time.sleep(PUBLISH_INTERVAL)

    except KeyboardInterrupt:
        print(f"\nStopping {sensor_id}...")

    except Exception as exc:
        print(f"Sensor error: {exc}")
        sys.exit(1)

    finally:
        client.loop_stop()
        client.disconnect()


if __name__ == "__main__":
    main()
