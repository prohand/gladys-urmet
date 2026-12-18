import { test } from 'node:test';
import assert from 'node:assert/strict';
import { validateWidgetContent } from '@gladysassistant/integration-sdk';
import { createFakeGladys } from '@gladysassistant/integration-sdk/testing';
import { registerHandlers } from '../src/app.js';
import { intercomIds } from '../src/devices/intercom.js';
import { MESSAGES, UrmetService } from '../src/service.js';
import { UrmetAuthError } from '../src/urmet/cloud.js';
import { INTERCOMS_WIDGET } from '../src/widgets.js';
import { FakeSession } from './helpers.js';

async function startIntegration(t, { config = { email: 'me', password: 'pw' }, session } = {}) {
  t.mock.timers.enable({ apis: ['setInterval', 'setTimeout'] });
  const gladys = createFakeGladys({ config });
  const fake = session ?? new FakeSession();
  const service = new UrmetService(gladys, { createSession: () => fake });
  registerHandlers(gladys, service);
  await gladys.connect();
  t.after(() => service.stop());
  const content = async (settings = {}) => {
    const ack = await gladys.fake.widgetGet(INTERCOMS_WIDGET, { settings, language: 'en' });
    assert.equal(ack.success, true, ack.error);
    return ack.data.content;
  };
  return { gladys, service, session: fake, content };
}

const ofType = (content, type) => content.components.filter((c) => c.type === type);

test('the widget shows every intercom, the rings and the door buttons', async (t) => {
  const { service, session, content } = await startIntegration(t);
  const empty = await content();
  assert.deepEqual(validateWidgetContent(empty), []);
  const [status] = ofType(empty, 'status');
  assert.deepEqual(
    status.items.map((item) => [item.label, item.color]),
    [
      ['Home', 'success'],
      ['Holiday house', 'warning'],
    ],
  );
  assert.equal(ofType(empty, 'text').length, 1, 'no ring yet');

  await service.onRing({ place: session.places[0], caller: 'Street', panel: '' });
  const withRing = await content();
  assert.deepEqual(validateWidgetContent(withRing), []);
  const [rings] = ofType(withRing, 'card-list');
  assert.equal(rings.items[0].title, 'Home');
  assert.equal(rings.items[0].subtitle, 'Street');
  assert.ok(!Number.isNaN(Date.parse(rings.items[0].date)));

  const buttons = ofType(withRing, 'button');
  assert.deepEqual(
    buttons.map((button) => button.label.en),
    ['Open Main door', 'Open Main gate', 'Open Garage door'],
  );
  for (const button of buttons) {
    assert.equal(button.action.confirm, true, 'opening a building asks first');
    for (const label of Object.values(button.label)) {
      assert.ok(label.length <= 24, `"${label}" fits a button`);
    }
  }
});

test('the device setting narrows the widget to one intercom', async (t) => {
  const { gladys, content } = await startIntegration(t);
  const holiday = await content({ device: intercomIds(gladys, '2V-77-1').device });
  assert.deepEqual(validateWidgetContent(holiday), []);
  assert.equal(ofType(holiday, 'status')[0].items.length, 1);
  assert.equal(ofType(holiday, 'button').length, 0, 'no entrance to open there');
  const none = await content({ device: 'ext:test-integration:intercom:gone' });
  assert.deepEqual(validateWidgetContent(none), []);
  assert.equal(ofType(none, 'text').length, 1);
});

test('at most four door buttons, the long names shortened', async (t) => {
  const session = new FakeSession({
    entrances: {
      'IPC001-3': Array.from({ length: 5 }, (_, i) => ({
        id: i,
        name: `A very long entrance name ${i}`,
        hasDoor: true,
        hasGate: false,
      })),
    },
  });
  const { content } = await startIntegration(t, { session });
  const result = await content();
  assert.deepEqual(validateWidgetContent(result), []);
  assert.equal(ofType(result, 'button').length, 4);
});

test('a door button opens its entrance and answers a toast', async (t) => {
  const { gladys, session, content } = await startIntegration(t);
  const [, gate] = ofType(await content(), 'button');
  const ack = await gladys.fake.widgetAction(
    INTERCOMS_WIDGET,
    gate.action.key,
    gate.action.params,
    {
      settings: {},
    },
  );
  assert.equal(ack.success, true, ack.error);
  assert.deepEqual(session.opened, [{ placeId: 'IPC001-3', entranceId: 7, doorType: 'gate' }]);
  const toast = ack.data.message ?? ack.data;
  for (const lang of ['en', 'fr', 'de', 'es']) {
    assert.ok(toast[lang].length > 0 && toast[lang].length <= 200, `${lang} toast`);
  }
});

test('an unknown widget action fails, so the user sees the error', async (t) => {
  const { gladys } = await startIntegration(t);
  const ack = await gladys.fake.widgetAction(INTERCOMS_WIDGET, 'unknown', {}, { settings: {} });
  assert.equal(ack.success, false);
  assert.match(ack.error, /Unknown widget action/);
});

test('an unconfigured integration says what to fill in on the widget', async (t) => {
  const notConfigured = await startIntegration(t, { config: {} });
  const text = ofType(await notConfigured.content(), 'text')[0].text;
  assert.deepEqual(text, MESSAGES.notConfigured);
});

test('a refused password is explained on the widget', async (t) => {
  const refused = await startIntegration(t, {
    session: new FakeSession({ fail: new UrmetAuthError('refused') }),
  });
  const content = await refused.content();
  assert.deepEqual(validateWidgetContent(content), []);
  assert.deepEqual(ofType(content, 'text')[0].text, MESSAGES.authFailed);
});

test('an unreachable service shows every intercom in red', async (t) => {
  const { session, content } = await startIntegration(t);
  session.isConnected = false;
  const result = await content();
  assert.ok(ofType(result, 'status')[0].items.every((item) => item.color === 'danger'));
});
