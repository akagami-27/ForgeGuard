# Machine A telemetry bridge authorization plan

This is an operator runbook, not an applied configuration. It does not call
Mobius, alter the running service, or run database migrations.

## Verified Mobius behavior

- `X-M2M-Origin` equal to configured `superUser` bypasses every ACP check
  (`third_party/mobius/mobius/security.js`). The bridge must use its own AE-ID
  read from `FORGEGUARD_MOBIUS_ORIGIN_FILE`, never the superuser origin.
- Container (CNT, type 3) and ContentInstance (CIN, type 4) inherit ACP from
  ancestors when their own `acpi` is empty.
- Mobius assigns a resource's `cr` from the request origin. The vendored source
  now provides top-level `creatorBypassPolicy`: its compatibility default
  preserves upstream behavior, while `restricted` sends ordinary resource
  operations through their applicable ACP and disables creator fallback for
  dangling ACP rows and legacy rules without `acr`. ACP resources continue to
  use `pvs`; superuser behavior is unchanged. The deployment config does not
  yet enable restricted mode. Focused mocked authorization tests pass, but
  disposable HTTP/database acceptance remains required before enabling it.
- The bridge currently writes to a configured oneM2M URL and reads the origin
  from a protected file. It does not use MySQL credentials or migrations.

## Planned identities and policy

1. An operator uses the local Mobius administration path to register a
   dedicated AE. Use Mobius's `X-M2M-Origin: C` registration flow so Mobius
   returns a generated AE-ID; do not register the bridge with `superUser` as
   its AE-ID. Record the returned AE-ID in the protected
   `mobius_bridge_origin` file and set it to the bridge container's expected
   owner/group/mode. The value is a bearer identity and must not be logged.
2. Create one ACP for the Machine A telemetry container. Use an exact bridge
   AE-ID in `pv`, with `acop: 3` (CREATE `1` + RETRIEVE `2`). Do not use `all`,
   `*`, or a broad origin list. Use a separate operator AE-ID in `pvs` to
   manage that ACP; do not grant ACP maintenance to the bridge.
3. Attach the ACP to only the Machine A telemetry CNT when the operator creates
   it, or update that CNT as its creator/superuser. Child CINs inherit this
   policy. `acop: 3` matches bridge behavior: POST to create and GET to verify
   an idempotent retry. Once `creatorBypassPolicy=restricted` has passed the
   disposable integration tests, the bridge creator cannot use UPDATE/DELETE
   unless those bits are explicitly added.
4. Keep the bridge origin out of `conf.json`, `.env`, images, shell history,
   Compose YAML, logs, and Git. Mount it as a read-only file-backed secret.

The ACP body shape to review in an operator change is:

```json
{
  "m2m:acp": {
    "rn": "forgeguard-machine-a-telemetry-acp",
    "pv": {
      "acr": [
        { "acor": ["<BRIDGE_AE_ID>"], "acop": 3 }
      ]
    },
    "pvs": {
      "acr": [
        { "acor": ["<ACP_OPERATOR_AE_ID>"], "acop": 14 }
      ]
    }
  }
}
```

`acop: 14` gives the named operator RETRIEVE, UPDATE, and DELETE rights over
the ACP itself; the bridge receives none. The live origin strings and resource
IDs must be filled only by the operator after registration. Review Mobius's
ACP validator warnings and the resulting stored ACP before attaching it.

## Config and verification sequence

New Mobius configuration created by `init-config.js` explicitly sets
`acpObserveMode: off`, `acpAudit: on`, `acpDiscoveryFilter: on`, and
`acpiAttachPolicy: creator`. This is a template change only; it does not modify
existing sealed config or a running Mobius process.

Before starting the bridge on the deployment laptop:

1. Confirm Mobius runs with ACP observe mode off, first-ACP attachment set
   to creator. `defaultAccessPolicy` has a separate, counterintuitive Mobius
   behavior; do not treat it as an ACP enable switch. Ensure every ForgeGuard
   telemetry resource has the reviewed ACP attached and Mobius remains on the
   internal API network. Set `creatorBypassPolicy=restricted` only after the
   disposable test plan documented in
   `third_party/mobius/FORGEGUARD-CREATOR-AUTHORIZATION.md` passes against the
   exact Mobius build and ACP layout.
2. Provision the AE, ACP, and target container as an operator. No migration is
   needed for these resources.
3. Test with the bridge AE-ID: POST a valid CIN to the target CNT succeeds;
   GET of that CIN succeeds; POST to a different CNT and access to unrelated
   resources are denied. Test container UPDATE/DELETE denial. Separately
   confirm the creator-bypass behavior for bridge-created CINs and do not claim
   those actions are denied until the source-level policy is addressed.
4. Confirm the bridge can deliver through its mounted origin file and that
   logs do not contain the origin. Verify an unrelated AE and the Mobius
   superuser are not configured as the bridge runtime origin.

Do not provision against the currently running instance as part of this
preparation. The actual target CSE/AE/container names and operator identities
must be selected for the friend's installation.
