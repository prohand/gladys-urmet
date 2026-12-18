# Urmet

Urmet CallMe intercoms in Gladys: doorbell rings, door and gate opening, scene triggers and actions, and a dashboard widget.

_Interphones Urmet CallMe dans Gladys : sonneries, ouverture de la porte et du portail, scènes et widget._

The integration signs in to the Urmet cloud with the account of the CallMe app, as the app does; it is an independent project, neither published nor supported by Urmet. The protocol knowledge comes from the community add-on [a-blaho/ha-urmet-callme](https://github.com/a-blaho/ha-urmet-callme) for Home Assistant.

An external integration for [Gladys Assistant](https://gladysassistant.com), built with the official SDK [`@gladysassistant/integration-sdk`](https://github.com/GladysAssistant/integration-sdk-js) (`^0.16.1`), from the [official JavaScript template](https://github.com/GladysAssistant/integration-template-js).

> Status: first version. Follow the progress in the [issues](https://github.com/prohand/gladys-urmet/issues).

## Install

From Gladys: **Integrations** → external integrations store → **Urmet** → **Install**.

User documentation: [English](docs/en.md) · [Français](docs/fr.md) · [Deutsch](docs/de.md) · [Español](docs/es.md).

## Develop

```bash
npm install
npm test
npm run lint
npm run format:check
```

Edit in the browser: https://github.dev/prohand/gladys-urmet · Open in a codespace: https://codespaces.new/prohand/gladys-urmet

The Docker image is published by the **Release** workflow as `ghcr.io/prohand/gladys-urmet:1.0.0`. SDK reference: [SDK README](https://github.com/GladysAssistant/integration-sdk-js#readme). Manifest and release process: [template README](https://github.com/GladysAssistant/integration-template-js#readme).

## Layout

```
index.js            SDK wiring
src/app.js          SDK handlers -> service
src/service.js      session lifecycle, rings, power changes, openings
src/urmet/          Urmet cloud (HTTP), SIP over TLS client, CallMe protocol, session
src/devices/        Gladys intercom device (doorbell + door/gate push buttons)
src/scenes.js       scene actions
src/widgets.js      dashboard widget
```

## License

[Apache-2.0](https://www.apache.org/licenses/LICENSE-2.0)
