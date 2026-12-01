// the workers an orchestrating chat started: background claude sessions, listed per chat, and the three
// tools the chat starts and checks them with. a worker is a normal `claude --bg` session - grove's
// rows show it and, when it needs the person, Needs you does. nothing here supervises anything.
import path from "node:path";
import type {
  AgentDefinition,
  McpSdkServerConfigWithInstance,
} from "@anthropic-ai/claude-agent-sdk";
import {
  answerOf,
  type BackgroundEntry,
  type Combo,
  isObject,
  type LiveStatus,
  projectIdOf,
  readConversation,
  readJsonGuarded,
  writeFileAtomic,
} from "@grove/core";
import type { ChatWorker } from "../../shared/ipc.ts";
import { AppError } from "../errors.ts";
import { log } from "../log.ts";

/** the server's name, so a tool is `mcp__workers__start_worker`. never `grove` */
export const WORKERS_SERVER = "workers";

/** what a finished worker's last message is cut to, the end kept: that is where the result is */
export const LAST_MESSAGE_MAX = 8000;

const BRIEF_LINE_MAX = 100;
/** a brief is typed text. past this it was pasted by mistake */
const BRIEF_MAX = 50_000;

export interface Worker {
  /** the chat that started it */
  chat: string;
  /** the project's name */
  project: string;
  shortId?: string;
  /** the first line of its brief */
  brief: string;
  at: number;
  /**
   * its chat has been told it finished. false: not yet. absent: written before 1.3, which told
   * nobody (see `workerNotifier`)
   */
  told?: boolean;
}

/**
 * which workers each chat started, `workers.json` beside `orchestrating.json`. it outlives the app: a
 * chat resumes across restarts and has to find its workers again. the key is the worker's session
 * id, or its short id when claude has not said more.
 *
 * ```json
 * { "<worker session id>": { "chat": "<chat id>", "project": "kirby", "shortId": "d7b6bcc2", "brief": "…", "at": 1758600000000, "told": false } }
 * ```
 */
export class WorkerList {
  private readonly file: string;
  private readonly changed: (() => void) | undefined;
  private workers = new Map<string, Worker>();
  /** a file that is not JSON, or not an object, is someone's: never written over, as setMarks does */
  private unreadable = false;
  /** saves run one after another: a rename that finishes late must not undo a newer one */
  private writing: Promise<unknown> = Promise.resolve();

  /** `changed`: the list moved (a worker added, a chat's workers moved), before it is written */
  constructor(appRoot: string, changed?: () => void) {
    this.file = path.join(appRoot, "workers.json");
    this.changed = changed;
  }

  async load(): Promise<void> {
    const read = await readJsonGuarded(this.file);
    if (read.status === "invalid") log.warn("workers.json:", read.message);
    if (read.status === "invalid" || (read.status === "ok" && !isObject(read.value))) {
      this.unreadable = true;
      return;
    }
    if (read.status !== "ok" || !isObject(read.value)) return;
    for (const [id, v] of Object.entries(read.value)) {
      if (!isObject(v) || typeof v.chat !== "string" || typeof v.project !== "string") continue;
      this.workers.set(id, {
        chat: v.chat,
        project: v.project,
        ...(typeof v.shortId === "string" ? { shortId: v.shortId } : {}),
        brief: typeof v.brief === "string" ? v.brief : "",
        at: typeof v.at === "number" ? v.at : 0,
        ...(typeof v.told === "boolean" ? { told: v.told } : {}),
      });
    }
  }

  all(): Array<[string, Worker]> {
    return [...this.workers];
  }

  /** a chat's workers, oldest first */
  of(chat: string): Array<[string, Worker]> {
    return [...this.workers].filter(([, w]) => w.chat === chat).sort((a, b) => a[1].at - b[1].at);
  }

  /**
   * the chat that started a session, by its session id, else by the short id its supervisor row has:
   * a worker is keyed by the short id when claude did not say more
   */
  chatOf(sessionId: string, shortId?: string): string | undefined {
    const direct = this.workers.get(sessionId);
    if (direct) return direct.chat;
    if (!shortId) return undefined;
    for (const [id, w] of this.workers) if (id === shortId || w.shortId === shortId) return w.chat;
    return undefined;
  }

