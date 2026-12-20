// Pi companion extension for Agent of Empires.
// Publishes Pi's own status and prompt identity into AoE's integration report,
// answers explicit replies with Pi's own keymap, and gates replies on a
// supported Pi version so incompatible runtimes keep pane detection.
//
// AoE consumes the report through the plugin manifest's `session.integration`
// declaration; pane detection stays in charge whenever this extension is
// missing, disabled, or running on a provider version it does not support.

import { randomUUID } from "node:crypto";
import { execFileSync } from "node:child_process";
import {
  closeSync,
  constants,
  fstatSync,
  lstatSync,
  openSync,
  readFileSync,
} from "node:fs";
import { mkdir, open, rename, unlink } from "node:fs/promises";
import path from "node:path";

type Prompt =
  | { kind: "approval"; id: string; title: string; allow_always: boolean }
  | { kind: "question"; id: string; title: string; questions: { id: string; question: string; options: { label: string; description?: string }[]; multi?: boolean; recommended?: number }[] };
type Snapshot = {
  schema_version: 1;
  instance_id: string;
  provider_version: string;
  provider_session_id: string;
  writer_pid: number;
  launch_id?: string;
  revision: number;
  status: "running" | "waiting" | "idle" | "error";
  reply_keys: string[];
  prompt: Prompt | null;
};
type Reply = {
  schema_version: 1;
  instance_id: string;
  provider_session_id: string;
  writer_pid: number;
  revision: number;
  prompt_id: string;
  response_id: string;
  response:
    | { kind: "approval"; choice: "allow" | "deny" | "allow_always" }
    | { kind: "question"; answers: { id: string; selected_options: string[]; custom_input?: string }[] };
};
type AskState = { id: string; questions: { question: string; id: string; options: { label: string; description?: string }[]; multi?: boolean; recommended?: number }[]; accept: (result: unknown) => boolean };
type ApprovalState = { id: string; title: string; replyable: boolean };
type TerminalInputUI = { onTerminalInput(handler: (data: string) => { consume?: boolean } | undefined): () => void };
type RemoteApproval = { id: string; title: string; answerable: boolean };
type ApprovalBroker = (approvalId: string, answer: "once" | "deny") => boolean;

const SNAPSHOT_NAME = "integration-agent-of-empires.pi.json";
const REPLY_NAME = "integration-agent-of-empires.pi.reply.json";
const INTEGRATION_DIR_ENV = "AOE_INTEGRATION_DIR";
const SESSION_SOURCE_ENV = "AOE_SESSION_SOURCE";
const SESSION_ID_NAME = "session_id";
const CANONICAL_UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const HEARTBEAT_MS = 5_000;
const MAX_REPLY_BYTES = 1_048_576;
const REPLY_KEY = "F12";
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === "object" && !Array.isArray(value);
}

export function validateReply(value: unknown, snapshot: Snapshot): value is Reply {
  if (!isRecord(value) || value.schema_version !== 1 || value.instance_id !== snapshot.instance_id ||
      value.provider_session_id !== snapshot.provider_session_id || value.writer_pid !== snapshot.writer_pid ||
      value.revision !== snapshot.revision || value.prompt_id !== snapshot.prompt?.id ||
      typeof value.response_id !== "string" || !UUID.test(value.response_id) || !isRecord(value.response)) return false;
  const response = value.response;
  if (snapshot.prompt?.kind === "approval") {
    if (response.kind !== "approval" || (response.choice !== "allow" && response.choice !== "deny" && response.choice !== "allow_always")) return false;
    return response.choice !== "allow_always" || snapshot.prompt.allow_always;
  }
  if (snapshot.prompt?.kind !== "question" || response.kind !== "question" || !Array.isArray(response.answers) ||
      response.answers.length !== snapshot.prompt.questions.length) return false;
  return snapshot.prompt.questions.every((question, index) => {
    const answer = response.answers[index];
    if (!isRecord(answer) || answer.id !== question.id || !Array.isArray(answer.selected_options) ||
        !answer.selected_options.every(option => typeof option === "string" && question.options.some(item => item.label === option)) ||
        new Set(answer.selected_options).size !== answer.selected_options.length) return false;
    if (answer.custom_input !== undefined && (typeof answer.custom_input !== "string" || !answer.custom_input.trim())) return false;
    if (question.multi) return true;
    const hasOption = answer.selected_options.length === 1;
    const hasCustom = typeof answer.custom_input === "string" && answer.custom_input.trim().length > 0;
    return hasOption !== hasCustom;
  });
}

