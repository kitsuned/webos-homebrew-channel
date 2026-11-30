// These methods are absent from legacy webOS Node.js.
import 'core-js/es/array/includes';
import 'core-js/es/string/starts-with';

import { readFileSync } from 'fs';
import { join } from 'path';

const defaultPalmDir = '/media/developer/apps/usr/palm';
const defaultLunaDir = '/var/luna-service2-dev';
const stockLauncher = /^Exec=\/usr\/bin\/run-js-service(?=[ \t])/m;

type JsonObject = Record<string, unknown>;

type RolegenOptions = {
  palmDir?: string;
  lunaDir?: string;
  launcher?: string;
};

type GeneratedFile = {
  path: string;
  contents: string;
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

export default function generateRoles(
  packageId: string,
  { palmDir = defaultPalmDir, lunaDir = defaultLunaDir, launcher = join(__dirname, 'run-js-service') }: RolegenOptions = {},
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
  const manifest = readObject(join(lunaDir, manifestPath));
  if (manifest['id'] !== packageId) {
    throw new Error(`${manifestPath}: expected ID ${packageId}`);
  }
  const clientFiles = asStrings(manifest['clientPermissionFiles'] ?? [], `${manifestPath}: clientPermissionFiles`);
  const serviceFiles = asStrings(manifest['serviceFiles'] ?? [], `${manifestPath}: serviceFiles`);
  const files: GeneratedFile[] = [];

  function addPermissions(path: string, permissions: JsonObject) {
    files.push(jsonFile(path, permissions));
    clientFiles.push(join(lunaDir, path));
  }

  if (app['requiredACG'] !== undefined) {
    const path = join('client-permissions.d', `${appId}.app.json`);
    const permissions = readPermissions(join(lunaDir, path));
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
  serviceIds.forEach((id) => {
    const serviceId = asId(id, `${packagePath}: services`);
    const servicePath = join(palmDir, 'services', serviceId, 'services.json');
    const conf = readObject(servicePath);
    if (conf['id'] !== serviceId || !Array.isArray(conf['services'])) {
      throw new Error(`${servicePath}: expected ID ${serviceId} and a services array`);
    }

    const entries = conf['services'].map((value: unknown) => {
      const entry = asObject(value, servicePath);
      const name = asId(entry['name'], `${servicePath}: name`);
      if (!name.startsWith(`${appId}.`)) {
        throw new Error(`${servicePath}: ${name} must be in the ${appId} namespace`);
      }

      const privileged = entry['privileged'];
      if (privileged !== undefined && typeof privileged !== 'boolean') {
        throw new Error(`${servicePath}: ${name}.privileged must be a boolean`);
      }
      const requiredACG =
        entry['requiredACG'] === undefined ? undefined : asStrings(entry['requiredACG'], `${servicePath}: ${name}.requiredACG`);
      return { name, privileged: privileged === true, requiredACG };
    });

    if (entries.some((entry) => entry.privileged)) {
      if (!entries.every((entry) => entry.privileged)) {
        throw new Error(`${servicePath}: all names sharing a process must agree on privileged`);
      }

      const path = join('services.d', `${serviceId}.service`);
      const installedPath = join(lunaDir, path);
      if (!serviceFiles.includes(installedPath)) {
        throw new Error(`${manifestPath}: missing service file ${installedPath}`);
      }

      const definition = readFileSync(installedPath, 'utf8');
      if (!stockLauncher.test(definition)) {
        throw new Error(`${installedPath}: privileged is only supported for the stock JS launcher`);
      }
      // On Rose, -r selects the user but leaves jailer enabled. Use HBC's launcher.
      files.push({
        path,
        contents: definition.replace(stockLauncher, () => `Exec=${launcher} -r`),
      });
    }

    if (entries.some((entry) => entry.requiredACG !== undefined)) {
      const path = join('client-permissions.d', `${serviceId}.service.json`);
      const permissions = readPermissions(join(lunaDir, path));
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
  });

  if (files.length > 0) {
    manifest['clientPermissionFiles'] = unique(clientFiles);
    files.push(jsonFile(manifestPath, manifest));
  }

  return files;
}
