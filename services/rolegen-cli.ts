#!/usr/bin/env node

import Rolegen from './rolegen';

const usage = `Usage: rolegen [--write] <package-id> [apps-dir luna-dir]

Prints the LS2 files for the package's requiredACG and privileged requests.
With --write, writes them instead; run "ls-control scan-services" afterwards.`;

async function main(argv: string[]) {
  const write = argv[0] === '--write';
  const [packageId, appsDir, lunaDir] = write ? argv.slice(1) : argv;
  if (!packageId || packageId.charAt(0) === '-' || (appsDir !== undefined && lunaDir === undefined)) {
    console.error(usage);
    process.exitCode = 2;
    return;
  }

  const options = appsDir !== undefined && lunaDir !== undefined ? { appsDir, lunaDir } : {};
  const rolegen = new Rolegen(options);
  if (write) {
    (await rolegen.apply(packageId)).forEach((path) => {
      console.info(path);
    });
  } else {
    const files = rolegen.generate(packageId);
    Object.keys(files).forEach((path) => {
      console.info(`${path}\n${files[path] as string}`);
    });
  }
}

main(process.argv.slice(2)).catch((error: unknown) => {
  console.error((error as Error).message);
  process.exitCode = 1;
});
