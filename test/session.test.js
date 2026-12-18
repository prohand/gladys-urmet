import { test } from 'node:test';
import assert from 'node:assert/strict';
import { placeFromCloud } from '../src/urmet/protocol.js';
import { UrmetSession } from '../src/urmet/session.js';
import { CLOUD_PLACES, FakeSipClient } from './helpers.js';

const ACCOUNT = { username: 'auto', password: 'apw', realm: 'sip.urmet' };

const residentDoors = (doors) => ({
  result: 0,
  data: { response: [{ type: 'residentDoors', response: JSON.stringify(doors) }] },
});

/**
 * A session on a fake cloud and fake SIP clients. `intercom(target, body)`
 * plays the intercoms; the default one is a healthy Ipercom gateway and a
 * 2Voice station on a recent firmware.
 */
function createSession({ intercom, places = CLOUD_PLACES } = {}) {
  const cloudPlaces = places.map(placeFromCloud);
  const cloud = {
    logins: 0,
    placesCalls: 0,
    failPlaces: false,
    async connect() {
      return ACCOUNT;
    },
    async login() {
      this.logins += 1;
      this.failPlaces = false;
    },
    async places() {
      this.placesCalls += 1;
      if (this.failPlaces) {
        throw new Error('HTTP 302');
      }
      return cloudPlaces.map((place) => ({ ...place }));
    },
  };
  const defaultIntercom = (target, body) => {
    switch (body.type) {
      case 'get_gateway_sip_address_req':
        return { id: body.id, sip_address: 'gw3@sip.urmet' };
      case 'get_fw_upgrade_status_req':
        return { id: body.id, fw_version: '1.5.0-20' };
      case 'configuration_read_req':
        return target === 'sip:gw3@sip.urmet'
          ? { id: body.id, ...residentDoors([{ id: 7, device_name: 'Main', door_name: 'd' }]) }
          : { id: body.id, ...residentDoors([{ id: 1, device_name: 'Gate', gate_name: 'g' }]) };
      case 'open_door_req':
        return { id: body.id, result: 0 };
      default:
        return undefined;
    }
  };
  const clients = [];
  const session = new UrmetSession({
    cloud,
    createSipClient: (options) => {
      const client = new FakeSipClient(options, intercom ?? defaultIntercom);
      clients.push(client);
      return client;
    },
  });
  return { session, cloud, clients };
}

test('start registers, discovers the entrances and listens to every doorbell', async () => {
  const { session, clients } = createSession();
  await session.start({ email: 'me', password: 'pw' });

  assert.equal(session.connected(), true);
  assert.deepEqual(
    session.places.map((place) => place.id),
    ['IPC001-3', '2V-77-1'],
  );
  assert.deepEqual(session.entrancesOf('IPC001-3'), [
    { id: 7, name: 'Main', hasDoor: true, hasGate: false },
  ]);
  assert.deepEqual(session.entrancesOf('2V-77-1'), [
    { id: 1, name: 'Gate', hasDoor: false, hasGate: true },
  ]);

  const [commands, ...doorbells] = clients;
  assert.equal(commands.options.username, 'auto');
  assert.equal(commands.options.host, 'sip.urmet');
  // The 2Voice place has no channel password ("*"): no doorbell listener.
  assert.deepEqual(
    doorbells.map((client) => client.options.username),
    ['chan3'],
  );
  // Ipercom: gateway first, then the doors on the gateway; 2Voice: the
  // firmware, then the doors on the station itself.
  assert.deepEqual(
    commands.sent.map(({ target, body }) => `${body.type} -> ${target}`),
    [
      'get_gateway_sip_address_req -> sip:out3@sip.urmet',
      'configuration_read_req -> sip:gw3@sip.urmet',
      'get_fw_upgrade_status_req -> sip:station1@sip.urmet',
      'configuration_read_req -> sip:station1@sip.urmet',
    ],
  );
  assert.equal(commands.sent[0].body.channel, 3);
  assert.equal(commands.sent[0].body.response_uri, 'sip:auto@sip.urmet');
  session.stop();
  assert.equal(session.connected(), false);
});

test('the doorbell listener emits one ring per inbound call', async () => {
  const { session, clients } = createSession();
  await session.start({ email: 'me', password: 'pw' });
  const rings = [];
  session.on('ring', (ring) => rings.push(ring));
  clients[1].onInvite({
    headers: { from: '"Street" <sip:panel@sip.urmet>', subject: '{"from":{"id":"mcp"}}' },
    callId: 'c1',
  });
  assert.equal(rings.length, 1);
  assert.equal(rings[0].place.id, 'IPC001-3');
  assert.equal(rings[0].caller, 'Street');
  assert.equal(rings[0].panel, 'mcp');
});

