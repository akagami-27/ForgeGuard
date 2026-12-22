# ForgeGuard Lab 4 - Role-Based Access Control Matrix

This matrix distinguishes implemented controls from partial and planned roles. A Linux account or MQTT ACL does not implement application-level permissions for a platform that is not deployed.

| Component / Permission | Device | Bridge Service | Operator | Platform Administrator | Auditor |
|---|---|---|---|---|---|
| Identity | **Implemented:** individual X.509 client certificate; certificate CN identifies the sensor on mTLS | **Partial:** Linux system account `bridge` (UID 999, GID 989); no bridge application identity currently used | **Planned:** no operator account implemented | **Implemented:** Linux account `akagami` | **Implemented:** Linux account `auditor` |
| Linux login | No gateway login used by sensor identities | **Implemented:** home `/nonexistent`, shell `/usr/sbin/nologin`; no sudo | **Planned:** no operator account or gateway login | **Implemented:** member of `sudo` group | **Implemented:** member of `adm` and `systemd-journal`; sudo denied |
| MQTT broker | **Implemented:** port 1884 password ACL restricts sensor01 and sensor02 to their own `campus/<sensor>/telemetry` topic. Port 8883 mTLS ACL uses the device CN identity and per-device `devices/<sensor>/...` permissions. Own telemetry tests passed and cross-device publishes were denied. Cross-device SUBSCRIBE filters received SUBACK grants, but no cross-device message delivery was observed. | **Not implemented:** no bridge application, MQTT identity, or running service | **Planned:** no operator broker role implemented | Linux sudo membership is verified; a distinct broker application role is not implemented | No broker role implemented |
| oneM2M / Mobius | No direct access intended | **Not implemented:** no forwarding application or Mobius integration deployed | **Planned:** read-only platform access is design-only | **Planned:** platform application administration is not deployed | **Planned:** policy inspection is not available |
| Dashboard | No access intended | No access implemented | **Planned:** no dashboard or operator role deployed | **Planned:** no platform dashboard deployed | **Planned:** no security dashboard deployed |
| System logs | No access configured | No bridge service logs exist | No access implemented | OS-level administration available through sudo; no application log role | **Implemented and verified:** journal entries readable; sudo privileges denied |
| Administrative privileges | None | **Implemented:** sudo access denied | No account or privileges implemented | **Implemented:** sudo group membership | **Implemented and verified:** sudo denied |

## Implementation Status

- **Device — Implemented:** Sensor01 and sensor02 have individual X.509 client certificates and successfully authenticated through the active MQTT mTLS listener. The separate password-authenticated listener ACL at `/etc/mosquitto/forgeguard_acl` restricts sensor01 to `campus/sensor01/telemetry` and sensor02 to `campus/sensor02/telemetry`. The separate mTLS ACL at `/etc/mosquitto/lab3.acl` contains `pattern write devices/%u/telemetry` and `pattern read devices/%u/#`. `%u` maps the ACL pattern to the authenticated MQTT identity. Own-device tests passed, and cross-device publish attempts were denied. Cross-device SUBSCRIBE filters received successful SUBACK responses; controlled messages were not delivered to the opposite sensor. The SUBSCRIBE requests themselves were not rejected.
- **Bridge Service — Partially implemented:** The dedicated Linux system account `bridge` exists with UID 999, GID 989, home directory `/nonexistent`, and shell `/usr/sbin/nologin`; sudo is denied. The bridge application and its systemd service are **NOT IMPLEMENTED**. The account is not evidence of a running service.
- **Operator — Planned:** The role is design-only. No operator account, platform dashboard, or working application-level read-only access is implemented.
- **Platform Administrator — Partially implemented:** `akagami` is a member of the Linux `sudo` group. Platform/application-level administrator functionality is not deployed.
- **Auditor — Implemented and verified:** `auditor` belongs to `adm` and `systemd-journal`. `sudo -l -U auditor` returned `User auditor is not allowed to run sudo on shanks.` The command `sudo -u auditor journalctl -n 10 --no-pager` successfully displayed journal entries, confirming journal-reading access and denied sudo privileges.

## Least-Privilege Design

1. Each device uses its own certificate identity and is limited to its own MQTT telemetry publish topic by the relevant listener ACL.
2. The bridge account is non-login and has no sudo. A future bridge application/service must run with only the MQTT and platform permissions it requires.
3. Operator read-only dashboard access remains a design requirement until a platform and account are deployed.
4. Platform/application administration remains unimplemented; Linux sudo membership alone is not platform RBAC.
5. The auditor has journal-reading access without sudo privileges.

## Evidence and Limitations

- MQTT authentication and ACL outcomes are recorded in `mqtt_rbac_tests.txt`; the password and mTLS listener ACLs are separate configurations and apply to different listeners/topics.
- Current runtime sockets show Mosquitto listeners on `127.0.0.1:1883`, `127.0.0.1:1884`, and `127.0.0.1:8883` after the approved restart.
- Docker bridge networks and the dual-homed test broker demonstrate the tested segmentation paths, not a complete routed gateway or verified host-firewall enforcement.
- No bridge application/systemd unit, Mobius server, operator account, or dashboard is deployed.
