// These methods are absent from legacy webOS Node.js.
import 'core-js/es/array/find';
import 'core-js/es/array/includes';
import 'core-js/es/string/starts-with';

import { readFileSync, statSync } from 'fs';
import { join } from 'path';

const defaultPalmDir = '/media/developer/apps/usr/palm';
export const defaultLunaDir = '/var/luna-service2-dev';
const stockLauncher = /^Exec=\/usr\/bin\/run-js-service(?=[ \t])/m;
const serviceNames = /^Name=([^\r\n]+)/m;

type JsonObject = Record<string, unknown>;

type RolegenOptions = {
  palmDir?: string;
  lunaDir?: string;
  sourceLunaDir?: string;
  launcher?: string;
};

export type GeneratedFile = {
  path: string;
  contents: string;
};

type ServiceEntry = {
  name: string;
  privileged: boolean;
  requiredACG: string[] | undefined;
  providedACG: { group: string; methods: string[] }[];
};

function asObject(value: unknown, source: string): JsonObject {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    throw new Error(`${source}: expected an object`);
  }
  return value as JsonObject;
}

function readObject(path: string): JsonObject {
  const contents = readFileSync(path, 'utf8');
  try {
    return asObject(JSON.parse(contents), path);
  } catch (error) {
    if (error instanceof SyntaxError) {
      throw new Error(`${path}: ${error.message}`);
    }
    throw error;
  }
}

function readPermissions(path: string): JsonObject {
  try {
    return readObject(path);
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return {};
    }
    throw error;
  }
}

function asId(value: unknown, source: string): string {
  if (typeof value !== 'string' || !/^[a-z0-9][a-z0-9._-]*$/i.test(value)) {
    throw new Error(`${source}: invalid ID`);
  }
  return value;
}

function asStrings(value: unknown, source: string): string[] {
  if (!Array.isArray(value) || !value.every((item: unknown) => typeof item === 'string' && item.length > 0)) {
    throw new Error(`${source}: expected an array of non-empty strings`);
  }
  return value as string[];
}

function unique(values: string[]): string[] {
  return values.filter((value, index) => values.indexOf(value) === index);
}

function jsonFile(path: string, value: JsonObject): GeneratedFile {
  return { path, contents: `${JSON.stringify(value, null, 2)}\n` };
}

function readProvidedACG(value: unknown, source: string) {
  const groups = asObject(value, source);
  return Object.keys(groups)
    .map((group) => {
      asId(group, source);
      const methods = asStrings(groups[group], `${source}: ${group}`);
      methods.forEach((path) => {
        if (!/^(\/[a-z0-9._-]+)+$/i.test(path)) {
          throw new Error(`${source}: expected an exact method path, got ${path}`);
        }
      });
      return { group, methods };
    })
    .filter(({ methods }) => methods.length > 0);
}

function patchRole(role: JsonObject, aliases: string[], exporters: string[], serviceId: string, path: string) {
  const names = unique([...asStrings(role['allowedNames'], path), ...aliases]);
  if (!Array.isArray(role['permissions'])) {
    throw new Error(`${path}: expected a permissions array`);
  }
  const permissions = role['permissions'].map((value: unknown) => asObject(value, path));
  const primary = permissions.find((entry) => entry['service'] === serviceId);
  if (!primary || !names.includes(serviceId)) {
    throw new Error(`${path}: missing the installed role for ${serviceId}`);
  }

  aliases.forEach((name) => {
    if (!permissions.some((entry) => entry['service'] === name)) {
      permissions.push({ ...primary, service: name });
    }
  });
  exporters.forEach((name) => {
    const permission = permissions.find((entry) => entry['service'] === name);
    if (!permission || !names.includes(name)) {
      throw new Error(`${path}: add ${name} to allowedNames before exporting methods for it`);
    }
    if (permission['inbound'] === undefined) {
      permission['inbound'] = ['*'];
    }
  });

  role['allowedNames'] = names;
  role['permissions'] = permissions;
}

function claimName(owners: { name: string; serviceId: string }[], name: string, serviceId: string) {
  const collision = owners.find((owner) => {
    if (owner.serviceId === serviceId) {
      return false;
    }
    const matches = (pattern: string, other: string) =>
      pattern.slice(-1) === '*' ? other.startsWith(pattern.slice(0, -1)) : pattern === other;
    return matches(name, owner.name) || matches(owner.name, name);
  });
  if (collision) {
    throw new Error(`Luna name ${name} for ${serviceId} overlaps ${collision.name} owned by ${collision.serviceId}`);
  }
  owners.push({ name, serviceId });
}

