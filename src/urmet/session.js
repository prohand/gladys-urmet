// -----------------------------------------------------------------------------
// The CallMe session of one Urmet account.
//
//   cloud login -> SIP account + places -> SIP registration (commands)
//               -> entrances of every place (gateway or station requests)
//               -> one doorbell listener per place (its channel account)
//
// Events:
//   - 'ring'  { place, caller, panel }  an entrance panel rang the place
//   - 'power' { place, powerDown }      the cloud flag of the place's main
//                                       power supply changed (see refresh())
// -----------------------------------------------------------------------------

import { EventEmitter } from 'node:events';
import { createLogger } from '@gladysassistant/integration-sdk';
import { UrmetCloud } from './cloud.js';
import { SipClient } from './sip.js';
import {
  DOOR_TYPES,
  FAMILIES,
  buildRequest,
  parseEntrances,
  randomToken,
  ringCaller,
  sipUri,
  twoVoiceGroupOf,
  twoVoiceSupportsDoors,
} from './protocol.js';

const logger = createLogger({ name: 'urmet-session' });

export class UrmetSession extends EventEmitter {
  /**
   * @param {{ cloud?: UrmetCloud, createSipClient?: (options: object) => SipClient }} [options]
   *   both injected by the tests.
   */
  constructor({ cloud, createSipClient } = {}) {
    super();
    this.cloud = cloud ?? new UrmetCloud();
    this.createSipClient = createSipClient ?? ((options) => new SipClient(options));
    this.credentials = undefined;
    this.account = undefined;
    this.places = [];
    this.entrances = new Map();
    this.gateways = new Map();
    this.sip = undefined;
    this.doorbells = new Map();
    this.listenDoorbell = true;
  }

  /**
   * Log in, register and discover. Throws when the account cannot be reached
   * at all; a place whose entrances cannot be read keeps its doorbell.
   */
  async start({ email, password, doorbell = true }) {
    this.credentials = { email, password };
    this.listenDoorbell = doorbell;
    this.account = await this.cloud.connect(email, password);
    this.places = await this.cloud.places();
    logger.info(`${this.places.length} Urmet place(s) on the account`);
    await this.connectSip();
    await this.discoverEntrances();
    if (doorbell) {
      await this.startDoorbells();
    }
  }

  stop() {
    this.sip?.close();
    for (const client of this.doorbells.values()) {
      client.close();
    }
    this.doorbells.clear();
  }

  /** True while the command connection is registered. */
  connected() {
    return Boolean(this.sip?.alive());
  }

  getPlace(placeId) {
    return this.places.find((place) => place.id === placeId);
  }

  entrancesOf(placeId) {
    return this.entrances.get(placeId) ?? [];
  }

  sipOptions(username, password) {
    return {
      host: this.account.realm,
      username,
      password,
      realm: this.account.realm,
    };
  }

  get responseUri() {
    return `sip:${this.account.username}@${this.account.realm}`;
  }

  async connectSip() {
    this.sip?.close();
    this.sip = this.createSipClient(this.sipOptions(this.account.username, this.account.password));
    await this.sip.connect();
    const status = await this.sip.register();
    if (status !== 200) {
      this.sip.close();
      throw new Error(`The Urmet SIP registration failed (${status || 'no answer'})`);
    }
    logger.info('Registered on the Urmet SIP service');
  }

  // --- Commands ---------------------------------------------------------------

  async command(place, target, type, extra) {
    if (!this.connected()) {
      throw new Error('Not connected to the Urmet service');
    }
    const body = buildRequest({ type, place, responseUri: this.responseUri, extra });
    const { status, reply } = await this.sip.sendCommand(target, body);
    if (status < 200 || status >= 300) {
      throw new Error(`${type}: SIP status ${status || 'no answer'}`);
    }
    if (!reply) {
      throw new Error(`${type}: no reply from the intercom`);
    }
    return reply;
  }

  /** Where the door requests of a place go: its gateway (Ipercom) or its station (2Voice). */
  async doorTarget(place, force = false) {
    const station = sipUri(`${place.outgoingUser}@${this.account.realm}`);
    if (place.family === FAMILIES.TWO_VOICE) {
      return station;
    }
    if (!force && this.gateways.has(place.id)) {
      return this.gateways.get(place.id);
    }
    const reply = await this.command(place, station, 'get_gateway_sip_address_req');
    if (!reply.sip_address) {
      throw new Error('The Urmet gateway address could not be resolved');
    }
    const gateway = sipUri(reply.sip_address);
    this.gateways.set(place.id, gateway);
    return gateway;
  }

  /** Whether the place can list and open its entrances by message. */
  async supportsDoors(place) {
    if (!place.outgoingUser) {
      return false;
    }
    if (place.family === FAMILIES.IPERCOM) {
      return true;
    }
    if (place.family === FAMILIES.TWO_VOICE && twoVoiceGroupOf(place.model)) {
      const station = sipUri(`${place.outgoingUser}@${this.account.realm}`);
      const reply = await this.command(place, station, 'get_fw_upgrade_status_req');
      return twoVoiceSupportsDoors(place.model, reply.fw_version);
    }
    return false;
  }

