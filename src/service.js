// -----------------------------------------------------------------------------
// The Urmet service: what index.js wires to the SDK.
//
// It owns the CallMe session of the configured account, publishes its
// intercoms to Gladys, turns the doorbell rings and the power changes into
// states and scene events, and runs the openings asked by Gladys (device
// command, scene action, widget button, Configuration screen).
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { isConfigured, normalizeConfig } from './config.js';
import {
  SCENE_TRIGGERS,
  buildDiscoveredDevices,
  buildTransportEntries,
  findPlaceByDevice,
  resolveCommand,
} from './devices/index.js';
import { FEATURE, intercomIds, openingsOf } from './devices/intercom.js';
import { UrmetAuthError } from './urmet/cloud.js';
import { DOOR_TYPES } from './urmet/protocol.js';
import { UrmetSession } from './urmet/session.js';

const logger = createLogger({ name: 'urmet' });

// The doorbell feature goes back to 0 this long after a ring.
export const RING_RESET_MS = 5_000;
// Keepalive / re-registration cadence of the SIP links.
export const MAINTENANCE_INTERVAL_MS = 25_000;
// Delay before trying again after a failed connection.
export const RETRY_DELAY_MS = 5 * 60_000;
// Rings remembered for the dashboard widget.
const RING_HISTORY_SIZE = 8;

// Key of the dashboard widget (manifest `widgets`), see src/widgets.js.
export const INTERCOMS_WIDGET = 'intercoms';

export const STATUS = {
  NOT_CONFIGURED: 'not_configured',
  CONNECTING: 'connecting',
  CONNECTED: 'connected',
  AUTH_FAILED: 'auth_failed',
  ERROR: 'error',
};

export const MESSAGES = {
  notConfigured: {
    en: 'Enter the e-mail and password of your Urmet CallMe account.',
    fr: 'Saisissez l’e-mail et le mot de passe de votre compte Urmet CallMe.',
    de: 'Geben Sie die E-Mail-Adresse und das Passwort Ihres Urmet-CallMe-Kontos ein.',
    es: 'Introduzca el correo y la contraseña de su cuenta Urmet CallMe.',
  },
  authFailed: {
    en: 'Urmet refused the e-mail or the password.',
    fr: 'Urmet a refusé l’e-mail ou le mot de passe.',
    de: 'Urmet hat die E-Mail-Adresse oder das Passwort abgelehnt.',
    es: 'Urmet rechazó el correo o la contraseña.',
  },
  connectionFailed: {
    en: 'Cannot reach the Urmet service, new attempt in 5 minutes.',
    fr: 'Service Urmet injoignable, nouvel essai dans 5 minutes.',
    de: 'Urmet-Dienst nicht erreichbar, neuer Versuch in 5 Minuten.',
    es: 'Servicio Urmet inaccesible, nuevo intento en 5 minutos.',
  },
};

/** "Connected: 2 intercoms, 3 entrances", in the four languages. */
function connectedMessage(intercoms, entrances) {
  return {
    en: `Connected: ${intercoms} intercom(s), ${entrances} entrance(s) to open.`,
    fr: `Connecté : ${intercoms} interphone(s), ${entrances} entrée(s) à ouvrir.`,
    de: `Verbunden: ${intercoms} Sprechanlage(n), ${entrances} Eingang/Eingänge zum Öffnen.`,
    es: `Conectado: ${intercoms} interfono(s), ${entrances} entrada(s) para abrir.`,
  };
}

/** Configuration keys that require a new CallMe session when they change. */
const SESSION_KEYS = ['email', 'password', 'doorbell'];

export class UrmetService {
  /**
   * @param {object} gladys the SDK client (or the fake Gladys of the tests)
   * @param {{ createSession?: () => UrmetSession }} [options]
   */
  constructor(gladys, { createSession = () => new UrmetSession() } = {}) {
    this.gladys = gladys;
    this.createSession = createSession;
    this.config = normalizeConfig();
    this.session = undefined;
    this.status = STATUS.NOT_CONFIGURED;
    this.rings = [];
    this.timers = [];
    this.ringResets = new Map();
    this.starting = undefined;
  }

  // --- Lifecycle ---------------------------------------------------------------

  /**
   * Apply a configuration: (re)start the session when the account changed,
   * else only re-arm the refresh timer and re-publish.
   */
  async applyConfig(rawConfig) {
    const next = normalizeConfig(rawConfig);
    const sameSession = this.session && SESSION_KEYS.every((key) => next[key] === this.config[key]);
    this.config = next;
    if (sameSession && this.status === STATUS.CONNECTED) {
      this.armTimers();
      await this.publishAll();
      return;
    }
    await this.start();
  }

