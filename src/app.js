// -----------------------------------------------------------------------------
// SDK handlers of the integration, registered on a Gladys client by index.js
// (and on the fake Gladys of the SDK by the tests). Handlers are registered
// BEFORE connect(); none of them holds Urmet logic: they delegate to the
// service (src/service.js), the scene actions and the widget.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { SCENE_ACTIONS } from './scenes.js';
import { WIDGETS } from './widgets.js';

const logger = createLogger({ name: 'app' });

/**
 * @param {object} gladys the SDK client
 * @param {import('./service.js').UrmetService} service
 */
export function registerHandlers(gladys, service) {
  // Discovery: the intercoms of the account, as the session knows them.
  gladys.onScanRequest(async () => {
    await service.publishDevices();
  });

  // A door/gate push button pressed in Gladys.
  gladys.onSetValue(async (device, feature, value) => {
    logger.info(`onSetValue <- ${feature.external_id}`);
    await service.setValue(device, feature, value);
  });

  // Configuration screen button.
  gladys.onAction('test_connection', () => service.testConnection());

  for (const [key, handler] of Object.entries(SCENE_ACTIONS)) {
    gladys.onSceneAction(key, (fields) => handler(service, { fields }));
  }

  for (const [key, widget] of Object.entries(WIDGETS)) {
    gladys.onWidgetGet(key, (request) => widget.get(service, request));
    gladys.onWidgetAction(key, (actionKey, params, { settings }) =>
      widget.action(service, { actionKey, params, settings }),
    );
  }

  // New credentials or options: restart the session if the account changed.
  gladys.onConfigUpdated(async (config) => {
    logger.info('Configuration updated');
    await service.applyConfig(config);
  });

  // (Re)connected to Gladys: read the configuration, then start the session
  // or, when it already runs, re-publish what Gladys may have missed.
  gladys.on('connected', async () => {
    try {
      await service.applyConfig(await gladys.getConfig());
    } catch (err) {
      logger.error('Post-connection initialization failed', err);
    }
  });
}
