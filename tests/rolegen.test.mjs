/* Run with `npm test`. Needs Node.js 24+, which imports TypeScript as is. */

import assert from 'node:assert/strict';
import fs, {
  chmodSync,
  cpSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';

// eslint-disable-next-line import/extensions -- Node.js needs the extension.
import Rolegen from '../services/rolegen.ts';

const id = 'com.kitsuned.rolegenstub';
const reader = `${id}.reader`;
const worker = `${id}.worker`;
const stub = join(import.meta.dirname, 'fixtures/rolegen');
/** The app's requiredACG, then the group appinstalld gives it for each of its services. */
const appGroups = ['public', 'application.query', 'network.query', `${reader}.group`, `${worker}.group`];

/** Lays the stub out the way appinstalld does after installing it. */
function install(t) {
  const root = mkdtempSync(join(tmpdir(), 'rolegen-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const appsDir = join(root, 'apps');
  const palmDir = join(appsDir, 'usr/palm');
  const lunaDir = join(root, 'luna');
  // Like the stock script since webOS 4, this one accepts -r.
  const stockLauncher = join(root, 'run-js-service');
  writeFileSync(stockLauncher, '#!/bin/sh\ncase "$1" in\n\t\t-r)  user=root;;\nesac\n');
  const paths = {
    manifest: join(lunaDir, 'manifests.d', `${id}.json`),
    app: join(lunaDir, 'client-permissions.d', `${id}.app.json`),
    reader: join(lunaDir, 'client-permissions.d', `${reader}.service.json`),
    worker: join(lunaDir, 'client-permissions.d', `${worker}.service.json`),
    readerService: join(lunaDir, 'services.d', `${reader}.service`),
    workerService: join(lunaDir, 'services.d', `${worker}.service`),
  };

  mkdirSync(join(palmDir, 'packages', id), { recursive: true });
  writeFileSync(join(palmDir, 'packages', id, 'packageinfo.json'), JSON.stringify({ id, app: id, services: [reader, worker] }));
  cpSync(join(stub, 'app'), join(palmDir, 'applications', id), { recursive: true });
  cpSync(join(stub, 'reader'), join(palmDir, 'services', reader), { recursive: true });
  cpSync(join(stub, 'worker'), join(palmDir, 'services', worker), { recursive: true });

  mkdirSync(join(lunaDir, 'client-permissions.d'), { recursive: true });
  mkdirSync(join(lunaDir, 'manifests.d'));
  mkdirSync(join(lunaDir, 'services.d'));
  [reader, worker].forEach((name) => {
    const path = join(lunaDir, 'services.d', `${name}.service`);
    writeFileSync(path, `[Luna Service]\nName=${name}\nExec=${stockLauncher} -s ${join(palmDir, 'services', name)}\nType=dynamic\n`);
  });
  writeFileSync(paths.app, JSON.stringify({ [`${id}-*`]: ['public'] }));
  writeFileSync(paths.reader, JSON.stringify({ [`${reader}*`]: ['public'] }));
  writeFileSync(paths.worker, JSON.stringify({ [`${worker}*`]: ['public'] }));
  writeFileSync(
    paths.manifest,
    JSON.stringify({
      id,
      version: '1.0.0',
      clientPermissionFiles: [paths.app, paths.reader, paths.worker],
      serviceFiles: [paths.readerService, paths.workerService],
    }),
  );

  const dirs = { appsDir, lunaDir, stockLauncher, launcher: join(import.meta.dirname, '../services/run-js-service') };
  return { dirs, paths, root, rolegen: new Rolegen(dirs) };
}

function changeService(dirs, serviceId, change) {
  const path = join(dirs.appsDir, 'usr/palm/services', serviceId, 'services.json');
  const info = JSON.parse(readFileSync(path, 'utf8'));
  change(info);
  writeFileSync(path, JSON.stringify(info));
}

function snapshot(paths) {
  return Object.fromEntries(
    Object.values(paths).map((path) => [path, { contents: readFileSync(path), mode: statSync(path).mode & 0o777 }]),
  );
}

await test('grants the groups requested by the app and by each service name', (t) => {
  const { paths, rolegen } = install(t);
  const files = rolegen.generate(id);

  assert.deepEqual(JSON.parse(files[paths.app]), {
    [`${id}-*`]: ['public', 'application.query', 'network.query', `${reader}.group`, `${worker}.group`],
  });
  assert.deepEqual(JSON.parse(files[paths.reader]), {
    [`${reader}*`]: ['public'],
    [reader]: ['public', 'database.operation'],
    [`${reader}.alias`]: ['public', 'notification.operation', 'application.query'],
  });
  assert.deepEqual(JSON.parse(files[paths.worker]), {
    [`${worker}*`]: ['public'],
    [worker]: ['public', 'audio.query', 'activity.operation'],
  });
  assert.equal(Object.keys(files).length, 5);
});

await test('regenerates permissions from the current declarations', (t) => {
  const { dirs, paths, rolegen } = install(t);
  rolegen.apply(id);
  changeService(dirs, reader, (info) => {
    info.services = [{ name: reader }];
  });
  rolegen.apply(id);
  assert.deepEqual(JSON.parse(readFileSync(paths.reader, 'utf8')), { [`${reader}*`]: ['public'] });
});

await test('overwrites malformed client permissions and produces the same files on reapply', (t) => {
  const { paths, rolegen } = install(t);
  chmodSync(paths.app, 0o640);
  writeFileSync(paths.app, 'broken JSON');
  const written = rolegen.apply(id);
  assert.ok(written.includes(paths.app));
  assert.deepEqual(JSON.parse(readFileSync(paths.app, 'utf8'))[`${id}-*`], appGroups);
  assert.equal(statSync(paths.app).mode & 0o777, 0o640);
  const first = snapshot(paths);
  assert.deepEqual(rolegen.apply(id), written);
  assert.deepEqual(snapshot(paths), first);
});

await test('registers new client permission files in the manifest', (t) => {
  const { paths, rolegen } = install(t);
  const manifest = JSON.parse(readFileSync(paths.manifest, 'utf8'));
  writeFileSync(paths.manifest, JSON.stringify({ ...manifest, clientPermissionFiles: [paths.reader, paths.worker] }));

  const files = rolegen.generate(id);
  assert.deepEqual(JSON.parse(files[paths.manifest]).clientPermissionFiles, [paths.reader, paths.worker, paths.app]);
});

await test('rejects malformed requiredACG', (t) => {
  const { dirs, rolegen } = install(t);
  writeFileSync(join(dirs.appsDir, 'usr/palm/applications', id, 'appinfo.json'), JSON.stringify({ id, requiredACG: 'all' }));
  assert.throws(() => rolegen.generate(id), /requiredACG: expected an array/);
});

for (const name of ['com.other.victim', '*', `${reader}*`, `${reader}extra`, '../victim']) {
  await test(`rejects a service name outside its component: ${name}`, (t) => {
    const { dirs, rolegen } = install(t);
    changeService(dirs, reader, (info) => {
      info.services[0].name = name;
    });
    assert.throws(() => rolegen.generate(id), /invalid ID|namespace/);
  });
}

await test('rejects package IDs and component paths with traversal', (t) => {
  const { dirs, rolegen } = install(t);
  assert.throws(() => rolegen.generate('../victim'), /invalid ID/);
  const path = join(dirs.appsDir, 'usr/palm/packages', id, 'packageinfo.json');
  const pkg = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...pkg, services: ['../victim'] }));
  assert.throws(() => rolegen.generate(id), /invalid ID/);
  writeFileSync(path, JSON.stringify({ ...pkg, app: '../victim' }));
  assert.throws(() => rolegen.generate(id), /invalid ID/);
});

