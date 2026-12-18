import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  DEVICE_FEATURE_CATEGORIES,
  DEVICE_FEATURE_TYPES,
  DEVICE_TRANSPORTS,
} from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import {
  buildDiscoveredDevices,
  buildTransportEntries,
  findPlaceByDevice,
  resolveCommand,
} from '../src/devices/index.js';
import { intercomIds, parseEntranceFeature } from '../src/devices/intercom.js';
import { FakeSession } from './helpers.js';

const gladys = createFakeGladys();

function connectedSession() {
  const session = new FakeSession();
  session.isConnected = true;
  return session;
}

test('one intercom device per place, with its doorbell and its doors', () => {
  const devices = buildDiscoveredDevices(gladys, connectedSession());
  assert.deepEqual(
    devices.map((device) => device.external_id),
    ['ext:test-integration:intercom:IPC001-3', 'ext:test-integration:intercom:2V-77-1'],
  );
  const [home, holiday] = devices;
  assert.equal(home.name, 'Urmet Home');
  assert.deepEqual(
    home.features.map((feature) => feature.external_id.slice(home.external_id.length + 1)),
    ['doorbell', 'door-7', 'gate-7', 'door-8'],
  );
  assert.deepEqual(
    holiday.features.map((feature) => feature.name),
    ['Doorbell'],
    'a place without entrance keeps its doorbell',
  );
  const [doorbell, door] = home.features;
  assert.equal(doorbell.category, DEVICE_FEATURE_CATEGORIES.DOORBELL);
  assert.equal(doorbell.type, DEVICE_FEATURE_TYPES.DOORBELL.RING);
  assert.equal(doorbell.read_only, true);
  assert.equal(door.category, DEVICE_FEATURE_CATEGORIES.BUTTON);
  assert.equal(door.type, DEVICE_FEATURE_TYPES.BUTTON.PUSH);
  assert.equal(door.read_only, false);
  assert.equal(door.name, 'Main door');
});

test('no session, no device', () => {
  assert.deepEqual(buildDiscoveredDevices(gladys, undefined), []);
  assert.deepEqual(buildTransportEntries(gladys, undefined), []);
});

test('Gladys accepts the discovery payload', async () => {
  // The SDK fake checks the payload like the host API does: external_id
  // prefix, known category/type, the columns of every feature...
  const fresh = createFakeGladys();
  await fresh.publishDiscoveredDevices(buildDiscoveredDevices(fresh, connectedSession()));
  assert.equal(fresh.fake.discoveredDevices.length, 2);
});

test('every feature carries the columns Gladys needs to create it', () => {
  for (const device of buildDiscoveredDevices(gladys, connectedSession())) {
    for (const feature of device.features) {
      const where = `${device.name} / ${feature.name ?? feature.external_id}`;
      assert.ok(typeof feature.name === 'string' && feature.name.length > 0, `${where}: name`);
      assert.ok(Number.isFinite(feature.min), `${where}: min must be a finite number`);
      assert.ok(Number.isFinite(feature.max), `${where}: max must be a finite number`);
      assert.ok(feature.min <= feature.max, `${where}: min must not exceed max`);
      assert.equal(typeof feature.read_only, 'boolean', `${where}: read_only`);
      assert.equal(typeof feature.has_feedback, 'boolean', `${where}: has_feedback`);
    }
  }
});

test('nothing is polled by Gladys: the intercoms push their events', () => {
  for (const device of buildDiscoveredDevices(gladys, connectedSession())) {
    assert.equal(device.poll_frequency, undefined);
  }
});

test('a command on a door feature is routed to its entrance', () => {
  const session = connectedSession();
  const device = { external_id: intercomIds(gladys, 'IPC001-3').device };
  const route = resolveCommand(gladys, session, device, {
    external_id: `${device.external_id}:gate-7`,
  });
  assert.equal(route.place.id, 'IPC001-3');
  assert.equal(route.entranceId, 7);
  assert.equal(route.doorType, 'gate');
  assert.throws(
    () =>
      resolveCommand(gladys, session, device, { external_id: `${device.external_id}:doorbell` }),
    /cannot be controlled/,
  );
  assert.throws(
    () =>
      resolveCommand(gladys, session, { external_id: 'other' }, { external_id: 'other:door-1' }),
    /Unknown Urmet intercom/,
  );
  assert.equal(findPlaceByDevice(gladys, session, 'other'), undefined);
});

test('entrance features are parsed back strictly', () => {
  assert.deepEqual(parseEntranceFeature('ext:a', 'ext:a:door-12'), {
    doorType: 'door',
    entranceId: 12,
  });
  assert.equal(parseEntranceFeature('ext:a', 'ext:b:door-12'), undefined);
  assert.equal(parseEntranceFeature('ext:a', 'ext:a:door-x'), undefined);
});

test('the badge is cloud while connected, degraded on a main power failure', () => {
  const session = connectedSession();
  const [home, holiday] = buildTransportEntries(gladys, session);
  assert.deepEqual(home, {
    external_id: intercomIds(gladys, 'IPC001-3').device,
    transport: DEVICE_TRANSPORTS.CLOUD,
  });
  assert.equal(holiday.transport, DEVICE_TRANSPORTS.CLOUD);
  assert.equal(holiday.degraded, true, 'the holiday house reports a power failure');
  for (const lang of ['en', 'fr', 'de', 'es']) {
    assert.ok(holiday.message[lang].length <= 200, `${lang} tooltip within 200 characters`);
  }
  session.isConnected = false;
  assert.ok(
    buildTransportEntries(gladys, session).every(
      (entry) => entry.transport === DEVICE_TRANSPORTS.UNREACHABLE,
    ),
  );
});
