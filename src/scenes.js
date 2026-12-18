// -----------------------------------------------------------------------------
// Scene actions (manifest `scene_actions`, SDK v0.14+, Gladys 5.1+).
//
// Each handler receives the RESOLVED fields (scene variables substituted,
// defaults applied) and returns the declared `outputs`; index.js registers
// every entry with `gladys.onSceneAction(key, ...)`.
//
// A scene action is never a condition: an opening that fails resolves
// `opened: false` (and is logged) so the scene author can gate the following
// actions on it. Only a malformed request (unknown intercom) throws.
// Never fire a scene event from here: a scene bound to it would loop.
//
// The scene TRIGGERS (`doorbell_ring`, `power_supply_changed`) are fired by
// the service when the intercoms report them, see src/service.js.
// -----------------------------------------------------------------------------

import { createLogger } from '@gladysassistant/integration-sdk';
import { DOOR_TYPES } from './urmet/protocol.js';

const logger = createLogger({ name: 'scenes' });

export const SCENE_ACTIONS = {
  async open_entrance(service, { fields }) {
    const doorType = fields.door_type === DOOR_TYPES.GATE ? DOOR_TYPES.GATE : DOOR_TYPES.DOOR;
    // Throws on an unknown intercom or entrance: a configuration mistake the
    // scene author must see.
    const { entrance } = service.findOpening(fields.device, fields.entrance, doorType);
    try {
      await service.openEntrance(fields.device, String(entrance.id), doorType);
      return { opened: true, entrance: entrance.name };
    } catch (err) {
      logger.warn(`Scene action open_entrance failed: ${err.message}`);
      return { opened: false, entrance: entrance.name };
    }
  },

  async refresh_intercoms(service) {
    return service.refresh();
  },
};
