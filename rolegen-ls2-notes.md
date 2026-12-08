# webOS LS2 permissions: how roles work, and what rolegen does

Reference notes for the rolegen work. Covers how LunaService2 (LS2) decides who may
talk to whom across webOS generations, how a sideloaded developer package fits in,
and which parts rolegen automates. Findings were taken from stock firmware dumps and
**verified live on a webOS 2 (beehive 2.1.0) emulator VM** — see
[Live verification](#live-verification) for the exact experiments.

> TL;DR for the impatient: on ACG systems (webOS 3.x+) rolegen already assigns
> fine-grained, per-method permissions to a dev package's app and services. On
> pre-ACG systems (webOS 1/2) permissions are name-level role files; rolegen there
> fixes the privileged launcher and opens the **whole private bus** (`outbound: ["*"]`)
> to a service declaring `privileged: true`. A web-app frontend can never be elevated directly — the sane pattern is a
> companion **service** that the web app calls.

---

## Developer contract

Declare permissions in the installed component's existing metadata. For example,
in a service's `services.json`:

```json
{
  "id": "com.example.backend",
  "services": [{
    "name": "com.example.backend",
    "privileged": true,
    "requiredACG": ["settings.read"]
  }]
}
```

On ACG systems, `requiredACG` grants the listed groups plus `public`;
`privileged` controls root execution without jailer separately. On webOS 1/2,
ACG groups have no effect and `privileged: true` also opens private outbound.
Explicit false restores the stock launcher and private outbound (JS: empty;
native: preserved). An absent privileged field leaves legacy outbound untouched.
All names sharing one process must agree when enabling privileged execution.
No allowedNames or inbound wildcard is added. Existing aliases need valid stock
registration permissions; rolegen does not create legacy aliases.

Preview with `rolegen <package-id>`, apply with `rolegen --write <package-id>`,
then run `ls-control scan-services`. Restart only the affected service so its
connection and launcher reflect the new policy. HBC runs generation and rescans
automatically during root package installation. These declarations describe
requested privileges; installation authorization belongs to the installer.

Validation for this change: 53 local tests, targeted ESLint, and webpack service
build pass. The name-based permission lookup was additionally checked live on
the webOS 2 VM; webOS 1 and 3.x layout coverage uses firmware and local fixtures.
Device results recorded below or in native fixture notes come from earlier
investigation, not a fresh deployment of this revision.

---

## 1. The problem rolegen solves

LG only grants developer-mode apps the `public` catch-all. Anything behind a system
service's private methods / ACG groups is out of reach. HBC historically worked
around this with `elevate-service`, which bluntly grants a service `public + private
+ all` and disables the jailer. Downsides: it is coarse (all-or-nothing), its
`/elevateService` and `/exec` endpoints are public (callable by anyone on the TV),
and it ignores the frontend app's own declared permissions.

rolegen replaces that with a declarative, least-privilege flow run after install:
read the package's `requiredACG` / `privileged` declarations and generate exactly the
LS2 files those ask for.

---

## 2. The LS2 security model, by generation

There are three distinct layouts. rolegen detects which one it is on (via the hub
config) rather than guessing from a release codename.

### 2a. ACG era — webOS 3.x+ with package manifests (the main target)
- Hub: `/etc/luna-service2/ls-hubd.conf`, scans **manifests** in `manifests.d`.
- A package's manifest lists its role / client-permission / api-permission files.
- **`client-permissions.d/<name>.json`**: maps a bus name (or wildcard) → the **ACG
  groups** it is granted, e.g. `{"com.foo-*": ["public", "com.foo.service.group"]}`.
- **`api-permissions.d/<name>.api.json`**: maps a group → the **`service/method` URIs**
  that group may call, e.g. `{"public": ["com.foo.service/getStatus"]}`.
- So **method-level** granularity lives in ACG groups, split across these two files.
- appinstalld, for a packaged service, locks its API behind a group named
  `<service>.group` and grants that group to the app. **The app must keep
  `<service>.group` or its own frontend loses access to its own backend.**

### 2b. ACG era — directory-scanning hubs (no manifests)
- Some releases (e.g. dreadlocks `3.4.x`, dreadlocks2 `3.9.x`) run `ls-hubd` but scan
  `roles.d` / `client-permissions.d` / `services.d` directories directly, without a
  package manifest. Distinguished by `PermissionsDirectories=` + `VolatileDirectories=`
  in `ls-hubd.conf` and the **absence** of `Manifests(Volatile)Directories=`.
- Both flat roles and legacy `{ role, permissions }` role shapes coexist here; a
  single template or codename prefix cannot describe them. rolegen leaves role files
  untouched and only writes client-permissions + the privileged launcher.

### 2c. Pre-ACG — webOS 1 and 2 (split public/private hub)
- **No ACG, no manifests, no `client-permissions.d`.** Two separate hubs:
  `/etc/luna-service2/ls-public.conf` and `ls-private.conf`, each scanning its own
  `roles/{pub,prv}` under `/usr/share/ls2` and volatile `/var/palm/ls2{,-dev}`.
- Permissions live entirely in **role files** (`roles/{pub,prv}/<id>.json`).
- Method-level permission does **not exist** here — this coarseness is exactly why
  ACG was introduced later.

---

## 3. Role files (the pre-ACG / roles.d model)

```json
{
  "role": {
    "exeName": "js",
    "type": "regular",            // or "privileged"
    "allowedNames": ["com.foo", ""]
  },
  "permissions": [
    { "service": "com.foo", "inbound": ["*"], "outbound": ["com.webos.settingsservice"] }
  ]
}
```

- **`exeName`** — which executable identity this role applies to (see §4).
- **`allowedNames`** — which bus **names** that executable may register.
- **`permissions[].service`** — one of your registered names.
- **`inbound`** — list of remote **client names** allowed to call into that name of yours.
- **`outbound`** — list of remote **service names** that name of yours may call.

**`inbound`/`outbound` are bus *names* (with `*`/prefix wildcards), never
`service/method` URIs.** Granularity is "which name may talk to which name", not
per-method. Examples seen in stock roles: `"*"`, `"com.webos.media"`,
`"com.webos.rm.client.*"`.

`type: "privileged"` only lets a client register names others can't (and act as a
proxy); **it does not by itself grant any outbound** — outbound comes solely from the
matching `permissions[]` entry.

