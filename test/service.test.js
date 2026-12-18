import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../src/app.js';
import { UrmetAuthError } from '../src/urmet/cloud.js';
import {
  INTERCOMS_WIDGET,
  MAINTENANCE_INTERVAL_MS,
  MESSAGES,
  RETRY_DELAY_MS,
  RING_RESET_MS,
  STATUS,
  UrmetService,
} from '../src/service.js';
import { intercomIds } from '../src/devices/intercom.js';
import { FakeSession } from './helpers.js';

const CONFIG = { email: 'me@example.com', password: 'secret' };

/** The integration as index.js wires it, on the fake Gladys and fake sessions. */
async function startIntegration({ config = CONFIG, session = () => new FakeSession() } = {}) {
  const gladys = createFakeGladys({ config });
  const sessions = [];
  const service = new UrmetService(gladys, {
    createSession: () => {
      const created = session();
      sessions.push(created);
      return created;
    },
  });
  registerHandlers(gladys, service);
  await gladys.connect();
  return { gladys, service, sessions };
}

test('on connection the session starts and the intercoms are published', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { gladys, service, sessions } = await startIntegration();
  try {
    assert.equal(service.status, STATUS.CONNECTED);
    assert.deepEqual(sessions[0].startOptions, { ...CONFIG, doorbell: true });
    assert.equal(gladys.fake.discoveredDevices.length, 2);
    assert.equal(gladys.fake.transports.length, 2);
    assert.equal(gladys.fake.connectionStatus.connected, true);
    assert.ok(gladys.fake.widgetRefreshes.includes(INTERCOMS_WIDGET));
  } finally {
    service.stop();
  }
});

test('without credentials the integration says what to fill in', async () => {
  const { gladys, service, sessions } = await startIntegration({ config: {} });
  assert.equal(service.status, STATUS.NOT_CONFIGURED);
  assert.equal(sessions.length, 0);
  assert.deepEqual(gladys.fake.connectionStatus, {
    connected: false,
    message: MESSAGES.notConfigured,
  });
  assert.deepEqual(gladys.fake.discoveredDevices, []);
  const ack = await gladys.fake.action('test_connection', {});
  assert.deepEqual(ack, { success: true, data: { message: MESSAGES.notConfigured } });
});

test('a refused password waits for new credentials', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { gladys, service, sessions } = await startIntegration({
    session: () => new FakeSession({ fail: new UrmetAuthError('refused') }),
  });
  assert.equal(service.status, STATUS.AUTH_FAILED);
  assert.deepEqual(gladys.fake.connectionStatus.message, MESSAGES.authFailed);
  t.mock.timers.tick(RETRY_DELAY_MS * 2);
  assert.equal(sessions.length, 1, 'no retry with the same password');
  assert.equal(sessions[0].stopped, true);

  await gladys.fake.configUpdated({ ...CONFIG, password: 'fixed' });
  assert.equal(sessions.length, 2);
  service.stop();
});

test('an unreachable service is retried after a delay', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  let attempts = 0;
  const { service, sessions } = await startIntegration({
    session: () => {
      attempts += 1;
      return new FakeSession({ fail: attempts === 1 ? new Error('ETIMEDOUT') : undefined });
    },
  });
  assert.equal(service.status, STATUS.ERROR);
  t.mock.timers.tick(RETRY_DELAY_MS);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(sessions.length, 2);
  assert.equal(service.status, STATUS.CONNECTED);
  service.stop();
});

test('a new refresh interval keeps the session, new credentials replace it', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { gladys, service, sessions } = await startIntegration();
  await gladys.fake.configUpdated({ ...CONFIG, refresh_interval: 30 });
  assert.equal(sessions.length, 1);
  await gladys.fake.configUpdated({ ...CONFIG, email: 'other@example.com' });
  assert.equal(sessions.length, 2);
  assert.equal(sessions[0].stopped, true);
  service.stop();
});

test('a ring sets the doorbell, fires doorbell_ring once, then clears', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { gladys, service, sessions } = await startIntegration();
  const [session] = sessions;
  const place = session.places[0];
  const featureId = `${intercomIds(gladys, place.id).device}:doorbell`;

  await service.onRing({ place, caller: 'Street', panel: 'mcp' });
  assert.equal(gladys.fake.lastState(featureId), 1);
  assert.deepEqual(gladys.fake.sceneEvents, [
    {
      key: 'doorbell_ring',
      data: {
        device: intercomIds(gladys, place.id).device,
        intercom: 'Home',
        caller: 'Street',
        panel: 'mcp',
      },
    },
  ]);
  t.mock.timers.tick(RING_RESET_MS);
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gladys.fake.lastState(featureId), 0);
  assert.equal(gladys.fake.sceneEvents.length, 1, 'the reset fires no event');
  assert.equal(service.rings[0].caller, 'Street');
  service.stop();
});