await test('rejects an alias owned by another installed component', (t) => {
  const { dirs, rolegen } = install(t);
  const path = join(dirs.appsDir, 'usr/palm/packages', id, 'packageinfo.json');
  const pkg = JSON.parse(readFileSync(path, 'utf8'));
  writeFileSync(path, JSON.stringify({ ...pkg, services: [reader, `${reader}.alias`] }));
  assert.throws(() => rolegen.generate(id), /overlaps another package component/);
});

await test('uses packageinfo ownership for components with a different namespace', (t) => {
  const { dirs, paths, rolegen } = install(t);
  const serviceId = 'org.other.reader';
  const palm = join(dirs.appsDir, 'usr/palm');
  renameSync(join(palm, 'services', reader), join(palm, 'services', serviceId));
  const pkgPath = join(palm, 'packages', id, 'packageinfo.json');
  const pkg = JSON.parse(readFileSync(pkgPath, 'utf8'));
  writeFileSync(pkgPath, JSON.stringify({ ...pkg, services: [serviceId, worker] }));
  changeService(dirs, serviceId, (info) => {
    info.id = serviceId;
    info.services = [{ name: serviceId, requiredACG: ['database.operation'] }];
  });
  const clientPath = join(dirs.lunaDir, 'client-permissions.d', `${serviceId}.service.json`);
  writeFileSync(clientPath, JSON.stringify({ [`${serviceId}*`]: ['public'] }));
  const files = rolegen.generate(id);
  assert.deepEqual(JSON.parse(files[clientPath])[serviceId], ['public', 'database.operation']);
  assert.ok(JSON.parse(files[paths.manifest]).clientPermissionFiles.includes(clientPath));
});

