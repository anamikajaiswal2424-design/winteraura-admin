import test from 'node:test';
import assert from 'node:assert/strict';
import { SETTINGS_SPEC, validateSetting } from '../lib/siteConfig.js';
import { hashPassword, verifyPasswordHash, signSession, verifySessionToken } from '../lib/adminAuth.js';
import { createServer } from '../server.js';

test('admin panel covers every old env variable', () => {
  const keys = SETTINGS_SPEC.map(s => s.key);
  for (const key of ['PAYMENT_ENABLED','PAYTM_UPI_ID','PAYTM_MERCHANT_NAME','PHONEPE_MERCHANT_NAME','META_PIXEL_ID','META_CAPI_ACCESS_TOKEN','META_GRAPH_API_VERSION','GOOGLE_TAG_ID','GOOGLE_ADS_PURCHASE_SEND_TO','PUBLIC_BASE_URL','CRON_SECRET']) {
    assert.ok(keys.includes(key), key);
  }
});

test('setting validation rejects bad values', () => {
  assert.equal(validateSetting('PAYMENT_ENABLED', 'true'), 'true');
  assert.throws(() => validateSetting('PAYMENT_ENABLED', 'yes'));
  assert.throws(() => validateSetting('PAYTM_UPI_ID', 'not-an-upi'));
  assert.equal(validateSetting('PAYTM_UPI_ID', 'shop@paytm'), 'shop@paytm');
  assert.throws(() => validateSetting('META_PIXEL_ID', 'abc'));
  assert.equal(validateSetting('PUBLIC_BASE_URL', 'https://winteraura.in/'), 'https://winteraura.in');
  assert.throws(() => validateSetting('UNKNOWN_KEY', 'x'));
});

test('admin password hash and session token round-trip', () => {
  const stored = hashPassword('secret-password-1');
  assert.equal(verifyPasswordHash('secret-password-1', stored), true);
  assert.equal(verifyPasswordHash('wrong-password', stored), false);
  const token = signSession(Date.now() + 60_000, 'test-secret');
  assert.equal(verifySessionToken(token, 'test-secret'), true);
  assert.equal(verifySessionToken(token, 'other-secret'), false);
  assert.equal(verifySessionToken(signSession(Date.now() - 1000, 'test-secret'), 'test-secret'), false);
});

test('Node host serves /admin and protects admin APIs', async () => {
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    const page = await fetch(base + '/admin');
    assert.equal(page.status, 200);
    assert.match(await page.text(), /Admin/);
    const cfg = await fetch(base + '/api/admin/config');
    assert.equal(cfg.status, 401);
    const state = await fetch(base + '/api/admin/login');
    assert.equal(state.status, 200);
    const body = await state.json();
    assert.equal(body.authenticated, false);
    assert.equal(body.mongoConfigured, false);
  } finally { await new Promise(r => server.close(r)); }
});

test('new management APIs return 401 without login', async () => {
  const server = createServer();
  await new Promise(r => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    for (const route of ['/api/admin/dashboard', '/api/admin/orders', '/api/admin/purchases', '/api/admin/transactions']) {
      const res = await fetch(base + route);
      assert.equal(res.status, 401, route);
      const body = await res.json();
      assert.equal(body.success, false, route);
    }
    const retry = await fetch(base + '/api/admin/purchases', {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'retry_all' }),
    });
    assert.equal(retry.status, 401);
    const page = await fetch(base + '/admin');
    assert.equal(page.status, 200);
    const html = await page.text();
    for (const tab of ['Dashboard', 'Orders', 'Meta Purchases', 'Transactions', 'Settings']) assert.match(html, new RegExp(tab));
  } finally { await new Promise(r => server.close(r)); }
});
