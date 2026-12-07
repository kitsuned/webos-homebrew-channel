/*
 * rolegen: grants an installed package the ACG groups it asks for and runs
 * services requesting privileged execution through HBC's unjailed launcher.
 */

/* Array.prototype.includes() only available from around Node.js v6. */
// eslint-disable-next-line import/extensions -- The tests import this file with Node.js, which needs the extension.
import 'core-js/es/array/includes.js';
// eslint-disable-next-line import/extensions -- Standalone rolegen also runs on Node.js 0.10.
import 'core-js/es/promise/index.js';
// eslint-disable-next-line import/extensions -- Node.js imports the TypeScript source in tests.
import './buffer-shim.js';

import fs from 'fs';
import { randomBytes } from 'crypto';
import { basename, dirname, join } from 'path';

export type Options = {
  /** Where appinstalld unpacks packages. */
  appsDir?: string;
  /** LS2 configuration directory of developer packages. */
  lunaDir?: string;
  /** HBC's launcher, which disables the jailer before invoking Node.js. */
  launcher?: string;
};

type PackageInfo = {
  id: string;
  app: string;
  services?: string[];
};

type AppInfo = {
  id: string;
  requiredACG?: unknown;
};

type ServiceInfo = {
  id: string;
  services: {
    name: string;
    requiredACG?: unknown;
    privileged?: unknown;
  }[];
};

type Manifest = {
  id: string;
  clientPermissionFiles?: string[];
  serviceFiles?: string[];
};

/** Luna client name (may end with a wildcard) -> groups. */
type ClientPermissions = Record<string, string[]>;

type OriginalFile = {
  contents: Buffer;
  mode: number;
};

type NameOwner = {
  name: string;
  component: string;
};

export default class Rolegen {
  private readonly palmDir: string;

  private readonly lunaDir: string;

  private readonly launcher: string;

  constructor({ appsDir = '/media/developer/apps', lunaDir = '/var/luna-service2-dev', launcher }: Options = {}) {
    this.palmDir = join(appsDir, 'usr/palm');
    this.lunaDir = lunaDir;
    this.launcher = launcher ?? join(__dirname, 'run-js-service');
  }

  /** Returns the changed LS2 files (absolute path -> contents). */
  generate(packageId: string): Record<string, string> {
    Rolegen.parseId(packageId, 'package ID');
    const packagePath = join(this.palmDir, 'packages', packageId, 'packageinfo.json');
    const pkg = Rolegen.readJson<PackageInfo>(packagePath);
    Rolegen.checkId(pkg.id, packageId, packagePath);
    const appId = Rolegen.parseId(pkg.app, `${packagePath}: app`);
    const serviceIds = Rolegen.parseStrings(pkg.services ?? [], `${packagePath}: services`);
    const manifestPath = join(this.lunaDir, 'manifests.d', `${packageId}.json`);
    const manifest = Rolegen.readJson<Manifest>(manifestPath);
    Rolegen.checkId(manifest.id, packageId, manifestPath);
    const owners: NameOwner[] = [{ name: `${appId}-*`, component: `application ${appId}` }];
    serviceIds.forEach((serviceId, index) => {
      Rolegen.parseId(serviceId, `${packagePath}: services`);
      if (serviceIds.indexOf(serviceId) !== index) {
        throw new Error(`${packagePath}: duplicate service ID ${serviceId}`);
      }
      Rolegen.claimName(owners, serviceId, serviceId);
    });

    const files: Record<string, string> = {};
    const clientFiles: string[] = [];
    this.generateApp(appId, files, clientFiles);
    serviceIds.forEach((serviceId) => {
      this.generateService(serviceId, manifest, owners, files, clientFiles);
    });

    const listed = Rolegen.parseStrings(manifest.clientPermissionFiles ?? [], `${manifestPath}: clientPermissionFiles`);
    manifest.clientPermissionFiles = listed.concat(clientFiles.filter((path) => !listed.includes(path)));
    Rolegen.addJson(files, manifestPath, manifest);
    return files;
  }