await test('privileged changes the launcher even without requiredACG', (t) => {
  const { dirs, paths, rolegen } = install(t);
  changeService(dirs, worker, (info) => {
    delete info.services[0].requiredACG;
  });
  const files = rolegen.generate(id);
  assert.deepEqual(JSON.parse(files[paths.worker]), { [`${worker}*`]: ['public'] });
  assert.equal(files[paths.readerService], undefined);
  assert.equal(
    files[paths.workerService],
    readFileSync(paths.workerService, 'utf8').replace(`Exec=${dirs.stockLauncher} `, `Exec=${dirs.launcher} -r `),
  );
});

await test('does not duplicate the existing root flag', (t) => {
  const { paths, rolegen } = install(t);
  writeFileSync(paths.workerService, readFileSync(paths.workerService, 'utf8').replace(' -s ', ' -r -s '));
  const output = rolegen.generate(id)[paths.workerService];
  assert.equal(output.match(/ -r\b/g).length, 1);
});

await test('rejects conflicting privilege modes within a process', (t) => {
  const { dirs, rolegen } = install(t);
  changeService(dirs, worker, (info) => {
    info.services.push({ name: `${worker}.alias`, privileged: false });
  });
  assert.throws(() => rolegen.generate(id), /must agree on privileged/);
});

await test('leaves the stock launcher for privileged false', (t) => {
  const { dirs, paths, rolegen } = install(t);
  changeService(dirs, worker, (info) => {
    info.services[0].privileged = false;
  });
  assert.equal(rolegen.generate(id)[paths.workerService], undefined);
});

await test('rejects a privileged service file outside the package manifest', (t) => {
  const { paths, rolegen } = install(t);
  const manifest = JSON.parse(readFileSync(paths.manifest, 'utf8'));
  writeFileSync(paths.manifest, JSON.stringify({ ...manifest, serviceFiles: [] }));
  assert.throws(() => rolegen.generate(id), /not listed in the package manifest/);
});

function nativeService(dirs, paths) {
  const dir = join(dirs.appsDir, 'usr/palm/services', worker);
  const executable = join(dir, 'receiverd');
  writeFileSync(executable, '#!/bin/sh\n');
  chmodSync(executable, 0o755);
  changeService(dirs, worker, (info) => {
    info.engine = 'native';
    info.executable = 'receiverd';
  });
  writeFileSync(
    paths.workerService,
    `[D-BUS Service]\nName=${worker}\nExec=/usr/bin/jailer -t native_devmode -i ${id} -p ${dir} ${executable}\nType=dynamic\n`,
  );
  return executable;
}

