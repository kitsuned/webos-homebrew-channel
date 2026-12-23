export const repositoryBaseURL = 'https://repo.webosbrew.org/api/apps.json';
const repositoryNonfreeBaseURL = 'https://repo.webosbrew.org/api/non-free/apps.json';

export function getConfig() {
  const config = { repositories: [], disableDefault: false, enableNonfree: false };
  try {
    const stored = JSON.parse(localStorage.getItem('repositoriesConfig'));
    if (stored) {
      if (Array.isArray(stored.repositories)) config.repositories = stored.repositories.filter((repo) => typeof repo?.url === 'string');
      config.disableDefault = stored.disableDefault ?? false;
      config.enableNonfree = stored.enableNonfree ?? false;
    }
  } catch (error) {
    console.warn('Config load failed:', error);
  }
  return config;
}

export function getRepositories() {
  const { repositories, disableDefault, enableNonfree } = getConfig();
  const urls = repositories.map((repo) => repo.url);
  if (!disableDefault) urls.push(repositoryBaseURL);
  if (enableNonfree) urls.push(repositoryNonfreeBaseURL);
  return urls;
}

export function setConfig(config) {
  localStorage.setItem('repositoriesConfig', JSON.stringify(config));
}