  async discoverEntrances(places = this.places) {
    for (const place of places) {
      try {
        if (!(await this.supportsDoors(place))) {
          logger.info(
            `Place ${place.id} (model ${place.model || '?'}): no entrance opened by message`,
          );
          this.entrances.set(place.id, []);
          continue;
        }
        const target = await this.doorTarget(place);
        const reply = await this.command(place, target, 'configuration_read_req', {
          data: { request: [{ id: Number.parseInt(randomToken(6), 36), type: 'residentDoors' }] },
        });
        if (reply.result !== 0) {
          throw new Error(`entrance list refused (result ${reply.result})`);
        }
        this.entrances.set(place.id, parseEntrances(reply));
        logger.info(`Place ${place.id}: ${this.entrancesOf(place.id).length} entrance(s)`);
      } catch (err) {
        // Keep the entrances found earlier: a panel offline for a moment
        // must not remove the door buttons.
        logger.warn(`Place ${place.id}: entrance discovery failed (${err.message})`);
      }
    }
  }

  /**
   * Open the door or the gate of an entrance. Retries once on a freshly
   * resolved gateway (the gateway of an installation can move).
   */
  async open(placeId, entranceId, doorType = DOOR_TYPES.DOOR) {
    const place = this.getPlace(placeId);
    if (!place) {
      throw new Error(`Unknown Urmet place ${placeId}`);
    }
    if (!Object.values(DOOR_TYPES).includes(doorType)) {
      throw new Error(`Unknown door type ${doorType}`);
    }
    const extra = { door_id: Number(entranceId), door_type: doorType };
    let lastError;
    for (const force of [false, true]) {
      try {
        const target = await this.doorTarget(place, force);
        const reply = await this.command(place, target, 'open_door_req', extra);
        if (reply.result === 0) {
          logger.info(`Opened the ${doorType} of entrance ${entranceId} (place ${placeId})`);
          return;
        }
        lastError = new Error(`The intercom refused to open (result ${reply.result})`);
      } catch (err) {
        lastError = err;
      }
    }
    throw lastError;
  }

  // --- Doorbell -----------------------------------------------------------------

  async startDoorbells() {
    for (const place of this.places) {
      if (!place.incomingUser || !place.incomingPassword) {
        logger.warn(`Place ${place.id} has no channel account: no doorbell`);
        continue;
      }
      await this.connectDoorbell(place);
    }
  }

  async connectDoorbell(place) {
    this.doorbells.get(place.id)?.close();
    const client = this.createSipClient(
      this.sipOptions(place.incomingUser, place.incomingPassword),
    );
    client.onInvite = ({ headers }) => {
      const { caller, panel } = ringCaller(headers);
      logger.info(`Doorbell ring on place ${place.id}`);
      this.emit('ring', { place, caller, panel });
    };
    this.doorbells.set(place.id, client);
    try {
      await client.connect();
      const status = await client.register();
      if (status !== 200) {
        throw new Error(`registration ${status || 'unanswered'}`);
      }
    } catch (err) {
      // Retried by maintain().
      client.close();
      logger.warn(`Doorbell of place ${place.id} not available yet (${err.message})`);
    }
  }

  // --- Upkeep -------------------------------------------------------------------

  /**
   * Keep the SIP links alive: CRLF keepalive, re-REGISTER at half the granted
   * expiry, reconnect a dropped link. Called every few tens of seconds.
   */
  async maintain() {
    if (!this.account) {
      return;
    }
    if (this.sip?.alive()) {
      this.sip.keepalive();
      if (this.sip.dueForRegister() && (await this.sip.register()) !== 200) {
        this.sip.close();
      }
    } else {
      await this.connectSip();
    }
    if (!this.listenDoorbell) {
      return;
    }
    for (const place of this.places) {
      const client = this.doorbells.get(place.id);
      if (!place.incomingUser || !place.incomingPassword) {
        continue;
      }
      if (!client?.alive() || client.password !== place.incomingPassword) {
        await this.connectDoorbell(place);
      } else {
        client.keepalive();
        if (client.dueForRegister() && (await client.register()) !== 200) {
          client.close();
        }
      }
    }
  }

  /**
   * Re-read the places from the cloud (names, channel credentials, main power
   * flag), logging in again when the session expired. Emits 'power' on every
   * change of the power flag.
   */
  async refresh() {
    let places;
    try {
      places = await this.cloud.places();
    } catch {
      await this.cloud.login(this.credentials.email, this.credentials.password);
      places = await this.cloud.places();
    }
    const previous = new Map(this.places.map((place) => [place.id, place]));
    // Update the known places in place, so the doorbell listeners see the
    // fresh credentials; places the cloud no longer lists are dropped.
    this.places = places.map((fresh) => {
      const known = previous.get(fresh.id);
      if (!known) {
        return fresh;
      }
      const powerChanged = known.powerDown !== fresh.powerDown;
      Object.assign(known, fresh);
      if (powerChanged) {
        this.emit('power', { place: known, powerDown: known.powerDown });
      }
      return known;
    });
    const added = this.places.filter((place) => !previous.has(place.id));
    if (added.length > 0) {
      // Their doorbell listeners are started by the next maintain().
      await this.discoverEntrances(added);
    }
    return this.places;
  }
}
