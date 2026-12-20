import { expect, mock, test } from "bun:test";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import piIntegration, {
  canonicalLaunchId,
  integrationDirectory,
  integrationPaths,
  isSupportedVersion,
  keymapKeys,
  nativeApprovalKey,
  sessionIdLeaf,
  usesMountedIntegrationDirectory,
  validateReply,
} from "../pi-integration/index.ts";

mock.module("@earendil-works/pi-coding-agent", () => ({ VERSION: "1.10.0" }));

const questions = [{ id: "q1", question: "Choose", options: [{ label: "one" }, { label: "two" }] }];
const snapshot = {
  schema_version: 1 as const,
  instance_id: "instance-a",
  provider_session_id: "session-a",
  provider_version: "1.10.0",
  writer_pid: 123,
  revision: 7,
  status: "waiting" as const,
  reply_keys: ["F12"],
  prompt: { kind: "question" as const, id: "prompt-a", title: "Choose", questions },
};
const validReply = {
  schema_version: 1,
  instance_id: "instance-a",
  provider_session_id: "session-a",
  writer_pid: 123,
  revision: 7,
  prompt_id: "prompt-a",
  response_id: "7d442dd2-7b10-4cc4-9207-123456789abc",
  response: { kind: "question", answers: [{ id: "q1", selected_options: ["two"] }] },
};

test("session_start runs on Pi 1.10 without a ctx.agent field", async () => {
  const dir = mkdtempSync(path.join(tmpdir(), "aoe-pi-test-"));
  const previousInstance = process.env.AOE_INSTANCE_ID;
  const previousDir = process.env.AOE_INTEGRATION_DIR;
  const handlers: Record<string, (event: unknown, ctx: unknown) => unknown> = {};
  process.env.AOE_INSTANCE_ID = "instance-a";
  process.env.AOE_INTEGRATION_DIR = path.join(dir, "instance-a");
  try {
    piIntegration({ on(event: string, handler: (event: unknown, ctx: unknown) => unknown) { handlers[event] = handler; } });
    const ctx = {
      sessionManager: { getSessionId: () => "session-a" },
      isIdle: () => true,
      ui: { onTerminalInput: () => () => {} },
    };
    await handlers.session_start({}, ctx);
    const snapshot = JSON.parse(readFileSync(path.join(process.env.AOE_INTEGRATION_DIR!, "integration-agent-of-empires.pi.json"), "utf8"));
    expect(snapshot.provider_version).toBe("1.10.0");
    expect(snapshot.provider_session_id).toBe("session-a");
    expect(snapshot.status).toBe("idle");
    await handlers.session_shutdown({}, ctx);
  } finally {
    if (previousInstance === undefined) delete process.env.AOE_INSTANCE_ID; else process.env.AOE_INSTANCE_ID = previousInstance;
    if (previousDir === undefined) delete process.env.AOE_INTEGRATION_DIR; else process.env.AOE_INTEGRATION_DIR = previousDir;
    rmSync(dir, { recursive: true, force: true });
  }
});

test("the loaded pi extension registers no hooks outside an AoE instance", () => {
  const previous = process.env.AOE_INSTANCE_ID;
  const previousPane = process.env.TMUX_PANE;
  delete process.env.AOE_INSTANCE_ID;
  delete process.env.TMUX_PANE;
  const registered: string[] = [];
  const pi = { on(event: string) { registered.push(event); } };
  try { piIntegration(pi); expect(registered).toEqual([]); }
  finally {
    if (previous === undefined) delete process.env.AOE_INSTANCE_ID; else process.env.AOE_INSTANCE_ID = previous;
    if (previousPane === undefined) delete process.env.TMUX_PANE; else process.env.TMUX_PANE = previousPane;
  }
});

test("keymap resolves Pi's own app.approval.approve / tui.select.cancel bindings", () => {
  const approve = "app.approval.approve";
  const cancel = "tui.select.cancel";
  expect(keymapKeys({ getKeys: action => (action === approve ? ["ctrl+enter"] : []) }, approve)).toEqual(["ctrl+enter"]);
  expect(keymapKeys({ keysFor: action => (action === cancel ? ["escape"] : []) }, cancel)).toEqual(["escape"]);
  expect(keymapKeys({}, approve)).toEqual([]);
  expect(keymapKeys({}, approve, ["ctrl+enter", "ctrl+q"])).toEqual(["ctrl+enter", "ctrl+q"]);
  // An unbound cancel yields no key, so a deny reply is left unanswered rather than guessed.
  expect(keymapKeys({ keysFor: () => [] }, cancel)).toEqual([]);
});

