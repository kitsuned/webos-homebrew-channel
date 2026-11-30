#!/usr/bin/env node

import { existsSync, mkdirSync, writeFileSync } from 'fs';
import { dirname, join, resolve } from 'path';

import generateRoles from './rolegen';

function main(args: string[]) {
  const [packageId, output, source] = args;
  if (args.length > 3 || !packageId || !output) {
    throw new Error('Usage: rolegen <installed-package-id> <new-output-directory> [installer-ls2-directory]');
  }

  const files = generateRoles(packageId, source ? { sourceLunaDir: resolve(source) } : {});
  const outputDir = resolve(output);
  mkdirSync(outputDir);
  files.forEach(({ path, contents }) => {
    const target = join(outputDir, path);
    const directory = dirname(target);
    if (!existsSync(directory)) {
      mkdirSync(directory);
    }
    writeFileSync(target, contents, { flag: 'wx' });
    console.info(target);
  });
}

try {
  main(process.argv.slice(2));
} catch (error) {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
}
