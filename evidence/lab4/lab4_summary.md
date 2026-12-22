
# ForgeGuard Lab 4 - Current Summary

Audit dates: 2026-11-16 to 2026-11-17 (Asia/Kuala_Lumpur)

## Implemented and verified

- Mosquitto 2.0.18 restarted successfully after applying the systemd service hardening override and receiving explicit owner approval.
- The systemd security exposure score improved from 9.6 (UNSAFE) to 7.8 (EXPOSED), a reduction of 1.8 points. This is a service security-analysis score, not a direct measurement of overall risk reduction.
- The active systemd override applies NoNewPrivileges, PrivateTmp, ProtectHome, ProtectSystem=full, ProtectKernelTunables, ProtectKernelModules, ProtectControlGroups, RestrictSUIDSGID, LockPersonality, and UMask=0077.
- The systemd security analyser still identifies the service as EXPOSED. ProtectSystem=full does not satisfy its stricter protection criterion.
- Existing Lab 1 listener remains on 127.0.0.1:1883; its anonymous test publish succeeded.
- Existing password-auth listener remains on 127.0.0.1:1884; an unauthenticated attempt was rejected. A valid password login was not retested.
- Lab 3 mTLS listener is active on 127.0.0.1:8883.
- Startup logs show all three listener configuration files loaded without startup errors.
- After the systemd hardening and service restart, Sensor01 and Sensor02 independently authenticated using their client certificates.
- Both sensors successfully subscribed to their own namespaces and published and received their own telemetry.
- Sensor01 publishing to devices/sensor02/telemetry was denied by the broker with PUBACK reason rc135 (Not authorized).
- Sensor02 publishing to devices/sensor01/telemetry was denied by the broker with PUBACK reason rc135 (Not authorized).
- Cross-device subscription filters received SUBACK grants, but the paired controlled test messages were not delivered to the opposite sensor. The SUBSCRIBE operation itself was not rejected.
- Connection without a client certificate failed during TLS negotiation.
- Sensor certificate validity and certificate/private-key matches are documented in sensor_certificate_checks.txt.
- The auditor account is a member of `adm` and `systemd-journal`; `sudo -u auditor journalctl -n 10 --no-pager` displayed journal entries, and `sudo -l -U auditor` denied sudo access.
- The dedicated `bridge` Linux account exists (UID 999, GID 989, home `/nonexistent`, shell `/usr/sbin/nologin`) and has no sudo access. The bridge application and systemd service are NOT IMPLEMENTED.
- Docker segmentation simulation verified separate IoT (`172.19.0.0/16`) and server (`172.20.0.0/16`) bridge networks. The IoT and server test containers are single-homed; a temporary Mosquitto 2.1.2 test broker is dual-homed at `172.19.0.3` and `172.20.0.3`, providing the tested communication point between networks. IoT-to-broker MQTT and broker-to-server TCP/7579 connectivity succeeded; direct IoT-to-server TCP/7579 timed out. The broker used a temporary no-auth configuration. This demonstrates the tested Docker network topology and paths, not a complete routed firewall gateway or verified host-firewall enforcement.

### Part E - Docker segmentation simulation

The 2026-11-17 simulation adds a dual-homed test broker between the two isolated Docker bridge networks. The IoT container reached the broker on port 1883; the broker reached the server container's temporary netcat listener on port 7579; direct IoT-to-server access to that test listener timed out. The server listener was a temporary netcat test endpoint, not Mobius. The test broker used `/mosquitto-no-auth.conf` and is not production-secure. Host firewall enforcement and a complete routed firewall gateway remain unverified/not implemented.

### Part F - RBAC status

Device certificate identities and the separate password-authenticated and mTLS MQTT ACLs are implemented and tested; cross-device publish was denied, while cross-device subscription filters were accepted but received no messages from the other device. The `bridge` system account exists with a non-login shell and no sudo, but its bridge application and systemd service are NOT IMPLEMENTED. The Operator role and platform application-level RBAC remain design-only. `akagami` has Linux sudo membership; no platform application administrator is deployed. The `auditor` account's journal-reading access and sudo denial were verified. See `rbac_matrix.md` and `mqtt_rbac_tests.txt`.

