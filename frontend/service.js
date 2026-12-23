import { LunaBridge } from '@kitsuned/webos-luna-wam-bridge';
import appInfo from '../appinfo.json';

const luna = new LunaBridge();
const service = `luna://${appInfo.id}.service/`;

export function request(method, params = {}) {
  return luna.oneshot(service + method, params, { assert: false }).catch((error) => ({ returnValue: false, errorText: error.message }));
}

export function install(params, onResponse) {
  return luna.subscribe(service + 'install', { ...params, subscribe: true }, onResponse);
}

export function launch(params) {
  luna.oneshot('luna://com.webos.applicationManager/launch', params).catch((error) => console.warn(error));
}

export function openBrowser(target) {
  if (target) launch({ id: 'com.webos.app.browser', params: { target } });
}
