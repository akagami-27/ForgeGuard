
#include <Wire.h>
#include <OneWire.h>
#include <DallasTemperature.h>
#include <math.h>

#define ONE_WIRE_BUS 4
#define MPU_ADDR 0x68
#define SAMPLE_COUNT 100

OneWire oneWire(ONE_WIRE_BUS);
DallasTemperature sensors(&oneWire);

unsigned long sequenceNumber = 0;
bool motionReady = false;

// Configure motion sensor registers
bool writeRegister(byte reg, byte value) {
  Wire.beginTransmission(MPU_ADDR);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

// Read acceleration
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

// Calculate vibration RMS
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

void setup() {
  Serial.begin(115200);
  delay(2000);

  Wire.begin(21, 22);
  Wire.setClock(100000);

  sensors.begin();

  motionReady =
    writeRegister(0x6B, 0x00) &&
    writeRegister(0x6C, 0x00) &&
    writeRegister(0x1C, 0x00);

  delay(100);

  Serial.println("============================");
  Serial.println("FORGEGUARD - MACHINE A V3");
  Serial.println("============================");

  Serial.print("Temperature sensors detected: ");
  Serial.println(sensors.getDeviceCount());

  if (motionReady) {
    Serial.println("Motion sensor configured");
  } else {
    Serial.println("Motion sensor ERROR");
  }
}

void loop() {
  sequenceNumber++;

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
  Serial.println(sequenceNumber);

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

  Serial.print("Sensor Status: ");

  if (tempOK && vibrationOK) {
    Serial.println("OK");
  } else {
    Serial.println("ERROR");
  }

  delay(2000);
}
