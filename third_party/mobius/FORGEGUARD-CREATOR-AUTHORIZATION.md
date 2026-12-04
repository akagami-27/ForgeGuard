# ForgeGuard Mobius creator authorization policy

ForgeGuard carries a local authorization patch on top of Mobius 3.0.1. Upstream
Mobius treats a resource creator as authorized before evaluating the resource's
ACP. That allows the creator to update or delete its own resources even when
the applicable ACP grants only CREATE and RETRIEVE.

## Setting

The top-level Mobius configuration key is `creatorBypassPolicy`:

- `compatibility` (default): preserves Mobius's existing creator bypass.
- `restricted`: disables the creator short-circuit for ordinary resources.
  Where an own or inherited ACP applies, it must grant the requested operation.
  A dangling ACP row and a privilege rule without `acr` do not grant creator
  access in this mode. With no applicable ACP, the separate default-policy
  path remains in use, but restricted creators do not receive its unrestricted
  creator grant: they receive only its basic CREATE/RETRIEVE/DISCOVERY default
  operations. UPDATE/DELETE require an ACP grant.

The setting affects ordinary resources including containers and
ContentInstances. Access Control Policy resources continue to use `pvs` for
self-management, and the superuser check remains unchanged. UPDATE and DELETE
therefore require their respective ACP operation bits (`4` and `8`) when
restricted mode applies. CREATE and RETRIEVE can be granted with bits `1` and
`2`.

Example for an operator to apply through Mobius's normal configuration tool:

```json
{
  "creatorBypassPolicy": "restricted"
}
```

This is a global Mobius authorization policy, not a bridge identity setting.
Do not place bridge credentials in Mobius configuration. The existing portable
deployment is intentionally not switched to restricted mode by this patch; an
operator should enable it only after validating local ACPs and planning rollback.

## Fail-closed behavior

An absent setting uses compatibility mode. A present value other than the
supported `compatibility` value is treated as restricted at runtime; the
configuration schema also accepts only `compatibility` and `restricted`.
This avoids turning malformed policy into an authorization bypass. The
central request check, discovery ACP filter and ACP simulator share the same
creator-bypass helper. The ACP evaluator also applies the policy to missing
rows and legacy creator-fallback rules, keeping those paths consistent.

## Test and rollout

Run from `third_party/mobius`:

```sh
node --test test/creator-bypass-policy.test.js
```

The database-free tests cover configuration loading, the central authorization
callback with mocked ACP reads, operation bits, inherited ACP lookup, dangling
ACP rows, ACP self-privileges, discovery filtering, compatibility behavior and
leading-slash identity matching. They do not replace an isolated integration
test through HTTP resource handlers.

Before enabling the mode in an installation, verify each target resource's
effective own/inherited ACP grants exactly the intended operations. Test
ContentInstance CREATE, RETRIEVE, UPDATE and DELETE with separate disposable
origins and an isolated database. In particular, verify the expected failure
for missing or dangling ACP references.

Rollback by setting `creatorBypassPolicy` back to `compatibility` with the
Mobius configuration tool and restarting Mobius during an approved maintenance
window. This restores the original creator-bypass behavior; it does not change
ACP contents or resource data. Do not edit the deployment configuration until
that rollout has been approved.
