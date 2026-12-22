import json
from datetime import datetime, timedelta, timezone
from pathlib import Path
import tempfile
import os
import stat
import sqlite3
import unittest

from telemetry_bridge import (
    DEVICE_ID,
    TELEMETRY_TOPIC,
    TelemetryBridge,
    TelemetryRejected,
    TelemetryStore,
    validate_telemetry,
    parse_mqtt_port,
    process_mqtt_message,
)


class FakeMobiusWriter:
    def __init__(self, failure=False):
        self.records = []
        self.failure = failure

    def write(self, record):
        if self.failure:
            raise RuntimeError("private failure detail must not be reported")
        self.records.append(record)


def message(now, **overrides):
    record = {
        "device_id": DEVICE_ID,
        "timestamp": now.astimezone(timezone.utc).isoformat(timespec="seconds").replace("+00:00", "Z"),
        "sequence": 1,
        "temperature_c": 48.25,
        "vibration_rms_m_s2": 1.75,
        "machine_status": "OK",
    }
    record.update(overrides)
    return json.dumps(record).encode("utf-8")


class TelemetryValidationTests(unittest.TestCase):
    def test_mqtt_port_parser_is_strict(self):
        self.assertEqual(parse_mqtt_port("8883"), 8883)
        for invalid in ("", "0", "65536", "8883x", "+8883", " 8883", "８８８３"):
            with self.subTest(invalid=invalid), self.assertRaises(ValueError):
                parse_mqtt_port(invalid)

    def setUp(self):
        self.now = datetime(2026, 12, 4, 3, 0, 0, tzinfo=timezone.utc)

    def test_v4_contract_maps_to_one_m2m_payload_without_changing_units(self):
        normalized = validate_telemetry(TELEMETRY_TOPIC, message(self.now), now=self.now)
        self.assertEqual(normalized, {
            "device_id": "machine-a",
            "timestamp": "2026-12-04T03:00:00Z",
            "sequence": 1,
            "temperature_c": 48.25,
            "vibration": 1.75,
            "status": "OK",
        })

    def test_topic_and_device_identity_are_bound(self):
        with self.assertRaisesRegex(TelemetryRejected, "unauthorized topic") as caught:
            validate_telemetry("devices/other/telemetry", message(self.now), now=self.now)
        self.assertEqual(caught.exception.code, "topic_mismatch")
        with self.assertRaisesRegex(TelemetryRejected, "identity") as caught:
            validate_telemetry(TELEMETRY_TOPIC, message(self.now, device_id="machine-b"), now=self.now)
        self.assertEqual(caught.exception.code, "identity_mismatch")

    def test_schema_types_finite_values_and_sensor_measurement_limits(self):
        for payload, code in [
            (b"{broken", "malformed_json"),
            (message(self.now, sequence=True), "schema_invalid"),
            (message(self.now, temperature_c=float("nan")), "schema_invalid"),
            (message(self.now, temperature_c=126), "out_of_range"),
            (message(self.now, vibration_rms_m_s2=-0.1), "out_of_range"),
            (message(self.now, temperature_c=None), "schema_invalid"),
        ]:
            with self.subTest(code=code, payload=payload[:16]), self.assertRaises(TelemetryRejected) as caught:
                validate_telemetry(TELEMETRY_TOPIC, payload, now=self.now)
            self.assertEqual(caught.exception.code, code)

    def test_failed_sensor_values_must_agree_with_error_status(self):
        normalized = validate_telemetry(
            TELEMETRY_TOPIC,
            message(self.now, temperature_c=None, machine_status="ERROR"),
            now=self.now,
        )
        self.assertEqual(normalized["temperature_c"], None)
        self.assertEqual(normalized["status"], "ERROR")
        with self.assertRaises(TelemetryRejected):
            validate_telemetry(
                TELEMETRY_TOPIC,
                message(self.now, machine_status="ERROR"),
                now=self.now,
            )

    def test_timestamp_freshness_and_utc_are_enforced(self):
        with self.assertRaises(TelemetryRejected) as caught:
            validate_telemetry(TELEMETRY_TOPIC, message(self.now - timedelta(minutes=3)), now=self.now)
        self.assertEqual(caught.exception.code, "stale_timestamp")
        with self.assertRaises(TelemetryRejected) as caught:
            validate_telemetry(TELEMETRY_TOPIC, message(self.now + timedelta(minutes=1)), now=self.now)
        self.assertEqual(caught.exception.code, "future_timestamp")
        with self.assertRaises(TelemetryRejected) as caught:
            validate_telemetry(
                TELEMETRY_TOPIC,
                message(self.now, timestamp="2026-12-04T03:00:00"),
                now=self.now,
            )
        self.assertEqual(caught.exception.code, "schema_invalid")