  /**
   * Atomically replaces each changed file, restoring all originals on failure.
   * When supplied, reload runs after writing and again after a failed reload's rollback.
   */
  async apply(packageId: string, reload?: () => Promise<unknown>): Promise<string[]> {
    const files = this.generate(packageId);
    const updates = Object.keys(files).map((path) => ({
      path,
      contents: files[path] as string,
      original: Rolegen.readOriginal(path),
    }));
    const staged: { path: string; temporary: string; original: OriginalFile | undefined }[] = [];
    let written = 0;
    let reloadStarted = false;
    try {
      // Prepare every replacement before changing any installed file.
      updates.forEach(({ path, contents, original }) => {
        const temporary = Rolegen.stage(path, contents, original?.mode ?? 0o644);
        staged.push({ path, temporary, original });
      });
      staged.forEach(({ path, temporary }) => {
        fs.renameSync(temporary, path);
        written += 1;
      });
      if (written > 0 && reload) {
        reloadStarted = true;
        await reload();
      }
    } catch (error) {
      staged
        .slice(0, written)
        .reverse()
        .forEach(({ path, original }) => {
          try {
            if (original) {
              const temporary = Rolegen.stage(path, original.contents, original.mode);
              try {
                fs.renameSync(temporary, path);
              } finally {
                Rolegen.removeTemporary(temporary);
              }
            } else {
              fs.unlinkSync(path);
            }
          } catch (rollbackError) {
            console.error(`Restoring ${path} failed:`, rollbackError);
          }
        });
      if (reloadStarted && reload) {
        try {
          await reload();
        } catch (reloadError) {
          console.error('Reloading restored LS2 configuration failed:', reloadError);
        }
      }
      throw error;
    } finally {
      staged.forEach(({ temporary }) => {
        Rolegen.removeTemporary(temporary);
      });
    }
    return updates.map(({ path }) => path);
  }

  private generateApp(appId: string, files: Record<string, string>, clientFiles: string[]) {
    const appinfoPath = join(this.palmDir, 'applications', appId, 'appinfo.json');
    const appinfo = Rolegen.readJson<AppInfo>(appinfoPath);
    Rolegen.checkId(appinfo.id, appId, appinfoPath);
    if (appinfo.requiredACG !== undefined) {
      const path = join(this.lunaDir, 'client-permissions.d', `${appId}.app.json`);
      const permissions = Rolegen.readClientPermissions(path);
      // An app is on the bus as `<id>-<pid>`.
      Rolegen.grant(permissions, `${appId}-*`, Rolegen.parseStrings(appinfo.requiredACG, `${appinfoPath}: requiredACG`));
      Rolegen.addJson(files, path, permissions);
      clientFiles.push(path);
    }
  }

  private generateService(
    serviceId: string,
    manifest: Manifest,
    owners: NameOwner[],
    files: Record<string, string>,
    clientFiles: string[],
  ) {
    const servicesPath = join(this.palmDir, 'services', serviceId, 'services.json');
    const info = Rolegen.readJson<ServiceInfo>(servicesPath);
    Rolegen.checkId(info.id, serviceId, servicesPath);
    if (!Array.isArray(info.services)) {
      throw new Error(`${servicesPath}: expected a services array`);
    }
    const path = join(this.lunaDir, 'client-permissions.d', `${serviceId}.service.json`);
    const permissions = Rolegen.readClientPermissions(path);
    const stock = permissions[`${serviceId}*`] ?? [];
    info.services.forEach((entry) => {
      const name = Rolegen.parseId(entry.name, `${servicesPath}: name`);
      if (name !== serviceId && name.indexOf(`${serviceId}.`) !== 0 && name.indexOf(`${serviceId}-`) !== 0) {
        throw new Error(`${servicesPath}: ${name} must be in the ${serviceId} namespace`);
      }
      Rolegen.claimName(owners, name, serviceId);
      if (entry.privileged !== undefined && typeof entry.privileged !== 'boolean') {
        throw new Error(`${servicesPath}: ${name}: privileged must be a boolean`);
      }
      if (entry.requiredACG !== undefined) {
        Rolegen.grant(permissions, name, stock, Rolegen.parseStrings(entry.requiredACG, `${servicesPath}: ${name}: requiredACG`));
      }
    });
    if (info.services.some((entry) => entry.requiredACG !== undefined)) {
      Rolegen.addJson(files, path, permissions);
      clientFiles.push(path);
    }
    if (info.services.some((entry) => entry.privileged === true)) {
      if (!info.services.every((entry) => entry.privileged === true)) {
        throw new Error(`${servicesPath}: all names sharing a process must agree on privileged`);
      }
      const servicePath = join(this.lunaDir, 'services.d', `${serviceId}.service`);
      if (!Rolegen.parseStrings(manifest.serviceFiles ?? [], 'manifest: serviceFiles').includes(servicePath)) {
        throw new Error(`${servicePath}: service file is not listed in the package manifest`);
      }
      this.generateLauncher(servicePath, files);
    }
  }