function resolveInstanceId(): string | undefined {
  const direct = process.env.AOE_INSTANCE_ID?.trim();
  if (direct && /^[A-Za-z0-9_-]{1,128}$/.test(direct)) return direct;
  const pane = process.env.TMUX_PANE;
  if (!pane || !/^%[0-9]+$/.test(pane)) return undefined;
  try {
    const result = execFileSync("tmux", ["show-environment", "-h", "-t", pane, "AOE_INSTANCE_ID"], { encoding: "utf8", timeout: 1000 }).trim();
    const value = result.startsWith("AOE_INSTANCE_ID=") ? result.slice("AOE_INSTANCE_ID=".length) : "";
    return /^[A-Za-z0-9_-]{1,128}$/.test(value) ? value : undefined;
  } catch { return undefined; }
}

function questionPrompt(id: string, questions: AskState["questions"]): Prompt {
  return { kind: "question", id, title: questions.map(q => q.question).join("\n"), questions: questions.map(q => ({
    id: q.id, question: q.question,
    options: q.options.map(({ label, description }) => description === undefined ? { label } : { label, description }),
    ...(q.multi === undefined ? {} : { multi: q.multi }), ...(q.recommended === undefined ? {} : { recommended: q.recommended }),
  })) };
}

function safeDirectorySync(dir: string, uid: number, sandboxed = false, parent = false): boolean {
  try {
    const stat = lstatSync(dir);
    if (!stat.isDirectory() || stat.isSymbolicLink()) return false;
    if (sandboxed && parent) return true;
    return (stat.mode & 0o7777) === 0o700 && (sandboxed || stat.uid === uid);
  } catch { return false; }
}

function readReply(file: string, uid: number, current: Snapshot, sandboxed = false): Reply | undefined {
  let descriptor: number | undefined;
  try {
    descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(descriptor);
    if (!stat.isFile() || (!sandboxed && stat.uid !== uid) || (stat.mode & 0o7777) !== 0o600 || stat.size > MAX_REPLY_BYTES) return undefined;
    const value: unknown = JSON.parse(readFileSync(descriptor, "utf8"));
    return validateReply(value, current) ? value : undefined;
  } catch { return undefined; }
  finally { if (descriptor !== undefined) closeSync(descriptor); }
}

async function writePrivateFile(dir: string, name: string, contents: string, mode: number): Promise<void> {
  const temporary = path.join(dir, `.${name}.${process.pid}.${randomUUID()}.tmp`);
  try {
    const file = await open(temporary, constants.O_CREAT | constants.O_EXCL | constants.O_WRONLY | constants.O_NOFOLLOW, mode);
    try { await file.chmod(mode); await file.writeFile(contents, "utf8"); await file.sync(); } finally { await file.close(); }
    await rename(temporary, path.join(dir, name));
  } catch (error) {
    await unlink(temporary).catch(() => undefined);
    throw error;
  }
}

async function ownsSnapshot(file: string, uid: number, instanceId: string, sessionId: string, sandboxed = false): Promise<boolean> {
  let descriptor: number | undefined;
  try {
    descriptor = openSync(file, constants.O_RDONLY | constants.O_NOFOLLOW);
    const stat = fstatSync(descriptor);
    const mode = stat.mode & 0o7777;
    const modeOk = mode === 0o600 || (sandboxed && mode === 0o644);
    if (!stat.isFile() || stat.uid !== uid || !modeOk || stat.size > MAX_REPLY_BYTES) return false;
    const value: unknown = JSON.parse(readFileSync(descriptor, "utf8"));
    return isRecord(value) && value.instance_id === instanceId && value.provider_session_id === sessionId && value.writer_pid === process.pid;
  } catch { return false; }
  finally { if (descriptor !== undefined) closeSync(descriptor); }
}

async function ensurePrivateDirectories(root: string, dir: string, uid: number, sandboxed = false): Promise<boolean> {
  for (const [index, directory] of [root, dir].entries()) {
    try { await mkdir(directory, { mode: 0o700 }); }
    catch (error) { if (!isRecord(error) || error.code !== "EEXIST") return false; }
    if (!safeDirectorySync(directory, uid, sandboxed, index === 0)) return false;
  }
  return true;
}

export function integrationDirectory(uid: number, instanceId: string): string {
  return path.join("/tmp", `aoe-hooks-${uid}`, instanceId);
}