class BridgeProcessingTests(unittest.TestCase):
    def setUp(self):
        self.temp_dir = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp_dir.cleanup)
        self.db = Path(self.temp_dir.name) / "bridge.sqlite3"
        self.store = TelemetryStore(self.db)
        self.writer = FakeMobiusWriter()
        self.bridge = TelemetryBridge(self.store, self.writer)
        self.now = datetime(2026, 12, 4, 3, 0, 0, tzinfo=timezone.utc)

    @unittest.skipUnless(os.name == "posix", "POSIX permissions are required")
    def test_state_permissions_allow_only_bridge_owner_and_read_group(self):
        self.assertEqual(stat.S_IMODE(self.db.parent.stat().st_mode), 0o2750)
        self.assertEqual(stat.S_IMODE(self.db.stat().st_mode), 0o640)
        self.assertEqual(self.db.parent.stat().st_gid, TelemetryStore.READ_ONLY_CONSUMER_GID)

    def test_synthetic_mode_marker_survives_outbox_and_delivery(self):
        writer = FakeMobiusWriter()
        bridge = TelemetryBridge(self.store, writer, synthetic_mode=True)
        result = bridge.handle_message(TELEMETRY_TOPIC, message(self.now), self.now)
        self.assertTrue(result.accepted)
        self.assertTrue(bridge.flush_pending())
        self.assertTrue(writer.records[0]["is_mock"])
        self.assertEqual(self.store.latest()["is_mock"], 1)
        self.assertTrue(self.store.history()[0]["is_mock"])

    def test_synthetic_rejections_are_labelled_as_test_events(self):
        bridge = TelemetryBridge(self.store, self.writer, synthetic_mode=True)
        result = bridge.handle_message(TELEMETRY_TOPIC, b"not-json", self.now)
        self.assertFalse(result.accepted)
        self.assertTrue(self.store.security_events()[0]["is_mock"])

    def test_existing_state_schema_is_upgraded_without_losing_records(self):
        legacy = Path(self.temp_dir.name) / "legacy.sqlite3"
        with sqlite3.connect(legacy) as db:
            db.executescript("""
                CREATE TABLE accepted_telemetry (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL,
                    timestamp TEXT NOT NULL, sequence INTEGER NOT NULL,
                    temperature_c REAL, vibration REAL, status TEXT NOT NULL,
                    received_at TEXT NOT NULL, UNIQUE(device_id,timestamp,sequence)
                );
                INSERT INTO accepted_telemetry(device_id,timestamp,sequence,temperature_c,vibration,status,received_at)
                VALUES ('machine-a','2026-12-04T03:00:00Z',7,21.5,0.2,'OK','2026-12-04T03:00:01Z');
                CREATE TABLE pending_telemetry (
                    id INTEGER PRIMARY KEY AUTOINCREMENT, device_id TEXT NOT NULL,
                    timestamp TEXT NOT NULL, sequence INTEGER NOT NULL,
                    temperature_c REAL, vibration REAL, status TEXT NOT NULL,
                    received_at TEXT NOT NULL, UNIQUE(device_id,timestamp,sequence)
                );
                CREATE TABLE sequence_state(device_id TEXT PRIMARY KEY,timestamp TEXT NOT NULL,sequence INTEGER NOT NULL);
                CREATE TABLE security_events(id INTEGER PRIMARY KEY AUTOINCREMENT,timestamp TEXT NOT NULL,category TEXT NOT NULL,severity TEXT NOT NULL,message TEXT NOT NULL,device_id TEXT NOT NULL);
            """)
        upgraded = TelemetryStore(legacy)
        self.assertEqual(upgraded.latest()["sequence"], 7)
        self.assertEqual(upgraded.latest()["is_mock"], 0)
        self.assertEqual(upgraded.history()[0]["is_mock"], 0)

    def test_valid_message_is_forwarded_then_stored_and_survives_reopen(self):
        result = self.bridge.handle_message(TELEMETRY_TOPIC, message(self.now), self.now)
        self.assertTrue(result.accepted)
        self.assertEqual(result.code, "queued")
        self.assertEqual(self.store.pending_count(), 1)
        self.assertTrue(self.bridge.flush_pending())
        self.assertEqual(self.writer.records[0]["device_id"], DEVICE_ID)
        self.assertEqual(self.store.latest()["sequence"], 1)
        reopened = TelemetryStore(self.db)
        self.assertEqual(reopened.checkpoint(), (self.now, 1))

    def test_exact_qos_redelivery_after_mobius_delivery_is_idempotent(self):
        payload = message(self.now, sequence=17)
        first = self.bridge.handle_message(TELEMETRY_TOPIC, payload, self.now)
        self.assertTrue(first.accepted)
        self.assertTrue(self.bridge.flush_pending())

        redelivery = self.bridge.handle_message(
            TELEMETRY_TOPIC, payload, self.now, mqtt_duplicate=True
        )

        self.assertTrue(redelivery.accepted)
        self.assertEqual(redelivery.code, "already_accepted")
        self.assertEqual(len(self.writer.records), 1)
        self.assertEqual(self.store.security_events(), [])

    def test_exact_payload_without_mqtt_dup_flag_remains_a_replay(self):
        payload = message(self.now, sequence=19)
        self.assertTrue(self.bridge.handle_message(TELEMETRY_TOPIC, payload, self.now).accepted)
        self.assertTrue(self.bridge.flush_pending())

        replay = self.bridge.handle_message(TELEMETRY_TOPIC, payload, self.now)

        self.assertFalse(replay.accepted)
        self.assertEqual(replay.code, "replay_detected")

    def test_process_mqtt_message_acknowledges_exact_broker_redelivery(self):
        now = datetime.now(timezone.utc).replace(microsecond=0)
        payload = message(now, sequence=20)
        self.assertTrue(self.bridge.handle_message(TELEMETRY_TOPIC, payload, now).accepted)
        self.assertTrue(self.bridge.flush_pending())

        class Client:
            def __init__(self):
                self.acks = []

            def ack(self, mid, qos):
                self.acks.append((mid, qos))

        broker_redelivery = type("Message", (), {
            "topic": TELEMETRY_TOPIC,
            "payload": payload,
            "mid": 77,
            "qos": 1,
            "dup": True,
        })()
        client = Client()
        process_mqtt_message(self.bridge, client, broker_redelivery)

        self.assertEqual(client.acks, [(77, 1)])
        self.assertEqual(len(self.writer.records), 1)
        self.assertEqual(self.store.security_events(), [])

    def test_conflicting_payload_with_accepted_tuple_is_still_replay(self):
        payload = message(self.now, sequence=18)
        self.assertTrue(self.bridge.handle_message(TELEMETRY_TOPIC, payload, self.now).accepted)
        self.assertTrue(self.bridge.flush_pending())

        conflict = self.bridge.handle_message(
            TELEMETRY_TOPIC,
            message(self.now, sequence=18, temperature_c=49.0),
            self.now,
        )

        self.assertFalse(conflict.accepted)
        self.assertEqual(conflict.code, "replay_detected")
        self.assertEqual(self.store.security_events()[0]["category"], "replay_detected")

    def test_rejected_message_is_recorded_without_retaining_payload(self):
        secretish_payload = b"not-json-sensitive-content"
        result = self.bridge.handle_message(TELEMETRY_TOPIC, secretish_payload, self.now)
        self.assertFalse(result.accepted)
        event = self.store.security_events()[0]
        self.assertEqual(event["category"], "malformed_json")
        self.assertNotIn("sensitive-content", json.dumps(event))
        self.assertEqual(self.writer.records, [])

    def test_duplicate_or_regressing_sequences_are_rejected_but_v4_reboot_reset_is_allowed(self):
        first = message(self.now, sequence=8)
        self.assertTrue(self.bridge.handle_message(TELEMETRY_TOPIC, first, self.now).accepted)
        duplicate_pending = self.bridge.handle_message(
            TELEMETRY_TOPIC, first, self.now, mqtt_duplicate=True
        )
        self.assertEqual(duplicate_pending.code, "already_pending")
        self.assertTrue(self.bridge.flush_pending())
        duplicate = self.bridge.handle_message(TELEMETRY_TOPIC, first, self.now)
        self.assertEqual(duplicate.code, "replay_detected")
        regressed = self.bridge.handle_message(
            TELEMETRY_TOPIC,
            message(self.now + timedelta(seconds=2), sequence=4),
            self.now + timedelta(seconds=2),
        )
        self.assertEqual(regressed.code, "replay_detected")
        rebooted = self.bridge.handle_message(
            TELEMETRY_TOPIC,
            message(self.now + timedelta(seconds=4), sequence=1),
            self.now + timedelta(seconds=4),
        )
        self.assertTrue(rebooted.accepted)
        self.assertEqual([event["category"] for event in self.store.security_events()], ["replay_detected", "replay_detected"])

    def test_v4_reboot_after_high_sequence_accepts_small_startup_sequence_only(self):
        previous = message(self.now, sequence=99_004)
        self.assertTrue(self.bridge.handle_message(TELEMETRY_TOPIC, previous, self.now).accepted)
        reboot_time = self.now + timedelta(seconds=5)
        too_high = reboot_time
        rejected = self.bridge.handle_message(
            TELEMETRY_TOPIC, message(too_high, sequence=1_001), too_high
        )
        self.assertFalse(rejected.accepted)
        self.assertEqual(rejected.code, "replay_detected")
        rebooted = self.bridge.handle_message(
            TELEMETRY_TOPIC, message(reboot_time, sequence=3), reboot_time
        )
        self.assertTrue(rebooted.accepted)
        self.assertEqual(rebooted.code, "queued")

    def test_mobius_failure_records_a_safe_event_and_does_not_advance_checkpoint(self):
        self.bridge.writer = FakeMobiusWriter(failure=True)
        result = self.bridge.handle_message(TELEMETRY_TOPIC, message(self.now), self.now)
        self.assertEqual(result.code, "queued")
        self.assertFalse(self.bridge.flush_pending())
        self.assertIsNone(self.store.checkpoint())
        self.assertEqual(self.store.pending_count(), 1)
        self.bridge.writer.failure = False
        self.assertTrue(self.bridge.flush_pending())
        self.assertEqual(self.store.latest()["sequence"], 1)

    def test_replay_state_includes_pending_records_and_outbox_survives_restart(self):
        self.assertTrue(self.bridge.handle_message(TELEMETRY_TOPIC, message(self.now, sequence=12), self.now).accepted)
        regressed = self.bridge.handle_message(
            TELEMETRY_TOPIC,
            message(self.now + timedelta(seconds=2), sequence=7),
            self.now + timedelta(seconds=2),
        )
        self.assertEqual(regressed.code, "replay_detected")
        reopened = TelemetryStore(self.db)
        self.assertEqual(reopened.pending_count(), 1)
        self.assertEqual(reopened.checkpoint(), None)


