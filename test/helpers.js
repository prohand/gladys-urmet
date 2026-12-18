// Test doubles shared by the tests: no network, ever.

import { EventEmitter } from 'node:events';
import { placeFromCloud } from '../src/urmet/protocol.js';

/** Two `get_my_devices` entries: an Ipercom apartment and a 2Voice one. */
export const CLOUD_PLACES = [
  {
    device_uid: 'IPC001',
    channel_number: '3',
    channel_id: 'chan3',
    credentials: 'channel-secret',
    out_credentials_username: 'out3',
    uid_type: '1060',
    relation_name: 'Home',
    flags: 0,
  },
  {
    device_uid: '2V-77',
    channel_number: '1',
    channel_id: 'chan1',
    credentials: '*',
    out_credentials_username: 'station1',
    uid_type: '1760/16',
    device_name: 'Holiday house',
    flags: '1',
  },
];

export const ENTRANCES = {
  'IPC001-3': [
    { id: 7, name: 'Main', hasDoor: true, hasGate: true },
    { id: 8, name: 'Garage', hasDoor: true, hasGate: false },
  ],
};

/** A CallMe session double, driven by the tests. */
export class FakeSession extends EventEmitter {
  constructor({ places = CLOUD_PLACES.map(placeFromCloud), entrances = ENTRANCES, fail } = {}) {
    super();
    this.places = places;
    this.entrances = new Map(Object.entries(entrances));
    this.fail = fail;
    this.isConnected = false;
    this.opened = [];
    this.startOptions = undefined;
    this.stopped = false;
    this.refreshes = 0;
  }

  async start(options) {
    this.startOptions = options;
    if (this.fail) {
      throw this.fail;
    }
    this.isConnected = true;
  }

  stop() {
    this.stopped = true;
    this.isConnected = false;
  }

  connected() {
    return this.isConnected;
  }

  entrancesOf(placeId) {
    return this.entrances.get(placeId) ?? [];
  }

  async open(placeId, entranceId, doorType) {
    if (this.openError) {
      throw this.openError;
    }
    this.opened.push({ placeId, entranceId, doorType });
  }

  async refresh() {
    this.refreshes += 1;
    return this.places;
  }

  async maintain() {}
}

/** A fetch Response double. */
export function response(status, { body = '', json, cookies = [] } = {}) {
  return {
    status,
    headers: { getSetCookie: () => cookies },
    text: async () => body,
    json: async () => json,
  };
}

/**
 * A SipClient double for the session tests: answers each command with the
 * reply `respond(target, body)` returns.
 */
export class FakeSipClient {
  constructor(options, respond) {
    this.options = options;
    this.password = options.password;
    this.respond = respond;
    this.sent = [];
    this.isAlive = false;
    this.registerStatus = 200;
    this.onInvite = undefined;
  }

  async connect() {
    this.isAlive = true;
  }

  async register() {
    return this.registerStatus;
  }

  alive() {
    return this.isAlive;
  }

  close() {
    this.isAlive = false;
  }

  keepalive() {}

  dueForRegister() {
    return false;
  }

  async sendCommand(target, body) {
    this.sent.push({ target, body });
    const reply = await this.respond(target, body);
    return reply === undefined ? { status: 408, reply: null } : { status: 200, reply };
  }
}