for (const type of ['native', 'pdk']) {
  await test(`grants ${type} apps their exact bus identity`, (t) => {
    const { dirs, paths, rolegen } = install(t);
    const path = join(dirs.appsDir, 'usr/palm/applications', id, 'appinfo.json');
    const info = JSON.parse(readFileSync(path, 'utf8'));
    writeFileSync(path, JSON.stringify({ ...info, type, main: 'kodi' }));
    const files = rolegen.generate(id);
    assert.deepEqual(JSON.parse(files[paths.app]), { [id]: appGroups });
  });
}

await test('unjails native services and keeps their per-name ACG grants', (t) => {
  const { dirs, paths, rolegen } = install(t);
  const executable = nativeService(dirs, paths);
  const files = rolegen.generate(id);
  assert.equal(files[paths.workerService], `[D-BUS Service]\nName=${worker}\nExec=${executable}\nType=dynamic\n`);
  assert.deepEqual(JSON.parse(files[paths.worker])[worker], ['public', 'audio.query', 'activity.operation']);
  rolegen.apply(id);
  assert.deepEqual(rolegen.generate(id), files);
});

await test('native privilege does not require the JS launcher', (t) => {
  const { dirs, paths, root } = install(t);
  nativeService(dirs, paths);
  const rolegen = new Rolegen({ ...dirs, launcher: join(root, 'missing-js-launcher') });
  assert.ok(rolegen.generate(id)[paths.workerService]);
});

await test('leaves unprivileged native activation jailed', (t) => {
  const { dirs, paths, rolegen } = install(t);
  nativeService(dirs, paths);
  changeService(dirs, worker, (info) => {
    info.services[0].privileged = false;
  });
  const files = rolegen.generate(id);
  assert.equal(files[paths.workerService], undefined);
  assert.deepEqual(JSON.parse(files[paths.worker])[worker], ['public', 'audio.query', 'activity.operation']);
});

for (const executable of [undefined, '', '/usr/bin/victim', '../victim', '.']) {
  await test(`rejects invalid native executable: ${executable}`, (t) => {
    const { dirs, paths, rolegen } = install(t);
    nativeService(dirs, paths);
    changeService(dirs, worker, (info) => {
      info.executable = executable;
    });
    const write = t.mock.method(fs, 'writeFileSync');
    assert.throws(() => rolegen.apply(id), /native executable/);
    assert.equal(write.mock.callCount(), 0);
  });
}

await test('rejects a native activation command for a different executable', (t) => {
  const { dirs, paths, rolegen } = install(t);
  nativeService(dirs, paths);
  writeFileSync(paths.workerService, readFileSync(paths.workerService, 'utf8').replace(/receiverd/g, 'other'));
  assert.throws(() => rolegen.generate(id), /declared native executable/);
});

/** Install the directory-scanning LS2 layout from a real TV release. */
function directoryLayout(t, release) {
  const installed = install(t);
  const { root, dirs } = installed;
  const layout = join(stub, 'layouts', release);
  const legacyLunaDir = join(root, 'ls2');
  const hubConfigPath = join(layout, 'ls-hubd.conf');
  rmSync(join(dirs.lunaDir, 'manifests.d'), { recursive: true });
  // Stock run-js-service only learned -r in webOS 4 and exits on unknown options.
  writeFileSync(dirs.stockLauncher, '#!/bin/sh\ncase "$1" in\n\t\t-n)  ;;\nesac\n');
  const options = { ...dirs, legacyLunaDir, hubConfigPath };
  return { ...installed, layout, dirs: options, rolegen: new Rolegen(options) };
}