class MqttAcknowledgementTests(unittest.TestCase):
    class Client:
        def __init__(self, events):
            self.events = events

        def ack(self, mid, qos):
            self.events.append(("ack", mid, qos))

    class Bridge:
        def __init__(self, events, accepted=True, delivered=True, raises=False):
            self.events = events
            self.accepted = accepted
            self.delivered = delivered
            self.raises = raises

        def handle_message(self, topic, payload, *, mqtt_duplicate=False):
            self.events.append("persist")
            if self.raises:
                raise RuntimeError("private failure detail")
            return type("Result", (), {"accepted": self.accepted, "code": "queued" if self.accepted else "malformed_json"})()

        def flush_pending(self):
            self.events.append("mobius-delivery")
            return self.delivered

    class Message:
        topic = TELEMETRY_TOPIC
        payload = b"synthetic-test-payload"
        mid = 9
        qos = 1

    def test_ack_follows_confirmed_mobius_delivery(self):
        events = []
        process_mqtt_message(self.Bridge(events), self.Client(events), self.Message())
        self.assertEqual(events, ["persist", "mobius-delivery", ("ack", 9, 1)])

    def test_outbox_delivery_failure_leaves_message_unacknowledged(self):
        events = []
        process_mqtt_message(self.Bridge(events, delivered=False), self.Client(events), self.Message())
        self.assertEqual(events, ["persist", "mobius-delivery"])

    def test_rejected_record_is_acknowledged_after_safe_persistence(self):
        events = []
        process_mqtt_message(self.Bridge(events, accepted=False), self.Client(events), self.Message())
        self.assertEqual(events, ["persist", ("ack", 9, 1)])

    def test_bridge_storage_exception_leaves_message_unacknowledged(self):
        events = []
        process_mqtt_message(self.Bridge(events, raises=True), self.Client(events), self.Message())
        self.assertEqual(events, ["persist"])


if __name__ == "__main__":
    unittest.main()
