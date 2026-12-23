import { repositoryBaseURL } from './configutils';

// WebKit on webOS 1.x provides XHR but lacks fetch and AbortController.
export function download(url, success, failure, text = false) {
  const xhr = new XMLHttpRequest();
  xhr.onload = () => {
    if (xhr.status < 200 || xhr.status >= 300) {
      failure(xhr.status);
      return;
    }
    let data = xhr.responseText;
    if (!text) {
      try {
        data = JSON.parse(data);
      } catch {
        failure(600);
        return;
      }
    }
    success(data);
  };
  xhr.onerror = () => failure(xhr.status);
  try {
    xhr.open('GET', url + (url.includes('?') ? '&' : '?') + '_=' + Date.now());
    xhr.send();
  } catch {
    failure(0);
  }
  return () => xhr.abort();
}

export const loadingCatalog = { apps: [], loading: true, errors: [] };

export function loadRepositories(urls, onChange) {
  const packages = new Map();
  const errors = new Map();
  let pending = urls.length;

  function report() {
    onChange({
      apps: Array.from(packages.values()),
      loading: pending > 0 && !errors.size,
      errors: urls.filter((url) => errors.has(url)).map((url) => `${url} (${errors.get(url)})`),
    });
  }

  if (pending) onChange(loadingCatalog);
  else report();
  const aborts = urls.map((url) => {
    function fail(code) {
      errors.set(url, code);
      pending--;
      report();
    }
    return download(
      url,
      (data) => {
        if (!Array.isArray(data?.packages) || data.packages.some((pkg) => !pkg || typeof pkg !== 'object')) {
          fail(600);
          return;
        }
        for (const pkg of data.packages) {
          const uid = pkg.id + '|' + url;
          packages.set(uid, { ...pkg, uid, repository: url, official: url === repositoryBaseURL });
        }
        pending--;
        report();
      },
      fail,
    );
  });
  return () => aborts.forEach((abort) => abort());
}