for (const release of ['dreadlocks', 'dreadlocks2']) {
  await test(`${release}: scans client permissions without a package manifest`, (t) => {
    const { dirs, paths, layout, rolegen } = directoryLayout(t, release);
    const rolePath = join(dirs.lunaDir, 'roles.d', `${worker}.service.json`);
    mkdirSync(join(dirs.lunaDir, 'roles.d'));
    writeFileSync(rolePath, readFileSync(join(layout, 'JSService.json'), 'utf8').replace(/XXXIDXXX/g, worker));
    const role = readFileSync(rolePath);
    const files = rolegen.generate(id);
    assert.deepEqual(JSON.parse(files[paths.app])[`${id}-*`], appGroups);
    assert.deepEqual(JSON.parse(files[paths.worker])[worker], ['public', 'audio.query', 'activity.operation']);
    assert.ok(files[paths.workerService].includes(`Exec=${dirs.launcher} -s `));
    assert.equal(files[paths.manifest], undefined);
    rolegen.apply(id);
    assert.equal(fs.existsSync(join(dirs.lunaDir, 'manifests.d')), false);
    assert.deepEqual(readFileSync(rolePath), role);
    assert.equal(JSON.parse(role).role, undefined);
  });

  await test(`${release}: unjails both legacy native services and preserves nested roles`, (t) => {
    const { dirs, paths, layout, rolegen } = directoryLayout(t, release);
    const executable = nativeService(dirs, paths);
    const appPath = join(dirs.appsDir, 'usr/palm/applications', id, 'appinfo.json');
    const app = JSON.parse(readFileSync(appPath, 'utf8'));
    writeFileSync(appPath, JSON.stringify({ ...app, type: 'native', main: 'kodi' }));
    const legacy = ['pub', 'prv'].map((bus) => {
      const service = join(dirs.legacyLunaDir, 'services', bus, `${worker}.service`);
      const role = join(dirs.legacyLunaDir, 'roles', bus, `${worker}.json`);
      mkdirSync(join(dirs.legacyLunaDir, 'services', bus), { recursive: true });
      mkdirSync(join(dirs.legacyLunaDir, 'roles', bus), { recursive: true });
      cpSync(paths.workerService, service);
      writeFileSync(
        role,
        readFileSync(join(layout, `NDK.${bus}`), 'utf8')
          .replace(/XXXIDXXX/g, worker)
          .replace(/XXXEXEPATHXXX/g, executable),
      );
      return { service, role, original: readFileSync(role) };
    });
    rmSync(paths.workerService);
    const files = rolegen.generate(id);
    assert.deepEqual(JSON.parse(files[paths.app])[id], appGroups);
    assert.equal(files[paths.workerService], undefined);
    legacy.forEach(({ service }) => assert.ok(files[service].includes(`Exec=${executable}\n`)));
    rolegen.apply(id);
    legacy.forEach(({ role, original }) => {
      assert.deepEqual(readFileSync(role), original);
      assert.ok(Array.isArray(JSON.parse(original).role.allowedNames));
      assert.equal(JSON.parse(original).role.exeName, executable);
    });
    assert.deepEqual(rolegen.generate(id), files);
  });
}

await test('a modern hub still requires the installed package manifest', (t) => {
  const { dirs, paths, root } = install(t);
  const hubConfigPath = join(root, 'ls-hubd.conf');
  writeFileSync(hubConfigPath, '[Security]\nManifestsVolatileDirectories=/var/luna-service2-dev/manifests.d\n');
  rmSync(paths.manifest);
  assert.throws(() => new Rolegen({ ...dirs, hubConfigPath }).generate(id), /package manifest is required/);
});

await test('rejects an unknown hub layout instead of skipping the manifest', (t) => {
  const { dirs, paths, root } = install(t);
  const hubConfigPath = join(root, 'ls-hubd.conf');
  writeFileSync(hubConfigPath, '[Security]\n');
  rmSync(paths.manifest);
  assert.throws(() => new Rolegen({ ...dirs, hubConfigPath }).generate(id), /unrecognized LS2 directory configuration/);
});

await test('a missing privileged service in a directory layout prevents every write', (t) => {
  const { dirs, paths, rolegen } = directoryLayout(t, 'dreadlocks');
  rmSync(paths.workerService);
  const write = t.mock.method(fs, 'writeFileSync');
  assert.throws(() => rolegen.apply(id), /no installed LS2 service file/);
  assert.equal(write.mock.callCount(), 0);
  assert.equal(fs.existsSync(join(dirs.lunaDir, 'manifests.d')), false);
});

