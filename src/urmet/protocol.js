// -----------------------------------------------------------------------------
// Pure helpers of the Urmet CallMe protocol: no network, no state.
//
// Vocabulary:
//   - a PLACE is one channel of one intercom installation the cloud lists for
//     the account (an apartment on a building's entrance system). It becomes
//     one Gladys device;
//   - an ENTRANCE is an entrance panel of that installation, with a door
//     and/or a gate the place may open;
//   - the commands are JSON bodies carried by SIP MESSAGEs (see sip.js),
//     authenticated by a token derived from the place's channel password.
// -----------------------------------------------------------------------------

import { createHash, randomInt } from 'node:crypto';

// The cloud's placeholder for "no such account": never a real password.
const NO_ACCOUNT = '*';

export const FAMILIES = { IPERCOM: 'ipercom', TWO_VOICE: 'twovoice', UNKNOWN: 'unknown' };

export const DOOR_TYPES = { DOOR: 'door', GATE: 'gate' };

/**
 * Device family from the raw `uid_type` model code of the cloud. It decides
 * where the door requests go: the Ipercom gateway, or the 2Voice station.
 */
export function familyOf(uidType) {
  const model = String(uidType ?? '')
    .toLowerCase()
    .replace(/\s+/g, '');
  if (model === '1060') {
    return FAMILIES.IPERCOM;
  }
  if (
    model === '1083/83' ||
    model.startsWith('1760/') ||
    /^(1083\/58|1722\/58|9854\/58)/.test(model)
  ) {
    return FAMILIES.TWO_VOICE;
  }
  return FAMILIES.UNKNOWN;
}

/**
 * Compare two firmware versions the way the CallMe app does: numbers split
 * on any non-digit, compared left to right, a missing part counting as 0.
 */
export function compareVersions(a, b) {
  const left = String(a).split(/[^0-9]/);
  const right = String(b).split(/[^0-9]/);
  for (let i = 0; i < Math.max(left.length, right.length); i += 1) {
    const x = Number.parseInt(left[i] ?? '', 10) || 0;
    const y = Number.parseInt(right[i] ?? '', 10) || 0;
    if (x !== y) {
      return x < y ? -1 : 1;
    }
  }
  return 0;
}

const TWO_VOICE_GROUPS = {
  '1760/16': ['1760/15', '1760/16', '1760/15U', '1760/16U', '1760/941', '1760/18', '1760/19'],
  '1760/31': ['1760/31', '1760/33', '1760/31U', '1760/33U', '1760/32'],
};

// First firmware of each 2Voice group that answers the door requests.
const TWO_VOICE_DOOR_FIRMWARE = { '1760/16': '1.5.0-13', '1760/31': '5.0.0-4' };

/** 2Voice station group of a `uid_type`, or undefined outside the 1760 family. */
export function twoVoiceGroupOf(uidType) {
  const model = String(uidType ?? '')
    .toUpperCase()
    .replace(/\s+/g, '')
    .replace(/_/g, '/');
  return Object.keys(TWO_VOICE_GROUPS).find((group) => TWO_VOICE_GROUPS[group].includes(model));
}

/** Whether a 2Voice station lists and opens its entrances by message. */
export function twoVoiceSupportsDoors(uidType, firmware) {
  const group = twoVoiceGroupOf(uidType);
  if (!group || !firmware) {
    return false;
  }
  return compareVersions(firmware, TWO_VOICE_DOOR_FIRMWARE[group]) >= 0;
}

/** True when the cloud flags the main power supply of the place as down (bit 0). */
export function isPowerDown(flags) {
  const value = typeof flags === 'string' ? Number.parseInt(flags, 10) : flags;
  return Number.isFinite(value) && (value & 1) === 1;
}

const accountValue = (value) => (value && value !== NO_ACCOUNT ? String(value) : '');

/**
 * Normalize one `get_my_devices` entry into a place.
 * @param {Record<string, unknown>} entry
 */
