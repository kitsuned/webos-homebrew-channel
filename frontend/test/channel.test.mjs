import { after, before, test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { chromium } from 'playwright-core';
import * as acorn from 'acorn';

const official = 'https://repo.webosbrew.org/api/apps.json';
const extra = 'https://extra.example/apps/index.json';
const service = 'luna://org.webosbrew.hbchannel.service/';
const launch = 'luna://com.webos.applicationManager/launch';
const manifest = {
  version: '2.0.0',
  ipkUrl: 'app.ipk',
  ipkHash: { sha256: 'abc' },
  rootRequired: 'optional',
  sourceUrl: 'https://project.example/',
};
const packages = Array.from({ length: 50 }, (_, i) => ({
  id: i === 1 ? 'org.webosbrew.hbchannel' : 'example.' + i,
  title: 'Package ' + i,
  shortDescription: '<p>Short description</p>',
  manifest,
}));

let browser;
before(async () => {
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_PATH });
});
after(() => browser.close());

async function start(t, options = {}) {
  const { routes = {}, hash, ...setup } = options;
  const page = await browser.newPage({ viewport: { width: 1280, height: 720 } });
  const errors = [];
  page.on('pageerror', (error) => errors.push(error.message));
  page.setDefaultTimeout(4000);
  t.after(async () => {
    await page.close();
    assert.deepEqual(errors, []);
  });
  const calls = [];
  const requests = [];
  await page.route('**/*', (route) => {
    const url = new URL(route.request().url());
    if (url.hostname === 'hbc.example') return route.fulfill({ path: 'dist' + url.pathname });
    const path = url.origin + url.pathname;
    requests.push(path);
    const data = routes[path] ?? (path === official ? { packages } : { packages: [] });
    return route.fulfill({
      headers: { 'Access-Control-Allow-Origin': '*' },
      ...(typeof data === 'string' ? { body: data } : { json: data }),
    });
  });
  await page.exposeFunction('record', (uri, params) => calls.push([uri, params]));
  await page.addInitScript(({ config, root = true, legacy, params }) => {
    if (legacy) {
      DOMParser.prototype.parseFromString = () => null;
      const getPropertyValue = CSSStyleDeclaration.prototype.getPropertyValue;
      CSSStyleDeclaration.prototype.getPropertyValue = function getValue(name) {
        return name.startsWith('--') ? '' : getPropertyValue.call(this, name);
      };
      for (const key of ['animate', 'closest', 'matches', 'scrollTo']) Reflect.deleteProperty(Element.prototype, key);
      for (const key of ['ResizeObserver', 'IntersectionObserver']) Reflect.deleteProperty(window, key);
    }
    if (config) localStorage.setItem('repositoriesConfig', JSON.stringify(config));
    if (params)
      window.PalmSystem = {
        locale: 'en-US',
        launchParams: JSON.stringify(params),
        platformBack: () => window.record('platformBack', {}),
      };
    window.installed = { 'org.webosbrew.hbchannel': { version: '2.0.0' } };
    window.PalmServiceBridge = class {
      call(uri, json) {
        const payload = JSON.parse(json);
        window.record(uri, payload);
        const method = uri.split('/').pop();
        const reply = { returnValue: true };
        if (method === 'getConfiguration')
          Object.assign(reply, { root, telnetDisabled: true, sshdEnabled: false, blockUpdates: true, failsafe: false });
        if (method === 'getAppInfo') reply.appInfo = window.installed[payload.id];
        if (method === 'uninstall') Reflect.deleteProperty(window.installed, payload.id);
        if (method === 'install') {
          window.subscription = this;
          return;
        }
        setTimeout(() => this.onservicecallback(JSON.stringify(reply)), 20);
      }

      cancel() {
        this.cancelled = true;
      }
    };
  }, setup);
  await page.goto('http://hbc.example/index.html' + (hash ? '#' + encodeURIComponent(JSON.stringify(hash)) : ''));
  return { page, calls, requests };
}

async function back(page) {
  await page.evaluate(() => window.dispatchEvent(new KeyboardEvent('keyup', { keyCode: 461, bubbles: true })));
}

