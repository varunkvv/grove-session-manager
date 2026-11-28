import type { Output } from "./transcript/outputs.ts";
import type { ModelUsage } from "./transcript/usage.ts";

export interface Warning {
  code: string;
  message: string;
}

export type Result<T> =
  | { ok: true; value: T; warnings: Warning[] }
  | { ok: false; error: { code: string; message: string; detail?: unknown } };

export function ok<T>(value: T, warnings: Warning[] = []): Result<T> {
  return { ok: true, value, warnings };
}

export function err<T = never>(code: string, message: string, detail?: unknown): Result<T> {
  return { ok: false, error: { code, message, detail } };
}

export type TitleSource =
  | "customTitle"
  | "agentName"
  | "aiTitle"
  | "summary"
  | "firstPrompt"
  | "lastPrompt"
  | "firstCommand";

/** an output with the agent that made it, when an agent did */
export interface SessionOutput extends Output {
  agent?: string;
}

export interface PrLink {
  number: number;
  url?: string;
  repo?: string;
}

/** everything lifted out of a transcript. every field is optional on purpose - the format is internal. */
export interface ParsedMeta {
  sessionId?: string;
  cwd?: string;
  relocatedCwd?: string;
  gitBranch?: string;
  version?: string;
  entrypoint?: string;
  createdAt?: number;
  lastActivityMs?: number;
  customTitle?: string;
  agentName?: string;
  aiTitle?: string;
  summary?: string;
  firstPrompt?: string;
  lastPrompt?: string;
  firstCommand?: string;
  tag?: string;
  pr?: PrLink;
  /** a teleported-from marker with no conversation. listed by the index, hidden by default in UIs. */
  stub?: boolean;
  /** an SDK script's run: sdk entrypoint and no prompt from a person. grove's own chats mark theirs. */
  script?: boolean;
  /** complete lines that parsed as JSON objects. 0 means the shape moved or the file is junk. */
  recognized: number;
}

export interface SessionRecord extends ParsedMeta {
  /** transcript path. this is the row identity - titles and even session ids are not unique enough. */
  path: string;
  projectDirName: string;
  /** falls back to the filename stem, which always equals the session id in practice */
  sessionId: string;
  mtimeMs: number;
  size: number;
  /** false when the file was listed but not parsed (over the cap, or the read failed) */
  parsed: boolean;
  title?: string;
  titleSource?: TitleSource;
  /** last user/assistant timestamp, else mtime. sort and "2d ago" use this. */
  activityMs: number;
  /** tokens per model, subagents included, biggest first. absent until the usage pass reaches it. */
  usage?: ModelUsage[];
  /** the model of the session's own transcript, the biggest when it changed model on the way */
  model?: string;
  /** what it made or touched for people, its agents' too, oldest first. one url once */
  outputs?: SessionOutput[];
  /** jira cloud id -> site its transcripts taught. an output still waiting on one (`need`) may be in another session's */
  sites?: Record<string, string>;
  /** slack channel id -> name, learned from the slack results of any transcript of the session */
  channels?: Record<string, string>;
}

export type ComboRelation = "root" | "inside";

export interface SessionView extends SessionRecord {
  comboName?: string;
  comboRelation?: ComboRelation;
}

export type BranchSpec =
  | { kind: "detach" }
  | { kind: "new"; name: string; base?: string }
  | { kind: "existing"; name: string };

export type FolderMode = "worktree" | "reference";

export interface ComboFolder {
  path: string;
  mode: FolderMode;
  branch?: BranchSpec;
  as?: string;
  [extra: string]: unknown;
}

export interface Combo {
  name: string;
  root: string;
  note?: string;
  /** put away: out of the lists, with nothing on disk changed. only ever `true` */
  archived?: boolean;
  /** what a new session in it starts on: a `claude --model` alias and a `--effort`. absent: claude's own */
  model?: string;
  effort?: string;
  /** chats grove starts in it have orchestrating on. only ever `true`, like `archived` */
  orchestrating?: true;
  folders: ComboFolder[];
  [extra: string]: unknown;
}

export type FolderState = "ok" | "reference" | "absent" | "stale" | "foreign" | "missing-origin";

export interface FolderStatus {
  folder: ComboFolder;
  /** where the folder lives: the worktree dir under the root, or the reference path itself */
  target: string;
  state: FolderState;
  branch?: string;
  detached?: boolean;
  head?: string;
  locked?: boolean;
  dirty?: boolean;
  message?: string;
}

export type CreateAction =
  | "created"
  | "attached"
  | "exists"
  | "recreated"
  | "collision"
  | "refused-foreign"
  | "missing-origin"
  | "invalid-branch"
  | "stale"
  | "failed"
  | "not-applicable";

export interface GitTrace {
  args: string[];
  exitCode: number | null;
  stderr: string;
}

