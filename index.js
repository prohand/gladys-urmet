// -----------------------------------------------------------------------------
// Entry point of the Urmet integration for Gladys.
//
// SDK wiring only: instantiate the SDK (connection, auth, reconnection are
// handled for you), register the handlers BEFORE connect(), connect. The
// Urmet logic lives in src/ (service, CallMe session, devices, scenes, widget).
//
// Environment variables provided by the Gladys supervisor to the container
// (read by the SDK): GLADYS_HOST_API_URL, GLADYS_INTEGRATION_TOKEN,
// GLADYS_INTEGRATION_SELECTOR.
// -----------------------------------------------------------------------------

import { GladysIntegration, logger } from '@gladysassistant/integration-sdk';
import { registerHandlers } from './src/app.js';
import { UrmetService } from './src/service.js';

const gladys = new GladysIntegration();
const service = new UrmetService(gladys);

registerHandlers(gladys, service);

// SIGTERM/SIGINT from the supervisor: close the SIP links, then disconnect.
gladys.handleShutdown((signal) => {
  logger.info(`Received ${signal} -> graceful shutdown`);
  service.stop();
});

logger.info('Starting the Urmet integration...');
gladys.connect().catch((err) => {
  logger.error('Initial connection failed', err);
  process.exit(1);
});