await test('rejects an unsupported native launcher', (t) => {
  const { paths, rolegen } = install(t);
  writeFileSync(paths.workerService, '[Luna Service]\nExec=/usr/bin/jailer /usr/bin/native-service\n');
  assert.throws(() => rolegen.generate(id), /only supported for the stock JS launcher/);
});

await test('rejects a non-executable HBC launcher', (t) => {
  const { dirs, root } = install(t);
  const launcher = join(root, 'launcher');
  writeFileSync(launcher, '#!/bin/sh\n');
  chmodSync(launcher, 0o644);
  assert.throws(() => new Rolegen({ ...dirs, launcher }).generate(id), /expected an executable launcher/);
});

await test('invalid metadata in the last service prevents every write', (t) => {
  const { dirs, paths, rolegen } = install(t);
  changeService(dirs, worker, (info) => {
    info.services[0].requiredACG = false;
  });
  const originals = snapshot(paths);
  const write = t.mock.method(fs, 'writeFileSync');
  assert.throws(() => rolegen.apply(id), /requiredACG/);
  assert.equal(write.mock.callCount(), 0);
  assert.deepEqual(snapshot(paths), originals);
});

await test('refuses symlink output files without changing their targets', (t) => {
  const { dirs, paths, root, rolegen } = install(t);
  const victim = join(root, 'victim.json');
  renameSync(paths.app, victim);
  symlinkSync(victim, paths.app);
  const original = readFileSync(victim);
  assert.throws(() => rolegen.apply(id), { code: 'ELOOP' });
  assert.deepEqual(readFileSync(victim), original);
  assert.ok(fs.lstatSync(paths.app).isSymbolicLink());
  assert.ok(readdirSync(join(dirs.lunaDir, 'client-permissions.d')).every((name) => name[0] !== '.'));
});

await test('privileged false puts an elevated JS service back on the stock launcher', (t) => {
  const { dirs, paths, rolegen } = install(t);
  const original = readFileSync(paths.workerService, 'utf8');
  rolegen.apply(id);
  assert.ok(readFileSync(paths.workerService, 'utf8').includes(`Exec=${dirs.launcher} -r -s `));
  changeService(dirs, worker, (info) => {
    info.services[0].privileged = false;
  });
  rolegen.apply(id);
  assert.equal(readFileSync(paths.workerService, 'utf8'), original);
  assert.equal(rolegen.generate(id)[paths.workerService], undefined);
});

await test('privileged false puts a directly launched native service back in the jailer', (t) => {
  const { dirs, paths, rolegen } = install(t);
  nativeService(dirs, paths);
  const original = readFileSync(paths.workerService, 'utf8');
  rolegen.apply(id);
  assert.notEqual(readFileSync(paths.workerService, 'utf8'), original);
  changeService(dirs, worker, (info) => {
    info.services[0].privileged = false;
  });
  rolegen.apply(id);
  assert.equal(readFileSync(paths.workerService, 'utf8'), original);
});

/** What HBC's elevate-service leaves behind for a service. */
function elevate(dirs, paths, serviceId) {
  const root = join(dirs.lunaDir, 'client-permissions.d', `${serviceId}.root.json`);
  writeFileSync(root, JSON.stringify({ [`${serviceId}*`]: ['all'] }));
  const servicePath = join(dirs.lunaDir, 'services.d', `${serviceId}.service`);
  writeFileSync(servicePath, readFileSync(servicePath, 'utf8').replace(`Exec=${dirs.stockLauncher} `, `Exec=${dirs.launcher} `));
  if (fs.existsSync(paths.manifest)) {
    const manifest = JSON.parse(readFileSync(paths.manifest, 'utf8'));
    manifest.clientPermissionFiles.push(root);
    writeFileSync(paths.manifest, JSON.stringify(manifest));
  }
  return root;
}

