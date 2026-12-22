#include <Arduino.h>
#include <Wire.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <WiFi.h>
#include <WiFiClientSecure.h>
#include <ArduinoMqttClient.h>
#include <math.h>
#include <time.h>
#include <stdio.h>
#include <stdint.h>
#include <Preferences.h>
#include "sequence_counter.h"

// Copy forgeguard_secrets.example.h to the ignored local file
// forgeguard_secrets.h and fill it using protected provisioning material.
#if __has_include("forgeguard_secrets.h")
#include "forgeguard_secrets.h"
#else
#error "Create firmware/machine-a/forgeguard_secrets.h from the example before building."
#endif

#ifndef FORGEGUARD_WIFI_SSID
#error "FORGEGUARD_WIFI_SSID must be defined in forgeguard_secrets.h."
#endif
#ifndef FORGEGUARD_WIFI_PASSWORD
#error "FORGEGUARD_WIFI_PASSWORD must be defined in forgeguard_secrets.h."
#endif
#ifndef FORGEGUARD_BROKER_HOST
#error "FORGEGUARD_BROKER_HOST must be defined in forgeguard_secrets.h."
#endif
#ifndef FORGEGUARD_BROKER_PORT
#define FORGEGUARD_BROKER_PORT 8883
#endif
#ifndef FORGEGUARD_NTP_HOST
#error "FORGEGUARD_NTP_HOST must be defined in forgeguard_secrets.h."
#endif
#ifndef FORGEGUARD_ROOT_CA
#error "FORGEGUARD_ROOT_CA must be defined in forgeguard_secrets.h."
#endif
#ifndef FORGEGUARD_CLIENT_CERTIFICATE
#error "FORGEGUARD_CLIENT_CERTIFICATE must be defined in forgeguard_secrets.h."
#endif
#ifndef FORGEGUARD_CLIENT_PRIVATE_KEY
#error "FORGEGUARD_CLIENT_PRIVATE_KEY must be defined in forgeguard_secrets.h."
#endif

#define ONE_WIRE_BUS 4
#define MPU_ADDR 0x68
#define SAMPLE_COUNT 100

static const char DEVICE_ID[] = "machine-a";
static const char TELEMETRY_TOPIC[] = "devices/machine-a/telemetry";
static const unsigned long WIFI_RETRY_INTERVAL_MS = 10000UL;
static const unsigned long MQTT_RETRY_INTERVAL_MS = 15000UL;
static const unsigned long SENSOR_LOOP_DELAY_MS = 2000UL;
static const time_t MIN_VALID_EPOCH = 1704067200; // 2024-01-01 UTC

OneWire oneWire(ONE_WIRE_BUS);
DallasTemperature sensors(&oneWire);
WiFiClientSecure tlsClient;
MqttClient mqttClient(tlsClient);

// Database checkpoint observed during inspection was 554. Re-check the live
// checkpoint before first deployment and raise this floor if it has advanced.
static const uint32_t SEQUENCE_INITIAL_FLOOR = 554UL;
static const uint32_t SEQUENCE_RESERVATION_SIZE = 256UL;
Preferences sequencePreferences;
uint32_t sequenceNumber = 0;
uint32_t sequenceReservedThrough = 0;
bool sequenceStorageReady = false;
bool motionReady = false;
bool wifiStartIssued = false;
bool ntpConfigured = false;
bool mqttAttemptIssued = false;
unsigned long lastWifiAttempt = 0;
unsigned long lastMqttAttempt = 0;

bool reserveNextSequenceBlock() {
  if (!forgeguard::reserveSequenceBlock(sequencePreferences,
          SEQUENCE_INITIAL_FLOOR, SEQUENCE_RESERVATION_SIZE,
          sequenceNumber, sequenceReservedThrough)) {
    Serial.println("Sequence NVS reservation failed");
    return false;
  }
  Serial.print("Sequence block reserved through: ");
  Serial.println((unsigned long)sequenceReservedThrough);
  return true;
}
bool initializeSequenceCounter() {
  if (!sequencePreferences.begin("forgeguard", false)) {
    Serial.println("Sequence NVS namespace could not be opened");
    return false;
  }
  sequenceStorageReady = true;
  if (!reserveNextSequenceBlock()) {
    sequencePreferences.end();
    sequenceStorageReady = false;
    return false;
  }
  Serial.print("Next telemetry sequence: ");
  Serial.println((unsigned long)(sequenceNumber + 1));
  return true;
}
bool nextSequenceNumber(uint32_t &nextValue) {
  if (!sequenceStorageReady && !initializeSequenceCounter()) return false;
  if (sequenceNumber >= sequenceReservedThrough && !reserveNextSequenceBlock()) return false;
  ++sequenceNumber;
  nextValue = sequenceNumber;
  return true;
}
// Configure motion sensor registers. Kept from V3.
bool writeRegister(byte reg, byte value) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