export function placeFromCloud(entry) {
  const channel = Number.parseInt(entry.channel_number, 10);
  return {
    // Stable identifier of the place: the installation uid (or MAC) and the
    // channel. It is part of the Gladys external ids: never change it.
    id: `${entry.device_uid || entry.Mac_Address}-${entry.channel_number}`.replace(
      /[^A-Za-z0-9-]/g,
      '_',
    ),
    channel,
    name: entry.relation_name || entry.device_name || `APT-${entry.channel_number}`,
    model: String(entry.uid_type ?? ''),
    family: familyOf(entry.uid_type),
    incomingUser: String(entry.channel_id ?? ''),
    incomingPassword: accountValue(entry.credentials),
    outgoingUser: String(entry.out_credentials_username ?? ''),
    powerDown: isPowerDown(entry.flags),
  };
}

/** A SIP URI from an address the cloud gave, with or without its scheme. */
export function sipUri(address) {
  const value = String(address).trim();
  return /^sips?:/i.test(value) ? value : `sip:${value}`;
}

/** Token of a request: sha1(`${ts}$${channelPassword}`), lowercase hex. */
export function requestToken(ts, channelPassword) {
  return createHash('sha1').update(`${ts}$${channelPassword}`).digest('hex');
}

/**
 * JSON body of a CallMe request (version 2).
 * @param {{ type: string, place: { channel: number, incomingPassword: string },
 *   responseUri: string, extra?: object, ts?: number, id?: number }} options
 */
export function buildRequest({ type, place, responseUri, extra, ts, id }) {
  const timestamp = ts ?? Math.floor(Date.now() / 1000);
  return {
    channel: place.channel,
    id: id ?? randomInt(1, 0x7fffffff),
    response_uri: responseUri,
    token: requestToken(timestamp, place.incomingPassword),
    ts: timestamp,
    type,
    version: 2,
    ...extra,
  };
}

/**
 * Entrances of a `configuration_read_req` / `residentDoors` reply. The inner
 * `response` is a JSON string on most gateways, an object on some firmware.
 * @returns {{ id: number, name: string, hasDoor: boolean, hasGate: boolean }[]}
 */
export function parseEntrances(reply) {
  const entrances = [];
  for (const item of reply?.data?.response ?? []) {
    if (item?.type !== 'residentDoors') {
      continue;
    }
    const list = typeof item.response === 'string' ? JSON.parse(item.response) : item.response;
    for (const door of list ?? []) {
      const id = Number(door.id);
      if (!Number.isInteger(id)) {
        continue;
      }
      entrances.push({
        id,
        name: door.device_name || `Entrance ${id}`,
        hasDoor: Boolean(door.door_name),
        hasGate: Boolean(door.gate_name),
      });
    }
  }
  return entrances;
}

/**
 * Who rang, from the INVITE of an entrance panel: the display name of the
 * From header, and the panel id of the JSON Subject header when present
 * (it tells apart the panels of a 2Voice station).
 * @param {Record<string, string>} headers lowercased SIP headers
 */
export function ringCaller(headers) {
  const from = headers.from ?? headers.f ?? '';
  const displayName = /^\s*"?([^"<]*?)"?\s*</.exec(from)?.[1]?.trim() ?? '';
  const user = /sips?:([^@>;]+)@/i.exec(from)?.[1] ?? '';
  let panel = '';
  const subject = headers.subject ?? headers.s;
  if (subject) {
    try {
      const parsed = JSON.parse(subject);
      const caller = parsed?.from;
      if (caller && typeof caller === 'object') {
        panel = String(caller.alias || caller.id || '');
      }
    } catch {
      // Not the JSON Subject of a CallMe panel: no panel id.
    }
  }
  return { caller: displayName || user, panel };
}

/** A random request id, also usable as a SIP tag or branch suffix. */
export function randomToken(length = 16) {
  let out = '';
  while (out.length < length) {
    out += randomInt(0, 0x7fffffff).toString(36);
  }
  return out.slice(0, length);
}
