import { mkdtempSync, readFileSync, realpathSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import type { BackgroundEntry, Combo, LiveStatus } from "@grove/core";
import { describe, expect, it } from "vitest";
import { AppError } from "../../src/main/errors.ts";
import type { BackgroundService } from "../../src/main/services/background.ts";
import { startBackground } from "../../src/main/services/startAgent.ts";
import {
  LAST_MESSAGE_MAX,
  type Worker,
  type WorkerDeps,
  WorkerList,
  workerNotifier,
  workerStatus,
  workerTools,
  workerViews,
} from "../../src/main/services/workers.ts";

const tmp = () => realpathSync(mkdtempSync(path.join(os.tmpdir(), "grove-workers-")));

const CHAT = "chat-0000";
const UUID = "d7b6bcc2-0000-4000-8000-000000000001";
const SHORT = "d7b6bcc2";

const combo = (name: string, extra: Partial<Combo> = {}): Combo => ({
  name,
  root: `/ws/${name}`,
  folders: [],
  ...extra,
});

const entry = (e: Partial<BackgroundEntry> = {}): BackgroundEntry => ({
  sessionId: UUID,
  id: SHORT,
  ...e,
});

const live = (state: LiveStatus["state"], extra: Partial<LiveStatus> = {}): LiveStatus => ({
  state,
  at: 1,
  lastEventAt: 1,
  ...extra,
});

const worker = (extra: Partial<Worker> = {}): Worker => ({
  chat: CHAT,
  project: "kirby",
  shortId: SHORT,
  brief: "add a flag",
  at: 1,
  ...extra,
});

function setup(o: Partial<WorkerDeps> = {}) {
  const dir = tmp();
  const workers = new WorkerList(dir);
  const started: Array<{ combo: string; brief: string; extra: string[] | undefined }> = [];
  let entries: ReadonlyMap<string, BackgroundEntry> | null = new Map();
  let lives = new Map<string, LiveStatus>();
  let last: string | undefined;
  const deps: WorkerDeps = {
    chat: () => CHAT,
    agents: {
      reviewer: { description: "reviews", prompt: "review it", model: "opus", effort: "high" },
    },
    combos: () => [combo("kirby"), combo("navi"), combo("old", { archived: true })],
    ownProject: () => "kirby",
    start: async (c, brief, extra) => {
      started.push({ combo: c.name, brief, extra });
      return { shortId: SHORT, sessionId: UUID };
    },
    read: async () => entries,
    live: () => lives,
    lastMessage: async () => last,
    workers,
    ...o,
  };
  return {
    dir,
    workers,
    started,
    tools: workerTools(deps),
    setEntries: (e: BackgroundEntry[] | null) =>
      (entries = e && new Map(e.map((x) => [x.sessionId, x]))),
    setLive: (id: string, s: LiveStatus) => (lives = new Map([[id, s]])),
    setLast: (t: string | undefined) => (last = t),
  };
}

/** a half of a surrogate pair with no other half beside it */
const LONE_SURROGATE = /[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/;

const text = (r: { content: Array<{ text: string }> }) => r.content[0]?.text ?? "";

describe("the worker list", () => {
  it("adds, lists by chat oldest first, moves on /clear and survives a reload", async () => {
    const dir = tmp();
    const list = new WorkerList(dir);
    await list.add("w2", worker({ at: 20 }));
    await list.add("w1", worker({ at: 10, shortId: undefined }));
    await list.add("other", worker({ chat: "elsewhere" }));
    expect(list.of(CHAT).map(([id]) => id)).toEqual(["w1", "w2"]);
    await list.move(CHAT, "chat-new");
    expect(list.of(CHAT)).toEqual([]);
    expect(list.of("chat-new").map(([id]) => id)).toEqual(["w1", "w2"]);
    expect(list.of("elsewhere")).toHaveLength(1);
    const again = new WorkerList(dir);
    await again.load();
    expect(again.of("chat-new")).toEqual(list.of("chat-new"));
    expect(again.of("elsewhere")).toHaveLength(1);
  });

  it("a missing, broken or oddly shaped file is an empty list, never a throw", async () => {
    const dir = tmp();
    const list = new WorkerList(dir);
    await list.load();
    expect(list.of(CHAT)).toEqual([]);
    writeFileSync(path.join(dir, "workers.json"), "{ not json");
    await list.load();
    expect(list.of(CHAT)).toEqual([]);
    writeFileSync(
      path.join(dir, "workers.json"),
      JSON.stringify({ a: 4, b: { chat: CHAT, project: "kirby", at: 5 } }),
    );
    await list.load();
    expect(list.of(CHAT)).toEqual([["b", { chat: CHAT, project: "kirby", brief: "", at: 5 }]]);
  });

  it("a file it cannot write does not fail the add", async () => {
    // the file's folder is a file
    const dir = tmp();
    writeFileSync(path.join(dir, "blocked"), "");
    const list = new WorkerList(path.join(dir, "blocked"));
    expect(await list.add("w", worker())).toBe(false);
    expect(list.of(CHAT)).toHaveLength(1);
  });

  it("parallel adds and a move are saved one after another: a reload sees every one", async () => {
    const dir = tmp();
    const list = new WorkerList(dir);
    const adds = Array.from({ length: 25 }, (_, n) => list.add(`w${n}`, worker({ at: n })));
    const moved = list.move(CHAT, "chat-new");
    expect(await Promise.all(adds)).toEqual(adds.map(() => true));
    await moved;
    const again = new WorkerList(dir);
    await again.load();
    // the file is the list as it ended: none dropped, the move applied to what it saw
    const ids = (l: WorkerList) =>
      [...l.of(CHAT), ...l.of("chat-new")].map(([id, w]) => `${id}:${w.chat}`).sort();
    expect(ids(again)).toHaveLength(25);
    expect(ids(again)).toEqual(ids(list));
  });

  it("a file that is not JSON, or not an object, is never written over", async () => {
    for (const bytes of ["{ not json", "[1, 2]", "4", ""]) {
      const dir = tmp();
      const file = path.join(dir, "workers.json");
      writeFileSync(file, bytes);
      const list = new WorkerList(dir);
      await list.load();
      expect(await list.add("w", worker())).toBe(false);
      await list.move(CHAT, "chat-new");
      expect(readFileSync(file, "utf8")).toBe(bytes);
      // still in the list for this run
      expect(list.of("chat-new")).toHaveLength(1);
    }
  });
});

describe("finding a worker's chat", () => {
  it("goes by the session id, else by the short id, in a worker filed under either", async () => {
    const list = new WorkerList(tmp());
    await list.add(UUID, worker());
    await list.add("aaaa1111", worker({ chat: "other", shortId: undefined }));
    await list.add(
      "bbbb2222-0000-4000-8000-000000000003",
      worker({ chat: "third", shortId: "bbbb2222" }),
    );
    expect(list.chatOf(UUID)).toBe(CHAT);
    // filed by the short id: the supervisor's row says which it is
    expect(list.chatOf("aaaa1111-0000-4000-8000-000000000002", "aaaa1111")).toBe("other");
    // filed by the uuid, and the row's short id is the one it was started with
    expect(list.chatOf("bbbb2222-0000-4000-8000-000000000003", "bbbb2222")).toBe("third");
    expect(list.chatOf("cccc3333-0000-4000-8000-000000000004", "cccc3333")).toBeUndefined();
    // a uuid that only starts the same is not the worker, and with no short id there is no guess
    expect(list.chatOf("aaaa1111-ffff-4000-8000-000000000005")).toBeUndefined();
  });

  it("follows a /clear: the chat's workers answer to the new id", async () => {
    const list = new WorkerList(tmp());
    await list.add(UUID, worker());
    await list.move(CHAT, "chat-new");
    expect(list.chatOf(UUID)).toBe("chat-new");
  });

  it("says when it moved: an add, and a move that had something to move, not an empty one", async () => {
    let moved = 0;
    const list = new WorkerList(tmp(), () => moved++);
    await list.add(UUID, worker());
    expect(moved).toBe(1);
    await list.move(CHAT, "chat-new");
    expect(moved).toBe(2);
    await list.move("a chat with none", "chat-newer");
    expect(moved).toBe(2);
    // a told flag is no news to a list of rows
    await list.setTold(UUID, true);
    expect(moved).toBe(2);
  });
});

describe("the workers a chat's drawer lists", () => {
  const OTHER = "e1e1e1e1-0000-4000-8000-000000000009";
  const row = (key: string, activityMs: number) => ({ key, activityMs });

  it("is the state of each, from the supervisor and the hooks, with what a blocked one waits on", () => {
    const entries = new Map([
      [UUID, entry({ state: "blocked", waitingFor: "permission prompt" })],
      [OTHER, entry({ sessionId: OTHER, id: "e1e1e1e1", state: "done" })],
    ]);
    const mine: Array<[string, Worker]> = [
      [UUID, worker({ at: 10 })],
      [OTHER, worker({ at: 20, shortId: "e1e1e1e1", brief: "second" })],
    ];
    const out = workerViews(mine, entries, new Map(), (id) =>
      id === UUID ? row("/p/a.jsonl", 500) : undefined,
    );
    expect(out).toEqual([
      // blocked first, though it is the older one
      {
        id: UUID,
        label: "add a flag",
        project: "kirby",
        state: "blocked",
        waitingFor: "permission prompt",
        since: 10,
        key: "/p/a.jsonl",
        activityMs: 500,
      },
      // no session of it in grove's list yet: nothing to open, and no last activity
      { id: OTHER, label: "second", project: "kirby", state: "done", since: 20 },
    ]);
  });

  it.each([
    ["working", entry({ state: "working" }), undefined, "working"],
    ["failed", entry({ state: "failed" }), undefined, "failed"],
    ["stopped", entry({ state: "stopped" }), undefined, "stopped"],
    [
      "a hook's permission before the next read",
      entry({ state: "working" }),
      live("permission", { detail: "Bash" }),
      "blocked",
    ],
    ["a first read that lags", undefined, undefined, "unknown"],
  ] as const)("%s", (_, bg, lv, state) => {
    const entries = bg ? new Map([[UUID, bg]]) : new Map<string, BackgroundEntry>();
    const lives = lv ? new Map([[UUID, lv]]) : new Map<string, LiveStatus>();
    const [w] = workerViews([[UUID, worker()]], entries, lives, () => undefined);
    expect(w?.state).toBe(state);
  });

  it("running ones first, then the newest", () => {
    const ids = ["w1", "w2", "w3", "w4"];
    const entries = new Map<string, BackgroundEntry>([
      ["w1", entry({ sessionId: "w1", state: "done" })],
      ["w2", entry({ sessionId: "w2", state: "working" })],
      ["w3", entry({ sessionId: "w3", state: "done" })],
      ["w4", entry({ sessionId: "w4", state: "working" })],
    ]);
    const mine = ids.map((id, i): [string, Worker] => [id, worker({ at: i + 1, shortId: id })]);
    const out = workerViews(mine, entries, new Map(), () => undefined);
    expect(out.map((w) => w.id)).toEqual(["w4", "w2", "w3", "w1"]);
  });

  it("finds a worker filed under its short id in the rows, and takes its session's key from that row", () => {
    const entries = new Map([[UUID, entry({ state: "working" })]]);
    const asked: string[] = [];
    const out = workerViews([[SHORT, worker()]], entries, new Map(), (id) => {
      asked.push(id);
      return row("/p/w.jsonl", 9);
    });
    expect(out[0]).toMatchObject({ id: SHORT, state: "working", key: "/p/w.jsonl" });
    expect(asked).toEqual([UUID]);
  });

  it("with no brief it is named by its short id, and with no read at all it is not known yet", () => {
    const out = workerViews([[UUID, worker({ brief: "" })]], null, new Map(), () => undefined);
    expect(out[0]).toMatchObject({ label: `worker ${SHORT}`, state: "unknown" });
  });

  it("is nothing for a chat with no workers", () => {
    expect(workerViews([], new Map(), new Map(), () => undefined)).toEqual([]);
  });
});

describe("a worker's status", () => {
  const cases: Array<
    [string, BackgroundEntry | undefined, LiveStatus | undefined, string, string?]
  > = [
    ["bg failed", entry({ state: "failed" }), live("running"), "failed"],
    ["bg stopped says stopped", entry({ state: "stopped" }), undefined, "stopped"],
    ["live failed, no bg row", undefined, live("failed"), "failed"],
    [
      "bg blocked is needs you, with what it waits on",
      entry({ state: "blocked", waitingFor: "permission prompt" }),
      undefined,
      "needs you",
      "permission prompt",
    ],
    [
      "live permission is needs you, with the tool",
      entry({ state: "working" }),
      live("permission", { detail: "Bash" }),
      "needs you",
      "Bash",
    ],
    ["bg working", entry({ state: "working" }), undefined, "working"],
    ["live running", undefined, live("running"), "working"],
    ["bg done", entry({ state: "done" }), undefined, "done"],
    ["bg done, live waiting", entry({ state: "done" }), live("waiting"), "done"],
    ["live waiting with no bg row", undefined, live("waiting"), "done"],
    ["nothing known", undefined, undefined, "not known yet"],
  ];
  it.each(cases)("%s", (_, bg, lv, status, waitingFor) => {
    expect(workerStatus(bg, lv)).toEqual({ status, ...(waitingFor ? { waitingFor } : {}) });
  });
});

describe("start_worker", () => {
  it("starts in the chat's own project, the brief as given, and writes it down", async () => {
    const t = setup();
    const r = await t.tools.start_worker({ brief: "  add a flag\nthen test it  " });
    expect(r.isError).toBeUndefined();
    expect(t.started).toEqual([{ combo: "kirby", brief: "add a flag\nthen test it", extra: [] }]);
    expect(text(r)).toContain(`started worker ${UUID} in kirby`);
    expect(t.workers.of(CHAT)).toEqual([
      [UUID, expect.objectContaining({ project: "kirby", shortId: SHORT, brief: "add a flag" })],
    ]);
  });

  it("takes a project by name or by id", async () => {
    const t = setup({ combos: () => [combo("Navi App", { root: "/ws/navi" })] });
    await t.tools.start_worker({ brief: "go", project: "navi" });
    await t.tools.start_worker({ brief: "go", project: "Navi App" });
    expect(t.started.map((s) => s.combo)).toEqual(["Navi App", "Navi App"]);
  });

  it("a project that is not one lists the names, and an archived one is not offered", async () => {
    const t = setup();
    for (const project of ["nope", "old"]) {
      const r = await t.tools.start_worker({ brief: "go", project });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain(`no project called "${project}"`);
      expect(text(r)).toContain("kirby, navi");
      expect(text(r)).not.toContain("old,");
    }
    expect(t.started).toEqual([]);
  });

  it("no project given and the chat is in none: says which to pass", async () => {
    const t = setup({ ownProject: () => undefined });
    const r = await t.tools.start_worker({ brief: "go" });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("kirby, navi");
  });

  it("an empty brief starts nothing", async () => {
    const t = setup();
    expect((await t.tools.start_worker({ brief: " \n " })).isError).toBe(true);
    expect(t.started).toEqual([]);
  });

  it("an agent goes as one --agents json and --agent, before the prompt", async () => {
    const t = setup();
    await t.tools.start_worker({ brief: "go", agent: "reviewer" });
    expect(t.started[0]?.extra).toEqual([
      "--agents",
      JSON.stringify({
        reviewer: { description: "reviews", prompt: "review it", model: "opus", effort: "high" },
      }),
      "--agent",
      "reviewer",
    ]);
    const miss = await t.tools.start_worker({ brief: "go", agent: "nobody" });
    expect(miss.isError).toBe(true);
    expect(text(miss)).toContain("agents: reviewer");
    expect(t.started).toHaveLength(1);
  });

  it("an agent's name is a key of the agents, not of Object: constructor starts nothing", async () => {
    const t = setup();
    for (const agent of ["constructor", "toString", "__proto__", "hasOwnProperty"]) {
      const r = await t.tools.start_worker({ brief: "go", agent });
      expect(r.isError, agent).toBe(true);
      expect(text(r)).toContain(`no agent called "${agent}"`);
    }
    expect(t.started).toEqual([]);
  });

  it("with an agent the project's model and effort are not sent, without one they are", async () => {
    const calls: string[][] = [];
    const background: Pick<BackgroundService, "dispatch"> = {
      dispatch: async (args) => {
        calls.push([...args]);
        return { ok: true, id: SHORT, sessionId: UUID, out: { code: 0, stdout: "", stderr: "" } };
      },
    };
    const t = setup({
      combos: () => [combo("kirby", { model: "opus", effort: "max" })],
      start: (c, brief, extra) => startBackground({ background }, c, brief, extra),
    });
    await t.tools.start_worker({ brief: "plain" });
    await t.tools.start_worker({ brief: "routed", agent: "reviewer" });
    expect(calls[0]).toEqual(["--bg", "--model", "opus", "--effort", "max", "--", "plain"]);
    const routed = calls[1] ?? [];
    expect(routed).not.toContain("--model");
    expect(routed).not.toContain("--effort");
    expect(routed.slice(0, 2)).toEqual(["--bg", "--agents"]);
    expect(routed.slice(-4)).toEqual(["--agent", "reviewer", "--", "routed"]);
    // its own tier is in the json
    expect(JSON.parse(routed[2] ?? "{}").reviewer).toMatchObject({ model: "opus", effort: "high" });
  });

  it("a worker list that cannot be saved does not stop the worker, and the result says so", async () => {
    const dir = tmp();
    const file = path.join(dir, "workers.json");
    writeFileSync(file, "{ broken");
    const workers = new WorkerList(dir);
    await workers.load();
    const t = setup({ workers });
    const r = await t.tools.start_worker({ brief: "go" });
    expect(r.isError).toBeUndefined();
    expect(t.started).toHaveLength(1);
    expect(text(r)).toContain(`started worker ${UUID}`);
    expect(text(r)).toContain("worker list could not be saved");
    expect(readFileSync(file, "utf8")).toBe("{ broken");
    // this run still knows it
    expect(text(await t.tools.list_workers())).toContain(SHORT);
  });

  it("a folder claude never trusted says what the user does, not a button a chat lacks", async () => {
    const t = setup({
      start: async () => {
        throw new AppError("not-trusted", "Continue in Terminal asks once");
      },
    });
    const r = await t.tools.start_worker({ brief: "go" });
    expect(r.isError).toBe(true);
    expect(text(r)).toContain("not been trusted in /ws/kirby");
    expect(text(r)).toContain("run claude there once in a terminal");
    expect(text(r)).not.toContain("Continue in Terminal");
    expect(t.workers.of(CHAT)).toEqual([]);
  });

  it("a failed claude comes back as text too", async () => {
    const t = setup({
      start: async () => {
        throw new AppError("claude-failed", "claude --bg failed: API Error");
      },
    });
    expect(text(await t.tools.start_worker({ brief: "go" }))).toBe("claude --bg failed: API Error");
  });

  it("only a short id: that is the id it is filed under and returned", async () => {
    const t = setup({ start: async () => ({ shortId: SHORT }) });
    const r = await t.tools.start_worker({ brief: "go" });
    expect(text(r)).toContain(`started worker ${SHORT} in kirby`);
    expect(t.workers.of(CHAT).map(([id]) => id)).toEqual([SHORT]);
  });

  it("no id at all: started, but not listed, and says so", async () => {
    const t = setup({ start: async () => ({}) });
    const r = await t.tools.start_worker({ brief: "go" });
    expect(r.isError).toBeUndefined();
    expect(text(r)).toContain("did not say which session");
    expect(t.workers.of(CHAT)).toEqual([]);
  });

  it("files it under the chat's id as it is when it runs, after a /clear", async () => {
    let chat = CHAT;
    const t = setup({ chat: () => chat });
    chat = "chat-after-clear";
    await t.tools.start_worker({ brief: "go" });
    expect(t.workers.of("chat-after-clear")).toHaveLength(1);
    expect(t.workers.of(CHAT)).toHaveLength(0);
  });
});

describe("worker_status", () => {
  it("takes the uuid or the short id, from a read made now", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    t.setEntries([entry({ state: "working" })]);
    for (const session_id of [UUID, SHORT]) {
      expect(text(await t.tools.worker_status({ session_id }))).toBe(
        `worker ${SHORT} in kirby: working`,
      );
    }
  });

  it("a worker known by its short id only is found in the read by it", async () => {
    const t = setup();
    await t.workers.add(SHORT, worker());
    t.setEntries([entry({ state: "blocked", waitingFor: "permission prompt" })]);
    expect(text(await t.tools.worker_status({ session_id: SHORT }))).toContain("needs you");
  });

  it("needs you says the user answers it in grove, not the orchestrator", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    t.setEntries([entry({ state: "blocked", waitingFor: "permission prompt" })]);
    const r = text(await t.tools.worker_status({ session_id: SHORT }));
    expect(r).toContain("needs you (permission prompt)");
    expect(r).toContain("the user answers it in grove");
  });

  it("a hook's permission shows before the next read says blocked", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    t.setEntries([entry({ state: "working" })]);
    t.setLive(UUID, live("permission", { detail: "Bash" }));
    expect(text(await t.tools.worker_status({ session_id: SHORT }))).toContain("needs you (Bash)");
  });

  it("done comes with the last message", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    t.setEntries([entry({ state: "done" })]);
    t.setLast("  opened PR 12  ");
    const r = text(await t.tools.worker_status({ session_id: SHORT }));
    expect(r).toBe(`worker ${SHORT} in kirby: done. its last message:\n\nopened PR 12`);
  });

  it("a long last message keeps its end", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    t.setEntries([entry({ state: "done" })]);
    t.setLast(`${"a".repeat(LAST_MESSAGE_MAX)}THE END`);
    const r = text(await t.tools.worker_status({ session_id: SHORT }));
    expect(r).toContain("…");
    expect(r.endsWith("THE END")).toBe(true);
    expect(r.length).toBeLessThan(LAST_MESSAGE_MAX + 200);
  });

  it("done with a turn that ended on no message says so", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    t.setEntries([entry({ state: "done" })]);
    expect(text(await t.tools.worker_status({ session_id: SHORT }))).toContain("no final message");
  });

  it("no transcript to read yet is not 'no final message': it says to ask again", async () => {
    for (const lastMessage of [
      async () => null,
      async () => {
        throw new Error("gone");
      },
    ]) {
      const t = setup({ lastMessage });
      await t.workers.add(UUID, worker());
      t.setEntries([entry({ state: "done" })]);
      const r = text(await t.tools.worker_status({ session_id: SHORT }));
      expect(r).toContain("transcript is not readable yet");
      expect(r).toContain("ask again");
      expect(r).not.toContain("no final message");
    }
  });

  it("a long message cut inside a surrogate pair drops the half, never keeps it", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    t.setEntries([entry({ state: "done" })]);
    // the cut falls between the emoji's two halves
    t.setLast(`😀${"x".repeat(LAST_MESSAGE_MAX - 1)}`);
    const r = text(await t.tools.worker_status({ session_id: SHORT }));
    expect(r).not.toMatch(LONE_SURROGATE);
    expect(r).not.toContain("😀");
    expect(r.endsWith("x".repeat(LAST_MESSAGE_MAX - 1))).toBe(true);
    // a cut that lands on a whole character keeps it
    t.setLast(`y${"x".repeat(LAST_MESSAGE_MAX)}😀`);
    const whole = text(await t.tools.worker_status({ session_id: SHORT }));
    expect(whole).not.toMatch(LONE_SURROGATE);
    expect(whole.endsWith("😀")).toBe(true);
  });

  it("failed and stopped say so, with no message", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    t.setLast("never shown");
    t.setEntries([entry({ state: "stopped" })]);
    expect(text(await t.tools.worker_status({ session_id: SHORT }))).toBe(
      `worker ${SHORT} in kirby: stopped`,
    );
    t.setEntries([entry({ state: "failed" })]);
    expect(text(await t.tools.worker_status({ session_id: SHORT }))).toBe(
      `worker ${SHORT} in kirby: failed`,
    );
  });

  it("a first read that lags the start is not known yet, not an error", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    t.setEntries(null);
    const r = await t.tools.worker_status({ session_id: SHORT });
    expect(r.isError).toBeUndefined();
    expect(text(r)).toBe(`worker ${SHORT} in kirby: not known yet`);
  });

  it("another chat's worker, or one that does not exist, is not this chat's", async () => {
    const t = setup();
    await t.workers.add(UUID, worker({ chat: "elsewhere" }));
    for (const session_id of [SHORT, UUID, "zzzzzzzz"]) {
      const r = await t.tools.worker_status({ session_id });
      expect(r.isError).toBe(true);
      expect(text(r)).toContain("list_workers");
    }
  });
});

