# Changelog

All notable changes to Pi Companion Integration will be documented in this file.

The format follows [Conventional Commits](https://www.conventionalcommits.org/).

## [0.2.4](https://github.com/agent-of-empires/plugin-pi/compare/v0.2.3...v0.2.4) (2026-12-30)


### Bug Fixes

* **hooks:** allow Git merge and autosquash messages ([#17](https://github.com/agent-of-empires/plugin-pi/issues/17)) ([faf5fea](https://github.com/agent-of-empires/plugin-pi/commit/faf5fea8beb1b6792ab2e1f50a1024bd8a09b272))

## [0.2.3](https://github.com/agent-of-empires/plugin-pi/compare/v0.2.2...v0.2.3) (2026-12-20)


### Bug Fixes

* **pi:** declare the Pi integration as status-only ([#7](https://github.com/agent-of-empires/plugin-pi/issues/7)) ([7fd6dd7](https://github.com/agent-of-empires/plugin-pi/commit/7fd6dd7d2f7d7bc829ba7f6c92a4b2830733285b))

## [0.2.2](https://github.com/agent-of-empires/plugin-pi/compare/v0.2.1...v0.2.2) (2026-12-20)


### Bug Fixes

* **pi:** handle Pi 1.10 extension contexts and waiting prompts ([#5](https://github.com/agent-of-empires/plugin-pi/issues/5)) ([771600a](https://github.com/agent-of-empires/plugin-pi/commit/771600a8a33acc2b407991ba112c2cb083a9b193))

## [0.2.1](https://github.com/agent-of-empires/plugin-pi/compare/v0.2.0...v0.2.1) (2026-12-20)


### Bug Fixes

* **pi:** use documented Pi package import and lower api_version floor ([044cefc](https://github.com/agent-of-empires/plugin-pi/commit/044cefc7fe5e1e446ec0da21d5461923df8d1907))
* **pi:** use documented Pi package import and lower api_version floor ([4e40474](https://github.com/agent-of-empires/plugin-pi/commit/4e404748c1e0e9972d3e47eaa54322491af3353c))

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
