# Changelog

All notable changes to Pi Companion Integration will be documented in this file.

The format follows [Conventional Commits](https://www.conventionalcommits.org/).

## [0.2.0](https://github.com/agent-of-empires/plugin-pi/compare/v0.1.0...v0.2.0) (2026-12-19)


### Features

* **pi:** companion plugin for status and prompt replies ([#5292](https://github.com/agent-of-empires/plugin-pi/issues/5292)) ([#1](https://github.com/agent-of-empires/plugin-pi/issues/1)) ([9c467fd](https://github.com/agent-of-empires/plugin-pi/commit/9c467fdc4fb841f4aef8837b5682fb7540660ddd))


### Bug Fixes

* **release:** align release workflow with org release-please flow ([1861a10](https://github.com/agent-of-empires/plugin-pi/commit/1861a103fcea02610ca9ead843157a89c88905ec))

## [0.1.0](https://github.com/agent-of-empires/plugin-pi/compare/v0.0.0...v0.1.0) (2026-12-19)

### Features

* **pi:** initial companion extension with provider-native status and prompt replies
* **manifest:** `detection.mode = "native_or_pane"` with pane rules for live loader lines and parked prompt
* **version gate:** provider version range `^1.0.0` enforced; incompatible versions fall back to pane detection
* **#7478:** plugin replaces the bundled `aoe-agent` default with Pi once installed

### Bug Fixes

* none