  /** false when it could not be written down. it is in the list for this run either way */
  async add(id: string, worker: Worker): Promise<boolean> {
    this.workers.set(id, worker);
    this.changed?.();
    return this.save();
  }

  /** its chat has been told, or not. in the list at once, written when its turn comes */
  async setTold(id: string, told: boolean): Promise<void> {
    const w = this.workers.get(id);
    if (!w) return;
    this.workers.set(id, { ...w, told });
    await this.save();
  }

  /** /clear: the chat goes on under a new id, and its workers with it */
  async move(from: string, to: string): Promise<void> {
    const mine = this.of(from);
    if (mine.length === 0) return;
    for (const [id, w] of mine) this.workers.set(id, { ...w, chat: to });
    this.changed?.();
    await this.save();
  }

  /** a worker that is not written down is still running: this never throws */
  private save(): Promise<boolean> {
    const run = this.writing.then(async () => {
      if (this.unreadable) return false;
      try {
        // what the list is when its turn comes, so the last save always holds everything
        await writeFileAtomic(
          this.file,
          `${JSON.stringify(Object.fromEntries(this.workers), null, 2)}\n`,
        );
        return true;
      } catch (e) {
        log.warn("workers.json:", e);
        return false;
      }
    });
    this.writing = run;
    return run;
  }
}

export interface WorkerDeps {
  /** the chat's id now: /clear gives the same claude a new one, and the server goes on */
  chat: () => string;
  /** the agents this chat was launched with: `agent` names one of them */
  agents: Record<string, AgentDefinition>;
  combos: () => readonly Combo[];
  /** the project the chat itself is in, by project id */
  ownProject: (chat: string) => string | undefined;
  start: (
    combo: Combo,
    brief: string,
    extraArgs?: string[],
  ) => Promise<{ shortId?: string; sessionId?: string }>;
  /** `claude agents`, read now. null: not known */
  read: () => Promise<ReadonlyMap<string, BackgroundEntry> | null>;
  live: () => ReadonlyMap<string, LiveStatus>;
  /**
   * what a session's last turn ended on, from its transcript. undefined: it ended on no message.
   * null: there is no transcript to read yet (not indexed, or gone)
   */
  lastMessage: (sessionId: string) => Promise<string | undefined | null>;
  workers: WorkerList;
}

export type WorkerStatus =
  | "working"
  | "needs you"
  | "done"
  | "failed"
  | "stopped"
  | "not known yet";

/**
 * what a worker is doing, from the supervisor first and the hooks after it. the supervisor knows a
 * session no hook covers, and a hook knows a turn sooner than its next read
 */
export function workerStatus(
  bg: BackgroundEntry | undefined,
  live: LiveStatus | undefined,
): { status: WorkerStatus; waitingFor?: string } {
  if (bg?.state === "stopped") return { status: "stopped" };
  if (bg?.state === "failed" || (!bg && live?.state === "failed")) return { status: "failed" };
  if (bg?.state === "blocked" || live?.state === "permission") {
    const waitingFor = bg?.waitingFor ?? live?.detail;
    return { status: "needs you", ...(waitingFor ? { waitingFor } : {}) };
  }
  if (bg?.state === "working" || live?.state === "running") return { status: "working" };
  if (bg?.state === "done" || (!bg && live?.state === "waiting")) return { status: "done" };
  return { status: "not known yet" };
}

interface ToolResult {
  [key: string]: unknown;
  content: Array<{ type: "text"; text: string }>;
  isError?: boolean;
}

const say = (text: string): ToolResult => ({ content: [{ type: "text", text }] });
const fail = (text: string): ToolResult => ({ ...say(text), isError: true });

const names = (list: readonly string[]) => (list.length > 0 ? list.join(", ") : "none");