// Read acceleration. Kept from V3.
bool readAcceleration(float &x, float &y, float &z) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(0x3B);

  if (Wire.endTransmission(false) != 0) {
    return false;
  }

  Wire.requestFrom(MPU_ADDR, 6);

  if (Wire.available() != 6) {
    return false;
  }

  byte data[6];

  for (int i = 0; i < 6; i++) {
    data[i] = Wire.read();
  }

  int16_t rawX =
    (int16_t)((data[0] << 8) | data[1]);

  int16_t rawY =
    (int16_t)((data[2] << 8) | data[3]);

  int16_t rawZ =
    (int16_t)((data[4] << 8) | data[5]);

  x = rawX / 16384.0 * 9.80665;
  y = rawY / 16384.0 * 9.80665;
  z = rawZ / 16384.0 * 9.80665;

  return true;
}

// Calculate vibration RMS. Measurement math and unit are unchanged from V3.
bool calculateVibration(float &rms) {
  double sumX = 0, sumY = 0, sumZ = 0;
  double sumX2 = 0, sumY2 = 0, sumZ2 = 0;

  for (int i = 0; i < SAMPLE_COUNT; i++) {
    float x, y, z;

    if (!readAcceleration(x, y, z)) {
      return false;
    }

    sumX += x;
    sumY += y;
    sumZ += z;

    sumX2 += x * x;
    sumY2 += y * y;
    sumZ2 += z * z;

    delay(10);
  }

  double meanX = sumX / SAMPLE_COUNT;
  double meanY = sumY / SAMPLE_COUNT;
  double meanZ = sumZ / SAMPLE_COUNT;

  double varianceX =
    sumX2 / SAMPLE_COUNT - meanX * meanX;

  double varianceY =
    sumY2 / SAMPLE_COUNT - meanY * meanY;

  double varianceZ =
    sumZ2 / SAMPLE_COUNT - meanZ * meanZ;

  double total =
    varianceX + varianceY + varianceZ;

  rms = sqrt(total > 0 ? total : 0);

  return true;
}

bool utcTimestamp(char *buffer, size_t bufferSize) {
  const time_t now = time(nullptr);
  if (now < MIN_VALID_EPOCH) {
    return false;
  }

  struct tm utcTime;
  if (gmtime_r(&now, &utcTime) == nullptr) {
    return false;
  }

  return strftime(buffer, bufferSize, "%Y-%m-%dT%H:%M:%SZ", &utcTime) > 0;
}

void startOrMaintainWifi() {
  if (WiFi.status() == WL_CONNECTED) {
    if (!ntpConfigured) {
      configTime(0, 0, FORGEGUARD_NTP_HOST);
      ntpConfigured = true;
      Serial.println("NTP synchronization requested");
    }
    return;
  }

  if (mqttClient.connected()) {
    mqttClient.stop();
  }

  if (!wifiStartIssued) {
    WiFi.mode(WIFI_STA);
    WiFi.setAutoReconnect(true);
    WiFi.begin(FORGEGUARD_WIFI_SSID, FORGEGUARD_WIFI_PASSWORD);
    wifiStartIssued = true;
    lastWifiAttempt = millis();
    Serial.println("Wi-Fi connection requested");
    return;
  }

  if (millis() - lastWifiAttempt >= WIFI_RETRY_INTERVAL_MS) {
    WiFi.reconnect();
    lastWifiAttempt = millis();
    Serial.println("Wi-Fi reconnect requested");
  }
}

bool ensureMqttConnected() {
  if (WiFi.status() != WL_CONNECTED) {
    return false;
  }

  mqttClient.poll();
  if (mqttClient.connected()) {
    return true;
  }

  if (time(nullptr) < MIN_VALID_EPOCH) {
    Serial.println("MQTT deferred: system time is not synchronized");
    return false;
  }

  if (mqttAttemptIssued &&
      millis() - lastMqttAttempt < MQTT_RETRY_INTERVAL_MS) {
    return false;
  }
  lastMqttAttempt = millis();
  mqttAttemptIssued = true;

  // TLS verifies the configured CA and the broker hostname. Never use
  // setInsecure(); client credentials are supplied only from the ignored file.
  tlsClient.setCACert(FORGEGUARD_ROOT_CA);
  tlsClient.setCertificate(FORGEGUARD_CLIENT_CERTIFICATE);
  tlsClient.setPrivateKey(FORGEGUARD_CLIENT_PRIVATE_KEY);
  tlsClient.setHandshakeTimeout(5);
  mqttClient.setId(DEVICE_ID);
  mqttClient.setConnectionTimeout(3000);
  mqttClient.setKeepAliveInterval(30000UL);

  Serial.println("Attempting authenticated MQTT/TLS connection");
  if (!mqttClient.connect(FORGEGUARD_BROKER_HOST, FORGEGUARD_BROKER_PORT)) {
    mqttClient.stop();
    Serial.print("MQTT/TLS connection failed; code ");
    Serial.println(mqttClient.connectError());
    return false;
  }

  Serial.println("Authenticated MQTT/TLS connection established");
  return true;
}

