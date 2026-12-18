# Urmet

Control your **Urmet CallMe** intercoms from Gladys: know when someone rings at the entrance panel, and open the door or the gate from Gladys, a dashboard or a scene.

The integration uses the same online service as the Urmet **CallMe** app (the Urmet cloud). It is neither published nor supported by Urmet.

## Requirements

- An Urmet intercom connected to the **CallMe** app (Ipercom, or an up-to-date 2Voice 1760), already working on your phone.
- The e-mail and password of your CallMe account.
- To receive the doorbell rings: call forwarding enabled on your indoor monitor ("remote" mode), as for receiving the calls in the app.

## Installation

1. In Gladys, open **Integrations**, then the external integrations store.
2. Search for **Urmet** and click **Install**.
3. Wait for the container to start: the integration shows up in the list.

## Configuration

In the **Configuration** tab of the integration:

- **E-mail** and **Password**: those of your Urmet CallMe account;
- **Listen to the doorbell**: reports the rings of the entrance panels (on by default). Gladys never answers the call: your phones keep ringing as usual;
- **Refresh interval**: how often the Urmet cloud is read (intercom names, main power failures), 10 minutes by default.

Save: the integration connects and shows its status. The **Test the connection** button tells how many intercoms and entrances were found.

## Devices

Each intercom (each home of your account) shows up in the **Discovery** tab as "Urmet …". Add it to get:

- a **doorbell**, set to 1 when someone rings, back to 0 a few seconds later;
- a **push button** for each door and gate your home can open. A press releases the latch (there is no open/closed state to read back).

A "cloud" badge shows the link with Urmet works; it turns "unreachable" when the link is down, and shows an orange dot when Urmet reports a main power failure of the intercom.

## Scenes and dashboards

**Scene triggers**

- **Intercom doorbell ring**: someone rang. Can be filtered by intercom. Variables: intercom name, caller, entrance panel.
- **Intercom main power changed**: Urmet reports a main power failure, or its end. Filters: intercom, kind of change.

**Scene actions**

- **Open an intercom door**: choose the intercom, the door or the gate, and the entrance (name or number, empty for the first one). Outputs: `opened` (the opening succeeded) and the entrance name.
- **Refresh the Urmet intercoms**: reads the cloud right away. Outputs: connected, number of intercoms, number of main power failures.

**"Urmet intercoms" widget**

It shows the state of every intercom (online, main power failure, unreachable), the last doorbell rings and up to four opening buttons (a confirmation is asked before opening). A setting narrows it to one intercom.

## Limits

- Everything goes through the Urmet cloud: without Internet, no ring and no opening.
- The camera video and the conversation are not supported.
- 2Voice intercoms that cannot open by message (old firmware, 1083 models) only get the doorbell.

## Help

A question or a problem? Ask on the [Gladys community forum](https://community.gladysassistant.com) or open an issue on the [GitHub repository](https://github.com/prohand/gladys-urmet/issues).