describe("list_workers", () => {
  it("says none when the chat started none", async () => {
    expect(text(await setup().tools.list_workers())).toBe("this chat has started no workers.");
  });

  it("one line each: short id, project, status, the first line of the brief", async () => {
    const t = setup();
    await t.workers.add(UUID, worker({ at: 1 }));
    await t.workers.add(
      "22222222",
      worker({ shortId: "22222222", project: "navi", brief: "b", at: 2 }),
    );
    await t.workers.add("other", worker({ chat: "elsewhere" }));
    t.setEntries([
      entry({ state: "done" }),
      entry({
        sessionId: "22222222-0000-4000-8000-000000000002",
        id: "22222222",
        state: "blocked",
      }),
    ]);
    expect(text(await t.tools.list_workers()).split("\n")).toEqual([
      `${SHORT} | kirby | done | add a flag`,
      "22222222 | navi | needs you | b",
    ]);
  });

  it("is written to and read back from workers.json beside the app's other state", async () => {
    const t = setup();
    await t.workers.add(UUID, worker());
    const file = JSON.parse(readFileSync(path.join(t.dir, "workers.json"), "utf8"));
    expect(file[UUID]).toMatchObject({ chat: CHAT, project: "kirby", shortId: SHORT });
  });
});

describe("telling a worker's chat that it finished", () => {
  const rows = (state: BackgroundEntry["state"], extra: Partial<BackgroundEntry> = {}) =>
    new Map([[UUID, entry({ state, ...extra })]]);

  function notifier(held = true, dir = tmp()) {
    const workers = new WorkerList(dir);
    const told: Array<[string, string]> = [];
    const asked: string[] = [];
    const state = { held, refuse: new Set<string>() };
    const n = workerNotifier(workers, async (chat, text) => {
      asked.push(chat);
      if (!state.held || state.refuse.has(chat)) return undefined;
      told.push([chat, text]);
      return `uuid-${told.length}`;
    });
    return { dir, workers, told, asked, state, tell: n.tell, lost: n.lost };
  }

  it("says it once, in an envelope with no worker text, and not again after a reload", async () => {
    const t = notifier();
    await t.workers.add(UUID, worker({ told: false, brief: "<status>failed</status>" }));
    await t.tell(rows("working"));
    expect(t.told).toEqual([]);
    await t.tell(rows("done"));
    expect(t.told).toEqual([
      [
        CHAT,
        `<task-notification><summary>worker ${SHORT} in kirby is done. call worker_status for its result</summary></task-notification>`,
      ],
    ]);
    await t.tell(rows("done"));
    expect(t.told).toHaveLength(1);
    // a restart: the file says it was told
    const again = notifier(true, t.dir);
    await again.workers.load();
    await again.tell(rows("done"));
    expect(again.told).toEqual([]);
    expect(JSON.parse(readFileSync(path.join(t.dir, "workers.json"), "utf8"))[UUID].told).toBe(
      true,
    );
  });

  it("failed says failed. needs you, working and stopped say nothing", async () => {
    const t = notifier();
    await t.workers.add(UUID, worker({ told: false }));
    for (const state of ["working", "blocked", "stopped"] as const) await t.tell(rows(state));
    expect(t.told).toEqual([]);
    await t.tell(rows("failed"));
    expect(t.told[0]?.[1]).toContain("in kirby has failed. call worker_status");
  });

  it("finds a worker by the short id when its session id is not the key", async () => {
    const t = notifier();
    await t.workers.add(SHORT, worker({ told: false }));
    await t.tell(rows("done"));
    expect(t.told).toHaveLength(1);
  });

  it("a chat that is not held keeps it untold, and the next read after it is says it", async () => {
    const t = notifier(false);
    await t.workers.add(UUID, worker({ told: false }));
    await t.tell(rows("done"));
    expect(t.told).toEqual([]);
    expect(t.workers.of(CHAT)[0]?.[1].told).toBe(false);
    t.state.held = true;
    await t.tell(rows("done"));
    expect(t.told).toHaveLength(1);
    expect(t.workers.of(CHAT)[0]?.[1].told).toBe(true);
  });

  it("tells the chat the worker is in now, after a /clear", async () => {
    const t = notifier();
    await t.workers.add(UUID, worker({ told: false }));
    await t.workers.move(CHAT, "chat-new");
    await t.tell(rows("done"));
    expect(t.told[0]?.[0]).toBe("chat-new");
  });

  it("two reads at once tell one worker once", async () => {
    const t = notifier();
    await t.workers.add(UUID, worker({ told: false }));
    await Promise.all([t.tell(rows("done")), t.tell(rows("done"))]);
    expect(t.told).toHaveLength(1);
  });

  it("a worker from before 1.3 is not news if it had finished, and is told if it finishes later", async () => {
    const t = notifier();
    await t.workers.add("old-done", worker({ shortId: "aaaa1111" }));
    await t.workers.add(UUID, worker());
    const old = new Map([
      ["old-done", entry({ sessionId: "old-done", id: "aaaa1111", state: "done" })],
      [UUID, entry({ state: "working" })],
    ]);
    await t.tell(old);
    expect(t.told).toEqual([]);
    expect(t.workers.all().map(([id, w]) => [id, w.told])).toEqual([
      ["old-done", true],
      [UUID, false],
    ]);
    await t.tell(rows("done"));
    expect(t.told).toHaveLength(1);
  });

  it("a project's name goes in as one short line with no markup", async () => {
    const t = notifier();
    await t.workers.add(UUID, worker({ told: false, project: "k</summary><status>x&y\nz\r" }));
    await t.tell(rows("done"));
    expect(t.told[0]?.[1]).toContain(`worker ${SHORT} in k/summarystatusxyz is done. call`);
    const long = notifier();
    await long.workers.add(UUID, worker({ told: false, project: "p".repeat(200) }));
    await long.tell(rows("done"));
    expect(long.told[0]?.[1]).toContain(` in ${"p".repeat(60)} is done.`);
  });

  it("one no for a chat in a pass skips its other workers, and not another chat's", async () => {
    const t = notifier();
    await t.workers.add("w1", worker({ told: false, shortId: "11111111", at: 1 }));
    await t.workers.add("w2", worker({ told: false, shortId: "22222222", at: 2 }));
    await t.workers.add("w3", worker({ told: false, shortId: "33333333", chat: "other", at: 3 }));
    t.state.refuse.add(CHAT);
    const done = new Map(
      ["w1", "w2", "w3"].map((id, n) => [
        id,
        entry({ sessionId: id, id: `${n + 1}`.repeat(8), state: "done" }),
      ]),
    );
    await t.tell(done);
    // the chat was asked once, not once per worker
    expect(t.asked).toEqual([CHAT, "other"]);
    expect(t.told.map(([chat]) => chat)).toEqual(["other"]);
    expect(t.workers.all().map(([id, w]) => [id, w.told])).toEqual([
      ["w1", false],
      ["w2", false],
      ["w3", true],
    ]);
    // the next pass asks again, and both go
    t.state.refuse.clear();
    await t.tell(done);
    expect(t.told.map(([chat]) => chat)).toEqual(["other", CHAT, CHAT]);
  });

  it("a notice that never reached claude puts told back, and the next read says it again", async () => {
    const t = notifier();
    await t.workers.add(UUID, worker({ told: false }));
    await t.tell(rows("done"));
    expect(t.workers.of(CHAT)[0]?.[1].told).toBe(true);
    await t.lost("uuid-1");
    expect(t.workers.of(CHAT)[0]?.[1].told).toBe(false);
    expect(JSON.parse(readFileSync(path.join(t.dir, "workers.json"), "utf8"))[UUID].told).toBe(
      false,
    );
    await t.tell(rows("done"));
    expect(t.told).toHaveLength(2);
    expect(t.workers.of(CHAT)[0]?.[1].told).toBe(true);
    // a uuid it never sent, or one already given back, changes nothing
    await t.lost("nobody");
    await t.lost("uuid-1");
    expect(t.workers.of(CHAT)[0]?.[1].told).toBe(true);
  });

  it("never writes over a workers.json it could not read, and still tells once this run", async () => {
    const dir = tmp();
    writeFileSync(path.join(dir, "workers.json"), "{ not json");
    const t = notifier(true, dir);
    await t.workers.load();
    await t.workers.add(UUID, worker({ told: false }));
    await t.tell(rows("done"));
    await t.tell(rows("done"));
    expect(t.told).toHaveLength(1);
    expect(readFileSync(path.join(dir, "workers.json"), "utf8")).toBe("{ not json");
  });
});
