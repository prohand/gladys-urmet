// -----------------------------------------------------------------------------
// Integration configuration.
//
// The configuration is filled in by the user in Gladys, from the `config_schema`
// declared in `gladys-assistant-integration.json`. The SDK fetches it for you
// (`gladys.getConfig()`) and notifies you of every change through
// `gladys.onConfigUpdated()`.
//
// This module only provides defaults and normalizes the received object, so the
// rest of the code never has to deal with `undefined`.
// -----------------------------------------------------------------------------

// Defaults: they MUST stay consistent with the `default` values declared in the
// `config_schema` of the manifest.
export const DEFAULT_CONFIG = {
  // E-mail and password of the Urmet CallMe app account.
  email: '',
  password: '',
  // Listen to the doorbell rings of the entrance panels.
  doorbell: true,
  // Minutes between two reads of the cloud (place names, main power flag).
  refresh_interval: 10,
};

const MIN_REFRESH_INTERVAL = 2;
const MAX_REFRESH_INTERVAL = 120;

/**
 * Merge the user config with the defaults.
 * @param {Record<string, unknown>} raw config returned by the SDK
 */
export function normalizeConfig(raw = {}) {
  const interval = Number(raw.refresh_interval ?? DEFAULT_CONFIG.refresh_interval);
  return {
    ...DEFAULT_CONFIG,
    ...raw,
    email: String(raw.email ?? '').trim(),
    password: String(raw.password ?? ''),
    // A form may send the boolean as a string; anything but false means true.
    doorbell: raw.doorbell !== false && raw.doorbell !== 'false',
    refresh_interval: Number.isFinite(interval)
      ? Math.min(MAX_REFRESH_INTERVAL, Math.max(MIN_REFRESH_INTERVAL, interval))
      : DEFAULT_CONFIG.refresh_interval,
  };
}

/** True once the account credentials are filled in. */
export function isConfigured(config) {
  return config.email.length > 0 && config.password.length > 0;
}
