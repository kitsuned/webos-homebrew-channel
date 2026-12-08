/*
 * rolegen: grants an installed package the ACG groups it asks for and runs
 * services requesting privileged execution without the stock jailer. Before
 * ACG (webOS 1 and 2), privileged execution also grants private outbound.
 */

/* Array.prototype.includes() only available from around Node.js v6. */
// eslint-disable-next-line import/extensions -- The tests import this file with Node.js, which needs the extension.
import 'core-js/es/array/includes.js';
import fs from 'fs';
import { O_CREAT, O_NOFOLLOW, O_TRUNC, O_WRONLY } from 'constants';
import { dirname, join, resolve, sep } from 'path';

export type Options = {
  /** Where appinstalld unpacks packages. */
  appsDir?: string;
  /** LS2 configuration directory of developer packages. */
  lunaDir?: string;
  /** Legacy public/private LS2 configuration directory. */
  legacyLunaDir?: string;
  /** Hub configuration determines whether package manifests are required. */
  hubConfigPath?: string;
  /** HBC's launcher, which disables the jailer before invoking Node.js. */
  launcher?: string;
  /** The stock JS service launcher that appinstalld writes into service files. */
  stockLauncher?: string;
};

type PackageInfo = {
  id: string;
  app: string;
  services?: string[];
};

type AppInfo = {
  id: string;
  type?: string;
  requiredACG?: unknown;
};

