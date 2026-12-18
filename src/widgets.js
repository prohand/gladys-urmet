// -----------------------------------------------------------------------------
// Dashboard widget (manifest `widgets`, SDK v0.14+, Gladys 5.1+).
//
// `intercoms`: the state of every intercom (online, main power failure,
// unreachable), the last doorbell rings, and up to four buttons opening a door
// or a gate. An optional `device` setting narrows it to one intercom.
//
// index.js registers `get` with `gladys.onWidgetGet` and `action` with
// `gladys.onWidgetAction`; the service nudges the widget on every ring,
// power change and (re)connection (see refreshWidget in src/service.js).
// -----------------------------------------------------------------------------

import { createLogger, WIDGET_COLORS } from '@gladysassistant/integration-sdk';
import { intercomIds, openingsOf } from './devices/intercom.js';
import { DOOR_TYPES } from './urmet/protocol.js';
import { INTERCOMS_WIDGET, MESSAGES, STATUS } from './service.js';

const logger = createLogger({ name: 'widgets' });

export { INTERCOMS_WIDGET };

// Each button needs its own action key (`open_1`...`open_4`); what it opens
// travels in its `params`.
const OPEN_ACTION_PREFIX = 'open_';
const isOpenAction = (key) => new RegExp(`^${OPEN_ACTION_PREFIX}\\d+$`).test(key);

const MAX_BUTTONS = 4;
const BUTTON_LABEL_MAX = 24;

const TEXTS = {
  online: { en: 'Online', fr: 'En ligne', de: 'Online', es: 'En línea' },
  powerDown: {
    en: 'Main power failure',
    fr: 'Coupure secteur',
    de: 'Stromausfall',
    es: 'Corte de corriente',
  },
  unreachable: { en: 'Unreachable', fr: 'Injoignable', de: 'Nicht erreichbar', es: 'Inaccesible' },
  ring: { en: 'Ring', fr: 'Sonnerie', de: 'Klingeln', es: 'Timbre' },
  noRing: {
    en: 'No doorbell ring since the integration started.',
    fr: 'Aucune sonnerie depuis le démarrage de l’intégration.',
    de: 'Kein Klingeln seit dem Start der Integration.',
    es: 'Ningún timbre desde el inicio de la integración.',
  },
  noIntercom: {
    en: 'No intercom on this Urmet account.',
    fr: 'Aucun interphone sur ce compte Urmet.',
    de: 'Keine Sprechanlage in diesem Urmet-Konto.',
    es: 'Ningún interfono en esta cuenta Urmet.',
  },
  connecting: {
    en: 'Connecting to Urmet…',
    fr: 'Connexion à Urmet…',
    de: 'Verbindung mit Urmet…',
    es: 'Conectando con Urmet…',
  },
};

const DOOR_WORDS = {
  [DOOR_TYPES.DOOR]: { en: 'door', fr: 'porte', de: 'Tür', es: 'puerta' },
  [DOOR_TYPES.GATE]: { en: 'gate', fr: 'portail', de: 'Tor', es: 'portón' },
};

// "Open <entrance> <door>", in the word order of each language.
const OPEN_LABELS = {
  en: (name, word) => `Open ${name} ${word}`,
  fr: (name, word) => `Ouvrir ${word} ${name}`,
  de: (name, word) => `${word} ${name} öffnen`,
  es: (name, word) => `Abrir ${word} ${name}`,
};

const truncate = (text, max) => (text.length > max ? `${text.slice(0, max - 1)}…` : text);

/** "Open Main door", per language, within the 24 characters of a button. */
function openLabel(entrance, doorType) {
  return Object.fromEntries(
    Object.entries(OPEN_LABELS).map(([lang, label]) => [
      lang,
      truncate(label(entrance.name, DOOR_WORDS[doorType][lang]), BUTTON_LABEL_MAX),
    ]),
  );
}