await test('declared permissions replace the "all" grant of elevate-service', (t) => {
  const { dirs, paths, rolegen } = install(t);
  const root = elevate(dirs, paths, reader);
  const written = rolegen.apply(id);
  assert.ok(written.includes(root));
  assert.equal(fs.existsSync(root), false);
  assert.equal(JSON.parse(readFileSync(paths.manifest, 'utf8')).clientPermissionFiles.includes(root), false);
  // The reader does not ask for privileged execution either.
  assert.ok(readFileSync(paths.readerService, 'utf8').includes(`Exec=${dirs.stockLauncher} -s `));
  assert.equal(rolegen.apply(id).includes(root), false);
});

await test('removes the elevate-service grant on hubs that scan directories', (t) => {
  const { dirs, paths, rolegen } = directoryLayout(t, 'dreadlocks');
  const root = elevate(dirs, paths, worker);
  rolegen.apply(id);
  assert.equal(fs.existsSync(root), false);
});

await test('leaves a service without rolegen declarations as elevate-service set it up', (t) => {
  const { dirs, paths, rolegen } = install(t);
  changeService(dirs, reader, (info) => {
    info.services = [{ name: reader }];
  });
  const root = elevate(dirs, paths, reader);
  const service = readFileSync(paths.readerService, 'utf8');
  const files = rolegen.generate(id);
  assert.equal(files[root], undefined);
  assert.equal(files[paths.readerService], undefined);
  assert.ok(JSON.parse(files[paths.manifest]).clientPermissionFiles.includes(root));
  rolegen.apply(id);
  assert.equal(readFileSync(paths.readerService, 'utf8'), service);
  assert.deepEqual(JSON.parse(readFileSync(root, 'utf8')), { [`${reader}*`]: ['all'] });
});

/** webOS 1 and 2: separate public and private hubs, no ACG and no /var/luna-service2-dev. */
function splitHubLayout(t) {
  const installed = install(t);
  const { root, dirs, paths } = installed;
  const legacyLunaDir = join(root, 'ls2');
  const etc = join(root, 'etc');
  mkdirSync(etc);
  writeFileSync(join(etc, 'ls-public.conf'), '[Security]\nVolatileDirectories=/var/palm/ls2/roles/pub;/var/palm/ls2-dev/roles/pub\n');
  writeFileSync(join(etc, 'ls-private.conf'), '[Security]\nVolatileDirectories=/var/palm/ls2/roles/prv;/var/palm/ls2-dev/roles/prv\n');
  writeFileSync(dirs.stockLauncher, '#!/bin/sh\ncase "$1" in\n\t\t-n)  ;;\nesac\n');
  const services = ['pub', 'prv'].map((bus) => {
    mkdirSync(join(legacyLunaDir, 'services', bus), { recursive: true });
    const service = join(legacyLunaDir, 'services', bus, `${worker}.service`);
    cpSync(paths.workerService, service);
    return service;
  });
  // What appinstalld generates from the stock Triton.pub and Triton.prv templates.
  const roles = {};
  [reader, worker].forEach((name) => {
    roles[name] = {};
    [
      ['pub', ['*']],
      ['prv', []],
    ].forEach(([bus, outbound]) => {
      mkdirSync(join(legacyLunaDir, 'roles', bus), { recursive: true });
      roles[name][bus] = join(legacyLunaDir, 'roles', bus, `${name}.json`);
      writeFileSync(
        roles[name][bus],
        JSON.stringify({
          role: { exeName: 'js', type: 'regular', allowedNames: [name] },
          permissions: [{ service: name, inbound: ['*'], outbound }],
        }),
      );
    });
  });
  rmSync(dirs.lunaDir, { recursive: true });
  const options = { ...dirs, legacyLunaDir, hubConfigPath: join(etc, 'ls-hubd.conf') };
  return { ...installed, etc, services, roles, dirs: options, rolegen: new Rolegen(options) };
}

const outbound = (contents, name) => JSON.parse(contents).permissions.filter((entry) => entry.service === name)[0].outbound;

