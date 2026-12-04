# ForgeGuard Machine A V4

ForgeGuard has one physical monitoring device: Machine A (ESP32, MPU6050,
DS18B20, and breadboard). The Python simulator and `sensor01`/`sensor02` MQTT
clients are preserved for earlier lab exercises and are not production devices.

V4 is a separate secure-networking revision. `ForgeGuard_Machine_A_V3.ino` is
the unchanged sensor baseline. V4 retains its DS18B20 on GPIO 4, MPU6050 at
I²C address `0x68` on SDA 21/SCL 22 at 100 kHz, 100 acceleration samples with
10 ms spacing, acceleration conversion, vibration RMS variance calculation,
temperature validity range, serial measurements, and 2 second post-cycle
delay. Vibration remains reported in `m/s2`.

## Libraries and board

- ESP32 Arduino core: supplies `WiFi`, `WiFiClientSecure`, `Wire`, and the ESP32
  TLS implementation.
- OneWire and DallasTemperature: existing sensor dependencies from V3.
- ArduinoMqttClient: MQTT 3.1.1 client; V4 requests QoS 1 and checks for the
  publish acknowledgement.

The source does not identify the exact ESP32 board. Select the board matching
the installed hardware. `ESP32 Dev Module` is only a candidate for a classic
ESP32-WROOM development board; verify the module and pinout before compiling
for or flashing a physical device. Pin assignments above are copied from V3.

## Local protected configuration

1. Copy `forgeguard_secrets.example.h` to `forgeguard_secrets.h` in this
   directory.
2. Fill the local file with the Wi-Fi credentials, broker DNS hostname, NTP
   hostname, CA certificate, and the client certificate and private key issued
   specifically for identity `machine-a`.
3. Restrict the file to the provisioning operator (for example, Unix mode
   `600`; on Windows, use an ACL limited to the operator account). Never put
   credentials in the example file, source control, issue text, screenshots,
   serial output, or Compose files.
4. The broker hostname must resolve from the device's Wi-Fi network and match
   the broker certificate SAN. V4 connects to that DNS hostname and does not
   disable TLS validation. The client certificate must be signed by the
   configured CA and identify `machine-a`; the broker must map/authorize that
   identity for the exact telemetry topic.
5. Build locally and protect any generated firmware image like a secret: the
   provisioned client private key is compiled into the image. Do not distribute
   that image. Production deployment should additionally use supported ESP32
   secure boot and flash encryption, or a hardware secure element, before
   storing real device keys on a device.

The V4 client uses MQTT over TLS on port `8883`, client certificate
authentication, broker CA verification and hostname validation. Its MQTT
client ID/device ID is `machine-a`, and it publishes non-retained QoS 1 JSON to
`devices/machine-a/telemetry`. JSON fields are `device_id`, UTC `timestamp`,
`sequence`, `temperature_c`, `vibration_rms_m_s2`, and `machine_status`. A
failed sensor measurement is represented as JSON `null` and status `ERROR`;
the original V3 measurement calculation and units are retained. The sequence
increments for every sensor-cycle telemetry candidate during the current boot.

Wi-Fi association is retried automatically. MQTT reconnect attempts are
throttled, the TLS handshake has a timeout, and the MQTT operation has a
bounded timeout. Sensor sampling continues after each bounded network attempt.
UTC timestamps are withheld until SNTP has set a plausible clock; TLS is also
deferred until then so certificate validity checks have a usable clock. No
passwords or key material are printed.

## Build and flash

Install the ESP32 Arduino core, OneWire, DallasTemperature, and ArduinoMqttClient
using the Arduino Library Manager or an approved offline package source. Copy
and complete the ignored local configuration file before building. In Arduino
IDE, open `ForgeGuard_Machine_A_V4.ino`, select the verified ESP32 board and
serial port, then compile. Review the selected board and key-handling controls
before uploading. No hardware is flashed by preparing this source.

The existing lab Mosquitto configuration is loopback-only, so the physical
ESP32 cannot reach it as-is. A unique `machine-a` certificate, exact topic ACL,
private Windows-to-WSL network path, and end-to-end delivery remain deployment
prerequisites. The lab simulator is not part of this production firmware path.

## Verification state

The V3 implementation was copied without changing its sensor pins, checks,
sampling math, or units. JSON is assembled from fixed field names and numeric
values (or `null`), with no externally supplied strings. QoS 1 is explicitly
requested and failure is reported without terminating the sampling loop.

Arduino CLI/IDE and the required Arduino libraries were not available in the
inspection environment, and no ESP32/sensor hardware was used. Compilation,
TLS handshake, broker ACL authorization, sensor readings, and live telemetry
delivery therefore remain unverified.