test('the shipped JavaScript parses as ES5', () => {
  acorn.parse(fs.readFileSync('dist/app.js', 'utf8'), { ecmaVersion: 5 });
});

test('the extracted stylesheet resolves the channel fonts and Moonstone icons', () => {
  const css = fs.readFileSync('dist/app.css', 'utf8');
  assert.doesNotMatch(css, /\[object URL\]/);
  const fonts = new Set(Array.from(css.matchAll(/url\(["']?(fonts\/[^"')]+\.ttf)/g), (match) => match[1]));
  for (const file of ['Moonstone', 'Miso-Regular', 'Miso-Bold', 'MuseoSans-Light', 'MuseoSans-Bold', 'MuseoSans-BoldItalic']) {
    assert.ok(fonts.has(`fonts/${file}.ttf`), file);
  }
  for (const file of fonts) assert.ok(fs.existsSync('dist/' + file), file);
});

test('remote navigation, startup calls, self-update protection and button 5', async (t) => {
  const { page, calls, requests } = await start(t, { legacy: true, params: {} });
  await page.waitForSelector('.refresh:focus');
  await page.waitForSelector('.app');
  await page.keyboard.press('ArrowDown');
  await page.waitForSelector('.app:focus');
  assert.deepEqual(calls, [
    [service + 'updateStartupScript', {}],
    [service + 'autostart', {}],
  ]);
  await page.keyboard.press('ArrowRight');
  await page.waitForSelector('.app[data-index="1"]:focus');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.action');
  assert.deepEqual(await page.locator('.action').allTextContents(), ['Update', 'Launch', 'Uninstall']);
  assert.equal(await page.locator('.action[disabled]').count(), 3);
  await page.keyboard.press('5');
  await page.waitForSelector('.action:not([disabled])');
  assert.equal(await page.locator('.action').first().textContent(), 'Reinstall');
  await back(page);
  await page.waitForSelector('.app');
  assert.deepEqual(requests, [official, official]);
  await back(page);
  await page.waitForTimeout(100);
  assert.deepEqual(calls.at(-1), ['platformBack', {}]);
});

test('remote manifests, descriptions, browser links, install subscription, launch and uninstall', async (t) => {
  const { page, calls } = await start(t, {
    config: { repositories: [{ url: extra }], disableDefault: true },
    routes: {
      [extra]: {
        packages: [{ title: 'External', id: 'external.app', manifestUrl: 'release/app.json', fullDescriptionUrl: 'description.html' }],
      },
      'https://extra.example/apps/release/app.json': manifest,
      'https://extra.example/apps/description.html':
        '<p>Full <a href="https://docs.example/">Docs</a></p><script>window.bad=true</script><form><button>oops</button></form>',
    },
  });
  await page.locator('.app').click();
  await page.waitForSelector('.rich-description a');
  assert.equal(await page.locator('.subtitle').textContent(), 'external.app (from ' + extra + ')');
  assert.equal(await page.locator('.rich-description script, .rich-description button, .rich-description form').count(), 0);
  await page.locator('.rich-description a').click();
  await page.locator('.info').last().click();
  assert.deepEqual(
    calls.slice(-2),
    ['https://docs.example/', manifest.sourceUrl].map((target) => [launch, { id: 'com.webos.app.browser', params: { target } }]),
  );
  await page.locator('.action').first().click();
  await page.waitForFunction(() => window.subscription);
  assert.deepEqual(calls.at(-1), [
    service + 'install',
    { id: 'external.app', ipkHash: 'abc', ipkUrl: 'https://extra.example/apps/release/app.ipk', subscribe: true },
  ]);
  await page.evaluate(() => window.subscription.onservicecallback('{"progress":41.2}'));
  await page.getByText('41%').waitFor();
  await page.evaluate(() => {
    window.installed['external.app'] = { version: '1.0.0' };
    window.subscription.onservicecallback('{"finished":true}');
  });
  await page.getByText('Completed').waitFor();
  assert.equal(await page.evaluate(() => window.subscription.cancelled), true);
  assert.match(await page.locator('.sidebar').textContent(), /2.0.0 \(installed: 1.0.0\)/);
  await page.locator('.action').nth(1).click();
  await page.locator('.action').last().click();
  await page.getByText('Install', { exact: true }).waitFor();
  assert.deepEqual(
    calls.slice(-3),
    [launch, service + 'uninstall', service + 'getAppInfo'].map((uri) => [uri, { id: 'external.app' }]),
  );
});

test('settings preserve repository storage, root flags and version taps', async (t) => {
  const { page, calls } = await start(t, { config: { repositories: [{ url: extra }], disableDefault: false, enableNonfree: false } });
  await page.locator('[aria-label="Settings"]').click();
  await page.locator('.sidebar .row').first().click();
  await page.waitForTimeout(100);
  assert.deepEqual(calls.at(-1), [
    service + 'setConfiguration',
    { telnetDisabled: false, sshdEnabled: false, blockUpdates: true, failsafe: false },
  ]);
  await page.locator('.repositories .row').first().click();
  await page.locator('.repositories .row').nth(1).click();
  await page.locator('.repository').click();
  await page.locator('.add').click();
  await page.locator('input').fill('https://new.example/apps.json');
  await page.locator('.submit .action').click();
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.repositoriesConfig)), {
    repositories: [{ url: 'https://new.example/apps.json' }],
    disableDefault: true,
    enableNonfree: true,
  });
  for (let i = 0; i < 7; i++) await page.locator('.sidebar .info').first().click();
  await page.getByText('hello world!').waitFor();
  await back(page);
  await page.locator('.message').waitFor({ state: 'hidden' });
  await page.locator('.sidebar .info').last().click();
  await page.getByText('Rebooting...').waitFor();
  await back(page);
  await page.waitForTimeout(500);
  assert.equal(await page.getByText('Rebooting...').isVisible(), true);
  assert.deepEqual(calls.at(-1), [service + 'reboot', { reason: 'SwDownload' }]);
});

test('addRepository launch, dismissal, relaunch and unelevated controls', async (t) => {
  const { page } = await start(t, { root: false, params: { launchMode: 'addRepository', url: extra } });
  await page.waitForSelector('input');
  assert.equal(await page.locator('input').inputValue(), extra);
  assert.equal(await page.locator('.sidebar .row[disabled]').count(), 6);
  await back(page);
  await page.locator('input').waitFor({ state: 'hidden' });
  await page.getByText('unelevated').waitFor();
  await back(page);
  await page.waitForSelector('.app');
  await page.evaluate(
    (url) => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { launchMode: 'addRepository', url } })),
    official,
  );
  await page.waitForSelector('input');
  assert.equal(await page.locator('input').inputValue(), official);
});