  /** Start (or restart) the session of the configured account. Never throws. */
  async start() {
    this.stop();
    if (!isConfigured(this.config)) {
      this.status = STATUS.NOT_CONFIGURED;
      await this.reportStatus(false, MESSAGES.notConfigured);
      await this.publishAll().catch((err) => logger.warn(`Publication failed: ${err.message}`));
      return;
    }
    const session = this.createSession();
    this.session = session;
    this.status = STATUS.CONNECTING;
    session.on('ring', (event) => this.onRing(event).catch((err) => logger.error('Ring', err)));
    session.on('power', (event) =>
      this.onPowerChange(event).catch((err) => logger.error('Power change', err)),
    );
    try {
      await session.start({
        email: this.config.email,
        password: this.config.password,
        doorbell: this.config.doorbell,
      });
    } catch (err) {
      if (this.session === session) {
        await this.onStartFailure(session, err);
      }
      return;
    }
    if (this.session !== session) {
      return; // stopped meanwhile
    }
    this.status = STATUS.CONNECTED;
    this.armTimers();
    // A Gladys hiccup must not cost the Urmet session: the next refresh
    // (or the next Gladys connection) publishes again.
    await this.publishAll().catch((err) => logger.warn(`Publication failed: ${err.message}`));
    await this.reportStatus(true);
  }

  async onStartFailure(session, err) {
    session.stop();
    const authFailed = err instanceof UrmetAuthError;
    this.status = authFailed ? STATUS.AUTH_FAILED : STATUS.ERROR;
    logger.error(`Urmet connection failed: ${err.message}`);
    await this.reportStatus(false, authFailed ? MESSAGES.authFailed : MESSAGES.connectionFailed);
    // A refused password waits for a new configuration; anything else retries.
    if (!authFailed) {
      this.timers.push(setTimeout(() => this.start(), RETRY_DELAY_MS));
    }
    this.refreshWidget();
  }

  stop() {
    for (const timer of this.timers) {
      clearTimeout(timer);
      clearInterval(timer);
    }
    this.timers = [];
    for (const timer of this.ringResets.values()) {
      clearTimeout(timer);
    }
    this.ringResets.clear();
    this.session?.removeAllListeners?.();
    this.session?.stop();
    this.session = undefined;
  }

  armTimers() {
    for (const timer of this.timers) {
      clearInterval(timer);
      clearTimeout(timer);
    }
    let busy = false;
    const maintenance = setInterval(async () => {
      if (busy || !this.session) {
        return;
      }
      busy = true;
      const wasConnected = this.session.connected();
      try {
        await this.session.maintain();
      } catch (err) {
        logger.warn(`Urmet link upkeep failed: ${err.message}`);
      } finally {
        busy = false;
      }
      if (this.session && wasConnected !== this.session.connected()) {
        await this.publishTransports().catch(() => {});
      }
    }, MAINTENANCE_INTERVAL_MS);
    const refresh = setInterval(
      () => this.refresh().catch((err) => logger.warn(`Urmet refresh failed: ${err.message}`)),
      this.config.refresh_interval * 60_000,
    );
    this.timers = [maintenance, refresh];
  }

  /** Freshness nudge: the widget content follows the session. */
  refreshWidget() {
    this.gladys.requestWidgetRefresh(INTERCOMS_WIDGET);
  }

  async reportStatus(connected, message) {
    try {
      await this.gladys.setConnectionStatus(connected, message);
    } catch (err) {
      logger.warn(`Cannot report the connection status: ${err.message}`);
    }
  }

  // --- Publication --------------------------------------------------------------

  devices() {
    return buildDiscoveredDevices(this.gladys, this.session);
  }

  async publishDevices() {
    await this.gladys.publishDiscoveredDevices(this.devices());
  }

  async publishTransports() {
    const entries = buildTransportEntries(this.gladys, this.session);
    if (entries.length > 0) {
      await this.gladys.publishTransports(entries);
    }
  }

  async publishAll() {
    await this.publishDevices();
    await this.publishTransports();
    this.refreshWidget();
  }

