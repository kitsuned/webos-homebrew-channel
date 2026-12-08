# LS2 layouts from TV firmware

These are stock files, retained separately to avoid conflating the release
names `dreadlocks` and `dreadlocks2`:

| Fixture | Firmware | `/etc/starfish-release` |
| --- | --- | --- |
| dreadlocks | 05.70.45.01-HE_DTV_W16N_AFADABAA | 3.4.3-590811 (dreadlocks-digya) |
| dreadlocks2 | 06.10.65.01-HE_DTV_W17H_AFADATAA | 3.9.3-6270915 (dreadlocks2-dudhwa) |

`ls-hubd.conf` is from `/etc/luna-service2/`; the role templates are from
`/usr/share/rolegen/templates/`. Both releases scan service, role and client
permission directories directly, without package manifests. In both,
`JSService.json` is flat, whereas `NDK.pub` and `NDK.prv` have nested `role`
objects and top-level `permissions`. Neither ships `NativeService.json`.

The Dreadlocks config only scans system API permission directories;
Dreadlocks2 additionally scans the volatile API permission directories.
Consequently, a codename prefix or a single role template is insufficient
to describe all LS2 capabilities.

Rolegen updates client permissions and privileged launchers while leaving
the stock role files intact. Tests use these hub configurations to verify
the manifest-free path, both legacy native launchers, and preservation of
both role shapes. These are local generation tests, not runtime tests on a
physical webOS 3.x TV.