test('partial repository failure and install error retain usable content', async (t) => {
  const { page } = await start(t, { config: { repositories: [{ url: extra }] }, routes: { [extra]: { invalid: true } } });
  await page.getByText(extra + ' (600)', { exact: false }).waitFor();
  await back(page);
  await page.locator('.app').first().click();
  await page.locator('.action').first().click();
  await page.waitForFunction(() => window.subscription);
  await page.evaluate(() =>
    window.subscription.onservicecallback(JSON.stringify({ returnValue: false, errorText: 'luna-send-pub ECONNREFUSED' })),
  );
  await page.getByText('you may need to perform a reboot.', { exact: false }).waitFor();
  assert.equal(await page.evaluate(() => window.subscription.cancelled), true);
  await back(page);
  await page.locator('.message').waitFor({ state: 'hidden' });
  assert.equal(await page.locator('.action').first().getAttribute('disabled'), null);
});

test('focused descriptions retain repository image sizes, heading styles and remote scrolling', async (t) => {
  const body =
    '<div style="display:flex"><figure style="margin:0"><img width="1920" height="1080" style="width:427px;height:240px"></figure></div>' +
    '<h2>Features</h2>' +
    '<p>Example</p>'.repeat(22);
  const { page } = await start(t, { routes: { [official]: { packages: [{ ...packages[1], fullDescriptionUrl: extra }] }, [extra]: body } });
  await page.waitForSelector('.refresh:focus');
  await page.waitForSelector('.app');
  await page.keyboard.press('ArrowDown');
  await page.waitForSelector('.app:focus');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.description:focus');
  const description = page.locator('.description');
  assert.equal(await description.evaluate((node) => getComputedStyle(node).backgroundColor), 'rgba(0, 0, 0, 0)');
  assert.equal(await description.locator('img').evaluate((node) => node.offsetWidth), 427);
  assert.equal(await description.locator('h2').evaluate((node) => getComputedStyle(node).borderBottomWidth), '0px');
  assert.equal(await description.locator('h2').evaluate((node) => getComputedStyle(node).fontStyle), 'normal');
  await page.keyboard.press('ArrowDown');
  await page.waitForFunction(() => document.querySelector('.description').getBoundingClientRect().top < 0);
});