---

## 4. How the hub picks a role: by jailer identity, not /proc exe

The hub keys roles by the **executable identity reported for the connection**, which
for jailed services is set by the jailer — **not** the real `/proc/<pid>/exe`.

| How the JS service runs | Identity the hub uses | Role applied |
|---|---|---|
| `jailer -t triton … /usr/bin/node …` (normal dev service) | `js` | **Triton** (`exeName: "js"`) |
| `/usr/bin/node …` directly (jailer disabled) | `/usr/bin/node` | **`com.palm.nodejs.json`** |

`ls-monitor -l` shows `/usr/bin/node` as the EXE in **both** cases, which is
misleading — the role actually applied is determined by the jailer identity. Native
services use the **NDK** template; web apps run inside WebAppMgr (§6).

Relevant stock roles/templates (pre-ACG):
- **Triton.pub**: `{service:<id>, inbound:["*"], outbound:["*"]}`
- **Triton.prv**: `{service:<id>, inbound:["*"], outbound:[]}`  ← empty outbound
- **NDK.prv**: `{service:<id>, outbound:["*"], inbound:[]}`
- **com.palm.nodejs.json**: `type:privileged, allowedNames:["*"], permissions:[]`  ← no outbound at all

---

## 5. The private-bus gate (the key finding)

