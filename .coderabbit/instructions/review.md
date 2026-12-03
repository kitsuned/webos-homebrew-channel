---
id: hbc-review
name: Homebrew Channel review guidelines
---

# Review guidelines

Report actionable defects introduced by the change. Explain the affected path,
supported runtime, and user-visible consequence. Distinguish confirmed defects
from assumptions that require device validation. Follow the existing lint
configuration and local conventions; avoid unrelated modernization suggestions.

## Project priorities

Homebrew Channel is foundational software. Stability and correctness take
precedence over visual novelty, new features, and modernization for its own sake.
See the maintainer rationale in
[PR #277](https://github.com/webosbrew/webos-homebrew-channel/pull/277#issuecomment-7172862161)
and the follow-up on
[maintenance burden](https://github.com/webosbrew/webos-homebrew-channel/pull/277#issuecomment-7174100209).

- Be skeptical of broad rewrites, cosmetic redesigns, framework replacements,
  dependency churn, and features justified mainly by trends or an "outdated"
  appearance. Require a concrete problem and a proportionate, demonstrated
  benefit that justifies compatibility risk and ongoing maintenance cost.
- Favor focused fixes and the existing LG Enyo/Moonstone design system. Replacing
  it with a custom UI adds responsibility for remote navigation, accessibility,
  legacy browser support, and future maintenance; assess that cost explicitly.
- Assess whether the change preserves established workflows, recovery behavior,
  and reliability across supported TVs. A successful build, attractive
  screenshots, or testing on one recent TV does not establish that a broad
  replacement is suitable.
- Explain project-fit and maintenance concerns in the review summary with
  concrete reasoning. Keep them distinct from confirmed code defects; do not
  invent bugs or treat every useful improvement as inherently undesirable.

## Supported runtimes

Support webOS TV 1.x and later:

- Browser compatibility: Safari =6 (WebKit 537.41) || Chromium >=38.
- Node.js: >=0.10.15.

Changes must work on the minimum supported runtimes, including both browser
engine families.

## Frontend: frontend/** and shipped UI libraries

- The Enyo frontend is packaged by enyo-dev without Babel transpilation.
  Require ES5-compatible source syntax. Arrow functions, let/const, template
  literals, classes, optional chaining, and async functions cannot be added to
  directly shipped frontend code under the current build pipeline.
- Check browser and DOM APIs against WebKit 537.41. ES5-compatible syntax does
  not provide Promise, fetch, or newer DOM methods. Require a shipped compatible
  implementation or an appropriate feature check and working fallback.
- Check CSS support, layout, and required vendor prefixes on the old engine.
- Preserve Enyo/Moonstone/Spotlight remote navigation, focus restoration, Back
  handling, and usable loading, failure, and completion states.
- Check install, update, and reinstall button states and progress transitions.
- Preserve sanitization of repository-provided HTML and metadata. Dependency
  updates must retain compatibility with the frontend's actual browser target.

## Service: services/** and bundled dependencies

- Webpack and Babel target Node.js 0.10. Modern source syntax is acceptable
  when the existing build transforms it. Check emitted Webpack runtime and dependency code as well as application
  source when changing build settings or dependencies.
- Transpilation does not provide missing Node APIs. Check built-in methods,
  module specifiers, signatures, and options against Node.js 0.10.15. Examples
  needing special care include fs.promises, node: specifiers, native fetch,
  newer Buffer methods, and modern filesystem options.
- Installed @types/node declarations target a newer Node version; a successful
  typecheck does not prove availability on the TV.
- Preserve required core-js initialization, regenerator runtime, Bluebird
  integration, Buffer and stream shims, and platform-specific workarounds.
  Check initialization order and all entry points before removing them.
- Preserve CA loading and certificate validation in fetch-wrapper. Check
  dependency engine requirements before upgrades or replacing pinned versions.
- webos-service is externalized: review against the implementation actually
  loaded on the target, including the bundled remote-service helpers, rather
  than assuming current upstream behavior.

## Luna protocol and service lifetime

- Preserve public method names, payload fields, error responses, subscription
  semantics, progress events, and terminal responses used by existing clients.
- Check subscription cancellation, error paths, and activity acquire/release
  balance. Pending asynchronous work must remain alive through completion;
  completed requests must not keep the service alive indefinitely.
- Review FakeActivityManager changes for premature idle shutdown, counter
  imbalance, and interaction with callbacks and subscriptions. Do not assume
  modern Node event-loop behavior establishes behavior of the old TV service.
- Check endpoint and permission availability across supported firmware and
  both rooted and unprivileged operation. A Luna transport response alone does
  not establish that the requested operation completed successfully.

## Installation, packaging, and self-update

- Verify the downloaded package checksum before installation. Check download
  and installer failures, terminal installer events, subscription cleanup, and
  temporary-file cleanup.
- Self-update can terminate the running HBC service. Preserve the independent
  update process, privilege restoration, and correct notification ordering.
- Check that new runtime assets are included in the IPK with correct paths,
  executable permissions, and manifests. Source presence alone is insufficient.
- Preserve the existing package/application/service identity and version
  synchronization requirements when changing packaging.

## Boot scripts and privileged operations

- Review startup.sh, jumpstart.sh, run-js-service, and elevation changes for
  boot loops, loss of recovery access, repeated execution, and interrupted
  updates. Preserve failsafe behavior and startup idempotency.
- Respect each script's declared interpreter. Check utility availability and
  command options on supported TVs; do not assume a modern GNU userspace.
- Root command execution, SSH, startup hooks, and emergency Telnet are documented
  features. Evaluate changes within that intended trust model.
- Flag newly introduced command injection, path traversal, unsafe quoting,
  permission expansion, and unintended exposure of privileged operations.
  Follow untrusted URLs, repository metadata, package IDs, and file paths to
  privileged sinks. Distinguish intentional command APIs from accidental
  interpolation of unrelated untrusted data into shell commands.

## Host tooling and validation

- tools/** JavaScript and build configuration execute on the development host
  and may use modern Node.js. Apply TV runtime restrictions to shipped code;
  scripts copied to or executed on the TV must meet TV requirements.
- A modern-host build, lint, typecheck, syntax check, or modern-browser smoke
  test alone does not establish compatibility with the old TV runtimes.
- State when a conclusion requires an actual TV or matching old runtime. Do
  not claim hardware validation from static firmware analysis or mocks.
- Recommend focused tests for meaningful failure modes and user-visible
  behavior; avoid tests that merely duplicate implementation details.
