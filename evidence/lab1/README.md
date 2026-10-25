# ForgeGuard Lab 1 Evidence

## Environment
- Ubuntu 24.04.4 LTS under WSL2
- Python 3.12.3
- Mosquitto 2.0.18
- Paho MQTT 2.1.0
- Local MQTT broker: 127.0.0.1:1883

## Evidence collected
- MQTT publisher/subscriber connectivity test
- Anonymous MQTT access test
- Sensor 1 simulated telemetry
- Sensor 2 simulated telemetry
- Abnormal telemetry injection test
- MQTT packet capture: lab1_plain_mqtt.pcap

## Confirmed local baseline observations
- Anonymous MQTT subscription and publication were successful.
- Both simulated sensor identities published telemetry.
- An abnormal telemetry message was delivered by the broker.
- Readable MQTT telemetry was observed in the packet capture.

## Limitations
- Laptop-only simulation; no physical sensors.
- Tests were conducted against the local simulated testbed.
- Mobius integration is pending server access.
- Downstream validation and rejection have not been tested.
- Campus-network exposure has not been established.
- No dashboard integration has been tested.

Only findings supported by collected evidence should be marked confirmed.