export interface FolderOutcome {
  folder: ComboFolder;
  target: string;
  action: CreateAction;
  state: FolderState;
  message?: string;
  /** worktree path that holds the branch we wanted */
  heldBy?: string;
  git?: GitTrace;
}

export type TeardownAction =
  | "removed"
  | "skipped-dirty"
  | "skipped-locked"
  | "untouched"
  | "failed";

export interface TeardownOutcome {
  folder: ComboFolder;
  target: string;
  action: TeardownAction;
  message?: string;
  dirtyPaths?: string[];
  git?: GitTrace;
}

export interface Disposable {
  dispose(): void;
}

/** what a live session is doing, from its hooks. "waiting" means its turn ended and it is your move. */
export type LiveState = "running" | "permission" | "waiting" | "failed";

/** exact times for one subagent, from the SubagentStart / SubagentStop hooks */
export interface AgentRun {
  agentType?: string;
  startedAt?: number;
  stoppedAt?: number;
}

/** something a session left running: a background command or Monitor, or a scheduled wake-up */
export interface SessionTask {
  id: string;
  kind: "command" | "schedule";
  /** command: the description its tool call gave it. schedule: the prompt it will submit */
  description: string;
  /** command only */
  command?: string;
  /** schedule only: the cron expression, and whether it fires more than once */
  schedule?: string;
  recurring?: boolean;
  /** when grove first saw it at a Stop. a /loop's next wake-up keeps the one before it */
  since: number;
}

/** what a session's last whole Stop listed */
export interface SessionTasks {
  tasks: SessionTask[];
  /** the folder its transcript is in, for the output files */
  slug?: string;
  at: number;
}

/**
 * one subagent of a session, as far as anything on disk can say. there is no progress signal in
 * Claude Code - no percentage, no step count - so this is what it did last and when.
 */
export interface SessionAgent {
  /** the `<id>` of `subagents/agent-<id>.jsonl` */
  id: string;
  agentType: string;
  /** the label the parent gave it when it spawned it. the best single thing to show. */
  description?: string;
  /** the start of what it was asked, for an agent nobody labelled - a workflow's are not */
  asked?: string;
  /** "foreground" | "background". a background agent outlives the turn that started it. */
  requestShape?: string;
  spawnDepth?: number;
  /** the Agent call that started it, in the session's transcript or in another agent's */
  toolUseId?: string;
  /** the workflow run it ran in: its directory under `subagents/workflows/` */
  workflow?: string;
  startedAt: number;
  /** the agent transcript's mtime */
  lastActivityAt: number;
  lastTool?: string;
  lastToolAt?: number;
  /** what its last response ran on, as its own transcript says: a model id, and the effort */
  model?: string;
  effort?: string;
  state: "running" | "done";
  /** one line from a cheap model reading the agent's own transcript: what it is doing right now */
  summary?: string;
  summaryAt?: number;
  /** once it has finished and someone looked: what it found or did, in one line. asked once. */
  found?: string;
}

export interface LiveStatus {
  state: LiveState;
  /** when it entered this state */
  at: number;
  /** the last event of any kind, subagents included. a running session with none for long is stale. */
  lastEventAt: number;
  /** when the current turn started, for "finished after 12m" */
  turnStart?: number;
  turnMs?: number;
  /**
   * a background command or agent ending started this turn. its end is told however short it is:
   * it is the result of work the person handed off
   */
  woke?: true;
  /** background subagents the turn's Stop left working: the main thread is idle, the work is not */
  agentsLeft?: number;
  /** the tool asking for permission, or the notification's text */
  detail?: string;
  /** what the tool asking for permission would act on: the command, the file */
  target?: string;
  /**
   * the end of the message a finished turn ended on: the last paragraph, where the question to
   * the person almost always is. `detail` keeps its start.
   */
  question?: string;
  /** a subagent raised the permission prompt, not the session itself. only while it asks. */
  agentId?: string;
  /**
   * what a subagent's ask interrupted, put back as it was when that ask ends: a turn that had
   * ended, or the main thread's own ask. one level, never nested
   */
  resume?: LiveStatus;
  /**
   * what needed the person when claude started a turn of its own (a background task's end, a
   * Monitor's event, a cron or a /loop firing): still theirs to answer, so the session stays in
   * needs-you while it works. only on a running status, never nested. their reply or a dismiss ends it
   */
  kept?: LiveStatus;
  /** the person replied or dismissed it. a new event clears it. */
  seen?: boolean;
  /** grove ended this process itself (a quit, the reaper): its SessionEnd is not the session ending */
  letGo?: true;
  /**
   * no hook said this. `registry`: the live session registry saw a busy process. `agents`: Claude
   * Code's supervisor says its background session is blocked. re-derived on every pass. stored only
   * when it is an `agents` one someone dismissed: rebuilt, it would come back unseen.
   */
  source?: "registry" | "agents";
}
