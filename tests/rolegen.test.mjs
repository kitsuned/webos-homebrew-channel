/* Run with `npm test`. Needs Node.js 24+, which imports TypeScript as is. */

import assert from 'node:assert/strict';
import fs, {
  chmodSync,
  cpSync,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  renameSync,
  rmSync,
  statSync,
  symlinkSync,
  unlinkSync,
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

/** Lays the stub out the way appinstalld does after installing it. */
function install(t) {
  const root = mkdtempSync(join(tmpdir(), 'rolegen-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  const appsDir = join(root, 'apps');
  const palmDir = join(appsDir, 'usr/palm');
  const lunaDir = join(root, 'luna');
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
    writeFileSync(path, `[Luna Service]\nName=${name}\nExec=/usr/bin/run-js-service -s ${join(palmDir, 'services', name)}\nType=dynamic\n`);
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

  const dirs = { appsDir, lunaDir, launcher: join(import.meta.dirname, '../services/run-js-service') };
  return { dirs, paths, root, rolegen: new Rolegen(dirs) };
}

await test('grants the groups requested by the app and by each service name', (t) => {
  const { paths, rolegen } = install(t);
  const files = rolegen.generate(id);

  assert.deepEqual(JSON.parse(files[paths.app]), {
    [`${id}-*`]: ['public', 'application.query', 'network.query'],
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
  // The manifest already lists all three files, so it is left alone.
  assert.equal(Object.keys(files).length, 4);
});

await test('applies once, preserving file modes, and skips reload when nothing changed', async (t) => {
  const { paths, rolegen } = install(t);
  chmodSync(paths.app, 0o640);
  let reloads = 0;
  const reload = async () => {
    reloads += 1;
  };
  assert.equal((await rolegen.apply(id, reload)).length, 4);
  assert.equal(statSync(paths.app).mode & 0o777, 0o640);
  assert.deepEqual(rolegen.generate(id), {});
  assert.deepEqual(await rolegen.apply(id, reload), []);
  assert.equal(reloads, 1);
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

function assertRestored(paths, originals, lunaDir) {
  assert.deepEqual(snapshot(paths), originals);
  ['client-permissions.d', 'services.d', 'manifests.d'].forEach((directory) => {
    assert.ok(
      readdirSync(join(lunaDir, directory)).every((name) => name[0] !== '.'),
      'temporary files must be removed',
    );
  });
}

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
  assert.equal(files[paths.worker], undefined);
  assert.equal(files[paths.readerService], undefined);
  assert.equal(
    files[paths.workerService],
    readFileSync(paths.workerService, 'utf8').replace('Exec=/usr/bin/run-js-service ', `Exec=${dirs.launcher} -r `),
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

await test('a failed replacement restores earlier files and their modes', async (t) => {
  const { dirs, paths, rolegen } = install(t);
  chmodSync(paths.app, 0o640);
  const originals = snapshot(paths);
  let failed = false;
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (source, target) => {
    if (target === paths.reader && !failed) {
      failed = true;
      throw Object.assign(new Error('simulated replacement failure'), { code: 'EIO' });
    }
    return rename(source, target);
  });
  await assert.rejects(rolegen.apply(id), /simulated replacement failure/);
  assertRestored(paths, originals, dirs.lunaDir);
});

await test('a failed staging write changes no installed files', async (t) => {
  const { dirs, paths, rolegen } = install(t);
  const originals = snapshot(paths);
  const write = fs.writeSync;
  let writes = 0;
  t.mock.method(fs, 'writeSync', (...args) => {
    writes += 1;
    if (writes === 2) throw Object.assign(new Error('simulated full filesystem'), { code: 'ENOSPC' });
    return write(...args);
  });
  await assert.rejects(rolegen.apply(id), /simulated full filesystem/);
  assertRestored(paths, originals, dirs.lunaDir);
});

await test('rollback removes a client file created by this apply', async (t) => {
  const { dirs, paths, rolegen } = install(t);
  unlinkSync(paths.app);
  const { app, ...existing } = paths;
  const originals = snapshot(existing);
  let failed = false;
  const rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (source, target) => {
    if (target === paths.reader && !failed) {
      failed = true;
      throw new Error('simulated replacement failure');
    }
    return rename(source, target);
  });
  await assert.rejects(rolegen.apply(id), /simulated replacement failure/);
  assert.equal(existsSync(app), false);
  assertRestored(existing, originals, dirs.lunaDir);
});

await test('a failed rescan restores files and rescans the original configuration', async (t) => {
  const { dirs, paths, rolegen } = install(t);
  const originals = snapshot(paths);
  let reloads = 0;
  await assert.rejects(
    rolegen.apply(id, async () => {
      reloads += 1;
      if (reloads === 1) {
        assert.notDeepEqual(snapshot(paths), originals);
        throw new Error('simulated rescan failure');
      }
      assertRestored(paths, originals, dirs.lunaDir);
    }),
    /simulated rescan failure/,
  );
  assert.equal(reloads, 2);
  assertRestored(paths, originals, dirs.lunaDir);
});

await test('refuses symlink output files without changing their targets', async (t) => {
  const { dirs, paths, root, rolegen } = install(t);
  const victim = join(root, 'victim.json');
  renameSync(paths.app, victim);
  symlinkSync(victim, paths.app);
  const original = readFileSync(victim);
  await assert.rejects(rolegen.apply(id), /expected a regular file/);
  assert.deepEqual(readFileSync(victim), original);
  assert.ok(fs.lstatSync(paths.app).isSymbolicLink());
  assert.ok(readdirSync(join(dirs.lunaDir, 'client-permissions.d')).every((name) => name[0] !== '.'));
});

await test('completes short writes before replacing installed files', async (t) => {
  const { paths, rolegen } = install(t);
  const expected = rolegen.generate(id);
  const write = fs.writeSync;
  t.mock.method(fs, 'writeSync', (fd, buffer, offset, length, position) => write(fd, buffer, offset, Math.min(length, 3), position));
  await rolegen.apply(id);
  Object.entries(expected).forEach(([path, contents]) => {
    assert.equal(readFileSync(path, 'utf8'), contents);
  });
  assert.ok(readFileSync(paths.workerService, 'utf8').includes(' -r '));
});
