'use strict';

// Browser-managed installs use these same public manifests. The manual check
// only reads metadata. Never load code or follow arbitrary URLs from it.
globalThis.MoeUpdates = (() => {
  const chromeID = 'gdokcdghhdnmkeihioakokphlcplhnem';
  const firefoxID = 'moemask@moetwt.github.io';
  const base = 'https://raw.githubusercontent.com/MoeTwT/MoeMask/updates/';
  const release = 'https://github.com/MoeTwT/MoeMask/releases/download/v';

  function parts(version) {
    if (typeof version !== 'string' || !/^(0|[1-9]\d{0,4})(\.(0|[1-9]\d{0,4})){2}$/.test(version)) {
      throw Error('Invalid update version');
    }
    const numbers = version.split('.').map(Number);
    if (numbers.some(n => n > 65535) || !numbers.some(Boolean)) throw Error('Invalid version range');
    return numbers;
  }

  function newer(candidate, current) {
    const left = parts(candidate), right = parts(current);
    const i = left.findIndex((n, index) => n !== right[index]);
    return i !== -1 && left[i] > right[i];
  }

  function readChrome(text) {
    const doc = new DOMParser().parseFromString(text, 'application/xml');
    const root = doc.documentElement;
    if (doc.doctype || root.localName !== 'gupdate' ||
        root.namespaceURI !== 'http://www.google.com/update2/response' || root.getAttribute('protocol') !== '2.0') {
      throw Error('Invalid update XML');
    }
    const app = root.querySelector('app');
    if (app?.getAttribute('appid') !== chromeID) throw Error('Wrong Chrome extension');
    const item = app.querySelector('updatecheck');
    return {version: item.getAttribute('version'), link: item.getAttribute('codebase'),
      digest: item.getAttribute('hash_sha256')};
  }

  function downloads(version, firefox) {
    parts(version);
    const name = firefox ? 'firefox' : 'chrome';
    const prefix = release + version + '/MoeMask-' + name + '-' + version;
    return {version, link: prefix + (firefox ? '.xpi' : '.crx'), zip: prefix + '.zip'};
  }

  function validate({version, link, digest}, firefox) {
    const expected = downloads(version, firefox);
    if (link !== expected.link ||
        typeof digest !== 'string' || !/^[a-f0-9]{64}$/.test(digest)) {
      throw Error('Invalid signed download metadata');
    }
    return expected;
  }

  async function check(firefox) {
    const response = await fetch(base + (firefox ? 'firefox.json' : 'chrome.xml'), {
      cache: 'no-store', credentials: 'omit', redirect: 'error',
      referrerPolicy: 'no-referrer', signal: AbortSignal.timeout(12000),
    });
    if (!response.ok) throw Error('Cannot fetch update metadata');
    const text = await response.text();
    if (text.length > 16384 || /<!DOCTYPE/i.test(text)) throw Error('Unexpected update data');
    if (!firefox) return validate(readChrome(text), false);
    const entry = JSON.parse(text).addons[firefoxID].updates[0];
    const digest = /^sha256:([a-f0-9]{64})$/.exec(entry.update_hash)?.[1];
    return validate({version: entry.version, link: entry.update_link, digest}, true);
  }

  // Explicit opt-in, independent of browser-managed updates. Store only the
  // version and attempt time, never a URL supplied by storage.
  async function reminder(storage, firefox, current) {
    const {updateAlerts, updateCache} = await storage.get(['updateAlerts', 'updateCache']);
    if (updateAlerts !== true) return;
    const at = Date.now();
    let version = updateCache?.version;
    const age = at - updateCache?.at;
    if (!(age >= 0 && age < 86400000)) {
      // Reserve the interval before fetching in case the popup closes early.
      await storage.set({updateCache: {at}});
      const latest = await check(firefox);
      if ((await storage.get('updateAlerts')).updateAlerts !== true) return;
      version = latest.version;
      await storage.set({updateCache: {at, version}});
    }
    if (version && newer(version, current)) return downloads(version, firefox);
  }

  return Object.freeze({chromeID, newer, validate, check, reminder});
})();
