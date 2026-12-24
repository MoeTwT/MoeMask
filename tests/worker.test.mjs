import test from 'node:test';
import assert from 'node:assert/strict';
import worker from '../worker/index.mjs';
import '../extension/common/exit-zone.js';

const call = (timezone, path = '/', method = 'GET') => worker.fetch({
  cf:{timezone}, url:'https://worker.example' + path, method,
  headers:new Headers({'CF-Connecting-IP':'192.0.2.1','X-Timezone':'Europe/Paris'}),
});

test('Worker returns only the CF zone, uncached, readable by the extension', async () => {
  for (const path of ['/', '/timezone']) {
    const result = call('Asia/Tokyo', path);
    assert.equal(result.status, 200);
    assert.match(result.headers.get('Cache-Control'), /no-store/);
    const text = await result.text();
    assert.equal(text, 'Asia/Tokyo');
    assert.equal(MoeExitZone.parse(text), text);
  }
});

test('Worker never guesses a missing zone and rejects unrelated requests', async () => {
  for (const zone of [undefined, '', '192.0.2.1', 'Asia/Tokyo\nEurope/London']) {
    const result = call(zone);
    assert.equal(result.status, 503);
    assert.equal(await result.text(), '');
  }
  assert.equal(call('UTC','/','POST').status, 405);
  assert.equal(call('UTC','/unknown').status, 404);
  assert.equal(call('UTC','/?client=example').status, 404);
});