/** the end of a long message, from a whole character: a cut inside a surrogate pair is garbage */
function tail(text: string): string {
  if (text.length <= LAST_MESSAGE_MAX) return text;
  let cut = text.slice(-LAST_MESSAGE_MAX);
  const first = cut.charCodeAt(0);
  if (first >= 0xdc00 && first <= 0xdfff) cut = cut.slice(1);
  return `…${cut}`;
}

/** the row of the read for a worker: by its session id, else by the short id it was started with */
export function rowFor(
  id: string,
  w: Worker,
  entries: ReadonlyMap<string, BackgroundEntry> | null,
): [string, BackgroundEntry | undefined] {
  const direct = entries?.get(id);
  if (direct) return [id, direct];
  const short = w.shortId ?? id;
  const found = [...(entries?.values() ?? [])].find((e) => e.id === short);
  return [found?.sessionId ?? id, found];
}

/**
 * a chat's workers as its agents drawer lists them: working and blocked ones first, then the
 * newest. cached state only (the supervisor's last rows, the hooks): nothing here runs a command.
 * `rowOf` is the worker's session in grove's list, for its transcript and its last activity
 */
export function workerViews(
  mine: ReadonlyArray<readonly [string, Worker]>,
  entries: ReadonlyMap<string, BackgroundEntry> | null,
  live: ReadonlyMap<string, LiveStatus>,
  rowOf: (sessionId: string) => { key: string; activityMs: number } | undefined,
): ChatWorker[] {
  const open = (w: ChatWorker) => Number(w.state === "working" || w.state === "blocked");
  return mine
    .map(([id, w]): ChatWorker => {
      const [sessionId, bg] = rowFor(id, w, entries);
      const { status, waitingFor } = workerStatus(bg, live.get(sessionId));
      const row = rowOf(sessionId);
      return {
        id,
        label: w.brief || `worker ${w.shortId ?? id.slice(0, 8)}`,
        project: w.project,
        state: status === "needs you" ? "blocked" : status === "not known yet" ? "unknown" : status,
        ...(waitingFor ? { waitingFor } : {}),
        since: w.at,
        ...(row ? { key: row.key, activityMs: row.activityMs } : {}),
      };
    })
    .sort((a, b) => open(b) - open(a) || b.since - a.since);
}

