// -----------------------------------------------------------------------------
// Device type: URMET INTERCOM
//
// One Gladys device per place of the Urmet account (one apartment channel of
// an intercom installation), with:
//   - a `doorbell` feature (doorbell/ring), set to 1 when an entrance panel
//     rings the place, back to 0 a few seconds later;
//   - one `door-<id>` and/or `gate-<id>` push button per entrance the place
//     can open. A press releases the latch (a buzz-open): there is no
//     locked/unlocked state to read back.
// Every feature carries `name`, `min`, `max`, `read_only` and `has_feedback`:
// Gladys stores them NOT NULL.
// -----------------------------------------------------------------------------

import { DEVICE_FEATURE_CATEGORIES, DEVICE_FEATURE_TYPES } from '@gladysassistant/integration-sdk';
import { DOOR_TYPES } from '../urmet/protocol.js';

export const DEVICE_TYPE = 'intercom';

export const FEATURE = { DOORBELL: 'doorbell' };

const DOOR_LABELS = { [DOOR_TYPES.DOOR]: 'door', [DOOR_TYPES.GATE]: 'gate' };

/** External ids of the device of a place. The place id is the platform id. */
export function intercomIds(gladys, placeId) {
  return gladys.externalIds(DEVICE_TYPE, placeId);
}

/** Feature key of the door or gate of an entrance, e.g. `door-7`. */
export function entranceFeatureKey(doorType, entranceId) {
  return `${doorType}-${entranceId}`;
}

/**
 * Parse a feature external id of an intercom back to its entrance, or
 * undefined for any other feature.
 * @returns {{ doorType: string, entranceId: number } | undefined}
 */
export function parseEntranceFeature(deviceExternalId, featureExternalId) {
  const prefix = `${deviceExternalId}:`;
  if (!featureExternalId.startsWith(prefix)) {
    return undefined;
  }
  const match = /^(door|gate)-(\d+)$/.exec(featureExternalId.slice(prefix.length));
  return match ? { doorType: match[1], entranceId: Number(match[2]) } : undefined;
}

/** Door and gate openings of the entrances of a place, in display order. */
export function openingsOf(entrances) {
  return entrances.flatMap((entrance) => [
    ...(entrance.hasDoor ? [{ entrance, doorType: DOOR_TYPES.DOOR }] : []),
    ...(entrance.hasGate ? [{ entrance, doorType: DOOR_TYPES.GATE }] : []),
  ]);
}

/**
 * Discovery payload of the device of a place.
 * @param {object} gladys
 * @param {{ id: string, name: string, model: string }} place
 * @param {{ id: number, name: string, hasDoor: boolean, hasGate: boolean }[]} entrances
 */
export function buildIntercomDevice(gladys, place, entrances) {
  const ids = intercomIds(gladys, place.id);
  return {
    name: `Urmet ${place.name}`,
    external_id: ids.device,
    model: place.model || undefined,
    features: [
      {
        name: 'Doorbell',
        external_id: ids.feature(FEATURE.DOORBELL),
        category: DEVICE_FEATURE_CATEGORIES.DOORBELL,
        type: DEVICE_FEATURE_TYPES.DOORBELL.RING,
        min: 0,
        max: 1,
        read_only: true,
        has_feedback: false,
        keep_history: true,
      },
      ...openingsOf(entrances).map(({ entrance, doorType }) => ({
        name: `${entrance.name} ${DOOR_LABELS[doorType]}`,
        external_id: ids.feature(entranceFeatureKey(doorType, entrance.id)),
        category: DEVICE_FEATURE_CATEGORIES.BUTTON,
        type: DEVICE_FEATURE_TYPES.BUTTON.PUSH,
        min: 0,
        max: 1,
        read_only: false,
        // A buzz-open: the intercom confirms the order, not a lasting state.
        has_feedback: false,
        keep_history: false,
      })),
    ],
  };
}