test('remote navigation scrolls beyond the initial grid and back reloads the catalog', async (t) => {
  const { page } = await start(t);
  await page.waitForSelector('.refresh:focus');
  await page.waitForSelector('.app');
  for (let i = 0; i < 8; i++) {
    await page.keyboard.press('ArrowDown');
    await page.waitForSelector('.app[data-index="' + i * 3 + '"]:focus');
  }
  await page.keyboard.press('Enter');
  await page.waitForSelector('.action');
  assert.equal(await page.title(), 'Package 21');
  await back(page);
  await page.waitForSelector('.refresh:focus');
  await page.waitForSelector('.app[data-index="0"]');
});

test('disabling all repositories leaves an empty catalog until a source is enabled again', async (t) => {
  const { page, requests } = await start(t);
  await page.waitForSelector('.app');
  await page.locator('[aria-label="Settings"]').click();
  await page.locator('.repositories .row').first().click();
  await back(page);
  await page.waitForSelector('.refresh');
  assert.equal(await page.locator('.app, .loading, .message').count(), 0);
  assert.deepEqual(requests, [official]);
  await page.locator('[aria-label="Settings"]').click();
  await page.locator('.repositories .row').first().click();
  await back(page);
  await page.waitForSelector('.app');
  assert.deepEqual(requests, [official, official]);
});

test('a repository relaunch preserves the details panel and catalog navigation', async (t) => {
  const { page } = await start(t);
  await page.locator('.app').first().click();
  await page.waitForSelector('.action');
  await page.evaluate(
    (url) => document.dispatchEvent(new CustomEvent('webOSRelaunch', { detail: { launchMode: 'addRepository', url } })),
    extra,
  );
  await page.waitForSelector('input');
  await back(page);
  await page.locator('input').waitFor({ state: 'hidden' });
  await page.getByText('< 02', { exact: true }).click();
  await page.waitForSelector('.action');
  await page.getByText('< 01', { exact: true }).click();
  await page.waitForSelector('.app');
});

test('legacy WebKit limits rendering to the viewport and sanitizes descriptions without HTML DOMParser', async (t) => {
  const shortDescription =
    '<p>Works offline</p><script>window.injected = true</script><img onerror="window.injected = true"><button>Hidden</button>';
  const { page } = await start(t, {
    legacy: true,
    routes: { [official]: { packages: [{ ...packages[0], shortDescription }, ...packages.slice(1)] } },
  });
  await page.waitForSelector('.app[data-index="14"]');
  assert.ok((await page.locator('.app').count()) < packages.length);
  const first = await page.locator('.app[data-index="0"]').boundingBox();
  const last = await page.locator('.app[data-index="14"]').boundingBox();
  assert.ok(last.x > first.x && last.y > first.y && last.y < 720);
  await page.locator('.app').first().click();
  await page.getByText('Works offline').waitFor();
  const requirement = page.locator('.sidebar .info').filter({ hasText: 'Root required' });
  assert.match(await requirement.innerText(), /optional/);
  assert.equal(await requirement.evaluate((row) => getComputedStyle(row).opacity), '1');
  assert.equal(await page.locator('.rich-description script, .rich-description button, .rich-description [onerror]').count(), 0);
  assert.equal(await page.evaluate(() => window.injected), undefined);
});
