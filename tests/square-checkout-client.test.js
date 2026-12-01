const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, '../combined-pp.js'), 'utf8');
const start = source.indexOf('window.ppSquareCheckout=function');
const end = source.indexOf('window.ppZelleCheckout=function', start);
const checkoutSource = source.slice(start, end);

function browser(response, resolver = Promise.resolve('https://api.example')) {
  const alerts = [];
  let fetches = 0;
  const button = { textContent: '', style: {} };
  const stored = new Map();
  let quantity = 1;
  const context = {
    window: {},
    document: { getElementById: id => id === 'pp-square-btn' ? button : null },
    sessionStorage: { getItem: key => stored.get(key) || '', setItem: (key, value) => stored.set(key, value) },
    ppCart: { get: () => ({ a: quantity }) },
    ppAffiliate: { applied: '' },
    ppShipping: { selected: 'standard' },
    fetch: () => { fetches++; return Promise.resolve(response); },
    alert: message => alerts.push(message),
    setTimeout: fn => fn(),
    Date,
    Math,
    Promise
  };
  context.window = context;
  context.ppResolveApi = () => resolver;
  vm.runInNewContext(checkoutSource, context);
  return { context, alerts, button, fetches: () => fetches, setQuantity: value => { quantity = value; } };
}

test('disabled response is clear and never retried', async () => {
  const b = browser({ ok: false, status: 503, json: async () => ({ error: 'payments-disabled' }) });
  b.context.ppSquareCheckout();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.fetches(), 1);
  assert.match(b.alerts[0], /temporarily paused/);
});

test('deterministic client error is never retried', async () => {
  const b = browser({ ok: false, status: 400, json: async () => ({ error: 'bad-cart' }) });
  b.context.ppSquareCheckout();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.fetches(), 1);
  assert.match(b.alerts[0], /review your cart/);
});

test('resolver failure has distinct message and no request', async () => {
  const b = browser(null, Promise.reject(new Error('resolver')));
  b.context.ppSquareCheckout();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(b.fetches(), 0);
  assert.match(b.alerts[0], /could not connect/);
});

test('request ID persists only for identical checkout fingerprint', async () => {
  const bodies = [];
  const b = browser({ ok: false, status: 400, json: async () => ({ error: 'bad-cart' }) });
  b.context.fetch = (url, options) => { bodies.push(JSON.parse(options.body)); return Promise.resolve({ ok: false, status: 400, json: async () => ({ error: 'bad-cart' }) }); };
  b.context.ppSquareCheckout();
  b.context.ppSquareCheckout();
  b.setQuantity(2);
  b.context.ppSquareCheckout();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(bodies[0].requestId, bodies[1].requestId);
  assert.notEqual(bodies[1].requestId, bodies[2].requestId);
});