test("approval key mapping prefers native keybindings", () => {
  expect(nativeApprovalKey("allow", ["ctrl+enter", "ctrl+q"])).toBe("C-Enter");
  expect(nativeApprovalKey("allow", ["ctrl+q"])).toBe("C-q");
  expect(nativeApprovalKey("deny", ["ctrl+c", "escape"])).toBe("Escape");
  expect(nativeApprovalKey("allow_always", [])).toBeUndefined();
});

test("rejects stale, wrong-session, wrong-prompt, and invalid question envelopes", () => {
  expect(validateReply(validReply, snapshot)).toBe(true);
  const variants = [
    { ...validReply, instance_id: "other" },
    { ...validReply, provider_session_id: "other" },
    { ...validReply, writer_pid: 456 },
    { ...validReply, revision: 6 },
    { ...validReply, prompt_id: "other" },
    { ...validReply, response: { kind: "question", answers: [{ id: "other", selected_options: ["two"] }] } },
    { ...validReply, response: { kind: "question", answers: [{ id: "q1", selected_options: ["not offered"] }] } },
    { ...validReply, response: { kind: "question", answers: [{ id: "q1", selected_options: [] }] } },
    { ...validReply, response: { kind: "question", answers: [{ id: "q1", selected_options: ["two", "two"] }] } },
    { ...validReply, response: { kind: "question", answers: [{ id: "q1", selected_options: ["two"], custom_input: "other" }] } },
    { ...validReply, response: { kind: "question", answers: [{ id: "q1", selected_options: [], custom_input: " " }] } },
  ];
  for (const value of variants) expect(validateReply(value, snapshot)).toBe(false);
  expect(validateReply({
    ...validReply,
    response: { kind: "question", answers: [
      { id: "q1", selected_options: ["two"] },
      { id: "q1", selected_options: ["two"] },
    ] },
  }, snapshot)).toBe(false);
});

test("allow_always replies require native prompt support", () => {
  const approvalSnapshot = { ...snapshot, prompt: { kind: "approval" as const, id: "approval-a", title: "Approve", allow_always: false } };
  const allowAlwaysReply = { ...validReply, prompt_id: "approval-a", response: { kind: "approval", choice: "allow_always" } };
  expect(validateReply(allowAlwaysReply, approvalSnapshot)).toBe(false);
  expect(validateReply(allowAlwaysReply, { ...approvalSnapshot, prompt: { ...approvalSnapshot.prompt, allow_always: true } })).toBe(true);
});

test("only a canonical launch id scopes the session id sidecar", () => {
  const launchId = "7d442dd2-7b10-4cc4-9207-123456789abc";
  expect(sessionIdLeaf(launchId)).toBe(`session_id.${launchId}`);
  expect(sessionIdLeaf(undefined)).toBe("session_id");
  expect(sessionIdLeaf("")).toBe("session_id");
  expect(sessionIdLeaf("not-a-launch-id")).toBe("session_id");
  expect(sessionIdLeaf("7D442DD2-7B10-4CC4-9207-123456789ABC")).toBe("session_id");
});

test("the launch's mounted directory wins over the uid-derived hook path", () => {
  const uid = process.getuid();
  expect(usesMountedIntegrationDirectory({})).toBe(false);
  expect(usesMountedIntegrationDirectory({ AOE_INTEGRATION_DIR: "relative/instance-a" })).toBe(false);
  expect(usesMountedIntegrationDirectory({ AOE_INTEGRATION_DIR: "/tmp/aoe-hooks/instance-a" })).toBe(true);
  expect(integrationPaths({}, uid, "instance-a")).toEqual({
    root: `/tmp/aoe-hooks-${uid}`,
    dir: `/tmp/aoe-hooks-${uid}/instance-a`,
  });
  expect(integrationPaths({ AOE_INTEGRATION_DIR: "/tmp/aoe-hooks/instance-a" }, uid, "instance-a")).toEqual({
    root: "/tmp/aoe-hooks",
    dir: "/tmp/aoe-hooks/instance-a",
  });
});

test("version gate reports the current pi version as supported", () => {
  expect(isSupportedVersion("1.10.0")).toBe(true);
  expect(isSupportedVersion("1.0.0")).toBe(true);
  expect(isSupportedVersion("2.0.0")).toBe(false);
  expect(isSupportedVersion("0.99.2")).toBe(false);
  expect(isSupportedVersion(undefined!)).toBe(false);
  expect(isSupportedVersion("invalid")).toBe(false);
});