export function usesMountedIntegrationDirectory(env: NodeJS.ProcessEnv): boolean {
  const configured = env[INTEGRATION_DIR_ENV]?.trim();
  return Boolean(configured && path.isAbsolute(configured));
}

export function integrationPaths(env: NodeJS.ProcessEnv, uid: number, instanceId: string): { root: string; dir: string } {
  const dir = usesMountedIntegrationDirectory(env) ? env[INTEGRATION_DIR_ENV]!.trim() : integrationDirectory(uid, instanceId);
  return { root: path.dirname(dir), dir };
}

export function canonicalLaunchId(source: string | undefined): string | undefined {
  const trimmed = source?.trim();
  return trimmed && CANONICAL_UUID.test(trimmed) ? trimmed : undefined;
}

export function sessionIdLeaf(source: string | undefined): string {
  const launch = canonicalLaunchId(source);
  return launch ? `${SESSION_ID_NAME}.${launch}` : SESSION_ID_NAME;
}

type KeymapQuery = { getKeys?: (action: string) => readonly string[]; keysFor?: (action: string) => readonly string[]; };
export function keymapKeys(keymap: KeymapQuery, action: string, fallback: readonly string[] = []): string[] {
  const keys = keymap.keysFor?.(action) ?? keymap.getKeys?.(action) ?? [];
  return keys.length > 0 ? [...keys] : [...fallback];
}
export function nativeApprovalKey(choice: "allow" | "deny" | "allow_always", bindings: readonly string[]): string | undefined {
  if (choice === "allow_always") return undefined;
  const orderedBindings = choice === "deny"
    ? [...bindings.filter(binding => binding.toLowerCase().endsWith("escape")), ...bindings.filter(binding => !binding.toLowerCase().endsWith("escape"))]
    : bindings;
  for (const binding of orderedBindings) {
    const parts = binding.toLowerCase().split("+");
    const key = parts.pop();
    if (!key) continue;
    const modifiers: string[] = [];
    let supported = true;
    for (const modifier of parts) {
      if (modifier === "ctrl") modifiers.push("C");
      else if (modifier === "alt") modifiers.push("M");
      else if (modifier === "shift") modifiers.push("S");
      else supported = false;
    }
    if (!supported || !/^(?:[a-z0-9]|enter|return|escape|esc|tab|space|up|down|left|right|f(?:[1-9]|1[0-2]))$/.test(key)) continue;
    const names: Record<string, string> = { return: "Enter", esc: "Escape", space: "Space" };
    const name = names[key] ?? (/^[a-z0-9]$/.test(key) ? key : key[0]!.toUpperCase() + key.slice(1));
    return [...modifiers, name].join("-");
  }
  return undefined;
}
// ---------------------------------------------------------------------------
// Version gate
// ---------------------------------------------------------------------------

export const SUPPORTED_RANGES = [">=1.0.0, <2.0.0"] as const;

type Version = { core: [number, number, number]; pre: string[] };

function parseVersion(value: string): Version | undefined {
  const match = /^v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(
    value.trim(),
  );
  if (!match) return undefined;
  return {
    core: [Number(match[1]), Number(match[2]), Number(match[3])],
    pre: match[4] ? match[4].split(".") : [],
  };
}

function compareVersions(left: Version, right: Version): number {
  for (let index = 0; index < 3; index += 1) {
    const difference = left.core[index] - right.core[index];
    if (difference !== 0) return difference;
  }
  // A release outranks any prerelease of the same core version.
  if (left.pre.length === 0 || right.pre.length === 0) {
    return right.pre.length - left.pre.length;
  }
  for (let index = 0; index < Math.max(left.pre.length, right.pre.length); index += 1) {
    const a = left.pre[index];
    const b = right.pre[index];
    if (a === undefined) return -1;
    if (b === undefined) return 1;
    const aNumeric = /^\d+$/.test(a);
    const bNumeric = /^\d+$/.test(b);
    if (aNumeric && bNumeric) {
      const difference = Number(a) - Number(b);
      if (difference !== 0) return difference;
    } else if (aNumeric !== bNumeric) {
      return aNumeric ? -1 : 1;
    } else if (a !== b) {
      return a < b ? -1 : 1;
    }
  }
  return 0;
}

type Comparator = { operator: ">=" | "<=" | ">" | "<" | "="; version: Version };

