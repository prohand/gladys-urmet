// -----------------------------------------------------------------------------
// Device registry.
//
// The Urmet integration has a single device type, the intercom
// (src/devices/intercom.js): one device per place of the account, built from
// what the CallMe session discovered. This module turns the session into the
// discovery payload and routes a Gladys command back to the right entrance.
// -----------------------------------------------------------------------------

import { DEVICE_TRANSPORTS } from '@gladysassistant/integration-sdk';
import { buildIntercomDevice, intercomIds, parseEntranceFeature } from './intercom.js';

// Every scene trigger key the integration fires: each one must be declared in
// the manifest `scene_triggers` field, or the core answers 404 (see the tests).
export const SCENE_TRIGGERS = {
  DOORBELL_RING: 'doorbell_ring',
  POWER_SUPPLY_CHANGED: 'power_supply_changed',
};
export const SCENE_TRIGGER_KEYS = Object.values(SCENE_TRIGGERS);

/**
 * Discovery payload: one intercom device per place of the session.
 * @param {object} gladys
 * @param {import('../urmet/session.js').UrmetSession | undefined} session
 */
export function buildDiscoveredDevices(gladys, session) {
  if (!session) {
    return [];
  }
  return session.places.map((place) =>
    buildIntercomDevice(gladys, place, session.entrancesOf(place.id)),
  );
}

/** The place behind a Gladys device external id, or undefined. */
export function findPlaceByDevice(gladys, session, deviceExternalId) {
  return session?.places.find((place) => intercomIds(gladys, place.id).device === deviceExternalId);
}

/**
 * Route a Gladys command on an intercom feature to the entrance it opens.
 * @returns {{ place: object, entranceId: number, doorType: string }}
 */
export function resolveCommand(gladys, session, device, feature) {
  const place = findPlaceByDevice(gladys, session, device.external_id);
  if (!place) {
    throw new Error(`Unknown Urmet intercom ${device.external_id}`);
  }
  const target = parseEntranceFeature(device.external_id, feature.external_id);
  if (!target) {
    throw new Error(`The feature ${feature.external_id} cannot be controlled`);
  }
  return { place, ...target };
}

/**
 * Badge of each intercom: `cloud` while the CallMe link is up, `unreachable`
 * otherwise; degraded when the cloud reports the main power supply down.
 */
export function buildTransportEntries(gladys, session) {
  if (!session) {
    return [];
  }
  const transport = session.connected() ? DEVICE_TRANSPORTS.CLOUD : DEVICE_TRANSPORTS.UNREACHABLE;
  return session.places.map((place) => {
    const entry = { external_id: intercomIds(gladys, place.id).device, transport };
    if (place.powerDown) {
      return {
        ...entry,
        degraded: true,
        message: {
          en: 'Urmet reports a main power failure on this intercom.',
          fr: "Urmet signale une coupure de l'alimentation principale de cet interphone.",
          de: 'Urmet meldet einen Ausfall der Hauptstromversorgung dieser Sprechanlage.',
          es: 'Urmet informa de un corte de la alimentación principal de este interfono.',
        },
      };
    }
    return entry;
  });
}
