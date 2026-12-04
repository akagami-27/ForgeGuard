// Placeholder-only template. Copy to forgeguard_secrets.h locally.
// Never commit the local file or a firmware binary built from real credentials.
#pragma once

#define FORGEGUARD_WIFI_SSID "REPLACE_WITH_WIFI_SSID"
#define FORGEGUARD_WIFI_PASSWORD "REPLACE_WITH_WIFI_PASSWORD"

// Must resolve from the device network and match the broker certificate SAN.
#define FORGEGUARD_BROKER_HOST "broker.example.invalid"
#define FORGEGUARD_BROKER_PORT 8883

// Use an approved NTP hostname reachable from the device network.
#define FORGEGUARD_NTP_HOST "ntp.example.invalid"

static const char FORGEGUARD_ROOT_CA[] = R"FGPEM(
-----BEGIN CERTIFICATE-----
REPLACE_WITH_FORGEGUARD_ROOT_CA_CERTIFICATE
-----END CERTIFICATE-----
)FGPEM";

static const char FORGEGUARD_CLIENT_CERTIFICATE[] = R"FGPEM(
-----BEGIN CERTIFICATE-----
REPLACE_WITH_MACHINE_A_CLIENT_CERTIFICATE
-----END CERTIFICATE-----
)FGPEM";

static const char FORGEGUARD_CLIENT_PRIVATE_KEY[] = R"FGPEM(
-----BEGIN PRIVATE KEY-----
REPLACE_WITH_MACHINE_A_CLIENT_PRIVATE_KEY
-----END PRIVATE KEY-----
)FGPEM";
