import unittest

from node_red_provider import validate_node_red_snapshot


def live_snapshot(device_id="machine-a", device_type="physical", is_mock=False):
    return {
        "source": "live",
        "is_mock": False,
        "verified": True,
        "generated_at": "2026-12-04T03:00:00Z",
        "system": {"pipeline": "connected"},
        "devices": [{
            "device_id": device_id,
            "device_type": device_type,
            "is_mock": is_mock,
            "name": "Machine A",
            "firmware": "ForgeGuard Machine A V4",
            "connectivity": "CONNECTED",
            "sensor_status": "OK",
            "last_seen": "2026-12-04T03:00:00Z",
            "latest": {
                "timestamp": "2026-12-04T03:00:00Z",
                "sequence": 1,
                "temperature_c": 48.0,
                "vibration_rms_m_s2": 1.5,
                "machine_status": "OK",
                "is_mock": False,
            },
            "history": [{
                "timestamp": "2026-12-04T03:00:00Z",
                "sequence": 1,
                "temperature_c": 48.0,
                "vibration_rms_m_s2": 1.5,
                "machine_status": "OK",
                "is_mock": False,
            }],
        }],
        "security_events": [],
        "detections": [],
        "audit_events": [],
        "analytics": {"availability_percent": None, "incident_count": 0},
        "system": {"pipeline": "connected", "services": []},
        "analytics": {"availability_percent": None, "incident_count": 0},
        "grafana": {"configured": False, "url": None, "source": "unavailable"},
        "settings": {},
    }


class NodeRedProviderTests(unittest.TestCase):
    def test_accepts_only_verified_physical_machine_a_snapshot(self):
        value = live_snapshot()
        self.assertIs(validate_node_red_snapshot(value), value)

    def test_accepts_explicitly_labelled_verified_synthetic_pipeline_snapshot(self):
        value = live_snapshot(device_type="synthetic", is_mock=True)
        value["source"] = "synthetic"
        value["is_mock"] = True
        value["devices"][0]["connectivity"] = "STALE"
        for record in (value["devices"][0]["latest"], *value["devices"][0]["history"]):
            record["is_mock"] = True
        value["security_events"] = [{"is_mock": True, "device_id": "machine-a"}]
        value["detections"] = []
        value["audit_events"] = []
        self.assertIs(validate_node_red_snapshot(value), value)

    def test_rejects_mock_simulated_or_extra_devices(self):
        for value in (
            {**live_snapshot(), "source": "mock"},
            live_snapshot(device_id="machine-b", device_type="simulated"),
            {**live_snapshot(), "devices": [live_snapshot()["devices"][0], live_snapshot()["devices"][0]]},
        ):
            with self.subTest(value=value), self.assertRaises(ValueError):
                validate_node_red_snapshot(value)

    def test_rejects_invalid_v4_schema_and_mock_security_records(self):
        invalid = live_snapshot()
        invalid["devices"][0]["latest"]["sequence"] = True
        with self.assertRaisesRegex(ValueError, "sequence"):
            validate_node_red_snapshot(invalid)
        invalid = live_snapshot()
        invalid["security_events"] = [{"is_mock": True}]
        with self.assertRaisesRegex(ValueError, "security records"):
            validate_node_red_snapshot(invalid)

    def test_rejects_implausible_values_bad_timestamps_and_latest_mismatch(self):
        mutations = (
            lambda value: value["devices"][0]["latest"].update(temperature_c=126.0),
            lambda value: value["devices"][0]["history"][0].update(vibration_rms_m_s2=40.0),
            lambda value: value["devices"][0]["latest"].update(sequence=4_294_967_296),
            lambda value: value["devices"][0]["history"][0].update(timestamp="2026-12-04T03:00:00"),
            lambda value: value["devices"][0]["history"][0].update(temperature_c=47.0),
        )
        for mutate in mutations:
            value = live_snapshot()
            mutate(value)
            with self.subTest(value=value), self.assertRaises(ValueError):
                validate_node_red_snapshot(value)

    def test_rejects_unregistered_firmware_and_inconsistent_sensor_status(self):
        invalid = live_snapshot()
        invalid["devices"][0]["firmware"] = "unknown"
        with self.assertRaisesRegex(ValueError, "identity metadata"):
            validate_node_red_snapshot(invalid)
        invalid = live_snapshot()
        invalid["devices"][0]["sensor_status"] = "ERROR"
        with self.assertRaisesRegex(ValueError, "sensor status"):
            validate_node_red_snapshot(invalid)


if __name__ == "__main__":
    unittest.main()