  /** Re-read the cloud, re-publish, and summarize for the scene action. */
  async refresh() {
    if (!this.session || this.status !== STATUS.CONNECTED) {
      return { connected: false, intercoms: 0, power_failures: 0 };
    }
    const places = await this.session.refresh();
    await this.publishAll();
    return {
      connected: this.session.connected(),
      intercoms: places.length,
      power_failures: places.filter((place) => place.powerDown).length,
    };
  }

  // --- Events -------------------------------------------------------------------

  async onRing({ place, caller, panel }) {
    const ids = intercomIds(this.gladys, place.id);
    const featureId = ids.feature(FEATURE.DOORBELL);
    this.rings.unshift({ placeId: place.id, name: place.name, caller, panel, at: new Date() });
    this.rings.length = Math.min(this.rings.length, RING_HISTORY_SIZE);

    await this.gladys.publishState(featureId, 1);
    clearTimeout(this.ringResets.get(featureId));
    this.ringResets.set(
      featureId,
      setTimeout(() => {
        this.ringResets.delete(featureId);
        this.gladys
          .publishState(featureId, 0)
          .catch((err) => logger.warn(`Doorbell reset failed: ${err.message}`));
      }, RING_RESET_MS),
    );
    // One event per ring (the SIP client drops the retransmitted INVITEs).
    await this.gladys.publishSceneEvent(SCENE_TRIGGERS.DOORBELL_RING, {
      device: ids.device,
      intercom: place.name,
      caller: caller || null,
      panel: panel || null,
    });
    this.refreshWidget();
  }

  async onPowerChange({ place, powerDown }) {
    logger.warn(`Main power of place ${place.id}: ${powerDown ? 'lost' : 'restored'}`);
    await this.gladys.publishSceneEvent(SCENE_TRIGGERS.POWER_SUPPLY_CHANGED, {
      device: intercomIds(this.gladys, place.id).device,
      intercom: place.name,
      state: powerDown ? 'lost' : 'restored',
    });
    await this.publishTransports();
    this.refreshWidget();
  }

  // --- Commands -----------------------------------------------------------------

  requireSession() {
    if (!this.session || this.status !== STATUS.CONNECTED) {
      throw new Error('The Urmet integration is not connected');
    }
    return this.session;
  }

  /** Gladys command on a door/gate push button. */
  async setValue(device, feature, value) {
    const session = this.requireSession();
    const { place, entranceId, doorType } = resolveCommand(this.gladys, session, device, feature);
    // A push button only acts on a press: 0 is the release of the button.
    if (Number(value) !== 1) {
      return;
    }
    await session.open(place.id, entranceId, doorType);
  }

  /**
   * Find an opening of an intercom from a free reference: an entrance id or
   * name (case-insensitive); empty = the first entrance with that door type.
   */
  findOpening(deviceExternalId, reference, doorType = DOOR_TYPES.DOOR) {
    const session = this.requireSession();
    const place = findPlaceByDevice(this.gladys, session, deviceExternalId);
    if (!place) {
      throw new Error(`Unknown Urmet intercom ${deviceExternalId}`);
    }
    const ref = String(reference ?? '')
      .trim()
      .toLowerCase();
    const opening = openingsOf(session.entrancesOf(place.id)).find(
      ({ entrance, doorType: type }) =>
        type === doorType &&
        (ref === '' || String(entrance.id) === ref || entrance.name.toLowerCase() === ref),
    );
    if (!opening) {
      throw new Error(`No ${doorType} "${reference ?? ''}" on ${place.name}`);
    }
    return { place, entrance: opening.entrance, doorType };
  }

  /** Open an entrance of an intercom; resolves the opened entrance. */
  async openEntrance(deviceExternalId, reference, doorType = DOOR_TYPES.DOOR) {
    const { place, entrance } = this.findOpening(deviceExternalId, reference, doorType);
    await this.session.open(place.id, entrance.id, doorType);
    return entrance;
  }

  /** Configuration screen button: a short report of the connection. */
  async testConnection() {
    if (!isConfigured(this.config)) {
      return MESSAGES.notConfigured;
    }
    if (this.status !== STATUS.CONNECTED) {
      await this.start();
    }
    if (this.status === STATUS.AUTH_FAILED) {
      return MESSAGES.authFailed;
    }
    if (this.status !== STATUS.CONNECTED) {
      throw new Error(MESSAGES.connectionFailed.en);
    }
    await this.refresh();
    const entrances = this.session.places.reduce(
      (count, place) => count + this.session.entrancesOf(place.id).length,
      0,
    );
    return connectedMessage(this.session.places.length, entrances);
  }
}
