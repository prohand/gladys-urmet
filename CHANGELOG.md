# Changelog

All notable changes to this integration are documented in this file. The format
follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and the project
uses [semantic versioning](https://semver.org/).

Describe each change under `## [Unreleased]` as you make it. The Release
workflow moves that section under the version it ships, and the section becomes
the notes of the version's GitHub Release.

## [Unreleased]

## [1.1.1] - 2026-12-22

- Maintenance release, no functional change.

## [1.1.0] - 2026-12-18

### Added

- First version of the Urmet integration, created from the Gladys JavaScript template.
- Connection to the Urmet cloud with the account of the CallMe app (e-mail and password).
- One intercom device per home of the account, with a doorbell feature and a push button
  for each door and gate it can open (Ipercom, and 2Voice 1760 on a recent firmware).
- Doorbell rings of the entrance panels, without ever answering the call.
- Main power failure of an intercom, shown on its cloud badge.
- Scene triggers "Intercom doorbell ring" and "Intercom main power changed".
- Scene actions "Open an intercom door" and "Refresh the Urmet intercoms".
- Dashboard widget "Urmet intercoms": state, last rings and opening buttons.
- "Test the connection" button in the Configuration screen.
- Documentation in English, French, German and Spanish, and the cover image.

### Changed

- SDK `@gladysassistant/integration-sdk` checked at its latest version (0.16.1).

### Removed

- The example devices, the Open-Meteo weather example and their tests, from the template.

[Unreleased]: https://github.com/prohand/gladys-urmet/compare/v1.1.1...HEAD
[1.1.1]: https://github.com/prohand/gladys-urmet/compare/v1.1.0...v1.1.1
[1.1.0]: https://github.com/prohand/gladys-urmet/releases/tag/v1.1.0
