# Pi Companion Integration

Pi-native session status for Agent of Empires.

This repository ships the companion **Pi** extension (`pi-integration/index.ts`) that publishes Pi's own status into AoE's integration report and declares provider version ranges so an incompatible Pi runtime is reported rather than silently degraded. Pi prompt replies are not enabled yet. While the extension is missing or disabled, pane detection stays as the fallback via `detection.mode = "native_or_pane"`.

## Scope (#5292)

- A Pi extension that publishes status and prompt identity into AoE's integration report.
- Explicit prompt replies are disabled until Pi exposes the required prompt APIs.
- Provider version declaration (`provider_versions = ["^1.0.0"]`), so an incompatible Pi version is reported rather than silently degraded.
- Declared pane fallback (`detection.mode = "native_or_pane"`) while the extension is missing or disabled.
- Supports issue #7478: once built, this plugin replaces the bundled `aoe-agent` default with Pi through `pi-acp`, pointing the default Structured path at Pi once installed.

## Installation

Install the manifest first:

```bash
aoe plugin install gh:agent-of-empires/plugin-pi
```

or from a local checkout:

```bash
aoe plugin install --dev .
```

The companion extension is declared under `agent_integrations.extension.files`:

| Field | Value |
|---|---|
| source | `pi-integration/index.ts` |
| target | `extensions/agent-of-empires-pi.ts` |

AoE offers to install it into Pi's config directory on the first Pi session.

## Manifest

The plugin manifest is `aoe-plugin.toml`:

| Key | Value |
|---|---|
| id | `agent-of-empires.pi` |
| name | Pi Companion Integration |
| version | 0.2.3 |
| api_version | 46 |
| aoe_version | `>=1.29.0` |
| capabilities | `["session.integration"]` |

Key fields:

- `capabilities = ["session.integration"]` — required for provider-native status.
- `[[agent_integrations]] tool = "pi"`, `command = "pi"`, `provider_versions = ["^1.0.0"]`, `replies = false`.
- `[agent_integrations.detection] mode = "native_or_pane"` — keeps core's pane heuristics until the companion publishes a fresh report describing the session.
- `[agent_integrations.detection.pane]` rules match the live loader lines (spinner, interrupt hint, input box, parked prompt, key-hinted footer rows) so status transitions line up with the pane heuristic on the same session.

## Extension entry points

The extension registers no hooks outside an AoE instance. Inside one it writes private snapshot and reply files under `/tmp/aoe-hooks-<uid>/instance-id/` (`integration-agent-of-empires.pi.json` and `integration-agent-of-empires.pi.reply.json`), names the launch-scoped `session_id.<launch id>` sidecar for the conversation identity, and uses Pi's native approval flow (`tool_approval_requested` / `tool_approval_resolved` with the broker's `ctx.resolveToolApproval`) when available, Pi's own keymap for native approval chords otherwise.

## Version gate

The extension publishes Pi's runtime version in `provider_version`. If that version falls outside the declared `provider_versions`, the host steps aside: the report is not consumed and the session keeps pane detection rather than becoming an owned `Unknown`, with a warning naming the tool, the reported version, and the declared ranges. The extension itself only publishes prompts when the installed Pi version matches a supported range.

## Pane fallback

While the companion extension is missing or disabled, AoE relies on core's built-in pi pane heuristics. The declared `mode = "native_or_pane"` lets those heuristics decide until a published report describes the session.

## Release

Releases use release-please, the same flow as the other plugins in the org.

1. Every push to `main` refreshes one `chore(release): X.Y.Z` pull request. It bumps `pi-integration/package.json` and `aoe-plugin.toml` and writes `CHANGELOG.md`.
2. GitHub creates `pull_request` workflow runs for the release PR in an approval-required state. A maintainer with write access must select **Approve workflows to run** in the merge box so the required checks run, then merge it.
3. Merging creates the `vX.Y.Z` tag and the GitHub Release. `release-please.yml` then calls `release.yml` in the same run. It re-runs the checks, refuses a tag that disagrees with `pi-integration/package.json` or `aoe-plugin.toml`, and attaches `plugin-pi-vX.Y.Z.tar.gz` and its `.sha256`.

The manifest `.release-please-manifest.json` names the last published version. Once a tag exists for that version, no manual step is needed. To cut a bootstrap release before the first release PR:

```bash
gh workflow run release.yml -f tag=v0.1.0
```

## License

MIT