/** "Opened: Main door", per language, for the toast. */
function openedToast(entrance, doorType) {
  return {
    en: `Opened: ${truncate(entrance.name, 100)} (${DOOR_WORDS[doorType].en})`,
    fr: `Ouvert : ${truncate(entrance.name, 100)} (${DOOR_WORDS[doorType].fr})`,
    de: `Geöffnet: ${truncate(entrance.name, 100)} (${DOOR_WORDS[doorType].de})`,
    es: `Abierto: ${truncate(entrance.name, 100)} (${DOOR_WORDS[doorType].es})`,
  };
}

function placeStatus(session, place) {
  if (!session.connected()) {
    return { value: TEXTS.unreachable, color: WIDGET_COLORS.DANGER };
  }
  if (place.powerDown) {
    return { value: TEXTS.powerDown, color: WIDGET_COLORS.WARNING };
  }
  return { value: TEXTS.online, color: WIDGET_COLORS.SUCCESS };
}

function notConnectedContent(service) {
  const message =
    {
      [STATUS.NOT_CONFIGURED]: MESSAGES.notConfigured,
      [STATUS.AUTH_FAILED]: MESSAGES.authFailed,
      [STATUS.CONNECTING]: TEXTS.connecting,
    }[service.status] ?? MESSAGES.connectionFailed;
  return { ttl_seconds: 60, components: [{ type: 'text', text: message, variant: 'body' }] };
}

export const WIDGETS = {
  [INTERCOMS_WIDGET]: {
    async get(service, { settings = {} }) {
      const { session } = service;
      if (!session || service.status !== STATUS.CONNECTED) {
        return notConnectedContent(service);
      }
      const places = session.places.filter(
        (place) =>
          !settings.device || intercomIds(service.gladys, place.id).device === settings.device,
      );
      if (places.length === 0) {
        return { ttl_seconds: 300, components: [{ type: 'text', text: TEXTS.noIntercom }] };
      }
      const placeIds = new Set(places.map((place) => place.id));
      const rings = service.rings.filter((ring) => placeIds.has(ring.placeId));
      const buttons = places
        .flatMap((place) =>
          openingsOf(session.entrancesOf(place.id)).map((opening) => ({ place, ...opening })),
        )
        .slice(0, MAX_BUTTONS)
        .map(({ place, entrance, doorType }, index) => ({
          type: 'button',
          label: openLabel(entrance, doorType),
          icon: 'unlock',
          style: 'primary',
          action: {
            key: `${OPEN_ACTION_PREFIX}${index + 1}`,
            params: {
              device: intercomIds(service.gladys, place.id).device,
              entrance: String(entrance.id),
              door_type: doorType,
            },
            // A dashboard can hang on a wall: ask before opening the building.
            confirm: true,
          },
        }));
      return {
        // Rings, power changes and reconnections nudge the widget: the TTL
        // is only a safety net.
        ttl_seconds: 300,
        components: [
          {
            type: 'status',
            items: places.slice(0, 10).map((place) => ({
              label: truncate(place.name, 40),
              icon: 'bell',
              ...placeStatus(session, place),
            })),
          },
          rings.length > 0
            ? {
                type: 'card-list',
                display: 'list',
                items: rings.map((ring) => ({
                  title: truncate(ring.name, 60),
                  ...(ring.caller || ring.panel
                    ? { subtitle: truncate(ring.panel || ring.caller, 60) }
                    : {}),
                  date: ring.at.toISOString(),
                  badge: { text: TEXTS.ring, color: WIDGET_COLORS.INFO },
                })),
              }
            : { type: 'text', text: TEXTS.noRing, variant: 'caption' },
          ...buttons,
        ],
      };
    },

    // `params` come from the content above, never from user input.
    async action(service, { actionKey, params }) {
      logger.info(`onWidgetAction <- ${INTERCOMS_WIDGET}.${actionKey}`);
      if (!isOpenAction(actionKey)) {
        throw new Error(`Unknown widget action: ${actionKey}`);
      }
      const doorType = params.door_type === DOOR_TYPES.GATE ? DOOR_TYPES.GATE : DOOR_TYPES.DOOR;
      const entrance = await service.openEntrance(params.device, params.entrance, doorType);
      return openedToast(entrance, doorType);
    },
  },
};