type ServiceInfo = {
  id: string;
  engine?: string;
  executable?: unknown;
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

type NameOwner = {
  name: string;
  component: string;
};

/** Generated LS2 files: absolute path -> contents, or null for a file to remove. */
export type Files = Record<string, string | null>;

type Package = {
  id: string;
  /** Absent where the hub scans its directories without package manifests. */
  manifest?: Manifest;
  /** False on the split public/private hubs of webOS 1 and 2, which predate ACG. */
  acg: boolean;
  files: Files;
  clientFiles: string[];
  /** Client permission files that must no longer apply to the package. */
  revoked: string[];
};

export default class Rolegen {
  private readonly palmDir: string;

  private readonly lunaDir: string;

  private readonly launcher: string;

  private readonly legacyLunaDir: string;

  private readonly hubConfigPath: string;

  private readonly stockLauncher: string;

  constructor({
    appsDir = '/media/developer/apps',
    lunaDir = '/var/luna-service2-dev',
    legacyLunaDir,
    hubConfigPath = '/etc/luna-service2/ls-hubd.conf',
    launcher,
    stockLauncher = '/usr/bin/run-js-service',
  }: Options = {}) {
    this.palmDir = join(appsDir, 'usr/palm');
    this.lunaDir = lunaDir;
    this.launcher = launcher ?? join(__dirname, 'run-js-service');
    this.legacyLunaDir = legacyLunaDir ?? (lunaDir === '/var/luna-service2' ? '/var/palm/ls2' : '/var/palm/ls2-dev');
    this.hubConfigPath = hubConfigPath;
    this.stockLauncher = stockLauncher;
  }

  /** Returns the generated LS2 files. */
  generate(packageId: string): Files {
    Rolegen.parseId(packageId, 'package ID');
    const packagePath = join(this.palmDir, 'packages', packageId, 'packageinfo.json');
    const info = Rolegen.readJson<PackageInfo>(packagePath);
    Rolegen.checkId(info.id, packageId, packagePath);
    const appId = Rolegen.parseId(info.app, `${packagePath}: app`);
    const serviceIds = Rolegen.parseStrings(info.services ?? [], `${packagePath}: services`);
    const manifestPath = join(this.lunaDir, 'manifests.d', `${packageId}.json`);
    const pkg: Package = { id: packageId, ...this.readLayout(manifestPath), files: {}, clientFiles: [], revoked: [] };
    const { manifest, files } = pkg;
    if (manifest) Rolegen.checkId(manifest.id, packageId, manifestPath);
    serviceIds.forEach((serviceId, index) => {
      Rolegen.parseId(serviceId, `${packagePath}: services`);
      if (serviceIds.indexOf(serviceId) !== index) {
        throw new Error(`${packagePath}: duplicate service ID ${serviceId}`);
      }
    });
    const appName = this.generateApp(appId, serviceIds, pkg);
    const owners: NameOwner[] = [{ name: appName, component: `application ${appId}` }];
    serviceIds.forEach((serviceId) => {
      Rolegen.claimName(owners, serviceId, serviceId);
    });

    serviceIds.forEach((serviceId) => {
      this.generateService(serviceId, pkg, owners);
    });

    pkg.revoked.forEach((path) => {
      // Directory-scanning hubs load the file whether or not a manifest lists it.
      if (Rolegen.exists(path)) files[path] = null;
    });
    if (manifest) {
      const listed = Rolegen.parseStrings(manifest.clientPermissionFiles ?? [], `${manifestPath}: clientPermissionFiles`).filter(
        (path) => !pkg.revoked.includes(path),
      );
      manifest.clientPermissionFiles = listed.concat(pkg.clientFiles.filter((path) => !listed.includes(path)));
      files[manifestPath] = `${JSON.stringify(manifest)}\n`;
    }
    return files;
  }

  private readLayout(manifestPath: string): { manifest?: Manifest; acg: boolean } {
    if (Rolegen.exists(manifestPath)) {
      return { manifest: Rolegen.readJson<Manifest>(manifestPath), acg: true };
    }
    let config: string;
    try {
      config = fs.readFileSync(this.hubConfigPath, 'utf8');
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      // webOS 1 and 2 run separate public and private hubs. They have roles
      // but no ACG: a service gets the launcher and its private bus role.
      const dir = dirname(this.hubConfigPath);
      if (!Rolegen.exists(join(dir, 'ls-public.conf')) || !Rolegen.exists(join(dir, 'ls-private.conf'))) throw error;
      return { acg: false };
    }
    if (/^\s*Manifests(?:Volatile)?Directories\s*=/m.test(config)) {
      throw new Error(`${manifestPath}: package manifest is required by ${this.hubConfigPath}`);
    }
    // Dreadlocks and Dreadlocks2 scan roles, services and client permissions
    // directly. Do not classify both as one format based on a release prefix:
    // flat roles and legacy { role, permissions } coexist on these systems.
    if (!/^\s*PermissionsDirectories\s*=/m.test(config) || !/^\s*VolatileDirectories\s*=/m.test(config)) {
      throw new Error(`${this.hubConfigPath}: unrecognized LS2 directory configuration`);
    }
    return { acg: true };
  }

  apply(packageId: string): string[] {
    const staged = this.generate(packageId);
    const paths = Object.keys(staged);
    for (const path of paths) {
      const contents = staged[path];
      if (typeof contents === 'string') {
        // @ts-expect-error Node accepts numeric open flags, including O_NOFOLLOW.
        fs.writeFileSync(path, contents, { flag: O_WRONLY | O_CREAT | O_TRUNC | O_NOFOLLOW, mode: 0o644 });
      } else {
        fs.unlinkSync(path);
      }
    }
    return paths;
  }

  private generateApp(appId: string, serviceIds: string[], pkg: Package) {
    const appinfoPath = join(this.palmDir, 'applications', appId, 'appinfo.json');
    const appinfo = Rolegen.readJson<AppInfo>(appinfoPath);
    Rolegen.checkId(appinfo.id, appId, appinfoPath);
    const path = join(this.lunaDir, 'client-permissions.d', `${appId}.app.json`);
    const groups = Rolegen.groups(appinfo.requiredACG, appinfoPath);
    // appinstalld restricts each packaged service's API to "<service>.group"
    // and grants that group to the app, which would otherwise lose its backend.
    serviceIds.forEach((serviceId) => {
      if (!groups.includes(`${serviceId}.group`)) groups.push(`${serviceId}.group`);
    });
    // Stock NDK apps register their exact ID; web apps use an ID/PID name.
    const name = appinfo.type === 'native' || appinfo.type === 'pdk' ? appId : `${appId}-*`;
    if (pkg.acg) {
      pkg.files[path] = `${JSON.stringify({ [name]: groups })}\n`;
      pkg.clientFiles.push(path);
    }
    return name;
  }

  private generateService(serviceId: string, pkg: Package, owners: NameOwner[]) {
    const { manifest, files } = pkg;
    const serviceDir = join(this.palmDir, 'services', serviceId);
    const servicesPath = join(serviceDir, 'services.json');
    const info = Rolegen.readJson<ServiceInfo>(servicesPath);
    Rolegen.checkId(info.id, serviceId, servicesPath);
    if (!Array.isArray(info.services)) {
      throw new Error(`${servicesPath}: expected a services array`);
    }
    const path = join(this.lunaDir, 'client-permissions.d', `${serviceId}.service.json`);
    const permissions: ClientPermissions = { [`${serviceId}*`]: ['public'] };
    /** Names that may call out on the private bus of a pre-ACG system. */
    const privateBus: Record<string, boolean> = {};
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
        permissions[name] = Rolegen.groups(entry.requiredACG, `${servicesPath}: ${name}`);
      }
      if (entry.privileged !== undefined) privateBus[name] = entry.privileged;
    });
    if (pkg.acg) {
      files[path] = `${JSON.stringify(permissions)}\n`;
      pkg.clientFiles.push(path);
    }
    const privileged = info.services.some((entry) => entry.privileged === true);
    if (privileged && !info.services.every((entry) => entry.privileged === true)) {
      throw new Error(`${servicesPath}: all names sharing a process must agree on privileged`);
    }
    // A service that declares neither field keeps whatever HBC's older
    // elevate-service set up for it. One that does is described in full by its
    // declarations, so that script's "all" grant and unjailed launcher must go.
    if (!info.services.some((entry) => entry.privileged !== undefined || entry.requiredACG !== undefined)) {
      return;
    }
    if (!pkg.acg) this.generateLegacyRole(serviceId, privateBus, info.engine === 'native', files);
    pkg.revoked.push(join(this.lunaDir, 'client-permissions.d', `${serviceId}.root.json`));

    const servicePath = join(this.lunaDir, 'services.d', `${serviceId}.service`);
    const listed = !manifest || Rolegen.parseStrings(manifest.serviceFiles ?? [], 'manifest: serviceFiles').includes(servicePath);
    if (privileged && !listed) {
      throw new Error(`${servicePath}: service file is not listed in the package manifest`);
    }
    let native: { executable: string; jailed: string } | undefined;
    if (info.engine === 'native') {
      if (typeof info.executable !== 'string' || info.executable === '' || info.executable.charAt(0) === '/') {
        throw new Error(`${servicesPath}: expected a relative native executable`);
      }
      const executable = resolve(serviceDir, info.executable);
      if (executable.indexOf(`${resolve(serviceDir)}${sep}`) !== 0) {
        throw new Error(`${servicesPath}: native executable must be inside the service directory`);
      }
      // What appinstalld writes for a developer package's native service.
      native = { executable, jailed: `/usr/bin/jailer -t native_devmode -i ${pkg.id} -p ${serviceDir} ${executable}` };
    }
    const servicePaths = (
      manifest
        ? [servicePath]
        : [
            servicePath,
            join(this.legacyLunaDir, 'services/pub', `${serviceId}.service`),
            join(this.legacyLunaDir, 'services/prv', `${serviceId}.service`),
          ]
    ).filter((candidate) => listed && Rolegen.exists(candidate));
    if (privileged && servicePaths.length === 0) {
      throw new Error(`${servicesPath}: no installed LS2 service file`);
    }
    servicePaths.forEach((candidate) => {
      const contents = fs.readFileSync(candidate, 'utf8');
      const exec = /^Exec=([^\r\n]*)/m.exec(contents)?.[1] ?? '';
      const command = native ? Rolegen.nativeCommand(candidate, exec, privileged, native) : this.jsCommand(candidate, exec, privileged);
      if (privileged || command !== exec) files[candidate] = contents.replace(/^Exec=[^\r\n]*/m, () => `Exec=${command}`);
    });
  }

  /**
   * webOS 1 and 2 gate calls by the caller's role. The stock role of a JS
   * service has no outbound names on the private bus; one of a native service
   * already has all of them.
   */
  private generateLegacyRole(serviceId: string, privateBus: Record<string, boolean>, native: boolean, files: Files) {
    const path = join(this.legacyLunaDir, 'roles/prv', `${serviceId}.json`);
    const granted = Object.keys(privateBus).some((name) => privateBus[name]);
    if (!Rolegen.exists(path)) {
      if (granted) throw new Error(`${path}: no installed private bus role`);
      return;
    }
    const role = Rolegen.readJson<{ permissions?: unknown }>(path);
    if (!Array.isArray(role.permissions)) {
      throw new Error(`${path}: expected a permissions array`);
    }
    let changed = false;
    for (const permission of role.permissions as ({ service?: unknown; outbound?: unknown } | null)[]) {
      // appinstalld only writes an entry for the service ID; other names of the
      // process cannot register under the stock role and have nothing to patch.
      const wanted = typeof permission?.service === 'string' ? privateBus[permission.service] : undefined;
      if (permission && wanted !== undefined) {
        const all = Array.isArray(permission.outbound) && permission.outbound.includes('*');
        // A native service has every outbound name from the start.
        const empty = Array.isArray(permission.outbound) && permission.outbound.length === 0;
        if ((wanted && !all) || (!wanted && !native && !empty)) {
          permission.outbound = wanted ? ['*'] : [];
          changed = true;
        }
      }
    }
    if (changed) files[path] = `${JSON.stringify(role, null, 4)}\n`;
  }

  private static nativeCommand(path: string, exec: string, privileged: boolean, native: { executable: string; jailed: string }) {
    const { executable, jailed } = native;
    const stock = /^\/usr\/bin\/jailer[ \t]/.test(exec) && exec.slice(-executable.length - 1) === ` ${executable}`;
    if (!privileged) {
      // Only undo a direct launch; any other command is not rolegen's to restore.
      return exec === executable ? jailed : exec;
    }
    // appinstalld launches native services through jailer; direct activation
    // inherits the hub's root user, as in HBC's existing elevate-service.
    if (exec !== executable && !stock) {
      throw new Error(`${path}: expected the declared native executable in the stock jailer command`);
    }
    return executable;
  }

  private jsCommand(path: string, exec: string, privileged: boolean) {
    const argsOf = (launcher: string) =>
      exec.indexOf(`${launcher} `) === 0 || exec.indexOf(`${launcher}\t`) === 0 ? exec.slice(launcher.length) : undefined;
    const elevated = argsOf(this.launcher);
    if (!privileged) {
      return elevated === undefined ? exec : `${this.stockLauncher}${elevated.replace(/\s-r(?=\s|$)/, '')}`;
    }
    const args = elevated ?? argsOf(this.stockLauncher);
    if (args === undefined) {
      throw new Error(`${path}: privileged is only supported for the stock JS launcher`);
    }
    const launcherStat = fs.statSync(this.launcher);
    if (!launcherStat.isFile() || (launcherStat.mode & 0o111) === 0) {
      throw new Error(`${this.launcher}: expected an executable launcher`);
    }
    // Stock -r selects root but leaves the jailer enabled. HBC's wrapper disables it.
    // Before webOS 4 the stock script, which the wrapper evaluates, has no user
    // switch and exits on the then unknown -r.
    const root = /^\s*-r\)/m.test(fs.readFileSync(this.stockLauncher, 'utf8')) && !/\s-r(\s|$)/.test(args);
    return `${this.launcher}${root ? ' -r' : ''}${args}`;
  }

  private static exists(path: string): boolean {
    try {
      fs.lstatSync(path);
      return true;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
      return false;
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

  private static groups(required: unknown, source: string): string[] {
    const groups = ['public'];
    if (required !== undefined) {
      for (const group of Rolegen.parseStrings(required, `${source}: requiredACG`)) {
        if (!groups.includes(group)) groups.push(group);
      }
    }
    return groups;
  }
}