test('a ring emitted by the session reaches Gladys', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { gladys, service, sessions } = await startIntegration();
  sessions[0].emit('ring', { place: sessions[0].places[1], caller: '', panel: '' });
  await new Promise((resolve) => setImmediate(resolve));
  assert.equal(gladys.fake.sceneEvents[0].data.caller, null, 'an unknown caller is null');
  service.stop();
});

test('a power change fires power_supply_changed and updates the badge', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { gladys, service, sessions } = await startIntegration();
  const place = sessions[0].places[0];
  place.powerDown = true;
  const badges = gladys.fake.transports.length;
  await service.onPowerChange({ place, powerDown: true });
  assert.deepEqual(gladys.fake.sceneEvents.at(-1), {
    key: 'power_supply_changed',
    data: { device: intercomIds(gladys, place.id).device, intercom: 'Home', state: 'lost' },
  });
  assert.ok(gladys.fake.transports.length > badges);
  service.stop();
});

test('pressing a door button opens it; the release does nothing', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { gladys, service, sessions } = await startIntegration();
  const device = { external_id: intercomIds(gladys, 'IPC001-3').device };
  const feature = { external_id: `${device.external_id}:gate-7` };
  assert.deepEqual(await gladys.fake.setValue(device, feature, 1), { success: true });
  assert.deepEqual(sessions[0].opened, [{ placeId: 'IPC001-3', entranceId: 7, doorType: 'gate' }]);
  await gladys.fake.setValue(device, feature, 0);
  assert.equal(sessions[0].opened.length, 1);

  sessions[0].openError = new Error('The intercom refused to open (result 1)');
  const ack = await gladys.fake.setValue(device, feature, 1);
  assert.equal(ack.success, false, 'Gladys shows the failure');
  service.stop();
});

test('a command while disconnected fails with a clear message', async () => {
  const { gladys } = await startIntegration({ config: {} });
  const ack = await gladys.fake.setValue(
    { external_id: intercomIds(gladys, 'IPC001-3').device },
    { external_id: `${intercomIds(gladys, 'IPC001-3').device}:door-7` },
    1,
  );
  assert.equal(ack.success, false);
  assert.match(ack.error, /not connected/);
});

test('the scan request re-publishes the intercoms', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { gladys, service } = await startIntegration();
  const publications = () => gladys.fake.requests.filter((r) => r.path.includes('discover')).length;
  const before = publications();
  await gladys.fake.scanRequest();
  assert.equal(publications(), before + 1);
  assert.equal(gladys.fake.discoveredDevices.length, 2);
  service.stop();
});

test('the test_connection action reports the intercoms found', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { gladys, service } = await startIntegration();
  const ack = await gladys.fake.action('test_connection', {});
  assert.equal(ack.success, true);
  for (const lang of ['en', 'fr', 'de', 'es']) {
    assert.match(ack.data.message[lang], /2 .*2 /, `${lang}: 2 intercoms, 2 entrances`);
  }
  service.stop();
});

test('the timers keep the links up and refresh the cloud', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { service, sessions } = await startIntegration();
  const [session] = sessions;
  let maintained = 0;
  session.maintain = async () => {
    maintained += 1;
  };
  t.mock.timers.tick(MAINTENANCE_INTERVAL_MS);
  assert.equal(maintained, 1);
  t.mock.timers.tick(10 * 60_000);
  await new Promise((resolve) => setImmediate(resolve));
  assert.ok(session.refreshes >= 1, 'refreshed after the default 10 minutes');
  service.stop();
  const after = maintained;
  t.mock.timers.tick(MAINTENANCE_INTERVAL_MS * 4);
  assert.equal(maintained, after, 'stopped with the service');
});

test('the shutdown closes the session', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const { service, sessions } = await startIntegration();
  service.stop();
  assert.equal(sessions[0].stopped, true);
  assert.equal(service.session, undefined);
});

test('a failed publication to Gladys keeps the Urmet session', async (t) => {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const gladys = createFakeGladys({ config: CONFIG });
  t.mock.method(gladys, 'publishDiscoveredDevices', async () => {
    throw new Error('Gladys is restarting');
  });
  const session = new FakeSession();
  const service = new UrmetService(gladys, { createSession: () => session });
  registerHandlers(gladys, service);
  await gladys.connect();
  assert.equal(service.status, STATUS.CONNECTED);
  assert.equal(session.stopped, false);
  service.stop();
});
