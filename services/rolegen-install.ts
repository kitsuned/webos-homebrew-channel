import { randomBytes } from 'crypto';
import { lstatSync, readFileSync, renameSync, unlinkSync, writeFileSync } from 'fs';
import { basename, dirname, join } from 'path';

import { asyncExecFile } from './adapter';
import generateRoles, { defaultLunaDir } from './rolegen';

const approvalsPath = '/var/lib/webosbrew/rolegen-approvals.json';

function isMissing(error: unknown): boolean {
  return error instanceof Error && (error as NodeJS.ErrnoException).code === 'ENOENT';
}

function protectedStat(path: string) {
  const stat = lstatSync(path);
  if (stat.uid !== 0 || (stat.mode & 0o022) !== 0) {
    throw new Error(`${path}: expected a root-owned path writable only by root`);
  }
  return stat;
}

function checkDirectory(path: string) {
  if (!protectedStat(path).isDirectory()) {
    throw new Error(`${path}: expected a directory`);
  }
}

function approved(packageId: string, checksum: string): boolean {
  try {
    checkDirectory(dirname(approvalsPath));
    if (!protectedStat(approvalsPath).isFile()) {
      throw new Error(`${approvalsPath}: expected a regular file`);
    }
  } catch (error) {
    if (isMissing(error)) {
      return false;
    }
    throw error;
  }

  const approvals: unknown = JSON.parse(readFileSync(approvalsPath, 'utf8'));
  if (approvals === null || typeof approvals !== 'object' || Array.isArray(approvals)) {
    throw new Error(`${approvalsPath}: expected a mapping from package IDs to IPK SHA-256 digests`);
  }
  return (approvals as Record<string, unknown>)[packageId] === checksum;
}

function readOriginal(path: string) {
  try {
    const stat = protectedStat(path);
    if (!stat.isFile()) {
      throw new Error(`${path}: expected a regular file`);
    }
    return { contents: readFileSync(path), mode: stat.mode & 0o777 };
  } catch (error) {
    if (isMissing(error)) {
      return undefined;
    }
    throw error;
  }
}

function replaceFile(path: string, contents: string | Buffer, mode: number) {
  const temporary = join(dirname(path), `.${basename(path)}.${randomBytes(8).toString('hex')}`);
  writeFileSync(temporary, contents, { flag: 'wx', mode });
  try {
    renameSync(temporary, path);
  } catch (error) {
    unlinkSync(temporary);
    throw error;
  }
}

function reloadRoles() {
  return asyncExecFile('/usr/sbin/ls-control', ['scan-services'], { timeout: 10000 });
}

export default async function applyApprovedRoles(packageId: string, checksum: string): Promise<void> {
  if (!approved(packageId, checksum)) {
    return;
  }

  checkDirectory(defaultLunaDir);
  // All of the installer's inputs are read before any files are replaced.
  const files = generateRoles(packageId);
  if (files.length === 0) {
    return;
  }
  const updates = files.map(({ path, contents }) => {
    const target = join(defaultLunaDir, path);
    checkDirectory(dirname(target));
    return { target, contents, original: readOriginal(target) };
  });

  let written = 0;
  let reloadStarted = false;
  try {
    updates.forEach(({ target, contents, original }) => {
      replaceFile(target, contents, original?.mode ?? 0o644);
      written += 1;
    });
    reloadStarted = true;
    await reloadRoles();
  } catch (error) {
    updates
      .slice(0, written)
      .reverse()
      .forEach(({ target, original }) => {
        try {
          if (original) {
            replaceFile(target, original.contents, original.mode);
          } else {
            unlinkSync(target);
          }
        } catch (rollbackError) {
          console.error('Restoring LS2 configuration failed:', rollbackError);
        }
      });
    if (reloadStarted) {
      try {
        await reloadRoles();
      } catch (reloadError) {
        console.error('Reloading restored LS2 configuration failed:', reloadError);
      }
    }
    throw error;
  }
}