await test('split hubs: switches privileged launchers and opens the private bus for privileged execution', (t) => {
  const { dirs, services, roles, rolegen } = splitHubLayout(t);
  const publicRoles = [roles[reader].pub, roles[worker].pub].map((path) => readFileSync(path, 'utf8'));
  const files = rolegen.generate(id);
  const expected = services.concat(roles[worker].prv).sort();
  assert.deepEqual(Object.keys(files).sort(), expected);
  services.forEach((service) => assert.ok(files[service].includes(`Exec=${dirs.launcher} -s `)));
  [worker].forEach((name) => {
    const role = JSON.parse(files[roles[name].prv]);
    assert.deepEqual(role.role, { exeName: 'js', type: 'regular', allowedNames: [name] });
    assert.deepEqual(role.permissions, [{ service: name, inbound: ['*'], outbound: ['*'] }]);
  });
  assert.deepEqual(rolegen.apply(id).sort(), expected);
  assert.equal(fs.existsSync(dirs.lunaDir), false);
  assert.deepEqual(
    [roles[reader].pub, roles[worker].pub].map((path) => readFileSync(path, 'utf8')),
    publicRoles,
  );
  // Reapplying leaves the roles alone and only rewrites the privileged launchers.
  assert.deepEqual(Object.keys(rolegen.generate(id)).sort(), services.slice().sort());
});

await test('split hubs: requiredACG does not open private outbound', (t) => {
  const { dirs, rolegen } = splitHubLayout(t);
  [reader, worker].forEach((name) =>
    changeService(dirs, name, (info) => {
      info.services.forEach((entry) => {
        Object.assign(entry, { privileged: false, requiredACG: ['database.operation'] });
      });
    }),
  );
  assert.deepEqual(rolegen.apply(id), []);
});

await test('split hubs: privileged opens the private bus without any ACG group', (t) => {
  const { dirs, roles, rolegen } = splitHubLayout(t);
  changeService(dirs, worker, (info) => {
    info.services = [{ name: worker, privileged: true }];
  });
  assert.deepEqual(outbound(rolegen.generate(id)[roles[worker].prv], worker), ['*']);
});

await test('split hubs: a withdrawn request closes the private bus again', (t) => {
  const { dirs, roles, rolegen } = splitHubLayout(t);
  changeService(dirs, worker, (info) => {
    info.services = [{ name: worker, privileged: true }];
  });
  rolegen.apply(id);
  assert.deepEqual(outbound(readFileSync(roles[worker].prv, 'utf8'), worker), ['*']);
  changeService(dirs, worker, (info) => {
    info.services = [{ name: worker, privileged: false }];
  });
  rolegen.apply(id);
  assert.deepEqual(outbound(readFileSync(roles[worker].prv, 'utf8'), worker), []);
});

await test('split hubs: leaves the role of a service without declarations alone', (t) => {
  const { dirs, roles, rolegen } = splitHubLayout(t);
  rolegen.apply(id);
  changeService(dirs, reader, (info) => {
    info.services = [{ name: reader }];
  });
  assert.equal(rolegen.generate(id)[roles[reader].prv], undefined);
});

await test('split hubs: a native service keeps the outbound names of its stock role', (t) => {
  const { dirs, roles, rolegen } = splitHubLayout(t);
  const role = JSON.parse(readFileSync(roles[reader].prv, 'utf8'));
  role.permissions[0].outbound = ['*'];
  writeFileSync(roles[reader].prv, JSON.stringify(role));
  changeService(dirs, reader, (info) => {
    Object.assign(info, { engine: 'native', executable: 'probe', services: [{ name: reader, privileged: false }] });
  });
  assert.equal(rolegen.generate(id)[roles[reader].prv], undefined);
});

await test('split hubs: a missing private role prevents every write', (t) => {
  const { roles, services, rolegen } = splitHubLayout(t);
  const before = services.map((path) => readFileSync(path, 'utf8'));
  rmSync(roles[worker].prv);
  assert.throws(() => rolegen.apply(id), /no installed private bus role/);
  assert.deepEqual(
    services.map((path) => readFileSync(path, 'utf8')),
    before,
  );
});

await test('rejects a system without any known hub configuration', (t) => {
  const { etc, rolegen } = splitHubLayout(t);
  rmSync(join(etc, 'ls-private.conf'));
  assert.throws(() => rolegen.generate(id), { code: 'ENOENT' });
});
