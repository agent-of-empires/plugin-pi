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

Release Please opens a PR with the next version and changelog. If GitHub
requests approval to run the bot's checks, select **Approve workflows to run**
on the latest commit. Review the release PR and merge after CI passes.

Before using this workflow, enable a tag ruleset that covers stable release
tags and blocks updates and deletions without bypass, while allowing Release
Please to create tags. The publisher cannot lock a tag during publication.

A retry leaves invalid or unexpected draft assets untouched. Ask a maintainer
to inspect the draft if publication stops for this reason or if workflow files
changed on `main` after the tagged commit. A retry of an older version does not
replace a newer stable release as Latest. If a newer run supersedes a pending
publisher, retry the unpublished draft from `main`.

The merge tags the release commit and creates a draft. GitHub Actions checks
that exact commit and uploads the source archive and SHA-256 before making
it public. Retry an unpublished draft with
`gh workflow run release.yml --ref main -f tag=vX.Y.Z`. Do not move release tags
or use this workflow to change an already published release.

If Release Please fails before creating a draft, fix the failure and rerun
**Release Please** from `main` (`gh workflow run release-please.yml --ref main`).
Use `release.yml` only after a draft exists. If a tag exists but the draft
cannot be recovered, leave the tag unchanged and ask a maintainer to recover
the draft for that exact commit.

## License

MIT