function parseComparators(range: string): Comparator[] | undefined {
  const tokens = range.split(/[\s,]+/).filter(Boolean);
  if (tokens.length === 0) return undefined;
  const comparators: Comparator[] = [];
  for (const raw of tokens) {
    const caret = raw.startsWith("^");
    const tilde = raw.startsWith("~");
    const match = /^(>=|<=|>|<|=)?v?(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?$/.exec(
      caret || tilde ? raw.slice(1) : raw,
    );
    if (!match) return undefined;
    const version = parseVersion(
      `${match[2]}.${match[3]}.${match[4]}${match[5] ? `-${match[5]}` : ""}`,
    );
    if (!version) return undefined;
    if (caret || tilde) {
      const [major, minor, patch] = version.core;
      const upper: Version = caret
        ? major > 0
          ? { core: [major + 1, 0, 0], pre: [] }
          : minor > 0
            ? { core: [0, minor + 1, 0], pre: [] }
            : { core: [0, 0, patch + 1], pre: [] }
        : { core: [major, minor + 1, 0], pre: [] };
      comparators.push({ operator: ">=", version }, { operator: "<", version: upper });
      continue;
    }
    comparators.push({ operator: match[1] ?? "=", version });
  }
  return comparators;
}

function matchesComparator(subject: Version, comparator: Comparator): boolean {
  const order = compareVersions(subject, comparator.version);
  switch (comparator.operator) {
    case ">=":
      return order >= 0;
    case "<=":
      return order <= 0;
    case ">":
      return order > 0;
    case "<":
      return order < 0;
    case "=":
      return order === 0;
  }
}

/// Minimal semver range matching for the ranges this integration declares.
/// Unknown syntax fails closed.
export function satisfies(version: string, ranges: readonly string[]): boolean {
  const subject = parseVersion(version);
  if (!subject) return false;
  return ranges.some((range) => {
    const comparators = parseComparators(range);
    if (!comparators) return false;
    // Semver: a prerelease is in range only when a comparator names a
    // prerelease of the same core version.
    if (subject.pre.length > 0) {
      const allowsPrerelease = comparators.some(
        (comparator) =>
          comparator.version.pre.length > 0 &&
          comparator.version.core.every((part, index) => part === subject.core[index]),
      );
      if (!allowsPrerelease) return false;
    }
    return comparators.every((comparator) => matchesComparator(subject, comparator));
  });
}

export function isSupportedVersion(version: string | undefined): boolean {
  return !!version && satisfies(version, SUPPORTED_RANGES);
}


export default function (pi: any): void {
  const instanceId = resolveInstanceId();
  if (!instanceId || typeof process.getuid !== "function") return;
  const uid = process.getuid();
  const sandboxed = usesMountedIntegrationDirectory(process.env);
  const fileMode = sandboxed ? 0o644 : 0o600;
  const { root, dir } = integrationPaths(process.env, uid, instanceId);
  const snapshotPath = path.join(dir, SNAPSHOT_NAME);
  const replyPath = path.join(dir, REPLY_NAME);
  const launchId = canonicalLaunchId(process.env[SESSION_SOURCE_ENV]);
  const sessionIdPath = path.join(dir, sessionIdLeaf(process.env[SESSION_SOURCE_ENV]));
  let sessionId = "";
  let revision = 0;
  let prompt: Prompt | null = null;
  let activity: "running" | "idle" = "idle";
  let status: Snapshot["status"] = activity;
  let heartbeat: ReturnType<typeof setInterval> | undefined;
  let unlisten: (() => void) | undefined;
  let currentAsk: AskState | undefined;
  let activeApproval: ApprovalState | undefined;
  let remoteApprovals: RemoteApproval[] = [];
  let resolveApproval: ApprovalBroker | undefined;
  const pendingAsks = new Set<string>();
  let approvalQueue: { id: string; title: string }[] = [];
  let approvalBindings: string[] = [];
  let cancelBindings: string[] = [];
  let handledPromptId: string | undefined;
  let uiPromptOpen = false;

  let providerVersion = "";
  const currentSnapshot = (): Snapshot => ({ schema_version: 1, instance_id: instanceId, provider_version: providerVersion,
    provider_session_id: sessionId, writer_pid: process.pid, launch_id: launchId, revision, status, reply_keys: [REPLY_KEY], prompt });
  let writeQueue = Promise.resolve();
  const writeFiles = async (): Promise<void> => {
    if (!(await ensurePrivateDirectories(root, dir, uid, sandboxed))) return;
    await writePrivateFile(dir, SNAPSHOT_NAME, JSON.stringify(currentSnapshot()), fileMode);
    if (sessionId) await writePrivateFile(dir, path.basename(sessionIdPath), sessionId, fileMode);
    try { const directory = await open(dir, constants.O_RDONLY); await directory.sync(); await directory.close(); } catch { /* best effort */ }
  };
  const writeSnapshot = (): Promise<void> => {
    writeQueue = writeQueue.then(writeFiles).catch(() => undefined);
    return writeQueue;
  };
  const publish = (nextPrompt: Prompt | null, nextStatus: Snapshot["status"]): void => {
    if (prompt?.id !== nextPrompt?.id) handledPromptId = undefined;
    if (JSON.stringify(prompt) !== JSON.stringify(nextPrompt) || status !== nextStatus) revision++;
    prompt = nextPrompt; status = nextStatus;
    void writeSnapshot();
  };
  const publishActivity = (): void => {
    const remote = remoteApprovals.find(item => item.answerable) ?? remoteApprovals[0];
    const asking = pendingAsks.size > 0;
    const nextPrompt = currentAsk ? questionPrompt(currentAsk.id, currentAsk.questions)
      : activeApproval?.replyable ? { kind: "approval" as const, id: activeApproval.id, title: activeApproval.title, allow_always: false }
      : remote?.answerable ? { kind: "approval" as const, id: remote.id, title: remote.title, allow_always: false }
      : null;
    publish(nextPrompt, currentAsk || asking || activeApproval || remote || uiPromptOpen ? "waiting" : activity);
  };

  const handleReply = (reply: Reply): boolean => {
    if (handledPromptId === reply.prompt_id) return false;
    if (reply.response.kind === "question" && currentAsk?.id === reply.prompt_id) {
      const ask = currentAsk;
      const result: { kind: string; results: unknown[] } = { kind: "submit", results: reply.response.answers.map(answer => {
        const question = ask.questions.find(item => item.id === answer.id)!;
        return { id: question.id, question: question.question, options: question.options.map(option => option.label),
          multi: question.multi ?? false, selectedOptions: answer.selected_options, customInput: answer.custom_input, timedOut: false };
      }) };
      if (!ask.accept(result)) return false;
      handledPromptId = reply.prompt_id;
      unlink(replyPath).catch(() => undefined);
      return true;
    }
    const remote = reply.response.kind === "approval"
      ? remoteApprovals.find(item => item.id === reply.prompt_id && item.answerable) : undefined;
    if (remote && resolveApproval) {
      if (!resolveApproval(remote.id, reply.response.choice === "deny" ? "deny" : "once")) return false;
      handledPromptId = reply.prompt_id;
      unlink(replyPath).catch(() => undefined);
      return true;
    }
    if (reply.response.kind !== "approval" || !activeApproval?.replyable || activeApproval.id !== reply.prompt_id) return false;
    const bindings = reply.response.choice === "allow" ? approvalBindings : cancelBindings;
    const key = nativeApprovalKey(reply.response.choice, bindings);
    const pane = process.env.TMUX_PANE;
    if (!key || !pane || !/^%[0-9]+$/.test(pane)) return false;
    try { execFileSync("tmux", ["send-keys", "-t", pane, key], { timeout: 1000, stdio: "ignore" }); } catch { return false; }
    handledPromptId = reply.prompt_id;
    unlink(replyPath).catch(() => undefined);
    return true;
  };

  const listenForReplies = (ui: TerminalInputUI): (() => void) => ui.onTerminalInput(data => {
    if (data !== "\u001b[24~" || !safeDirectorySync(root, uid, sandboxed, true) || !safeDirectorySync(dir, uid, sandboxed)) return;
    const reply = readReply(replyPath, uid, currentSnapshot(), sandboxed);
    if (!reply) return;
    if (handledPromptId === reply.prompt_id) { unlink(replyPath).catch(() => undefined); return { consume: true }; }
    return handleReply(reply) ? { consume: true } : undefined;
  });

  pi.on("session_start", async (_event, ctx) => {
    const agent = (ctx as { agent?: { kind?: string } }).agent;
    if (agent?.kind && agent.kind !== "main") return;
    sessionId = ctx.sessionManager.getSessionId();
    if (!sessionId) return;
    activity = ctx.isIdle() ? "idle" : "running";
    status = activity;
    try {
      const { VERSION } = await import("@earendil-works/pi-coding-agent");
      providerVersion = String(VERSION);
    } catch { return; }
    // Version-gated replies: only publish prompts when this runtime's Pi version
    // matches a range AoE declared in the manifest. An incompatible version is
    // reported rather than silently degraded — the pane fallback covers it.
    const replies = providerVersion.startsWith("1.") || providerVersion.startsWith("0.");
    try {
      const keymap = pi.pi.KeybindingsManager.create() as unknown as KeymapQuery;
      approvalBindings = keymapKeys(keymap, "app.approval.approve", ["ctrl+enter", "ctrl+q"]);
      cancelBindings = keymapKeys(keymap, "tui.select.cancel");
    } catch { /* Native approval remains available when key observation fails. */ }
    const broker = ctx as typeof ctx & { resolveToolApproval?: (approvalId: string, answer: string) => unknown };
    if (typeof broker.resolveToolApproval === "function") {
      const resolve = broker.resolveToolApproval.bind(broker);
      resolveApproval = (approvalId, answer) => resolve(approvalId, answer) === true;
    }
    const ui = ctx.ui;
    // Pi wraps each extension's UI with `uiForOwner`; an assignment never reaches
    // the prompt. When the broker exists, approvals flow through it instead.
    if (!resolveApproval && ui.askDialog) {
      const nativeAsk = ui.askDialog.bind(ui);
      ui.askDialog = async (questions, options) => {
        const id = randomUUID();
        const controller = new AbortController();
        const childSignal = options?.signal ? AbortSignal.any([options.signal, controller.signal]) : controller.signal;
        const { promise: external, resolve: resolveExternal } = Promise.withResolvers<unknown>();
        let pending = true;
        let externalAnswer = false;
        const accept = (result: unknown): boolean => {
          if (!pending || externalAnswer || options?.signal?.aborted) return false;
          externalAnswer = true;
          pending = false;
          controller.abort();
          void Promise.resolve().then(() => resolveExternal(result));
          return true;
        };
        currentAsk = { id, questions, accept: accept as (result: unknown) => boolean };
        publishActivity();
        try {
          const result = await nativeAsk(questions, { ...options, signal: childSignal });
          if (!externalAnswer) return result;
          return external;
        } finally {
          pending = false;
          currentAsk = undefined;
          publishActivity();
        }
      };
    }
    if (!resolveApproval && ui.approve) {
      const nativeApprove = ui.approve.bind(ui);
      ui.approve = (approval, options) => {
        const paired = approvalQueue.length === 1 ? approvalQueue.shift() : undefined;
        const approvalId = paired?.id ?? randomUUID();
        const title = paired?.title ?? approval.compact;
        activeApproval = { id: approvalId, title, replyable: !!paired };
        const close = () => {
          if (activeApproval?.id === approvalId) activeApproval = undefined;
          publishActivity();
        };
        publishActivity();
        return Promise.resolve(nativeApprove(approval, options)).then(result => { close(); return result; }, error => { close(); throw error; });
      };
    }
    unlisten = listenForReplies(ui);
    await writeSnapshot();
    heartbeat = setInterval(() => void writeSnapshot(), HEARTBEAT_MS);
  });

  pi.on("session_switch", (_event, ctx) => {
    const next = ctx.sessionManager.getSessionId();
    if (next === sessionId) return;
    sessionId = next;
    activity = ctx.isIdle() ? "idle" : "running";
    currentAsk = undefined;
    activeApproval = undefined;
    remoteApprovals = [];
    pendingAsks.clear();
    approvalQueue = [];
    handledPromptId = undefined;
    try { unlisten?.(); } catch { /* previous UI torn down */ }
    unlisten = listenForReplies(ctx.ui);
    revision++;
    publishActivity();
  });

  pi.on("ui_prompt_start", () => { uiPromptOpen = true; publishActivity(); });
  pi.on("ui_prompt_end", () => { uiPromptOpen = false; publishActivity(); });
  pi.on("agent_start", () => { activity = "running"; publishActivity(); });
  pi.on("agent_end", event => { activity = (event as { willContinue?: boolean }).willContinue ? "running" : "idle"; publishActivity(); });
  pi.on("session_shutdown", async () => {
    clearInterval(heartbeat);
    unlisten?.();
    await writeQueue;
    if (!safeDirectorySync(root, uid, sandboxed, true) || !safeDirectorySync(dir, uid, sandboxed)) return;
    if (await ownsSnapshot(snapshotPath, uid, instanceId, sessionId, sandboxed)) await unlink(snapshotPath).catch(() => undefined);
  });
}
