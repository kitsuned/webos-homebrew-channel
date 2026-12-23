import { getRepositories } from './configutils';
import { loadingCatalog, loadRepositories } from './repository';

let current = loadingCatalog;
let abort;
const listeners = new Set();

function publish(result) {
  current = result;
  listeners.forEach((notify) => notify());
}

export function refresh() {
  abort?.();
  abort = loadRepositories(getRepositories(), publish);
}

// Start I/O before Moonstone initializes. Keep requests alive while panels
// transition, even if the grid temporarily has no subscribers.
refresh();

export function activateCatalog() {
  if (!abort) refresh();
  return () => {
    abort();
    abort = null;
  };
}

export function subscribe(notify) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}

export function getCatalog() {
  return current;
}

export function dismissErrors() {
  publish({ ...current, errors: [] });
}
