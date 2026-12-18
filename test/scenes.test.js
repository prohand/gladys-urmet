import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../src/app.js';
import { SCENE_TRIGGERS } from '../src/devices/index.js';
import { intercomIds } from '../src/devices/intercom.js';
import { UrmetService } from '../src/service.js';
import { FakeSession } from './helpers.js';

const manifest = JSON.parse(
  await readFile(new URL('../gladys-assistant-integration.json', import.meta.url), 'utf8'),
);
const declarationOf = (list, key) => manifest[list].find((entry) => entry.key === key);
const keysOf = (list) => (list ?? []).map((entry) => entry.key);

async function startIntegration(t) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const gladys = createFakeGladys({ config: { email: 'me', password: 'pw' } });
  const session = new FakeSession();
  const service = new UrmetService(gladys, { createSession: () => session });
  registerHandlers(gladys, service);
  await gladys.connect();
  t.after(() => service.stop());
  return { gladys, service, session, home: intercomIds(gladys, 'IPC001-3').device };
}

function assertDeclaredOutputs(key, outputs) {
  const declared = keysOf(declarationOf('scene_actions', key).outputs);
  for (const output of Object.keys(outputs)) {
    assert.ok(declared.includes(output), `output "${output}" of ${key} is not declared`);
  }
}

test('the scene event data only carries keys the triggers declare', async (t) => {
  const { gladys, service, session } = await startIntegration(t);
  const [home, holiday] = session.places;
  await service.onRing({ place: home, caller: 'Street', panel: 'mcp' });
  await service.onPowerChange({ place: holiday, powerDown: false });

  assert.deepEqual(
    gladys.fake.sceneEvents.map((event) => event.key),
    [SCENE_TRIGGERS.DOORBELL_RING, SCENE_TRIGGERS.POWER_SUPPLY_CHANGED],
  );
  for (const { key, data } of gladys.fake.sceneEvents) {
    const trigger = declarationOf('scene_triggers', key);
    // The core keeps the `fields` keys (filters) and the `variables` keys
    // (exposed to the scene): any other key would be silently dropped.
    const declared = [...keysOf(trigger.fields), ...keysOf(trigger.variables)];
    for (const [name, value] of Object.entries(data)) {
      assert.ok(declared.includes(name), `${key}: data.${name} is not declared`);
      assert.ok(value === null || typeof value !== 'object', `${key}: data.${name} is a primitive`);
    }
    // A `"source": "devices"` filter stores a device external_id.
    assert.match(data.device, /^ext:test-integration:intercom:/);
  }
  const power = gladys.fake.sceneEvents[1].data;
  const states = declarationOf('scene_triggers', SCENE_TRIGGERS.POWER_SUPPLY_CHANGED).fields.find(
    (field) => field.key === 'state',
  ).options;
  assert.ok(
    states.some((option) => option.value === power.state),
    'state is a filter option',
  );
});

test('open_entrance opens the first door by default', async (t) => {
  const { gladys, session, home } = await startIntegration(t);
  const ack = await gladys.fake.sceneAction('open_entrance', { device: home });
  assert.deepEqual(ack, { success: true, data: { outputs: { opened: true, entrance: 'Main' } } });
  assert.deepEqual(session.opened, [{ placeId: 'IPC001-3', entranceId: 7, doorType: 'door' }]);
  assertDeclaredOutputs('open_entrance', ack.data.outputs);
});

test('open_entrance finds an entrance by name or number, and the gate', async (t) => {
  const { gladys, session, home } = await startIntegration(t);
  await gladys.fake.sceneAction('open_entrance', { device: home, entrance: 'garage' });
  await gladys.fake.sceneAction('open_entrance', {
    device: home,
    entrance: '7',
    door_type: 'gate',
  });
  assert.deepEqual(session.opened, [
    { placeId: 'IPC001-3', entranceId: 8, doorType: 'door' },
    { placeId: 'IPC001-3', entranceId: 7, doorType: 'gate' },
  ]);
});

test('a failed opening is an output, not a scene failure', async (t) => {
  const { gladys, session, home } = await startIntegration(t);
  session.openError = new Error('no answer');
  const ack = await gladys.fake.sceneAction('open_entrance', { device: home });
  assert.deepEqual(ack, { success: true, data: { outputs: { opened: false, entrance: 'Main' } } });
});

test('an entrance that does not exist fails the action, so the author sees it', async (t) => {
  const { gladys, home } = await startIntegration(t);
  const missing = await gladys.fake.sceneAction('open_entrance', {
    device: home,
    entrance: 'Roof',
  });
  assert.equal(missing.success, false);
  assert.match(missing.error, /No door "Roof"/);
  const noGate = await gladys.fake.sceneAction('open_entrance', {
    device: home,
    entrance: 'Garage',
    door_type: 'gate',
  });
  assert.equal(noGate.success, false);
  const unknown = await gladys.fake.sceneAction('open_entrance', { device: 'ext:other' });
  assert.match(unknown.error, /Unknown Urmet intercom/);
});

test('refresh_intercoms reads the cloud and returns the declared outputs', async (t) => {
  const { gladys, session } = await startIntegration(t);
  const ack = await gladys.fake.sceneAction('refresh_intercoms', {});
  assert.deepEqual(ack, {
    success: true,
    data: { outputs: { connected: true, intercoms: 2, power_failures: 1 } },
  });
  assert.equal(session.refreshes, 1);
  assertDeclaredOutputs('refresh_intercoms', ack.data.outputs);
});