test('the doorbell can be turned off', async () => {
  const { session, clients } = createSession();
  await session.start({ email: 'me', password: 'pw', doorbell: false });
  assert.equal(clients.length, 1, 'only the command connection');
  await session.maintain();
  assert.equal(clients.length, 1, 'and maintain() adds none');
});

test('open sends open_door_req to the gateway with the door and its type', async () => {
  const { session, clients } = createSession();
  await session.start({ email: 'me', password: 'pw' });
  await session.open('IPC001-3', 7, 'door');
  const { target, body } = clients[0].sent.at(-1);
  assert.equal(target, 'sip:gw3@sip.urmet');
  assert.equal(body.type, 'open_door_req');
  assert.equal(body.door_id, 7);
  assert.equal(body.door_type, 'door');
  await assert.rejects(session.open('nope', 7), /Unknown Urmet place/);
  await assert.rejects(session.open('IPC001-3', 7, 'window'), /Unknown door type/);
});

test('a refused opening is retried once on a freshly resolved gateway', async () => {
  let opens = 0;
  let gateways = 0;
  const { session, clients } = createSession({
    places: [CLOUD_PLACES[0]],
    intercom: (target, body) => {
      if (body.type === 'get_gateway_sip_address_req') {
        gateways += 1;
        return { id: body.id, sip_address: `gw${gateways}@sip.urmet` };
      }
      if (body.type === 'configuration_read_req') {
        return { id: body.id, ...residentDoors([]) };
      }
      opens += 1;
      return { id: body.id, result: opens === 1 ? 1 : 0 };
    },
  });
  await session.start({ email: 'me', password: 'pw' });
  await session.open('IPC001-3', 7);
  assert.equal(opens, 2);
  assert.equal(clients[0].sent.at(-1).target, 'sip:gw2@sip.urmet');
});

test('an intercom that never answers fails the opening', async () => {
  const { session } = createSession({
    places: [CLOUD_PLACES[0]],
    intercom: (target, body) =>
      body.type === 'get_gateway_sip_address_req'
        ? { id: body.id, sip_address: 'gw@sip.urmet' }
        : undefined,
  });
  await session.start({ email: 'me', password: 'pw' });
  assert.deepEqual(session.entrancesOf('IPC001-3'), [], 'discovery failure is not fatal');
  await assert.rejects(session.open('IPC001-3', 7), /SIP status 408/);
});

test('a refused SIP registration fails the start', async () => {
  const { session } = createSession();
  session.createSipClient = (options) => {
    const client = new FakeSipClient(options, () => undefined);
    client.registerStatus = 403;
    return client;
  };
  await assert.rejects(
    session.start({ email: 'me', password: 'pw' }),
    /registration failed \(403\)/,
  );
});

test('refresh emits the power changes and logs in again on an expired session', async () => {
  const { session, cloud } = createSession();
  await session.start({ email: 'me', password: 'pw' });
  const home = session.getPlace('IPC001-3');
  const changes = [];
  session.on('power', ({ place, powerDown }) => changes.push([place.id, powerDown]));

  await session.refresh();
  assert.deepEqual(changes, [], 'nothing changed');

  // The cloud now reports the power of Home down, behind an expired session.
  const original = cloud.places.bind(cloud);
  cloud.places = async () =>
    (await original()).map((place) =>
      place.id === 'IPC001-3' ? { ...place, powerDown: true } : place,
    );
  cloud.failPlaces = true;
  await session.refresh();
  assert.equal(cloud.logins, 1, 'logged in again');
  assert.deepEqual(changes, [['IPC001-3', true]]);
  assert.equal(session.getPlace('IPC001-3'), home, 'the place object is kept');
  assert.equal(home.powerDown, true);
});

test('maintain reconnects a dropped command link and doorbell listener', async () => {
  const { session, clients } = createSession();
  await session.start({ email: 'me', password: 'pw' });
  clients[0].close();
  clients[1].close();
  await session.maintain();
  assert.equal(session.connected(), true);
  assert.equal(clients.length, 4, 'a new command link and a new doorbell listener');
  assert.equal(clients[3].options.username, 'chan3');
});