### Part G - Final verification and before-and-after comparison

#### Nmap interface scan

| Scan | Target and command | Result |
|---|---|---|
| Baseline | `172.24.115.23`; `nmap -sV -p-` | 0 open TCP ports |
| Final | `172.24.115.23`; `nmap -sV -p-` | TCP 22 open; OpenSSH 9.6p1 Ubuntu 3ubuntu13.20 |

The baseline and final scans targeted the same WSL address using the same scan arguments. Mosquitto listeners on 1883, 1884, and 8883 bind to `127.0.0.1`, so they do not appear in a scan of the WSL interface address. The final scan is recorded in `gw_after.txt`.

#### Lynis comparison

| Measure | Baseline | Final |
|---|---:|---:|
| Hardening index | 64 | 68 |
| Warnings | 1 | 1 |
| Suggestions | Not recorded | 47 |
| Tests performed | Not recorded | 252 |
| Firewall component | Not recorded | Active |

The final warning is `NETW-2705` (fewer than two responsive nameservers). The final scan also reported exception `PKGS-7410` because no kernel packages were found through the package manager; this is a WSL environment limitation. Lynis reporting an active firewall component does not by itself verify the effective host-firewall rules.

#### Final services, accounts, and security checkpoints

- SSH listens on TCP 22 on all interfaces. SSH key authentication succeeded; SSH password authentication was denied.
- Fail2ban is active. Its SSHD jail is active and monitors systemd SSH logs. At verification time, failed attempts were 0 and banned IPs were 0.
- Mosquitto listens on 127.0.0.1:1883, 127.0.0.1:1884, and 127.0.0.1:8883; it is localhost-only.
- The final interactive-shell account listing was `root`, `sync`, `akagami`, and `auditor`. The `bridge` service account uses `/usr/sbin/nologin` and is not an interactive login account.
- Auditor journal reading was verified and auditor sudo access was denied. The `bridge` system account was verified without sudo access.
- No bridge Python process was running, and `forgeguard-bridge.service` was not found. The bridge application and systemd service remain outstanding and are NOT IMPLEMENTED.

These results describe the WSL2 simulation. It is not a physical gateway or a separate production server.

## Partial or unverified controls

- The hostname broker.forgeguard.local did not resolve through normal WSL DNS in this test. Python client tests used process-local resolution to 127.0.0.1 without changing DNS, /etc/hosts, or the client script.
- The no-certificate CLI check used --insecure for server hostname checking because it connected to 127.0.0.1; its CA verification remained enabled. Client certificate enforcement was confirmed by broker TLS logs.
- The 1884 listener's unauthenticated rejection was verified, but a valid password login was not repeated.
- Firewall enforcement was not inspected after restart. ufw is not installed; this alone does not establish absence of nftables/iptables rules.
- The Lynis baseline hardening index was 64; the final index was 68 with one warning and 47 suggestions. See Part G for the final warning, test count, firewall component, and WSL kernel-package exception. Lynis is a host assessment, not proof that every Lab 4 control is implemented.
- Existing SBOM results are historical evidence.

## Planned / not deployed

- No MQTT-to-oneM2M bridge, Mobius server, or dashboard service was verified as deployed.
- Operator and platform RBAC for those services remains a design requirement, not an implemented control.
- No complete routed gateway/firewall conduit is implemented by the isolated Docker bridge networks alone.

## Evidence index

- ports_after.txt
- mqtt_tls_verification.txt
- mqtt_rbac_tests.txt
- sensor_certificate_checks.txt
- candidate_validation_20261116.txt
- runtime_audit_20261116.txt
- systemd_security_after.txt
- lynis_after.txt
- network_segmentation.txt
- gw_before.txt
- gw_after.txt
- 53_segmentation_broker_dual_network.png
- 55_iot_to_platform_access_denied.png
- 56_broker_to_server_connectivity.png
- 58_auditor_rbac_verification.png
- 59_bridge_service_account.png
- 60_lynis_after.png
- 61_ports_and_accounts_after.png
- 62_final_ssh_authentication_verification.png
- 63_final_fail2ban_verification.png
- 64_nmap_after_interface_scan.png
- rbac_matrix.md