bool publishTelemetry(float temperature, bool tempOK,
                      float vibration, bool vibrationOK,
                      const char *status, unsigned long sequence) {
  char timestamp[25];
  if (!utcTimestamp(timestamp, sizeof(timestamp))) {
    Serial.println("Telemetry not published: UTC time is unavailable");
    return false;
  }

  char temperatureJson[24];
  char vibrationJson[24];
  if (tempOK) {
    snprintf(temperatureJson, sizeof(temperatureJson), "%.2f", temperature);
  } else {
    snprintf(temperatureJson, sizeof(temperatureJson), "null");
  }
  if (vibrationOK) {
    snprintf(vibrationJson, sizeof(vibrationJson), "%.3f", vibration);
  } else {
    snprintf(vibrationJson, sizeof(vibrationJson), "null");
  }

  char payload[256];
  const int payloadLength = snprintf(
    payload, sizeof(payload),
    "{\"device_id\":\"%s\",\"timestamp\":\"%s\",\"sequence\":%lu,"
    "\"temperature_c\":%s,\"vibration_rms_m_s2\":%s,\"machine_status\":\"%s\"}",
    DEVICE_ID, timestamp, sequence, temperatureJson, vibrationJson, status);

  if (payloadLength <= 0 || (size_t)payloadLength >= sizeof(payload)) {
    Serial.println("Telemetry serialization failed");
    return false;
  }

  if (!ensureMqttConnected()) {
    Serial.println("Telemetry not published: MQTT is unavailable");
    return false;
  }

  if (!mqttClient.beginMessage(TELEMETRY_TOPIC, (unsigned long)payloadLength,
                               false, 1)) {
    Serial.println("MQTT QoS 1 publish could not be started");
    return false;
  }

  const size_t written = mqttClient.write(
    (const uint8_t *)payload, (size_t)payloadLength);
  if (written != (size_t)payloadLength) {
    mqttClient.stop();
    Serial.println("MQTT publish write failed");
    return false;
  }

  if (!mqttClient.endMessage()) {
    Serial.println("MQTT QoS 1 publish failed or PUBACK timed out");
    mqttClient.stop();
    return false;
  }

  Serial.println("MQTT QoS 1 telemetry acknowledged");
  return true;
}

void setup() {
  Serial.begin(115200);
  delay(2000);
  if (!initializeSequenceCounter()) {
    Serial.println("Telemetry disabled until sequence persistence is available");
  }
  Wire.begin(21, 22);
  Wire.setClock(100000);

  sensors.begin();

  motionReady =
    writeRegister(0x6B, 0x00) &&
    writeRegister(0x6C, 0x00) &&
    writeRegister(0x1C, 0x00);

  delay(100);

  Serial.println("============================");
  Serial.println("FORGEGUARD - MACHINE A V4");
  Serial.println("============================");

  Serial.print("Temperature sensors detected: ");
  Serial.println(sensors.getDeviceCount());

  if (motionReady) {
    Serial.println("Motion sensor configured");
  } else {
    Serial.println("Motion sensor ERROR");
  }

  startOrMaintainWifi();
}

void loop() {
  uint32_t currentSequence = 0;
  if (!nextSequenceNumber(currentSequence)) {
    Serial.println("Telemetry cycle skipped: no durable sequence available");
    delay(SENSOR_LOOP_DELAY_MS);
    return;
  }
  sensors.requestTemperatures();

  float temperature =
    sensors.getTempCByIndex(0);

  float vibration = 0;

  bool tempOK =
    isfinite(temperature) &&
    temperature >= -55 &&
    temperature <= 125 &&
    temperature != DEVICE_DISCONNECTED_C;

  bool vibrationOK =
    motionReady &&
    calculateVibration(vibration);

  Serial.println("============================");
  Serial.println("Machine ID: Machine_A");

  Serial.print("Sequence: ");
  Serial.println((unsigned long)currentSequence);

  if (tempOK) {
    Serial.print("Temperature: ");
    Serial.print(temperature, 2);
    Serial.println(" C");
  } else {
    Serial.println("Temperature: SENSOR ERROR");
  }

  if (vibrationOK) {
    Serial.print("Vibration RMS: ");
    Serial.print(vibration, 3);
    Serial.println(" m/s2");
  } else {
    Serial.println("Vibration: SENSOR ERROR");
  }

  Serial.print("Uptime: ");
  Serial.print(millis() / 1000);
  Serial.println(" seconds");

  const char *machineStatus = (tempOK && vibrationOK) ? "OK" : "ERROR";
  Serial.print("Sensor Status: ");
  Serial.println(machineStatus);

  startOrMaintainWifi();
  publishTelemetry(temperature, tempOK, vibration, vibrationOK,
                   machineStatus, (unsigned long)currentSequence);

  if (mqttClient.connected()) {
    mqttClient.poll();
  }

  delay(SENSOR_LOOP_DELAY_MS);
}