  private generateLauncher(path: string, files: Record<string, string>) {
    const launcherStat = fs.statSync(this.launcher);
    if (!launcherStat.isFile() || (launcherStat.mode & 0o111) === 0) {
      throw new Error(`${this.launcher}: expected an executable launcher`);
    }
    const contents = fs.readFileSync(path, 'utf8');
    const exec = /^Exec=([^\r\n]*)/m.exec(contents)?.[1];
    const stock = '/usr/bin/run-js-service';
    let args: string;
    if (exec?.indexOf(`${stock} `) === 0 || exec?.indexOf(`${stock}\t`) === 0) {
      args = exec.slice(stock.length);
    } else if (exec?.indexOf(`${this.launcher} `) === 0 || exec?.indexOf(`${this.launcher}\t`) === 0) {
      args = exec.slice(this.launcher.length);
    } else {
      throw new Error(`${path}: privileged is only supported for the stock JS launcher`);
    }
    // Stock -r selects root but leaves the jailer enabled. HBC's wrapper disables it.
    const command = `Exec=${this.launcher}${/(^|\s)-r(\s|$)/.test(args) ? '' : ' -r'}${args}`;
    const patched = contents.replace(/^Exec=[^\r\n]*/m, () => command);
    if (patched !== contents) {
      files[path] = patched;
    }
  }

  private static parseId(value: unknown, source: string): string {
    if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(value)) {
      throw new Error(`${source}: invalid ID`);
    }
    return value;
  }

  private static checkId(value: unknown, expected: string, source: string) {
    if (value !== expected) {
      throw new Error(`${source}: expected ID ${expected}`);
    }
  }

  private static parseStrings(value: unknown, source: string): string[] {
    if (!Array.isArray(value) || !value.every((item) => typeof item === 'string' && item !== '')) {
      throw new Error(`${source}: expected an array of non-empty strings`);
    }
    return value as string[];
  }

  private static claimName(owners: NameOwner[], name: string, component: string) {
    const matches = (pattern: string, other: string) =>
      pattern.slice(-1) === '*' ? other.indexOf(pattern.slice(0, -1)) === 0 : pattern === other;
    const collision = owners
      .filter((owner) => owner.component !== component)
      .some((owner) => matches(owner.name, name) || matches(name, owner.name));
    if (collision) {
      throw new Error(`Luna name ${name} for ${component} overlaps another package component`);
    }
    owners.push({ name, component });
  }

  private static readJson<T>(path: string): T {
    try {
      const value: unknown = JSON.parse(fs.readFileSync(path, 'utf8'));
      if (typeof value !== 'object' || value === null || Array.isArray(value)) {
        throw new Error('expected an object');
      }
      return value as T;
    } catch (error) {
      throw new Error(`${path}: ${(error as Error).message}`);
    }
  }

  private static readClientPermissions(path: string): ClientPermissions {
    try {
      // Read separately so only a missing file is treated as an empty policy.
      fs.lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return {};
      }
      throw error;
    }
    return Rolegen.readJson<ClientPermissions>(path);
  }

  private static grant(permissions: ClientPermissions, client: string, ...groups: string[][]) {
    const granted = Rolegen.parseStrings(permissions[client] ?? [], `client permissions: ${client}`);
    groups.forEach((list) => {
      list.forEach((group) => {
        if (!granted.includes(group)) {
          granted.push(group);
        }
      });
    });
    permissions[client] = granted;
  }

  private static addJson(files: Record<string, string>, path: string, value: unknown) {
    let current: string | undefined;
    try {
      current = fs.readFileSync(path, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        throw error;
      }
    }
    if (current === undefined || JSON.stringify(JSON.parse(current)) !== JSON.stringify(value)) {
      files[path] = `${JSON.stringify(value)}\n`;
    }
  }

  private static readOriginal(path: string): OriginalFile | undefined {
    let stat: fs.Stats;
    try {
      stat = fs.lstatSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
        return undefined;
      }
      throw error;
    }
    if (!stat.isFile()) {
      throw new Error(`${path}: expected a regular file`);
    }
    return { contents: fs.readFileSync(path), mode: stat.mode & 0o777 };
  }

  private static stage(path: string, contents: string | Buffer, mode: number): string {
    const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(8).toString('hex')}`);
    // wx prevents following an existing symlink or truncating an existing file.
    const fd = fs.openSync(temporary, 'wx', mode);
    try {
      try {
        // Node.js 0.10 writeFileSync accepts paths, not file descriptors.
        const buffer = typeof contents === 'string' ? Buffer.from(contents, 'utf8') : contents;
        let offset = 0;
        while (offset < buffer.length) {
          const bytes = fs.writeSync(fd, buffer, offset, buffer.length - offset, null);
          if (bytes === 0) {
            throw new Error(`${temporary}: write made no progress`);
          }
          offset += bytes;
        }
        fs.fchmodSync(fd, mode);
      } finally {
        fs.closeSync(fd);
      }
    } catch (error) {
      Rolegen.removeTemporary(temporary);
      throw error;
    }
    return temporary;
  }

  private static removeTemporary(path: string) {
    try {
      fs.unlinkSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') {
        console.error(`Removing temporary file ${path} failed:`, error);
      }
    }
  }
}
