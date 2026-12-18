import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_CONFIG, isConfigured, normalizeConfig } from '../src/config.js';

test('normalizeConfig returns the defaults when called with no argument', () => {
  assert.deepEqual(normalizeConfig(), DEFAULT_CONFIG);
  assert.equal(isConfigured(normalizeConfig()), false);
});

test('normalizeConfig keeps the user values, the e-mail trimmed', () => {
  const config = normalizeConfig({
    email: ' me@example.com ',
    password: ' secret ',
    doorbell: false,
  });
  assert.equal(config.email, 'me@example.com');
  assert.equal(config.password, ' secret ', 'a password is taken as typed');
  assert.equal(config.doorbell, false);
  assert.equal(isConfigured(config), true);
});

test('normalizeConfig coerces the values coming from a form', () => {
  assert.equal(normalizeConfig({ doorbell: 'false' }).doorbell, false);
  assert.equal(normalizeConfig({ doorbell: 'true' }).doorbell, true);
  assert.equal(normalizeConfig({ refresh_interval: '30' }).refresh_interval, 30);
});

test('the refresh interval stays within the manifest bounds', () => {
  assert.equal(normalizeConfig({ refresh_interval: 0 }).refresh_interval, 2);
  assert.equal(normalizeConfig({ refresh_interval: 9999 }).refresh_interval, 120);
  assert.equal(normalizeConfig({ refresh_interval: 'abc' }).refresh_interval, 10);
});