export default function generateRoles(
  packageId: string,
  {
    palmDir = defaultPalmDir,
    lunaDir = defaultLunaDir,
    sourceLunaDir = lunaDir,
    launcher = join(__dirname, 'run-js-service'),
  }: RolegenOptions = {},
): GeneratedFile[] {
  asId(packageId, 'package ID');
  const packagePath = join(palmDir, 'packages', packageId, 'packageinfo.json');
  const pkg = readObject(packagePath);
  if (pkg['id'] !== packageId) {
    throw new Error(`${packagePath}: expected ID ${packageId}`);
  }

  const appId = asId(pkg['app'], `${packagePath}: app`);
  const appPath = join(palmDir, 'applications', appId, 'appinfo.json');
  const app = readObject(appPath);
  if (app['id'] !== appId) {
    throw new Error(`${appPath}: expected ID ${appId}`);
  }

  const manifestPath = join('manifests.d', `${packageId}.json`);
  const manifest = readObject(join(sourceLunaDir, manifestPath));
  if (manifest['id'] !== packageId) {
    throw new Error(`${manifestPath}: expected ID ${packageId}`);
  }
  const clientFiles = asStrings(manifest['clientPermissionFiles'] ?? [], `${manifestPath}: clientPermissionFiles`);
  const serviceFiles = asStrings(manifest['serviceFiles'] ?? [], `${manifestPath}: serviceFiles`);
  const roleFiles = asStrings(manifest['roleFiles'] ?? [], `${manifestPath}: roleFiles`);
  const apiFiles = asStrings(manifest['apiPermissionFiles'] ?? [], `${manifestPath}: apiPermissionFiles`);
  const files: GeneratedFile[] = [];

  function addPermissions(path: string, permissions: JsonObject) {
    files.push(jsonFile(path, permissions));
    clientFiles.push(join(lunaDir, path));
  }

  if (app['requiredACG'] !== undefined) {
    const path = join('client-permissions.d', `${appId}.app.json`);
    const permissions = readPermissions(join(sourceLunaDir, path));
    // WAM registers app instance names with a suffix, as in the stock client file.
    const client = `${appId}-*`;
    permissions[client] = unique([
      ...asStrings(permissions[client] ?? [], path),
      ...asStrings(app['requiredACG'], `${appPath}: requiredACG`),
    ]);
    addPermissions(path, permissions);
  }

  const serviceIds = asStrings(pkg['services'] ?? [], `${packagePath}: services`);
  if (unique(serviceIds).length !== serviceIds.length) {
    throw new Error(`${packagePath}: duplicate service IDs`);
  }
  const owners: { name: string; serviceId: string }[] = [];
  claimName(owners, `${appId}-*`, `application ${appId}`);
  const services = serviceIds.map((id) => {
    const serviceId = asId(id, `${packagePath}: services`);
    if (!serviceId.startsWith(`${packageId}.`)) {
      throw new Error(`${packagePath}: ${serviceId} must be in the ${packageId} namespace`);
    }
    claimName(owners, serviceId, serviceId);
    const servicePath = join(palmDir, 'services', serviceId, 'services.json');
    const conf = readObject(servicePath);
    if (conf['id'] !== serviceId || !Array.isArray(conf['services'])) {
      throw new Error(`${servicePath}: expected ID ${serviceId} and a services array`);
    }

    const aliases = asStrings(conf['allowedNames'] ?? [], `${servicePath}: allowedNames`);
    aliases.forEach((name) => {
      const bare = name.slice(-1) === '*' ? name.slice(0, -1) : name;
      asId(bare, `${servicePath}: allowedNames`);
      if (name !== serviceId && !name.startsWith(`${serviceId}.`) && !name.startsWith(`${serviceId}-`)) {
        throw new Error(`${servicePath}: allowedNames must be in the ${serviceId} namespace`);
      }
      claimName(owners, name, serviceId);
    });

    const entries: ServiceEntry[] = conf['services'].map((value: unknown) => {
      const entry = asObject(value, servicePath);
      const name = asId(entry['name'], `${servicePath}: name`);
      if (!name.startsWith(`${packageId}.`)) {
        throw new Error(`${servicePath}: ${name} must be in the ${packageId} namespace`);
      }
      claimName(owners, name, serviceId);

      const privileged = entry['privileged'];
      if (privileged !== undefined && typeof privileged !== 'boolean') {
        throw new Error(`${servicePath}: ${name}.privileged must be a boolean`);
      }
      const requiredACG =
        entry['requiredACG'] === undefined ? undefined : asStrings(entry['requiredACG'], `${servicePath}: ${name}.requiredACG`);
      const providedACG = readProvidedACG(entry['providedACG'] ?? {}, `${servicePath}: ${name}.providedACG`);
      return { name, privileged: privileged === true, requiredACG, providedACG };
    });

    return { serviceId, servicePath, aliases, entries };
  });

  services.forEach(({ serviceId, servicePath, aliases, entries }) => {
    const exporters = entries.filter((entry) => entry.providedACG.length > 0);
    const exportedAliases = exporters.map(({ name }) => name).filter((name) => name !== serviceId);
    const privileged = entries.some((entry) => entry.privileged);
    if (privileged && !entries.every((entry) => entry.privileged)) {
      throw new Error(`${servicePath}: all names sharing a process must agree on privileged`);
    }

    if (privileged || exportedAliases.length) {
      const path = join('services.d', `${serviceId}.service`);
      const installedPath = join(lunaDir, path);
      if (!serviceFiles.includes(installedPath)) {
        throw new Error(`${manifestPath}: missing service file ${installedPath}`);
      }

      let contents = readFileSync(join(sourceLunaDir, path), 'utf8');
      if (privileged) {
        if (!stockLauncher.test(contents)) {
          throw new Error(`${installedPath}: privileged is only supported for the stock JS launcher`);
        }
        const launcherStat = statSync(launcher);
        if (!launcherStat.isFile() || (launcherStat.mode & 0o111) === 0) {
          throw new Error(`${launcher}: expected an executable launcher`);
        }
        // On Rose, -r selects the user but leaves jailer enabled. Use HBC's launcher.
        contents = contents.replace(stockLauncher, () => `Exec=${launcher} -r`);
      }
      if (exportedAliases.length) {
        if (!serviceNames.test(contents)) {
          throw new Error(`${installedPath}: missing Name entry`);
        }
        contents = contents.replace(serviceNames, (_, names: string) => {
          const registered = names.split(';').filter(Boolean);
          return `Name=${unique([...registered, ...exportedAliases]).join(';')}`;
        });
      }
      files.push({ path, contents });
    }

    if (entries.some((entry) => entry.requiredACG !== undefined)) {
      const path = join('client-permissions.d', `${serviceId}.service.json`);
      const permissions = readPermissions(join(sourceLunaDir, path));
      const defaults = asStrings(permissions[`${serviceId}*`] ?? [], path);
      entries.forEach(({ name, requiredACG }) => {
        if (requiredACG !== undefined) {
          // Keep the stock wildcard entry and grant extra groups to exact names.
          permissions[name] = unique([
            ...(name.startsWith(serviceId) ? defaults : []),
            ...asStrings(permissions[name] ?? [], path),
            ...requiredACG,
          ]);
        }
      });
      addPermissions(path, permissions);
    }

    if (aliases.length || exporters.length) {
      const path = join('roles.d', `${serviceId}.service.json`);
      const installedPath = join(lunaDir, path);
      if (!roleFiles.includes(installedPath)) {
        throw new Error(`${manifestPath}: missing role file ${installedPath}`);
      }
      const role = readObject(join(sourceLunaDir, path));
      patchRole(
        role,
        aliases,
        exporters.map(({ name }) => name),
        serviceId,
        installedPath,
      );
      files.push(jsonFile(path, role));
    }

    if (exporters.length) {
      const path = join('api-permissions.d', `${serviceId}.api.json`);
      const installedPath = join(lunaDir, path);
      const permissions = readPermissions(join(sourceLunaDir, path));
      exporters.forEach(({ name, providedACG }) => {
        providedACG.forEach(({ group, methods }) => {
          permissions[group] = unique([
            ...asStrings(Object.prototype.hasOwnProperty.call(permissions, group) ? permissions[group] : [], path),
            ...methods.map((method) => `${name}${method}`),
          ]);
        });
      });
      files.push(jsonFile(path, permissions));
      apiFiles.push(installedPath);
      manifest['apiPermissionFiles'] = unique(apiFiles);
    }
  });

  if (files.length > 0) {
    manifest['clientPermissionFiles'] = unique(clientFiles);
    files.push(jsonFile(manifestPath, manifest));
  }

  return files;
}
