# Native rolegen probe

This ARM fixture packages a native app and a native service. Both register
their exact IDs with LS2, call the native service's `/status` once, and log
their UID and the API response. The service also exposes `/status` with those
results. The app has no GUI and can be run with the stock native jailer.

Build using Clang, Rust's bundled LLD (or `LD_LLD`), and an extracted ARM TV
firmware containing libc, GLib and libluna-service2:

```sh
sh tests/fixtures/rolegen/native/build.sh /path/to/squashfs-root /tmp/rolegen-native
ares-install -d roxy /tmp/rolegen-native/ipk/com.kitsuned.rolegennative_1.0.0_arm.ipk
```

`start.S` provides the ARM glibc entry point, so SDK headers and CRT objects
are unnecessary. The explicit ABI declarations in `probe.c` are only for
this small device fixture.

For the ACG test, replace the test package's generated
`/var/luna-service2-dev/api-permissions.d/com.kitsuned.rolegennative.service.api.json`
with `api-permissions.json` from this directory. This restricts `/status` to
`com.kitsuned.rolegennative.query`; `ares.webos.cli` lets the host inspect
the result independently. This file configures the test provider, not a
new rolegen input format.

Run the app with its stock native jailer, redirecting stdout to a test log.
Call the service's `/status` through `luna-send` for normal dynamic activation.
Compare `bus/queryServicePermissions`, the app log and `/status`:

1. Clear `requiredACG` in both installed component metadata files. Apply
   the built rolegen CLI and run `ls-control scan-services`.
2. Both probes must report `Denied method call` in `probeReply`.
3. Restore `requiredACG` from these manifests, reapply rolegen and rescan.
   Re-register both test processes. Their calls must now succeed while
   the service keeps its stock jailer and non-root UID.
4. Set the installed service entry to `privileged: true`, reapply rolegen
   and restart only that test process. Check direct activation and UID 0.
5. Stop only the probe processes and remove the test package.

Roxy 10.3.1 passed the denied/allowed ACG comparison for both native
components, with UID 5685 while jailed. The application registered as
`com.kitsuned.rolegennative`, without a PID suffix. With `privileged: true`,
normal LS2 activation used the direct executable and returned UID 0.
Reapplying rolegen preserved all four generated files byte for byte.

An initial settingsservice probe found `settings.read` in the active
client profile but settingsservice still denied the call. The controlled
provider above avoids conflating that unresolved response with LS2's ACG
enforcement.

During installation and removal, SSH disconnected and the TV's uptime
reset; the cause was not isolated. Interrupted installation left three
empty role files, which were restored from the TV's stock templates for
the test. Final cleanup verified that the package, its manifest, roles
and probe processes were gone.
