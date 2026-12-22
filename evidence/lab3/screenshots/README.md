# ForgeGuard Lab 3 --- Part B Evidence

This directory contains screenshots documenting the configuration and
verification of mutual TLS (mTLS) authentication and MQTT topic-level
access control for ForgeGuard.

## Evidence Index

  --------------------------------------------------------------------------------------
  Screenshot                                         Description
  -------------------------------------------------- -----------------------------------
  `B-01-mqtt-listeners.png`                          Separate MQTT listeners for Lab 1
                                                     (1883), Lab 2 (1884), and Lab 3
                                                     (8883).

  `B-02-mtls-broker-configuration.png`               Lab 3 Mosquitto listener
                                                     configuration, client-certificate
                                                     requirement, certificate identity
                                                     mapping, and ACL file reference.

  `B-03-mqtt-acl-rules.png`                          MQTT ACL rules restricting each
                                                     sensor to its own telemetry topic
                                                     and device namespace.

  `B-04-acl-file-permissions.png`                    Filesystem permissions for the ACL
                                                     file (`600`).

  `B-05-broker-certificate-validation.png`           Verification of the broker
                                                     certificate against the Root CA and
                                                     expected hostname.

  `B-06-private-key-permissions.png`                 Filesystem permissions for broker
                                                     and sensor private keys (`600`).

  `B-07-mtls-client-certificate-rejected.png`        TLS connection attempt without a
                                                     client certificate; broker requests
                                                     a client certificate and rejects
                                                     the connection.

  `B-08-sensor01-mtls-authentication.png`            Successful TLS connection using the
                                                     Sensor01 client certificate.

  `B-09-sensor01-authorized-publish.png`             Sensor01 successfully publishes to
                                                     `devices/sensor01/telemetry`.

  `B-10-sensor01-unauthorized-publish-blocked.png`   Broker denies Sensor01 publishing
                                                     to `devices/sensor02/telemetry`.

  `B-11-sensor02-authorized-publish.png`             Sensor02 successfully publishes to
                                                     `devices/sensor02/telemetry`.

  `B-12-sensor02-unauthorized-publish-blocked.png`   Broker denies Sensor02 publishing
                                                     to `devices/sensor01/telemetry`.
  --------------------------------------------------------------------------------------

## Verification Summary

  Security test                                      Result
  -------------------------------------------------- --------
  Broker certificate validation                      PASS
  Client certificate authentication                  PASS
  Connection without a client certificate rejected   PASS
  Sensor01 publish to its own telemetry topic        PASS
  Sensor01 cross-sensor publish denied               PASS
  Sensor02 publish to its own telemetry topic        PASS
  Sensor02 cross-sensor publish denied               PASS
  MQTT ACL enforcement                               PASS

### MQTT PUBACK reason codes

The broker logs are the authoritative evidence for the publish
authorization result:

-   `rc0` (`0x00`): Success --- the publish was authorized.
-   `rc135` (`0x87`): Not authorized --- the publish was denied by the
    broker ACL.

A client may display that it received a `PUBACK` packet even when the
packet carries the negative reason code `135`. Therefore, use the broker
log entry (`Denied PUBLISH` and `rc135`) when documenting a blocked
publish.

## Test Environment and Scope

-   MQTT broker: Eclipse Mosquitto 2.0.18.
-   Secure Lab 3 listener: `127.0.0.1:8883`.
-   Lab 1 listener: `127.0.0.1:1883` (anonymous baseline).
-   Lab 2 listener: `127.0.0.1:1884` (username/password and ACL).
-   Authentication: X.509 certificates issued by the ForgeGuard Root CA.
-   Client identities: `sensor01` and `sensor02`.
-   MQTT client tools: Mosquitto command-line clients.
-   Test environment: local WSL Ubuntu environment with simulated sensor
    clients.

**Scope limitation:** These tests use simulated sensor clients and a
local Mosquitto broker. No physical ESP32 hardware was used, and Mobius
oneM2M integration is not demonstrated by this evidence.

## Notes

-   Do not include private keys, CA passphrases, or other secrets in
    screenshots or this evidence directory.
-   The ACL file was changed to permission mode `600`. The broker
    process should be restarted when convenient so it reloads the ACL
    with the corrected on-disk permissions.
-   Capture terminal screenshots with the relevant command and result
    visible. For denied publish tests, include the broker log showing
    `Denied PUBLISH` and `rc135`.