/** the handlers of the three tools, as plain functions: the server only gives them a schema */
export function workerTools(deps: WorkerDeps) {
  const projectNames = () =>
    deps
      .combos()
      .filter((c) => !c.archived)
      .map((c) => c.name);

  const findProject = (given: string): Combo | undefined =>
    deps.combos().find((c) => !c.archived && (c.name === given || projectIdOf(c) === given));

  /** a worker of this chat, by its session id or its short id */
  const findWorker = (given: string) =>
    deps.workers
      .of(deps.chat())
      .find(([id, w]) => id === given || (w.shortId !== undefined && w.shortId === given));

  return {
    async start_worker(args: {
      project?: string | undefined;
      brief: string;
      agent?: string | undefined;
    }): Promise<ToolResult> {
      const brief = args.brief.trim();
      if (!brief) return fail("brief is empty. say what the worker should do.");
      const given = args.project ?? deps.ownProject(deps.chat());
      if (!given) return fail(`no project. pass one of: ${names(projectNames())}.`);
      const combo = findProject(given);
      if (!combo) return fail(`no project called "${given}". projects: ${names(projectNames())}.`);
      const extra: string[] = [];
      if (args.agent) {
        // a model's string, not a key of ours: "constructor" is not an agent
        const a = Object.hasOwn(deps.agents, args.agent) ? deps.agents[args.agent] : undefined;
        if (!a) {
          return fail(
            `no agent called "${args.agent}". agents: ${names(Object.keys(deps.agents))}.`,
          );
        }
        const def = {
          description: a.description,
          prompt: a.prompt,
          ...(a.model ? { model: a.model } : {}),
          ...(a.effort !== undefined ? { effort: a.effort } : {}),
        };
        extra.push("--agents", JSON.stringify({ [args.agent]: def }), "--agent", args.agent);
      }
      let started: { shortId?: string; sessionId?: string };
      try {
        // an agent brings its own tier: the project's model and effort would override it
        started = await deps.start(
          args.agent ? { ...combo, model: undefined, effort: undefined } : combo,
          brief,
          extra,
        );
      } catch (e) {
        // the app's own line points at a Terminal button a chat does not have
        if (e instanceof AppError && e.code === "not-trusted") {
          return fail(
            `claude has not been trusted in ${combo.root} yet. the user has to run claude there once in a terminal and accept the trust prompt, then you can try again.`,
          );
        }
        return fail(e instanceof AppError ? e.message : String(e));
      }
      const id = started.sessionId ?? started.shortId;
      if (!id) {
        return say(
          `started in ${combo.name}, but claude did not say which session it is. it is in the project's rows in grove.`,
        );
      }
      const saved = await deps.workers.add(id, {
        chat: deps.chat(),
        project: combo.name,
        ...(started.shortId ? { shortId: started.shortId } : {}),
        brief: brief.split("\n")[0]?.trim().slice(0, BRIEF_LINE_MAX) ?? "",
        at: Date.now(),
        told: false,
      });
      return say(
        `started worker ${id} in ${combo.name}. it runs in the project's own permission mode and is a row in grove. you are told here when it is done or failed, so do not poll. call worker_status with that id for its result.${saved ? "" : " the worker list could not be saved, so list_workers will not show it after grove restarts."}`,
      );
    },

    async worker_status(args: { session_id: string }): Promise<ToolResult> {
      const found = findWorker(args.session_id.trim());
      if (!found) {
        return fail(
          `this chat has no worker ${args.session_id}. list_workers shows the ones it started.`,
        );
      }
      const [id, w] = found;
      const [sessionId, bg] = rowFor(id, w, await deps.read());
      const { status, waitingFor } = workerStatus(bg, deps.live().get(sessionId));
      const head = `worker ${w.shortId ?? id} in ${w.project}: ${status}`;
      if (status === "needs you") {
        return say(
          `${head}${waitingFor ? ` (${waitingFor})` : ""}. the user answers it in grove, in the worker's own session. you cannot.`,
        );
      }
      if (status !== "done") return say(head);
      const said = await deps.lastMessage(sessionId).catch(() => null);
      if (said === null) {
        return say(`${head}. its transcript is not readable yet. ask again in a moment.`);
      }
      const last = said?.trim();
      if (!last) return say(`${head}. it left no final message.`);
      return say(`${head}. its last message:\n\n${tail(last)}`);
    },

    async list_workers(): Promise<ToolResult> {
      const mine = deps.workers.of(deps.chat());
      if (mine.length === 0) return say("this chat has started no workers.");
      const entries = await deps.read();
      const live = deps.live();
      const lines = mine.map(([id, w]) => {
        const [sessionId, bg] = rowFor(id, w, entries);
        const { status } = workerStatus(bg, live.get(sessionId));
        return `${w.shortId ?? id} | ${w.project} | ${status} | ${w.brief}`;
      });
      return say(lines.join("\n"));
    },
  };
}

/**
 * the sdk server of the three tools, one per call: a keep-warm fork never shares an instance with
 * the live claude. loaded when asked for, like the sdk itself. each tool is `alwaysLoad`, so the
 * model has the schemas on its first turn and not after a ToolSearch
 */
