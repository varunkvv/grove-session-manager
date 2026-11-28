import { type FSWatcher, watch } from "node:fs";
import { readdir, readFile, rename, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { settingsLocalPath } from "../combos/settingsSync.ts";
import { isObject, readJsonGuarded, stringifyLike, writeFileAtomic } from "../fsx.ts";
import { getStateDir } from "../paths.ts";
import { loadSettings } from "../settings.ts";
import { squash } from "../transcript/title.ts";
import type {
  AgentRun,
  Combo,
  Disposable,
  LiveState,
  LiveStatus,
  SessionTask,
  SessionTasks,
  Warning,
} from "../types.ts";
import { needing } from "./needsYou.ts";
import { toolTarget } from "./timeline.ts";

export { needsYou } from "./needsYou.ts";

/**
 * which sessions need a person right now. a transcript cannot say it: "running a tool" and
 * "waiting on a permission prompt" look the same on disk. Claude Code hooks can, so each session
 * that should be tracked gets a few hooks that drop the hook's stdin into a directory we watch.
 */
export const STATUS_HOOK_EVENTS = [
  "UserPromptSubmit",
  "PermissionRequest",
  "PostToolUse",
  "Notification",
  "Stop",
  "StopFailure",
  "SessionEnd",
  // the only exact times a subagent's life has. nothing on disk records when one ended.
  "SubagentStart",
  "SubagentStop",
] as const;

const MARKER = "# grove-status";

export function statusEventsDir(stateDir: string): string {
  return path.join(stateDir, "events");
}

function shellQuote(s: string): string {
  return `'${s.replace(/'/g, `'\\''`)}'`;
}

/**
 * the status reads the first ~1KB. what a Stop left running comes after the message the turn
 * ended on, and this is the room for a long one. the rest can be a whole tool output.
 */
export const EVENT_MAX_BYTES = 65_536;
/** past this many unread events the app has been closed a long while. stop adding, the state is stale. */
const EVENT_BACKLOG = 5000;

/**
 * one file per event, written aside and renamed in, so the app never reads half of one. no json
 * parsing in shell: the payload goes through, cut to its head, and the app reads the fields out of
 * it. the trailing cat drains what head left, so Claude Code never writes into a closed pipe.
 */
export function statusHookCommand(eventsDir: string): string {
  return (
    `d=${shellQuote(eventsDir)}; mkdir -p "$d" && ` +
    `[ "$(ls "$d" | wc -l | tr -d ' ')" -lt ${EVENT_BACKLOG} ] && ` +
    `f="$d/$$-$(date +%s)" && head -c ${EVENT_MAX_BYTES} > "$f.tmp" && mv "$f.tmp" "$f.json"; ` +
    `cat > /dev/null ${MARKER}`
  );
}

/**
 * grove's title for a session reaches Claude Code through these: a hook's `sessionTitle` has the
 * same effect as `/rename`. SessionStart covers a resume
 */
export const TITLE_HOOK_EVENTS = ["UserPromptSubmit", "SessionStart"] as const;

/** its own marker: a grove or an extension from before 0.17 strips only `# grove-status` */
const TITLE_MARKER = "# grove-title";

/** `<state>/titles/pending/<session id>`: a title waiting for its session's next prompt or resume */
export function pendingTitlesDir(stateDir: string): string {
  return path.join(stateDir, "titles", "pending");
}

/**
 * runs on every prompt, synchronously, so it is shell builtins until there is something to say.
 * the session id is the payload's first field. a pending file holds the title to hand over on its
 * first line, as a JSON string, and every title grove gave the session before under it. it is
 * printed only when the session's current custom title is none or one of grove's: anything else
 * is the person's own `/rename`, which grove has not seen yet
 */
export function titleHookCommand(pendingDir: string, event: string): string {
  return (
    `p=$(cat); i=\${p#*'"session_id":"'}; i=\${i%%'"'*}; ` +
    `case "$i" in ''|*[!0-9a-f-]*) exit 0;; esac; ` +
    `f=${shellQuote(pendingDir)}/"$i"; [ -f "$f" ] || exit 0; ` +
    `t=$(printf '%s' "$p" | sed -nE 's/.*"session_title":("([^"\\\\]|\\\\.)*").*/\\1/p'); ` +
    `if [ -z "$t" ] || tail -n +2 "$f" | grep -qxF -- "$t"; then ` +
    `printf '{"hookSpecificOutput":{"hookEventName":"${event}","sessionTitle":%s}}' "$(head -n 1 "$f")"; ` +
    `fi ${TITLE_MARKER}`
  );
}

type HookGroup = { matcher?: string; hooks?: unknown[] };

function isOurs(group: unknown): boolean {
  if (!isObject(group) || !Array.isArray(group.hooks)) return false;
  return group.hooks.some(
    (h) =>
      isObject(h) &&
      typeof h.command === "string" &&
      (h.command.includes(MARKER) || h.command.includes(TITLE_MARKER)),
  );
}

/**
 * `hooks` with our entries replaced (or removed when `command` is null). everything else is kept.
 * with `titles`, the pending titles' dir, the title hook goes in beside the status hooks
 */
export function withStatusHooks(
  hooks: unknown,
  command: string | null,
  titles?: string | null,
): Record<string, unknown> {
  const out: Record<string, unknown> = isObject(hooks) ? { ...hooks } : {};
  const events = new Set<string>([
    ...Object.keys(out),
    ...STATUS_HOOK_EVENTS,
    ...TITLE_HOOK_EVENTS,
  ]);
  for (const event of events) {
    const list = Array.isArray(out[event]) ? (out[event] as unknown[]) : [];
    const kept = list.filter((g) => !isOurs(g));
    if (command && (STATUS_HOOK_EVENTS as readonly string[]).includes(event)) {
      const group: HookGroup = {
        matcher: "",
        // async: a status line must never slow down a turn
        hooks: [{ type: "command", command, async: true, timeout: 10 }],
      };
      kept.push(group);
    }
    if (command && titles && (TITLE_HOOK_EVENTS as readonly string[]).includes(event)) {
      // not async: Claude Code only reads what a hook prints when it waits for it
      kept.push({
        matcher: "",
        hooks: [{ type: "command", command: titleHookCommand(titles, event), timeout: 5 }],
      } satisfies HookGroup);
    }
    if (kept.length) out[event] = kept;
    else delete out[event];
  }
  return out;
}

export type HookSyncStatus =
  | "created"
  | "written"
  | "unchanged"
  | "skipped-invalid-json"
  | "skipped-unexpected-shape";

/**
 * adds or removes our hooks in one Claude Code settings file. a file that is not valid JSON is
 * left alone. Claude Code watches its settings files, so running sessions pick this up.
 *
 * `also` is anything else to change in the same read and write, given the settings with the hooks
 * already in: a file that is not there is not made for it.
 */
export async function syncStatusHooks(
  settingsFile: string,
  eventsDir: string,
  enabled: boolean,
  also: (settings: Record<string, unknown>) => Record<string, unknown> = (settings) => settings,
  /** the pending titles' dir when the title hook belongs too */
  titles?: string | null,
): Promise<{ status: HookSyncStatus; warning?: Warning }> {
  const read = await readJsonGuarded(settingsFile);
  if (read.status === "invalid") {
    return {
      status: "skipped-invalid-json",
      warning: {
        code: "settings-invalid-json",
        message: `${settingsFile} is not valid JSON, so session status hooks were not added.`,
      },
    };
  }
  const command = enabled ? statusHookCommand(eventsDir) : null;
  if (read.status === "missing") {
    if (!command) return { status: "unchanged" };
    await writeFileAtomic(
      settingsFile,
      stringifyLike({ hooks: withStatusHooks({}, command, titles) }),
    );
    return { status: "created" };
  }
  const root = read.value;
  if (!isObject(root) || (root.hooks !== undefined && !isObject(root.hooks))) {
    return { status: "skipped-unexpected-shape" };
  }
  const next = also({ ...root, hooks: withStatusHooks(root.hooks, command, titles) });
  const before = { ...root, hooks: root.hooks ?? {} };
  if (JSON.stringify(next) === JSON.stringify(before)) return { status: "unchanged" };
  if (isObject(next.hooks) && Object.keys(next.hooks).length === 0) delete next.hooks;
  await writeFileAtomic(settingsFile, stringifyLike(next, read.text));
  return { status: "written" };
}

/**
 * the title hook belongs while both switches are on: titles are written, and they go to Claude
 * Code. read from the settings file, so the app, the extension and the cli agree
 */
export async function titleHooksDir(appRoot: string): Promise<string | undefined> {
  const s = await loadSettings(appRoot);
  return s.recaps !== false && s.renameSessions !== false
    ? pendingTitlesDir(getStateDir(appRoot))
    : undefined;
}

/** every session started in a combo reports its status. the combo's settings.local.json is ours to edit. */
export async function syncComboStatusHooks(
  appRoot: string,
  combo: Combo,
  also?: (settings: Record<string, unknown>) => Record<string, unknown>,
): Promise<{ status: HookSyncStatus; warning?: Warning }> {
  return syncStatusHooks(
    settingsLocalPath(combo),
    statusEventsDir(getStateDir(appRoot)),
    true,
    also,
    await titleHooksDir(appRoot),
  );
}

/** the repair is not urgent, and a settings file is often written in a burst */
const HOOK_RESYNC_DEBOUNCE_MS = 1000;

export interface HookWatchOptions {
  debounceMs?: number;
  /** every re-sync that completed. the app logs it; the tests count it. */
  onSync?: (status: HookSyncStatus) => void;
  onError?: (error: unknown) => void;
  /** run in place of the status-hook sync, when a combo's file needs more than the hooks */
  resync?: () => Promise<{ status: HookSyncStatus }>;
}

/**
 * re-syncs our hooks when someone else rewrites the settings file. a Claude Code session that was
 * already running when the hook set changed writes the copy it loaded at startup back over ours,
 * which silently drops the events we added, and nothing announces it - syncing once at app start
 * is not enough.
 *
 * this cannot ping-pong. our own write comes back through the same watcher, syncStatusHooks finds
 * the file already matching and returns `unchanged` without writing, so it stops there. the other
 * side writes on its own triggers, never on a file change, so it does not answer back either.
 *
 * null when the directory is not there yet - call again once it is.
 */
export function watchStatusHooks(
  settingsFile: string,
  eventsDir: string,
  opts: HookWatchOptions = {},
): Disposable | null {
  const dir = path.dirname(settingsFile);
  const name = path.basename(settingsFile);
  const delay = opts.debounceMs ?? HOOK_RESYNC_DEBOUNCE_MS;
  let timer: NodeJS.Timeout | null = null;
  let watcher: FSWatcher;
  try {
    watcher = watch(dir, { persistent: false }, (_event, filename) => {
      // an atomic write renames a `.tmp` sibling in, so the directory reports other names too
      if (filename?.toString() !== name) return;
      if (timer) return;
      timer = setTimeout(() => {
        timer = null;
        void (opts.resync?.() ?? syncStatusHooks(settingsFile, eventsDir, true))
          .then((r) => opts.onSync?.(r.status))
          .catch((e) => opts.onError?.(e));
      }, delay);
    });
  } catch (e) {
    opts.onError?.(e);
    return null;
  }
  watcher.on("error", (e) => opts.onError?.(e));
  return {
    dispose() {
      watcher.close();
      if (timer) clearTimeout(timer);
    },
  };
}

/** the combo's own settings file, watched. see watchStatusHooks for why this is not a one-off sync. */
export function watchComboStatusHooks(
  appRoot: string,
  combo: Combo,
  opts: HookWatchOptions = {},
): Disposable | null {
  return watchStatusHooks(settingsLocalPath(combo), statusEventsDir(getStateDir(appRoot)), {
    // the title hook too, when it belongs
    resync: () => syncComboStatusHooks(appRoot, combo),
    ...opts,
  });
}

export interface StatusEvent {
  sessionId: string;
  event: string;
  at: number;
  notificationType?: string;
  message?: string;
  toolName?: string;
  /** the command, the file, the pattern the tool was called with - a few words of its input */
  toolTarget?: string;
  /** set when a subagent raised the event, not the session itself */
  agentId?: string;
  agentType?: string;
  /** background subagents still running. read on Stop: the turn is over, the work is not */
  backgroundAgents?: number;
  /**
   * what a Stop says is still in flight, subagents left out: commands, Monitors, wake-ups. absent
   * when the payload does not say, which is not the same as nothing left
   */
  tasks?: Array<Omit<SessionTask, "since">>;
  /** the background command whose end started this turn */
  endedTask?: string;
  /**
   * claude started this turn itself, the person did not: a background task's end, a Monitor's
   * event, a cron or a /loop firing. see ownTurn
   */
  own?: true;
  /** what a UserPromptSubmit says was submitted. a cron's fire is its prompt as written (firedBy) */
  prompt?: string;
  /** the folder the session's transcript is in */
  slug?: string;
}

/**
 * a payload cut at EVENT_MAX_BYTES is no longer JSON. the short fields near its start still are
 * readable, which is all the status needs. free text (messages) is not trusted from a cut payload.
 */
export function parseTruncatedEvent(text: string): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const field = (key: string) => {
    const m = new RegExp(`"${key}"\\s*:\\s*"((?:[^"\\\\]|\\\\.){1,200})"`).exec(text);
    if (!m?.[1]) return undefined;
    try {
      return JSON.parse(`"${m[1]}"`) as string;
    } catch {
      return m[1];
    }
  };
  for (const key of [
    "session_id",
    "hook_event_name",
    "source",
    "tool_name",
    "notification_type",
    "agent_id",
    "agent_type",
    "cwd",
  ]) {
    const v = field(key);
    if (v) out[key] = v;
  }
  // an Edit or a Write asking for permission carries the whole file: its short fields survive
  const input: Record<string, string> = {};
  for (const key of ["command", "file_path", "notebook_path", "pattern", "url", "query"]) {
    const v = field(key);
    if (v) input[key] = v;
  }
  if (Object.keys(input).length) out.tool_input = input;
  return out;
}

/** a message's last paragraph, where a turn that ends by asking asks. cut from the front. */
export function lastParagraph(message: string, max = 400): string {
  const paragraphs = message
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  const last = paragraphs.at(-1) ?? "";
  const flat = last.replace(/\s+/g, " ");
  return flat.length > max ? `…${flat.slice(flat.length - max + 1).trimStart()}` : flat;
}

const str = (v: unknown) => (typeof v === "string" && v ? v : undefined);

export function parseStatusEvent(payload: unknown, at: number): StatusEvent | null {
  if (!isObject(payload)) return null;
  const sessionId = payload.session_id;
  const event = payload.hook_event_name;
  if (typeof sessionId !== "string" || typeof event !== "string") return null;
  const ev: StatusEvent = { sessionId, event, at };
  const notificationType = str(payload.notification_type);
  // Stop carries the reply that ended the turn. it makes a better notification than "done".
  const message = str(payload.message) ?? str(payload.last_assistant_message);
  const toolName = str(payload.tool_name);
  const agentId = str(payload.agent_id);
  const agentType = str(payload.agent_type);
  if (notificationType) ev.notificationType = notificationType;
  if (message) ev.message = message;
  if (toolName) ev.toolName = toolName;
  if (toolName && isObject(payload.tool_input)) {
    const target = toolTarget(toolName, payload.tool_input, str(payload.cwd));
    if (target) ev.toolTarget = target;
  }
  if (agentId) ev.agentId = agentId;
  if (agentType) ev.agentType = agentType;
  // shells left running (a dev server) do not count: that turn is over. a payload cut at the byte
  // cap has lost this field, it comes after last_assistant_message
  const background = Array.isArray(payload.background_tasks)
    ? payload.background_tasks.filter(
        (t) => isObject(t) && t.type === "subagent" && t.status === "running",
      ).length
    : 0;
  if (background) ev.backgroundAgents = background;
  const left = leftRunning(payload);
  if (left) ev.tasks = left;
  // a background command that ended says so in the prompt that wakes the session. a Monitor's
  // event and its expiry have an <event> and no <status>
  const prompt = event === "UserPromptSubmit" ? str(payload.prompt) : undefined;
  if (prompt?.startsWith("<task-notification>") && prompt.includes("<status>")) {
    const ended = /<task-id>([^<]+)<\/task-id>/.exec(prompt)?.[1];
    if (ended) ev.endedTask = ended;
  }
  if (prompt) ev.prompt = prompt;
  if (event === "UserPromptSubmit" && ownTurn(str(payload.source), prompt)) ev.own = true;
  const transcript = str(payload.transcript_path);
  if (transcript) ev.slug = path.basename(path.dirname(transcript));
  return ev;
}

/**
 * who started a turn, by what its UserPromptSubmit says. the hook's `source` names it once claude
 * sends one (2.1.296 does not): `user` (the terminal) and `sdk` (grove chat, the editor) are the
 * person, the rest is claude's own. a `<task-notification>` is claude's own whatever the source: a
 * background task's end, a Monitor's event, a worker's notice grove pushed (an sdk message, so a claude
 * that sends a source may say `sdk`). a cron or a /loop firing is told by firedBy. anything else is the person
 */
const OWN_SOURCES: ReadonlySet<string> = new Set([
  "system",
  "loop_wakeup",
  "schedule_wakeup",
  "poll_event",
]);

function ownTurn(source: string | undefined, prompt: string | undefined): boolean {
  if (prompt?.startsWith("<task-notification>")) return true;
  return source ? OWN_SOURCES.has(source) : false;
}

/** what a /loop with no prompt of its own schedules: a marker, not words */
const LOOP_MARK = /^<<autonomous-loop(-dynamic)?>>$/;

/**
 * the prompt is one of the session's schedules firing: a cron fires its prompt as written, and a
 * /loop wake-up with no prompt of its own fires claude's autonomous loop check. `tasks` is what
 * its last Stop left running
 */
export function firedBy(tasks: SessionTasks | undefined, prompt: string | undefined): boolean {
  if (!tasks || !prompt) return false;
  return tasks.tasks.some(
    (t) =>
      t.kind === "schedule" &&
      (t.description === prompt ||
        (LOOP_MARK.test(t.description) && prompt.startsWith("# Autonomous loop"))),
  );
}

/**
 * the two arrays a Stop ends with, as one list: `background_tasks` (a background command and a
 * Monitor are both `type: "shell"`) and `session_crons` (CronCreate, ScheduleWakeup, /loop).
 * undefined when the payload has neither: one cut at the byte cap has lost them, and that must
 * read as unknown, never as nothing left
 */
export function leftRunning(payload: Record<string, unknown>): StatusEvent["tasks"] {
  const { background_tasks: shells, session_crons: crons } = payload;
  if (!Array.isArray(shells) && !Array.isArray(crons)) return undefined;
  const out: NonNullable<StatusEvent["tasks"]> = [];
  for (const t of Array.isArray(shells) ? shells : []) {
    // a subagent has its own rows, and keeps the mac awake: backgroundAgents counts those
    if (!isObject(t) || typeof t.id !== "string" || t.type === "subagent") continue;
    // the hook's schema says the array is what is in flight, running or pending. anything else
    // it might ever say has ended, and must not keep a mac awake
    if (t.status !== undefined && t.status !== "running" && t.status !== "pending") continue;
    const command = str(t.command);
    out.push({
      id: t.id,
      kind: "command",
      description: str(t.description) ?? command ?? "Background task",
      ...(command ? { command } : {}),
    });
  }
  for (const c of Array.isArray(crons) ? crons : []) {
    if (!isObject(c) || typeof c.id !== "string") continue;
    const schedule = str(c.schedule);
    out.push({
      id: c.id,
      kind: "schedule",
      description: str(c.prompt) ?? "",
      ...(schedule ? { schedule } : {}),
      ...(c.recurring === true ? { recurring: true } : {}),
    });
  }
  return out;
}

function next(
  prev: LiveStatus | undefined,
  ev: Pick<StatusEvent, "at">,
  state: LiveState,
  extra: Partial<LiveStatus> = {},
): LiveStatus {
  const turnStart = state === "running" ? (prev?.turnStart ?? ev.at) : prev?.turnStart;
  const out: LiveStatus = { state, at: ev.at, lastEventAt: ev.at, ...extra };
  if (turnStart !== undefined) out.turnStart = turnStart;
  // a wake-up stays one through its turn's asks and tools, to the Stop
  if (prev?.woke) out.woke = true;
  // what needed the person stays through claude's own turn. a new ask, a failure or the turn's
  // end is a fresh one that needs them, and stands in its place
  if (prev?.kept && state === "running") out.kept = prev.kept;
  return out;
}

/**
 * claude starts a turn of its own: it runs, and what needed the person before still does. one
 * level: a kept one is the status as it was, without what it kept or resumes
 */
function ownRun(
  prev: LiveStatus | undefined,
  ev: Pick<StatusEvent, "at">,
  extra: Partial<LiveStatus> = {},
): LiveStatus {
  const needs = needing(prev);
  const out = next(undefined, ev, "running", extra);
  if (needs) {
    const { kept: _, resume: __, letGo: ___, ...was } = needs;
    out.kept = was;
  }
  return out;
}

/**
 * a permission prompt or a question. a background agent can ask after the main thread's turn
 * ended, or while the main thread asks: what it interrupts is kept, to come back when its ask
 * ends. one level, so an ask on top of an agent's ask keeps what that one kept
 */
function ask(
  prev: LiveStatus | undefined,
  ev: StatusEvent,
  extra: Partial<LiveStatus>,
): LiveStatus {
  // a running turn is kept too while it keeps what needed the person: else an agent asking on a
  // turn claude started itself, and then going, would lose that
  const kept =
    ev.agentId && prev && (prev.state !== "running" || prev.kept)
      ? (prev.resume ?? prev)
      : undefined;
  return next(prev, ev, "permission", {
    ...extra,
    // a subagent asking: the notification can land on it, not only on its session
    ...(ev.agentId ? { agentId: ev.agentId } : {}),
    ...(kept ? { resume: kept } : {}),
  });
}

/**
 * the ask is over: what it interrupted comes back as it was, else the turn runs on. a hook says so,
 * or claude's session registry does at an approval (applyApprovals)
 */
export function answered(prev: LiveStatus, ev: Pick<StatusEvent, "at">): LiveStatus {
  if (!prev.resume) return next(prev, ev, "running");
  return { ...prev.resume, lastEventAt: Math.max(prev.lastEventAt, ev.at) };
}

/** one event on top of what we knew. undefined means the session is no longer live. */
export function reduceStatus(
  prev: LiveStatus | undefined,
  ev: StatusEvent,
): LiveStatus | undefined {
  // heartbeats from a background agent keep a running session fresh, and nothing else
  const touched = prev ? { ...prev, lastEventAt: Math.max(prev.lastEventAt, ev.at) } : prev;
  switch (ev.event) {
    case "UserPromptSubmit": {
      // a background command or agent that ended wakes the session. what that turn ends on is the
      // result of work the person handed off
      const extra = { turnStart: ev.at, ...(ev.endedTask ? { woke: true as const } : {}) };
      // the person's prompt answers what needed them. claude's own turn does not
      return ev.own ? ownRun(prev, ev, extra) : next(undefined, ev, "running", extra);
    }
    case "PermissionRequest":
      return ask(prev, ev, {
        ...(ev.toolName ? { detail: ev.toolName } : {}),
        ...(ev.toolTarget ? { target: ev.toolTarget } : {}),
      });
    case "PostToolUse":
      // only the one that asked ends an ask: a background agent's tools keep running while the
      // main thread waits on the person, and the main thread's while an agent does
      if (prev?.state === "permission") {
        return ev.agentId === prev.agentId ? answered(prev, ev) : touched;
      }
      if (ev.agentId) return touched;
      // after a turn ended, a tool call means a new turn started without a prompt - a background
      // task finishing wakes the conversation up on its own. claude's turn, not the person's reply
      if (prev?.state === "waiting" || prev?.state === "failed") return ownRun(prev, ev);
      return next(prev, ev, "running");
    case "Notification":
      if (
        ev.notificationType === "permission_prompt" ||
        ev.notificationType === "agent_needs_input"
      ) {
        if (prev?.state === "permission") return touched;
        return ask(prev, ev, ev.message ? { detail: ev.message } : {});
      }
      if (ev.notificationType === "idle_prompt" && prev?.state !== "waiting") {
        return next(prev, ev, "waiting");
      }
      return touched;
    case "Stop": {
      if (ev.agentId) return touched;
      const turnMs = prev?.turnStart !== undefined ? ev.at - prev.turnStart : undefined;
      return next(undefined, ev, "waiting", {
        ...(turnMs !== undefined ? { turnMs } : {}),
        ...(ev.message
          ? { detail: squash(ev.message, 160), question: lastParagraph(ev.message) }
          : {}),
        // the person's turn, whatever still works in the background: a question asked here is
        // real. a background agent's finish starts a turn of its own
        ...(ev.backgroundAgents ? { agentsLeft: ev.backgroundAgents } : {}),
        ...(prev?.woke ? { woke: true } : {}),
      });
    }
    case "StopFailure":
      return next(undefined, ev, "failed", ev.message ? { detail: ev.message } : {});
    case "SessionEnd": {
      // the editor tab or the terminal closed, /exit, a crash: what needed the person still does,
      // until they dismiss it. anything else ends with the session
      const needs = needing(prev);
      if (!needs) return undefined;
      const { kept: _, letGo: __, ...was } = needs;
      return was;
    }
    // a subagent starting or finishing is not the session starting or finishing. SubagentStop even
    // carries the agent's closing message, which must never read as the session's own.
    case "SubagentStart":
      return touched;
    case "SubagentStop":
      // the agent that asked is done: its ask is over too, answered or denied
      if (prev?.state === "permission" && ev.agentId && ev.agentId === prev.agentId) {
        return answered(prev, ev);
      }
      return touched;
    default:
      return touched;
  }
}

/** a session keeps this many agent ids. a long one spawns plenty; the newest are what anyone reads. */
const MAX_AGENT_RUNS = 64;

/**
 * the subagent lifecycle, kept beside the session's own state rather than inside it - reduceStatus
 * treats these events as heartbeats on purpose. undefined means the session is gone.
 *
 * every agent id here is taken on trust: Claude Code runs internal agents for /btw and prompt
 * suggestions that raise the same events, and only a meta file on disk tells them apart.
 */
export function reduceAgentRuns(
  prev: Readonly<Record<string, AgentRun>> | undefined,
  ev: StatusEvent,
): Record<string, AgentRun> | undefined {
  if (ev.event === "SessionEnd") return undefined;
  if (!ev.agentId) return prev;
  if (ev.event !== "SubagentStart" && ev.event !== "SubagentStop") return prev;
  const run: AgentRun = { ...prev?.[ev.agentId] };
  if (ev.event === "SubagentStart") run.startedAt = ev.at;
  else run.stoppedAt = ev.at;
  if (ev.agentType) run.agentType = ev.agentType;
  const out: Record<string, AgentRun> = { ...prev, [ev.agentId]: run };
  const ids = Object.keys(out);
  if (ids.length > MAX_AGENT_RUNS) {
    const at = (id: string) => out[id]?.startedAt ?? out[id]?.stoppedAt ?? 0;
    for (const id of ids.sort((a, b) => at(a) - at(b)).slice(0, ids.length - MAX_AGENT_RUNS)) {
      delete out[id];
    }
  }
  return out;
}

/**
 * what a session left running, kept beside its state: none of it moves reduceStatus. a Stop lists
 * everything in flight, so the list is replaced whole at each one and nothing is inferred between
 * two of them. a task that starts and ends inside one turn is never listed. undefined means
 * nothing is left, or the session is gone.
 */
export function reduceTasks(
  prev: SessionTasks | undefined,
  ev: StatusEvent,
): SessionTasks | undefined {
  if (ev.event === "SessionEnd") return undefined;
  if (ev.agentId) return prev;
  if (ev.event === "UserPromptSubmit" && ev.endedTask && prev) {
    const tasks = prev.tasks.filter((t) => t.id !== ev.endedTask);
    if (tasks.length === prev.tasks.length) return prev;
    return tasks.length ? { ...prev, tasks } : undefined;
  }
  // a Stop cut at the byte cap does not say: what was known stands
  if (ev.event !== "Stop" || !ev.tasks) return prev;
  if (ev.tasks.length === 0) return undefined;
  const tasks = ev.tasks.map((t): SessionTask => {
    const was =
      prev?.tasks.find((p) => p.id === t.id) ??
      // a /loop schedules a new one-shot at every tick. the same prompt is the same polling task
      (t.kind === "schedule"
        ? prev?.tasks.find((p) => p.kind === "schedule" && p.description === t.description)
        : undefined);
    return { ...t, since: was?.since ?? ev.at };
  });
  const slug = ev.slug ?? prev?.slug;
  return { tasks, at: ev.at, ...(slug ? { slug } : {}) };
}

/** a command younger than this is not a task yet: a one-off script is nothing to watch */
export const TASK_MIN_MS = 60_000;

/**
 * the tasks that count: every schedule, and every command that is still there a minute after the
 * Stop that first listed it. what the lists show and what keeps the mac awake both come from here
 */
export function liveTasks(t: SessionTasks | undefined, now: number): SessionTask[] {
  return t?.tasks.filter((x) => x.kind === "schedule" || now - x.since >= TASK_MIN_MS) ?? [];
}

/**
 * every event file in the directory, oldest first, each removed once read. ordered by mtime:
 * the hooks run async, so names alone do not say which came first within a second.
 */
export async function drainStatusEvents(eventsDir: string): Promise<StatusEvent[]> {
  let names: string[];
  try {
    names = (await readdir(eventsDir)).filter((n) => n.endsWith(".json"));
  } catch {
    return [];
  }
  const files = await Promise.all(
    names.map(async (n) => {
      const file = path.join(eventsDir, n);
      try {
        return { file, at: (await stat(file)).mtimeMs };
      } catch {
        return null;
      }
    }),
  );
  const events: StatusEvent[] = [];
  for (const f of files
    .filter((x) => x !== null)
    .sort((a, b) => a.at - b.at || a.file.localeCompare(b.file))) {
    // claim by rename, so two readers never both take one
    const claimed = `${f.file}.read`;
    try {
      await rename(f.file, claimed);
      const text = await readFile(claimed, "utf8");
      let payload: unknown;
      try {
        payload = JSON.parse(text);
      } catch {
        payload = parseTruncatedEvent(text);
      }
      const ev = parseStatusEvent(payload, f.at);
      if (ev) events.push(ev);
    } catch {
      // gone already, or not JSON
    } finally {
      await unlink(claimed).catch(() => {});
    }
  }
  return events;
}