A call is allowed only if the **caller's** role grants `outbound` to the destination
name (and the destination's `inbound` allows the caller). A caller-side denial logs
`LSHUB_NO_OUT_PERMS "… does not have sufficient outbound permissions to communicate
with …"`.

Consequences for a developer JS service (Triton role):
- **Public bus** (`Triton.pub`, `outbound:["*"]`) → can call public methods. ✅
- **Private bus** (`Triton.prv`, `outbound:[]`) → **cannot initiate any call**. ✖

So a jailed, unprivileged JS service de facto cannot reach private methods. Note:
- `AllowNullOutboundByDefault=true` in the hub config does **not** rescue this — it
  applies only when `outbound` is absent/null, not an explicit empty array `[]`.
- Disabling jailer changes the executable registration role to `nodejs`, but
  outbound permissions still come from the global entry for the registered name.
  An installed JS service retains its public outbound and its private restrictions.
  A fresh arbitrary name without permissions cannot call out on either bus.

**What actually grants private-bus access = patching the role's `outbound`.** HBC's
`elevate-service` does this via `patchRoleFile` (adds `{service, inbound:["*"],
outbound:["*"]}`). The least-privilege version is to list specific destination names
instead of `"*"`.

---

## 6. Web-app frontends: why a proxy service is the only sane path

- All web apps run **inside** WebAppMgr / QtWebProcess. The JS `PalmServiceBridge`
  registers an **anonymous** name `com.palm.luna-<N>`. The hub cannot tell web apps
  apart by bus identity, and there is **no per-app role file** — `librolegen` only has
  Triton (JS) and NDK (native) generators, none for web apps.
- Whether a web app's bridge may use the **private** bus is decided by a per-app
  **TrustLevel** (`default` / `trusted` / `system`) passed into
  `WebAppMgrBundleLunaServiceBridge(ctx, TrustLevel)`.
- TrustLevel is assigned by **SAM**, validated against app signing
  (`com.webos.service.sm/verifyAppSigning`) and install path. SAM refuses to honor a
  faked one: "Ignored fake privileged app while scanning" and "Cannnot launch
  privileged app on development mode from developer apps path". A `/media/developer/apps`
  app is clamped to `default` → **public bus only**. Setting `trustLevel:"trusted"` in
  appinfo does nothing without a valid LG signature (which we don't have).

Because the frontend has no stable identity, no own role, and a launch-time trust we
can't fake, it **cannot be elevated directly**. The intended architecture (and what
HBC itself is):

```
web app (public bus)  →  your own service  →  service is elevated
                                               (rolegen: ACG groups, or role-outbound
                                                patch on 1/2; +root/unjail if needed)
                                            →  service makes the private / system calls
```

The service is the thing with a real, targetable bus name; keep its scope narrow
(specific `requiredACG` / specific `outbound` names) rather than one fat all-access
service on the public bus.

### verifyAppSigning
`com.webos.service.sm` (`/usr/sbin/securitymanager`). RSA + SHA256 verification
(`PEM_read_bio_PUBKEY` / `EVP_VerifyFinal` / `SM_APPSIGNING_Verify`) of an app's files
against LG's public key `/mnt/lg/res/lgres/secumgr/pubkey_appsigning.pem`; tied to
per-app DRM/NCG (`…/appdrm/ncglist.txt`, CA `sdp-ca.pem`). SAM's
`CallChainEventHandler::VerifyAppSigning` calls it to set privileged/trusted trust.
**Do not invoke it casually on a device** — securitymanager has a self-verify path
("verify failed … fullverify flag will be set and System will be shutdown") and reads
secure-store partitions.

---

## 7. What rolegen does today, and what's not covered

Inputs (per installed package):
- `packageinfo.json` → app id + service ids.
- app `appinfo.json` → `requiredACG`, `type` (web vs native/pdk).
- each service `services.json` → per-name `requiredACG`, `privileged` (bool).

Outputs, by detected layout:

| Layout | client-permissions.d (ACG) | role files | privileged launcher |
|---|---|---|---|
| ACG + manifest (webOS 3.x+) | ✅ generated, registered in manifest | — (left intact) | ✅ `-r` / unjailed node, native direct-exec |
| ACG dir-scan (dreadlocks/2) | ✅ generated | — | ✅ (pub+prv legacy service files) |
| pre-ACG split hub (webOS 1/2) | — (no ACG) | ✅ prv role `outbound` patched | ✅ |

Additional behavior:
- App gets `public` + its `requiredACG` + `<service>.group` for each of its services.
- For a service declaring `requiredACG`/`privileged`, rolegen removes the stale
  `<service>.root.json` "all" grant left by old elevate-service (and de-registers it
  from the manifest). A service declaring neither is left as elevate-service set it up.
- `privileged:false` reverts an elevated launcher (JS → stock `run-js-service`,
  native → back into the jailer).
- Generated writes use `O_NOFOLLOW`. Metadata validation finishes before writes
  begin; filesystem failures during apply can leave partial changes. Apply is not
  transactional.

### ⚠️ CORRECTION (2026-12-08): the premise below is contradicted by live tests

**The whole pre-ACG private-bus feature — both `legacyPrivateBus` and the
`requiredACG`→outbound patch — rests on a premise that live testing on the beehive
2.1.0 VM does not support. The claim "much of what became `public` on webOS 3 was
private-bus-only on webOS 1/2" is, as far as these probes show, false.**

Measured with `luna-send` on the `webos2` VM (default bus = **private**; `-P` =
**public**), caller `-a com.rgtest`. "Reached" = the method answered with a parameter
error naming our caller (so the method is registered and listening on that handle),
not a bus/permission denial:

| Method (webOS 3 group) | public bus (`-P`) on webOS 2 |
|---|---|
| `settingsservice/setSystemSettings` (public) | reached (`'Key' shouldn't be NULL`) |
| `audio/setMuted` (public) | reached (missing `muted`) |
| `notification/createToast` (public) | reached |
| `com.palm.db/find`, `db/put` (public) | reached (`caller='com.rgtest'`) |
| `connectionmanager/getStatus` (public) | **full success** |
| `systemservice/time/getSystemTime` (public) | **full success** |
| `applicationManager/launch` (public) | reached (`Missing required key`) |
| `activitymanager/create`, `list`, `cancel` (**non-public** `activities.manage`) | reached — **identical on public and private bus** |
| `activitymanager/getManagerState`, `appmgr/running` | `Unknown method … for category "/"` on **both** buses → method renamed across versions, not a bus wall |

The probed app-facing methods are registered on the public
handle; the public/private split is not a permission boundary for them. Even a
non-`public` ACG group (`activities.manage`) maps to methods already reachable on the
public bus. ACG (webOS 3+) **added** per-method gating on top of an already-public
surface — it did not open up anything that had been private.

Consequence for the chain in §6: a webOS-3-authored package on webOS 2 works with the
**stock** `Triton.pub` (`outbound:["*"]`) — web app (public) → its JS service →
target called on the **public** handle. No private role patch is needed for these tested calls. The only targets genuinely unreachable from the public bus are the
private-handle-only services (no pub role at all): `certificatemanager`,
`configurator`, `logctld`, `telephonydataservice`, `uploadd`, `wsf`, `pmlogd`,
`rdxd`, `drmclient`, `networkinput`, the media pipelines, `ums-status` — internal
plumbing a homebrew app rarely calls.

The final design ties private outbound exclusively to explicit `privileged`.
ACG groups are not translated into private-bus grants. Public availability of the
probed methods is not proof that every method of those providers is public.

### Current pre-ACG contract

- `privileged: true` selects the unjailed launcher and sets private outbound to
  `["*"]` for existing permission entries for the service's own declared names.
- `privileged: false` restores the stock launcher and private outbound (`[]` for
  JS; native services retain their stock outbound).
- An absent `privileged` leaves private outbound unchanged. `requiredACG` does
  not grant or revoke legacy bus permissions. There is no `legacyPrivateBus` field.
- Public roles, inbound policies and allowedNames are preserved.

### Follow-up verification (2026-12-08)

The earlier claim that unjailed node loses all outbound because its executable
role has `permissions: []` was incorrect. On webOS 2, direct node using the stock
test identity `mojodbclient-test` successfully called `getSystemTime` on both buses;
a name without a permission entry was denied. Legacy outbound permissions are
looked up globally by service name, separately from executable registration roles.
`webos-service` chooses public for ordinary third-party names; HBC explicitly
switches its sendingHandle to private when running as root (services/service.ts).
The earlier correction's public-bus probes establish only the listed methods,
not the entire API of every provider. Earlier sections describe investigation
history; this contract supersedes the former requiredACG-to-private mapping.

---

## 8. Live verification

Run on the beanjar webOS 2 VM (`webos2` = firmware `03.21.45.01`, beehive 2.1.0).
Target method: `luna://com.webos.settingsservice/getSystemSettings {"keys":["localeInfo"]}`
(its prv role has `inbound:["*"]`, so denials are caller-side).

| Experiment | Result |
|---|---|
| Hub layout | `ls-public.conf`+`ls-private.conf`, roles in `/usr/share/ls2/roles/{pub,prv}` + `/var/palm/ls2*`, no ACG dirs. ✅ matches dumps |
| Unjailed `/usr/bin/node`, name `com.rgtest.jssvc`, **private** bus | **Denied** (`LSHUB_NO_OUT_PERMS`) — test name had no permission entry |
| Unjailed node, **public** bus | **Denied** — same missing name-based permissions |
| Jailed `-t triton` (Triton role), **public** bus | **Success** — `Triton.pub outbound:["*"]` |
| Jailed `-t triton`, **private** bus | **Denied** `"Not permitted to send"` — `Triton.prv outbound:[]` |
| After rewriting the Triton prv role `outbound` → `["*"]` + `ls-control scan-services`, jailed **private** | **Success** — role-patch is the real gate |
| `ls-monitor -l` EXE for jailed vs unjailed node | both show `/usr/bin/node` (role chosen by jailer identity, not this) |

Reproduce: write scripts on the host, `base64 -w0`, pipe into
`docker compose exec -T beanjar beanjar shell webos2 -- sh -c 'echo <b64> | base64 -d > /tmp/x.sh; sh /tmp/x.sh'`.
Guest busybox `timeout` uses `timeout -t <secs>`. A node process holding a
`palmbus.Handle` never exits (wrap in `timeout -t` / `process.exit`). `jailer` needs an
absolute `/usr/bin/node` and bind-mounts the `-p` dir (umount leftovers under
`/var/palm/jail/<id>` before `rm`).

---

## 9. References
- Firmware dumps: `~/starfish-fw` (webOS 1 `05.05.90.01` afro; webOS 2 `03.21.45.01`
  beehive; dreadlocks `05.70.45.01`; dreadlocks2 `06.10.65.01`; modern `43.00.74.01`).
- Emulator: `~/projects/webos/beanjar` (docker compose; VM `webos2`).
- Related code: `services/rolegen.ts`, `services/rolegen-cli.ts`,
  `services/elevate-service.ts`, tests `tests/rolegen.test.mjs`, fixtures
  `tests/fixtures/rolegen/`.
- Vendor docs: webOS TV ACG guide
  <https://webostv.developer.lge.com/develop/guides/acg-guide>; webOS OSE security guide
  <https://www.webosose.org/docs/guides/development/configuration-files/security-guide/>.