export async function workerServer(deps: WorkerDeps): Promise<McpSdkServerConfigWithInstance> {
  const [{ createSdkMcpServer, tool }, { z }] = await Promise.all([
    import("@anthropic-ai/claude-agent-sdk"),
    import("zod"),
  ]);
  const t = workerTools(deps);
  return createSdkMcpServer({
    name: WORKERS_SERVER,
    tools: [
      tool(
        "start_worker",
        'Start a worker: a background Claude Code session in a project, for long, independent work that should be reviewed on its own. The user can open it in Grove. It runs in the project\'s own permission mode and asks the user, not you, when it needs a permission. Returns its session id. Example: {"brief": "Add a --dry-run flag to the sync command and a test for it. Open a PR when the suite passes."}',
        {
          brief: z
            .string()
            .min(1)
            .max(BRIEF_MAX)
            .describe(
              "What the worker should do, complete in itself: it sees nothing of this chat.",
            ),
          project: z
            .string()
            .optional()
            .describe("A project's name or id. Defaults to the project this chat is in."),
          agent: z
            .string()
            .optional()
            .describe("One of your listed agents, to run the worker as. Omit for a plain session."),
        },
        async (args) => t.start_worker(args),
        { alwaysLoad: true },
      ),
      tool(
        "worker_status",
        'Check a worker you started. Says working, needs you, done, failed or stopped. Done comes with the worker\'s last message. Example: {"session_id": "d7b6bcc2"}',
        {
          session_id: z
            .string()
            .min(1)
            .describe("The id start_worker returned, or its short form."),
        },
        async (args) => t.worker_status(args),
        { alwaysLoad: true },
      ),
      tool(
        "list_workers",
        "List the workers this chat started, one line each: id, project, status, what it was asked. Takes no arguments.",
        {},
        async () => t.list_workers(),
        { alwaysLoad: true },
      ),
    ],
  });
}

/** a worker's last message, from its transcript: the one a done worker ends on */
export async function lastMessageOf(file: string): Promise<string | undefined> {
  const state = await readConversation(file);
  const turn = state.items.findLast((i) => i.kind === "turn");
  return turn?.kind === "turn" ? answerOf(turn.work) || undefined : undefined;
}

/** a project's name as it goes in a notice: one line, short, and none of the characters that open a tag */
const SUMMARY_PROJECT_MAX = 60;
const inSummary = (project: string) =>
  [...project.replace(/[<>&\n\r]/g, "")].slice(0, SUMMARY_PROJECT_MAX).join("");

/**
 * tells a worker's chat when it finishes: each read of the supervisor's rows (`claude agents`, which
 * a state change already triggers, so no timer) goes through `tell`. one notice per worker, then
 * `told` is written down so a restart does not say it again. a chat that cannot take it now keeps it
 * `told: false`: the host says no for a chat not held here (its next open reads again) and for one
 * whose claude would not start (it waits before trying again). one no in a pass skips that chat's
 * other workers. `lost` is the host saying a notice never reached claude: told goes back to false.
 * passes run one after another: a notify can wait on a claude starting, and a second read must not
 * tell the same worker meanwhile
 */
export function workerNotifier(
  workers: WorkerList,
  notify: (chat: string, text: string) => Promise<string | undefined>,
) {
  let last: Promise<void> = Promise.resolve();
  /** the notices that went out, by the uuid the host gave each, and the worker each was about */
  const sent = new Map<string, string>();
  const tell = async (entries: ReadonlyMap<string, BackgroundEntry>) => {
    const refused = new Set<string>();
    for (const [id, w] of workers.all()) {
      if (w.told === true) continue;
      const state = rowFor(id, w, entries)[1]?.state;
      const finished = state === "done" || state === "failed";
      // from before 1.3, which told nobody: what had finished by now is not news
      if (w.told === undefined) {
        await workers.setTold(id, finished);
        continue;
      }
      if (!finished || refused.has(w.chat)) continue;
      // no worker text and no markup of anyone's in it: core reads this envelope as claude's own turn
      const text = `<task-notification><summary>worker ${w.shortId ?? id} in ${inSummary(w.project)} ${state === "failed" ? "has failed" : "is done"}. call worker_status for its result</summary></task-notification>`;
      const uuid = await notify(w.chat, text);
      if (!uuid) {
        refused.add(w.chat);
        continue;
      }
      sent.set(uuid, id);
      await workers.setTold(id, true);
    }
  };
  return {
    /** one read of the supervisor's rows */
    tell(entries: ReadonlyMap<string, BackgroundEntry>): Promise<void> {
      last = last.then(() => tell(entries)).catch((e) => log.warn("telling a worker's chat:", e));
      return last;
    },
    /** a notice the host pushed never began. the next read tells it again */
    lost(uuid: string): Promise<void> {
      const id = sent.get(uuid);
      if (id === undefined) return Promise.resolve();
      sent.delete(uuid);
      return workers.setTold(id, false);
    },
  };
}
