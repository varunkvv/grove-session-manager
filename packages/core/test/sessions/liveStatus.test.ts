import { execFileSync } from "node:child_process";
import { mkdirSync, readdirSync, readFileSync, statSync, utimesSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  drainStatusEvents,
  EVENT_MAX_BYTES,
  firedBy,
  lastParagraph,
  liveTasks,
  needsYou,
  parseStatusEvent,
  parseTruncatedEvent,
  reduceAgentRuns,
  reduceStatus,
  reduceTasks,
  STATUS_HOOK_EVENTS,
  type StatusEvent,
  statusHookCommand,
  syncComboStatusHooks,
  syncStatusHooks,
  TASK_MIN_MS,
  TITLE_HOOK_EVENTS,
  titleHookCommand,
  watchStatusHooks,
  withStatusHooks,
} from "../../src/sessions/liveStatus.ts";
import { needing } from "../../src/sessions/needsYou.ts";
import type { LiveStatus, SessionTasks } from "../../src/types.ts";
import { makeSandbox } from "../helpers/transcript.ts";

const SID = "aaaaaaaa-0000-4000-8000-000000000001";

/** a real fs.watch is behind these: poll rather than guess at a delay */
async function until(check: () => boolean, timeoutMs = 5000): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!check()) {
    if (Date.now() > deadline) throw new Error("timed out");
    await new Promise((r) => setTimeout(r, 20));
  }
}

function run(events: Array<Partial<StatusEvent> & { event: string; at: number }>) {
  let s: LiveStatus | undefined;
  const trail: Array<string | undefined> = [];
  for (const e of events) {
    s = reduceStatus(s, { sessionId: SID, ...e });
    trail.push(s?.state);
  }
  return { s, trail };
}

describe("session status from hook events", () => {
  it("a turn: running, asks for permission, runs again, then it is your turn", () => {
    const { s, trail } = run([
      { event: "UserPromptSubmit", at: 1_000 },
      { event: "PostToolUse", at: 2_000, toolName: "Read" },
      { event: "PermissionRequest", at: 3_000, toolName: "Bash" },
      { event: "Notification", at: 9_000, notificationType: "permission_prompt" },
      { event: "PostToolUse", at: 20_000, toolName: "Bash" },
      { event: "Stop", at: 91_000, message: "all green,\n  pushed it" },
    ]);
    expect(trail).toEqual(["running", "running", "permission", "permission", "running", "waiting"]);
    expect(s).toMatchObject({ state: "waiting", turnMs: 90_000, detail: "all green, pushed it" });
    expect(needsYou(s)).toBe(true);
  });

  it("a subagent's tool calls do not wake a finished session, but its own do", () => {
    const done = run([
      { event: "UserPromptSubmit", at: 1 },
      { event: "Stop", at: 2 },
      { event: "PostToolUse", at: 3, agentId: "agent-1" },
    ]);
    expect(done.s?.state).toBe("waiting");
    expect(done.s?.lastEventAt).toBe(3);
    // a background task finishing starts a turn with no prompt
    const woke = run([
      { event: "UserPromptSubmit", at: 1 },
      { event: "Stop", at: 2 },
      { event: "PostToolUse", at: 5 },
    ]);
    expect(woke.s).toMatchObject({ state: "running", turnStart: 5 });
  });

  it("a subagent starting or stopping never moves the session's own state", () => {
    const { s, trail } = run([
      { event: "UserPromptSubmit", at: 1_000 },
      { event: "SubagentStart", at: 2_000, agentId: "agent-1", agentType: "Explore" },
      { event: "Stop", at: 3_000, message: "kicked off the survey" },
      // the agent outlives the turn, and its closing words are its own, not the session's
      {
        event: "SubagentStop",
        at: 60_000,
        agentId: "agent-1",
        agentType: "Explore",
        message: "found 12 call sites",
      },
    ]);
    expect(trail).toEqual(["running", "running", "waiting", "waiting"]);
    expect(s).toMatchObject({
      state: "waiting",
      detail: "kicked off the survey",
      lastEventAt: 60_000,
    });
  });

  it("the agent lifecycle is kept beside the session, and goes with it", () => {
    const ev = (event: string, at: number, extra: Partial<StatusEvent> = {}): StatusEvent => ({
      sessionId: SID,
      event,
      at,
      ...extra,
    });
    let runs = reduceAgentRuns(undefined, ev("SubagentStart", 10, { agentId: "a1" }));
    runs = reduceAgentRuns(
      runs,
      ev("SubagentStart", 20, { agentId: "a2", agentType: "long-task" }),
    );
    // every tool call inside an agent carries its id too, and says nothing about its lifecycle
    runs = reduceAgentRuns(runs, ev("PostToolUse", 25, { agentId: "a1", toolName: "Read" }));
    runs = reduceAgentRuns(runs, ev("SubagentStop", 30, { agentId: "a1" }));
    expect(runs).toEqual({
      a1: { startedAt: 10, stoppedAt: 30 },
      a2: { startedAt: 20, agentType: "long-task" },
    });
    // a stop with no start is all we know about an agent that began before the app was watching
    expect(reduceAgentRuns(undefined, ev("SubagentStop", 5, { agentId: "a9" }))).toEqual({
      a9: { stoppedAt: 5 },
    });
    expect(reduceAgentRuns(runs, ev("SessionEnd", 40))).toBeUndefined();
    expect(reduceAgentRuns(runs, ev("Stop", 40))).toBe(runs);
  });

  it("says what a permission prompt would do, and which agent asked, while it asks", () => {
    const ev = parseStatusEvent(
      {
        session_id: SID,
        hook_event_name: "PermissionRequest",
        tool_name: "Bash",
        tool_input: { command: "cd /work/api && pnpm test --filter api" },
        cwd: "/work/api",
        agent_id: "a1",
      },
      1,
    );
    expect(ev).toMatchObject({ toolName: "Bash", toolTarget: "pnpm test --filter api" });
    const asking = reduceStatus(undefined, ev!);
    expect(asking).toMatchObject({
      state: "permission",
      detail: "Bash",
      target: "pnpm test --filter api",
      agentId: "a1",
    });
    // the notification that follows says nothing new, and keeps what the request said
    const still = reduceStatus(asking, {
      sessionId: SID,
      event: "Notification",
      notificationType: "permission_prompt",
      message: "Claude needs your permission to use Bash",
      at: 2,
    });
    expect(still).toMatchObject({ target: "pnpm test --filter api", agentId: "a1" });
    // answered: running again, and the agent that asked is not asking any more. its own tool call
    // says so, the main thread's would not
    const answered = reduceStatus(still, {
      sessionId: SID,
      event: "PostToolUse",
      at: 3,
      agentId: "a1",
    });
    expect(answered?.state).toBe("running");
    expect(answered?.agentId).toBeUndefined();
    expect(answered?.target).toBeUndefined();
  });

  it("keeps the end of the message a turn stopped on: the question is in its last paragraph", () => {
    const message = `Pieces 1-3 are committed.\n\n- the fold skips duplicates\n- the view is virtual\n\nWant me to push the branch, or wait for the review?`;
    const { s } = run([
      { event: "UserPromptSubmit", at: 1 },
      { event: "Stop", at: 2, message },
    ]);
    expect(s?.detail).toMatch(/^Pieces 1-3 are committed/);
    expect(s?.question).toBe("Want me to push the branch, or wait for the review?");
    expect(lastParagraph(`intro\n\n${"word ".repeat(200)}the end?`, 40)).toMatch(/^….*the end\?$/);
    expect(lastParagraph(`intro\n\n${"word ".repeat(200)}the end?`, 40).length).toBeLessThanOrEqual(
      40,
    );
  });

  it("a payload cut short still says which command wanted permission", () => {
    const cut = parseTruncatedEvent(
      `{"session_id":"${SID}","hook_event_name":"PermissionRequest","cwd":"/work/api","tool_name":"Write","tool_input":{"file_path":"/work/api/src/a.ts","content":"aaaa`,
    );
    expect(parseStatusEvent(cut, 1)).toMatchObject({ toolName: "Write", toolTarget: "src/a.ts" });
  });

  it("an API error, the end of a session, and seen", () => {
    expect(run([{ event: "StopFailure", at: 1, message: "overloaded" }]).s).toMatchObject({
      state: "failed",
      detail: "overloaded",
    });
    // a turn's end nobody answered outlives its session: see "needs-you leaves only on a reply"
    expect(
      run([
        { event: "UserPromptSubmit", at: 1 },
        { event: "SessionEnd", at: 2 },
      ]).s,
    ).toBeUndefined();
    const seen: LiveStatus = { state: "waiting", at: 1, lastEventAt: 1, seen: true };
    expect(reduceStatus(seen, { sessionId: SID, event: "SessionEnd", at: 2 })).toBeUndefined();
    expect(needsYou(seen)).toBe(false);
    expect(needsYou(reduceStatus(seen, { sessionId: SID, event: "Stop", at: 5 }))).toBe(true);
    expect(needsYou({ state: "running", at: 1, lastEventAt: 1 })).toBe(false);
  });

  it("a turn that ends with a background subagent still working is your turn, the agent counted. a shell is not", () => {
    // the shape of a real Stop payload (claude code 2.1.286)
    const stop = (at: number, tasks: unknown[]) =>
      parseStatusEvent(
        {
          session_id: SID,
          hook_event_name: "Stop",
          last_assistant_message: "launched",
          background_tasks: tasks,
        },
        at,
      ) as StatusEvent;
    const subagent = { id: "a92", type: "subagent", status: "running", agent_type: "general" };
    const shell = { id: "b1", type: "shell", status: "running", command: "sleep 90" };
    const prompt = { sessionId: SID, event: "UserPromptSubmit", at: 1_000 };
    const started = reduceStatus(undefined, prompt);

    // until 0.23.41 this turn read as still running: a question asked here never reached anyone
    expect(stop(5_000, [subagent, shell]).backgroundAgents).toBe(1);
    const ended = reduceStatus(started, stop(5_000, [subagent]));
    expect(ended).toMatchObject({
      state: "waiting",
      turnMs: 4_000,
      agentsLeft: 1,
      lastEventAt: 5_000,
    });
    expect(needsYou(ended)).toBe(true);
    expect(reduceStatus(undefined, stop(5_000, [subagent]))).toMatchObject({
      state: "waiting",
      agentsLeft: 1,
    });

    expect(stop(5_000, [shell, { ...subagent, status: "completed" }]).backgroundAgents).toBe(
      undefined,
    );
    const shellLeft = reduceStatus(started, stop(5_000, [shell]));
    expect(shellLeft?.state).toBe("waiting");
    expect(shellLeft?.agentsLeft).toBeUndefined();

    // the subagent's finish wakes the session: a new turn, then the Stop that is your turn again
    const woken = reduceStatus(ended, { sessionId: SID, event: "UserPromptSubmit", at: 9_000 });
    const again = reduceStatus(woken, stop(10_000, []));
    expect(again).toMatchObject({ state: "waiting", turnMs: 1_000 });
    expect(again?.agentsLeft).toBeUndefined();
  });

  it("a Stop cut at the byte cap has lost its background tasks, and ends the turn as it always did", () => {
    const text = JSON.stringify({
      session_id: SID,
      hook_event_name: "Stop",
      last_assistant_message: "x".repeat(EVENT_MAX_BYTES),
      background_tasks: [{ type: "subagent", status: "running" }],
    }).slice(0, EVENT_MAX_BYTES);
    const ev = parseStatusEvent(parseTruncatedEvent(text), 5_000);
    expect(ev).toEqual({ sessionId: SID, event: "Stop", at: 5_000 });
    const started = reduceStatus(undefined, { sessionId: SID, event: "UserPromptSubmit", at: 1 });
    expect(reduceStatus(started, ev as StatusEvent)?.state).toBe("waiting");
  });

  it("our hooks go in next to someone's own, and come out without touching them", () => {
    const theirs = { Stop: [{ matcher: "", hooks: [{ type: "command", command: "say done" }] }] };
    const added = withStatusHooks(theirs, "echo x # grove-status");
    expect(added.Stop).toHaveLength(2);
    expect(Object.keys(added)).toEqual(
      expect.arrayContaining([
        "UserPromptSubmit",
        "PermissionRequest",
        "PostToolUse",
        "SessionEnd",
      ]),
    );
    // running it again replaces ours rather than stacking a second copy
    expect(withStatusHooks(added, "echo y # grove-status").Stop).toHaveLength(2);
    expect(withStatusHooks(added, null)).toEqual(theirs);
  });

  it("the title hook goes in beside them, waited for, under a marker of its own", () => {
    const theirs = { SessionStart: [{ matcher: "", hooks: [{ type: "command", command: "x" }] }] };
    const added = withStatusHooks(theirs, "echo x # grove-status", "/state/titles/pending");
    for (const event of TITLE_HOOK_EVENTS) {
      const ours = (added[event] as Array<{ hooks: Array<Record<string, unknown>> }>).flatMap(
        (g) => g.hooks,
      );
      const title = ours.find((h) => String(h.command).includes("# grove-title"));
      expect(title, event).toMatchObject({ type: "command", timeout: 5 });
      expect(title?.async, event).toBeUndefined();
      expect(String(title?.command)).toContain(`"hookEventName":"${event}"`);
      // a grove or an extension from before 0.17 strips only its own marker, and leaves this one
      expect(String(title?.command)).not.toContain("# grove-status");
    }
    expect(added.SessionStart).toHaveLength(2);
    expect(withStatusHooks(added, "echo x # grove-status", "/state/titles/pending")).toEqual(added);
    // without the dir, or with the status hooks out, the title hook goes too
    expect(withStatusHooks(added, "echo x # grove-status").SessionStart).toEqual(
      theirs.SessionStart,
    );
    expect(withStatusHooks(added, null, "/state/titles/pending")).toEqual(theirs);
  });

  it("the title hook prints a pending title until it is the session's own, and never over the person's", () => {
    const dir = path.join(makeSandbox("grove-titles-"), "it's pending");
    mkdirSync(dir, { recursive: true });
    writeFileSync(path.join(dir, SID), '"Ship the \\"watch\\" fix"\n"Fix the flaky watch test"\n');
    const hook = (payload: Record<string, unknown>, event = "UserPromptSubmit") =>
      execFileSync("/bin/sh", ["-c", titleHookCommand(dir, event)], {
        input: JSON.stringify({ session_id: SID, hook_event_name: event, ...payload }),
      }).toString();
    const said = (out: string) => JSON.parse(out).hookSpecificOutput;
    // no custom title yet: Claude Code's own ai-title is not in the payload
    expect(said(hook({ prompt: 'hi "session_title":"x"' }))).toEqual({
      hookEventName: "UserPromptSubmit",
      sessionTitle: 'Ship the "watch" fix',
    });
    // the one grove gave it before
    expect(
      said(hook({ source: "resume", session_title: "Fix the flaky watch test" }, "SessionStart")),
    ).toEqual({
      hookEventName: "SessionStart",
      sessionTitle: 'Ship the "watch" fix',
    });
    // already there, the person's own, another session, an id that is not one
    expect(hook({ prompt: "go", session_title: 'Ship the "watch" fix' })).toBe("");
    expect(hook({ prompt: "go", session_title: "my name for it" })).toBe("");
    expect(
      execFileSync("/bin/sh", ["-c", titleHookCommand(dir, "UserPromptSubmit")], {
        input: JSON.stringify({
          session_id: "bbbbbbbb-0000-4000-8000-000000000002",
          prompt: "x".repeat(200_000),
        }),
      }).toString(),
    ).toBe("");
    expect(
      execFileSync("/bin/sh", ["-c", titleHookCommand(dir, "UserPromptSubmit")], {
        input: JSON.stringify({ session_id: `../${path.basename(dir)}/${SID}`, prompt: "go" }),
      }).toString(),
    ).toBe("");
  });

  it("a project gets the title hook unless the person switched titles off or out of Claude Code", async () => {
    const appRoot = makeSandbox("grove-app-");
    const combo = { name: "p", root: path.join(appRoot, "p"), folders: [] };
    const file = path.join(combo.root, ".claude", "settings.local.json");
    const titled = () => readFileSync(file, "utf8").includes("# grove-title");
    await syncComboStatusHooks(appRoot, combo);
    expect(titled()).toBe(true);
    writeFileSync(path.join(appRoot, "settings.json"), JSON.stringify({ renameSessions: false }));
    expect((await syncComboStatusHooks(appRoot, combo)).status).toBe("written");
    expect(titled()).toBe(false);
    writeFileSync(path.join(appRoot, "settings.json"), JSON.stringify({ recaps: false }));
    await syncComboStatusHooks(appRoot, combo);
    expect(titled()).toBe(false);
    expect(readFileSync(file, "utf8")).toContain("# grove-status");
  });

  it("a settings file that is not JSON is left byte for byte", async () => {
    const dir = makeSandbox("grove-hooks-");
    const file = path.join(dir, "settings.json");
    writeFileSync(file, "{ nope");
    const r = await syncStatusHooks(file, path.join(dir, "events"), true);
    expect(r.status).toBe("skipped-invalid-json");
    expect(readFileSync(file, "utf8")).toBe("{ nope");

    const fresh = path.join(dir, "fresh.json");
    expect((await syncStatusHooks(fresh, path.join(dir, "events"), true)).status).toBe("created");
    expect((await syncStatusHooks(fresh, path.join(dir, "events"), true)).status).toBe("unchanged");
    writeFileSync(
      fresh,
      JSON.stringify({ model: "x", ...JSON.parse(readFileSync(fresh, "utf8")) }),
    );
    expect((await syncStatusHooks(fresh, path.join(dir, "events"), false)).status).toBe("written");
    expect(JSON.parse(readFileSync(fresh, "utf8"))).toEqual({ model: "x" });
  });

  it("a session that puts the old hooks back is repaired, and repairing does not loop", async () => {
    const dir = path.join(makeSandbox("grove-hooks-"), ".claude");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "settings.local.json");
    const events = path.join(dir, "events");
    expect((await syncStatusHooks(file, events, true)).status).toBe("created");

    const seen: string[] = [];
    const watcher = watchStatusHooks(file, events, {
      debounceMs: 30,
      onSync: (status) => seen.push(status),
    });
    expect(watcher).not.toBeNull();
    try {
      // fs.watch on a directory goes through FSEvents on macOS, and the stream starts on another
      // thread: a write can land before the watch is live. touch the file with its own bytes until
      // one comes back, so what follows is testing the repair and not the startup window.
      const asWritten = readFileSync(file, "utf8");
      for (let i = 0; i < 50 && seen.length === 0; i++) {
        writeFileSync(file, asWritten);
        await new Promise((r) => setTimeout(r, 200));
      }
      // an already-correct file is never rewritten, whichever touch got through
      expect(seen.length).toBeGreaterThan(0);
      expect(seen.every((status) => status === "unchanged")).toBe(true);
      seen.length = 0;

      // what a session started before the upgrade writes back: the settings it loaded at startup,
      // without the two subagent events. not an atomic write - this is somebody else's write.
      const old = withStatusHooks({}, statusHookCommand(events));
      delete old.SubagentStart;
      delete old.SubagentStop;
      writeFileSync(file, JSON.stringify({ hooks: old }, null, 2));

      const hooks = () => Object.keys(JSON.parse(readFileSync(file, "utf8")).hooks);
      await until(() => hooks().length === STATUS_HOOK_EVENTS.length);
      expect(hooks()).toEqual(expect.arrayContaining(["SubagentStart", "SubagentStop"]));

      // our own repair comes back through the same watcher. it has to settle there: every write
      // renames a new file in, so a stable inode is proof that nothing wrote again.
      const settled = statSync(file).ino;
      await new Promise((r) => setTimeout(r, 300));
      expect(statSync(file).ino).toBe(settled);
      expect(seen.filter((s) => s === "written")).toEqual(["written"]);
      expect(seen.at(-1)).toBe("unchanged");
    } finally {
      watcher?.dispose();
    }
  });

  it("the watcher runs the resync it was given, in place of the status-hook sync", async () => {
    const dir = path.join(makeSandbox("grove-hooks-"), ".claude");
    mkdirSync(dir, { recursive: true });
    const file = path.join(dir, "settings.local.json");
    writeFileSync(file, "{}");
    const seen: string[] = [];
    let calls = 0;
    const watcher = watchStatusHooks(file, path.join(dir, "events"), {
      debounceMs: 30,
      resync: async () => {
        calls++;
        return { status: "unchanged" };
      },
      onSync: (status) => seen.push(status),
    });
    try {
      // the watch starts on another thread. touch until a change comes through (see above)
      for (let i = 0; i < 50 && calls === 0; i++) {
        writeFileSync(file, "{}");
        await new Promise((r) => setTimeout(r, 200));
      }
      expect(calls).toBeGreaterThan(0);
      expect(seen.every((s) => s === "unchanged")).toBe(true);
      // syncStatusHooks would have put the hooks in
      expect(readFileSync(file, "utf8")).toBe("{}");
    } finally {
      watcher?.dispose();
    }
  });

  it("the hook command drops its stdin into the events dir, even with a quote in the path", async () => {
    const dir = path.join(makeSandbox("grove-hooks-"), "it's here", "events");
    const payload = JSON.stringify({ session_id: SID, hook_event_name: "Stop" });
    execFileSync("/bin/sh", ["-c", statusHookCommand(dir)], { input: payload });
    const files = readdirSync(dir);
    expect(files).toHaveLength(1);
    expect(files[0]).toMatch(/\.json$/);
    const events = await drainStatusEvents(dir);
    expect(events).toEqual([{ sessionId: SID, event: "Stop", at: expect.any(Number) }]);
    expect(readdirSync(dir)).toEqual([]);
  });

  it("a huge payload is cut to its head, and the status still reads from what is left", async () => {
    const dir = path.join(makeSandbox("grove-hooks-"), "events");
    const payload = JSON.stringify({
      session_id: SID,
      hook_event_name: "PostToolUse",
      tool_name: "Bash",
      tool_response: { stdout: "x".repeat(2_000_000) },
    });
    execFileSync("/bin/sh", ["-c", statusHookCommand(dir)], { input: payload });
    const [file] = readdirSync(dir);
    expect(statSync(path.join(dir, file!)).size).toBe(EVENT_MAX_BYTES);
    expect(await drainStatusEvents(dir)).toEqual([
      { sessionId: SID, event: "PostToolUse", toolName: "Bash", at: expect.any(Number) },
    ]);
  });

  it("events are read oldest first by mtime, and junk is dropped", async () => {
    const dir = makeSandbox("grove-events-");
    mkdirSync(dir, { recursive: true });
    const write = (name: string, body: string, secs: number) => {
      writeFileSync(path.join(dir, name), body);
      utimesSync(path.join(dir, name), secs, secs);
    };
    write("9-1.json", JSON.stringify({ session_id: SID, hook_event_name: "Stop" }), 200);
    write(
      "1-9.json",
      JSON.stringify({ session_id: SID, hook_event_name: "UserPromptSubmit" }),
      100,
    );
    write("5-5.json", "not json", 150);
    write("7-7.tmp", "still being written", 150);
    const events = await drainStatusEvents(dir);
    expect(events.map((e) => e.event)).toEqual(["UserPromptSubmit", "Stop"]);
    expect(readdirSync(dir)).toEqual(["7-7.tmp"]);
  });
});

/**
 * what grove's hooks got from a real sdk session (claude 2.1.296, sdk 0.3.296), oldest first.
 * PreToolUse and the user's paths are left out. `at` is the second the event came in, plus 10ms
 * per event before it in that second
 */
function capture(name: string): StatusEvent[] {
  const file = path.join(import.meta.dirname, "../fixtures/hooks", `${name}.json`);
  const events = JSON.parse(readFileSync(file, "utf8")) as Array<{ at: number; payload: unknown }>;
  return events.map((e) => parseStatusEvent(e.payload, e.at) as StatusEvent);
}

/** each event with the status it left */
function replay(events: StatusEvent[], from?: LiveStatus) {
  let s = from;
  return events.map((ev) => {
    s = reduceStatus(s, ev);
    return { ev, s };
  });
}

const who = (ev: StatusEvent) => `${ev.event} ${ev.agentId ? "agent" : "main"}`;

describe("an ask while a background agent works", () => {
  it("the main thread's question stays while the agent's tools run (bg-agent capture)", () => {
    // launches the agent, asks a question while it works, gets the answer
    const steps = replay(capture("bg-agent").slice(0, 8));
    expect(steps.map(({ ev, s }) => `${who(ev)} -> ${s?.state}`)).toEqual([
      "UserPromptSubmit main -> running",
      "PostToolUse main -> running",
      "SubagentStart agent -> running",
      "PermissionRequest main -> permission",
      // the agent's Bash, six seconds into the question
      "PostToolUse agent -> permission",
      "Notification main -> permission",
      // the answer
      "PostToolUse main -> running",
      "PostToolUse agent -> running",
    ]);
    const asking = steps[4]?.s;
    expect(asking).toMatchObject({ detail: "AskUserQuestion", lastEventAt: steps[4]?.ev.at });
    expect(needsYou(asking)).toBe(true);
  });

  it("the main thread's tool call still ends its ask. a denied one ends at its next tool or the Stop", () => {
    expect(
      run([
        { event: "UserPromptSubmit", at: 1 },
        { event: "PermissionRequest", at: 2, toolName: "Bash" },
        { event: "PostToolUse", at: 3, agentId: "a1" },
        { event: "PostToolUse", at: 4, toolName: "Bash" },
      ]).trail,
    ).toEqual(["running", "permission", "permission", "running"]);
    expect(
      run([
        { event: "UserPromptSubmit", at: 1 },
        { event: "PermissionRequest", at: 2, toolName: "Bash" },
        { event: "PostToolUse", at: 3, toolName: "Read" },
      ]).trail,
    ).toEqual(["running", "permission", "running"]);
    expect(
      run([
        { event: "UserPromptSubmit", at: 1 },
        { event: "PermissionRequest", at: 2, toolName: "Bash" },
        { event: "Stop", at: 3, message: "ok, leaving it" },
      ]).s?.state,
    ).toBe("waiting");
  });

  it("an agent asking mid-turn is answered by its own tool call, never the main thread's", () => {
    const { s, trail } = run([
      { event: "UserPromptSubmit", at: 1 },
      { event: "PermissionRequest", at: 2, toolName: "Bash", agentId: "a1" },
      { event: "PostToolUse", at: 3, toolName: "Read" },
      { event: "PostToolUse", at: 4, agentId: "a2" },
      { event: "PostToolUse", at: 5, toolName: "Bash", agentId: "a1" },
    ]);
    expect(trail).toEqual(["running", "permission", "permission", "permission", "running"]);
    expect(s).toMatchObject({ turnStart: 1, lastEventAt: 5 });
    expect(s?.agentId).toBeUndefined();
  });

  it("an agent asking after the turn ended puts back what it interrupted, as it was", () => {
    const ended = run([
      { event: "UserPromptSubmit", at: 1_000 },
      { event: "Stop", at: 2_000, message: "Should I keep going?" },
    ]).s as LiveStatus;
    for (const was of [ended, { ...ended, seen: true }]) {
      const asked = reduceStatus(was, {
        sessionId: SID,
        event: "PermissionRequest",
        at: 3_000,
        toolName: "Bash",
        agentId: "a1",
      });
      expect(asked).toMatchObject({ state: "permission", detail: "Bash", agentId: "a1" });
      expect(asked?.resume).toEqual(was);
      expect(needsYou(asked)).toBe(true);
      const back = reduceStatus(asked, {
        sessionId: SID,
        event: "PostToolUse",
        at: 4_000,
        agentId: "a1",
      });
      expect(back).toEqual({ ...was, lastEventAt: 4_000 });
    }
  });

  it("the asking agent's stop ends its denied ask too. another agent's tools and stop do not", () => {
    const { s, trail } = run([
      { event: "UserPromptSubmit", at: 1 },
      { event: "Stop", at: 2 },
      { event: "PermissionRequest", at: 3, toolName: "Bash", agentId: "a1" },
      { event: "PostToolUse", at: 4, agentId: "a2" },
      { event: "SubagentStop", at: 5, agentId: "a2" },
      { event: "SubagentStop", at: 6, agentId: "a1" },
    ]);
    expect(trail).toEqual([
      "running",
      "waiting",
      "permission",
      "permission",
      "permission",
      "waiting",
    ]);
    expect(s).toMatchObject({ at: 2, lastEventAt: 6 });
    // mid-turn there is nothing to put back: the turn runs on
    expect(
      run([
        { event: "UserPromptSubmit", at: 1 },
        { event: "PermissionRequest", at: 2, toolName: "Bash", agentId: "a1" },
        { event: "SubagentStop", at: 3, agentId: "a1" },
      ]).trail,
    ).toEqual(["running", "permission", "running"]);
  });

  it("an ask on top of an ask keeps one level", () => {
    // an agent asking while the main thread asks: the main thread's question comes back after
    const main = run([
      { event: "UserPromptSubmit", at: 1 },
      { event: "PermissionRequest", at: 2, toolName: "AskUserQuestion" },
      { event: "PermissionRequest", at: 3, toolName: "Bash", agentId: "a1" },
      { event: "PostToolUse", at: 4, agentId: "a1" },
    ]);
    expect(main.s).toMatchObject({ state: "permission", at: 2, detail: "AskUserQuestion" });
    expect(main.s?.agentId).toBeUndefined();
    // two agents asking after the turn ended: the second keeps the turn, never the first's ask
    const two = run([
      { event: "UserPromptSubmit", at: 1 },
      { event: "Stop", at: 2 },
      { event: "PermissionRequest", at: 3, toolName: "Bash", agentId: "a1" },
      { event: "PermissionRequest", at: 4, toolName: "Edit", agentId: "a2" },
    ]);
    expect(two.s?.resume).toMatchObject({ state: "waiting", at: 2 });
    expect(two.s?.resume?.resume).toBeUndefined();
    expect(
      reduceStatus(two.s, { sessionId: SID, event: "PostToolUse", at: 5, agentId: "a2" }),
    ).toMatchObject({ state: "waiting", at: 2 });
  });

  it("the turn that ends on a question while the agent works is your turn, its result a wake-up (bg-agent capture)", () => {
    const steps = replay(capture("bg-agent"));
    expect(steps.slice(8).map(({ ev, s }) => `${who(ev)} -> ${s?.state}`)).toEqual([
      "Stop main -> waiting",
      "PostToolUse agent -> waiting",
      "PostToolUse agent -> waiting",
      "PostToolUse agent -> waiting",
      "PostToolUse agent -> waiting",
      "SubagentStop agent -> waiting",
      // the agent's <task-notification>
      "UserPromptSubmit main -> running",
      "Stop main -> waiting",
      // nobody answered it: it outlives the session
      "SessionEnd main -> waiting",
    ]);
    const asked = steps[8]?.s;
    expect(asked).toMatchObject({
      question: "You picked Red. Should I keep going?",
      agentsLeft: 1,
    });
    expect(needsYou(asked)).toBe(true);
    // the agent's events keep it fresh and change nothing else
    expect(steps[13]?.s).toEqual({ ...asked, lastEventAt: steps[13]?.ev.at });
    expect(steps[14]?.s).toMatchObject({ state: "running", woke: true });
    // claude's own turn: the question he has not answered is still his
    expect(steps[14]?.s?.kept).toEqual(steps[13]?.s);
    expect(needsYou(steps[14]?.s)).toBe(true);
    // three seconds long, and told all the same
    const result = steps[15]?.s;
    expect(result).toMatchObject({ state: "waiting", woke: true, turnMs: 2_990 });
    expect(result?.agentsLeft).toBeUndefined();
  });

  it("an agent's ask after the turn ended brings back that turn's end when answered (subagent-ask capture)", () => {
    const events = capture("subagent-ask");
    const steps = replay(events);
    expect(steps.map(({ ev, s }) => `${who(ev)} -> ${s?.state}`)).toEqual([
      "UserPromptSubmit main -> running",
      "PostToolUse main -> running",
      "SubagentStart agent -> running",
      "PermissionRequest main -> permission",
      "PostToolUse main -> running",
      "Stop main -> waiting",
      // the agent's Bash, a second after the turn ended
      "PermissionRequest agent -> permission",
      "PostToolUse agent -> waiting",
      "PostToolUse agent -> waiting",
      "PostToolUse agent -> waiting",
      "SubagentStop agent -> waiting",
      "UserPromptSubmit main -> running",
      "Stop main -> waiting",
      "SessionEnd main -> waiting",
    ]);
    const ended = steps[5]?.s as LiveStatus;
    expect(ended).toMatchObject({ agentsLeft: 1 });
    expect(steps[6]?.s).toMatchObject({ detail: "Bash", agentId: "a025d713d145fb1a0" });
    expect(steps[6]?.s?.resume).toEqual(ended);
    expect(steps[7]?.s).toEqual({ ...ended, lastEventAt: steps[7]?.ev.at });
    // read before the agent asked: it comes back read
    const read = replay(events.slice(6, 8), { ...ended, seen: true });
    expect(read[1]?.s).toEqual({ ...ended, seen: true, lastEventAt: read[1]?.ev.at });
    expect(steps[12]?.s).toMatchObject({ state: "waiting", woke: true });
    // the wake-up kept the turn's end until its own Stop stood in its place
    expect(steps[11]?.s?.kept).toEqual(steps[10]?.s);
    expect(steps[12]?.s?.kept).toBeUndefined();
  });

  it("a background command or agent ending starts a wake-up. a Monitor's event, a /loop and he do not", () => {
    const prompt = (text: string) =>
      parseStatusEvent(
        { session_id: SID, hook_event_name: "UserPromptSubmit", prompt: text },
        1,
      ) as StatusEvent;
    const turn = (ev: StatusEvent) => reduceStatus(undefined, ev)?.woke;
    expect(
      turn(
        prompt(
          '<task-notification>\n<task-id>bjtknaehh</task-id>\n<status>completed</status>\n<summary>Background command "sleeper" completed (exit code 0)</summary>\n</task-notification>',
        ),
      ),
    ).toBe(true);
    expect(
      turn(
        prompt(
          '<task-notification>\n<task-id>br6y21j9k</task-id>\n<summary>Monitor event: "tick watcher"</summary>\n<event>Mon Oct 12 14:08:21 CDT 2026</event>\n</task-notification>',
        ),
      ),
    ).toBeUndefined();
    expect(turn(prompt("<<autonomous-loop-dynamic>>"))).toBeUndefined();
    expect(turn(prompt("check the build"))).toBeUndefined();
    // it rides the turn to its Stop, through an ask on the way, and goes with his next prompt
    const { s, trail } = run([
      { event: "UserPromptSubmit", at: 1, endedTask: "bjtknaehh" },
      { event: "PermissionRequest", at: 2, toolName: "Bash" },
      { event: "PostToolUse", at: 3, toolName: "Bash" },
      { event: "Stop", at: 4, message: "merged" },
    ]);
    expect(trail).toEqual(["running", "permission", "running", "waiting"]);
    expect(s).toMatchObject({ woke: true, turnMs: 3 });
    expect(
      reduceStatus(s, { sessionId: SID, event: "UserPromptSubmit", at: 5 })?.woke,
    ).toBeUndefined();
  });

  it("a Stop or a prompt of the main thread replaces an agent's ask", () => {
    const asking = run([
      { event: "UserPromptSubmit", at: 1 },
      { event: "Stop", at: 2 },
      { event: "PermissionRequest", at: 3, toolName: "Bash", agentId: "a1" },
    ]).s;
    const prompted = reduceStatus(asking, { sessionId: SID, event: "UserPromptSubmit", at: 4 });
    expect(prompted).toEqual({ state: "running", at: 4, lastEventAt: 4, turnStart: 4 });
  });
});

// the payloads of a real run (claude code 2.1.295, `claude -p`): a background Bash, a Monitor and a
// CronCreate left by one turn. only the paths are changed
describe("what a session left running", () => {
  const SLUG = "-Users-you-claude-ws-chat-features";
  const BASE = {
    session_id: SID,
    transcript_path: `/Users/you/.claude/projects/${SLUG}/${SID}.jsonl`,
    cwd: "/Users/you/claude-ws/chat-features",
    permission_mode: "default",
  };
  const SLEEPER = {
    id: "bjtknaehh",
    type: "shell",
    status: "running",
    description: "background sleeper",
    command: "sleep 45",
  };
  // a Monitor comes as a shell too
  const WATCHER = {
    id: "br6y21j9k",
    type: "shell",
    status: "running",
    description: "tick watcher",
    command: "while true; do date; sleep 5; done",
  };
  const CRON = { id: "73e8c792", schedule: "*/5 * * * *", recurring: true, prompt: "say hi" };
  const stop = (at: number, tasks: unknown[], crons: unknown[], message = "done") =>
    parseStatusEvent(
      {
        ...BASE,
        hook_event_name: "Stop",
        stop_hook_active: false,
        last_assistant_message: message,
        background_tasks: tasks,
        session_crons: crons,
      },
      at,
    ) as StatusEvent;
  const prompt = (at: number, text: string) =>
    parseStatusEvent(
      { ...BASE, hook_event_name: "UserPromptSubmit", prompt: text },
      at,
    ) as StatusEvent;
  const ids = (t: SessionTasks | undefined) => t?.tasks.map((x) => x.id);

  it("reads a command, a Monitor and a wake-up off a Stop, and leaves a subagent to its own rows", () => {
    const subagent = { id: "a92", type: "subagent", status: "running", agent_type: "general" };
    const ev = stop(5_000, [SLEEPER, subagent, WATCHER], [CRON]);
    expect(ev.tasks).toEqual([
      { id: "bjtknaehh", kind: "command", description: "background sleeper", command: "sleep 45" },
      {
        id: "br6y21j9k",
        kind: "command",
        description: "tick watcher",
        command: "while true; do date; sleep 5; done",
      },
      {
        id: "73e8c792",
        kind: "schedule",
        description: "say hi",
        schedule: "*/5 * * * *",
        recurring: true,
      },
    ]);
    expect(ev.slug).toBe(SLUG);
    // the subagent still keeps the turn running, exactly as before
    expect(ev.backgroundAgents).toBe(1);
    // nothing left is said too, and is not the same as not saying
    expect(stop(5_000, [], []).tasks).toEqual([]);
    // one that has not started yet is in flight too
    expect(stop(5_000, [{ ...SLEEPER, status: "pending" }], []).tasks).toHaveLength(1);
    // one that already ended, and an entry with no id, are not left running
    expect(
      stop(5_000, [{ ...SLEEPER, status: "completed" }, { type: "shell" }, "x"], []).tasks,
    ).toEqual([]);
    // a ScheduleWakeup: one fire time, in local time
    expect(
      stop(
        5_000,
        [],
        [{ id: "c1", schedule: "7 14 12 10 *", recurring: false, prompt: "check the deploy" }],
      ).tasks,
    ).toEqual([
      { id: "c1", kind: "schedule", description: "check the deploy", schedule: "7 14 12 10 *" },
    ]);
  });

  it("a Stop cut at the byte cap says nothing about them, and what was known stands", () => {
    const text = JSON.stringify({
      ...BASE,
      hook_event_name: "Stop",
      last_assistant_message: "x".repeat(EVENT_MAX_BYTES),
      background_tasks: [SLEEPER],
      session_crons: [CRON],
    }).slice(0, EVENT_MAX_BYTES);
    const cut = parseStatusEvent(parseTruncatedEvent(text), 9_000) as StatusEvent;
    expect(cut.tasks).toBeUndefined();
    const known = reduceTasks(undefined, stop(5_000, [SLEEPER], [CRON]));
    expect(reduceTasks(known, cut)).toBe(known);
    // an older Claude Code, with no arrays at all
    expect(
      parseStatusEvent({ session_id: SID, hook_event_name: "Stop" }, 1)?.tasks,
    ).toBeUndefined();
  });

  it("the prompt that wakes a session says which command ended. a Monitor's event does not", () => {
    const ended = prompt(
      7_000,
      `<task-notification>\n<task-id>bjtknaehh</task-id>\n<tool-use-id>toolu_01AnZ2FvFPreLFSxYA7qfvSD</tool-use-id>\n<output-file>/private/tmp/claude-501/${SLUG}/${SID}/tasks/bjtknaehh.output</output-file>\n<status>completed</status>\n<summary>Background command "background sleeper" completed (exit code 0)</summary>\n</task-notification>`,
    );
    expect(ended.endedTask).toBe("bjtknaehh");
    const tick = prompt(
      7_000,
      `<task-notification>\n<task-id>br6y21j9k</task-id>\n<summary>Monitor event: "tick watcher"</summary>\n<event>Mon Oct 12 14:08:21 CDT 2026</event>\n</task-notification>`,
    );
    expect(tick.endedTask).toBeUndefined();
    const expired = prompt(
      7_000,
      `<task-notification>\n<task-id>br6y21j9k</task-id>\n<summary>Monitor event: "tick watcher"</summary>\n<event>[Monitor expired after 1m with 12 events delivered. Re-arm it if you still need the watch.]</event>\n</task-notification>`,
    );
    expect(expired.endedTask).toBeUndefined();
    // somebody typing about a status is not a notification
    expect(prompt(7_000, "what does <status>completed</status> mean?").endedTask).toBeUndefined();
  });

  it("each Stop replaces the list, and a task that was there keeps when it was first seen", () => {
    let t = reduceTasks(undefined, stop(5_000, [SLEEPER, WATCHER], [CRON]));
    expect(t).toMatchObject({ at: 5_000, slug: SLUG });
    expect(t?.tasks.map((x) => [x.id, x.since])).toEqual([
      ["bjtknaehh", 5_000],
      ["br6y21j9k", 5_000],
      ["73e8c792", 5_000],
    ]);
    // the sleeper exited: its notification takes it out before the turn it starts has ended
    t = reduceTasks(t, {
      sessionId: SID,
      event: "UserPromptSubmit",
      at: 50_000,
      endedTask: "bjtknaehh",
    });
    expect(ids(t)).toEqual(["br6y21j9k", "73e8c792"]);
    // one that is not listed changes nothing: a subagent's end comes the same way
    expect(
      reduceTasks(t, { sessionId: SID, event: "UserPromptSubmit", at: 51_000, endedTask: "a92" }),
    ).toBe(t);
    const added = { ...SLEEPER, id: "bnew", description: "second sleeper" };
    t = reduceTasks(t, stop(52_000, [WATCHER, added], [CRON]));
    expect(t?.at).toBe(52_000);
    expect(t?.tasks.map((x) => [x.id, x.since])).toEqual([
      ["br6y21j9k", 5_000],
      ["bnew", 52_000],
      ["73e8c792", 5_000],
    ]);
    // the Monitor expired: the next Stop no longer lists it
    t = reduceTasks(t, stop(60_000, [], [CRON]));
    expect(ids(t)).toEqual(["73e8c792"]);
    expect(reduceTasks(t, stop(70_000, [], []))).toBeUndefined();
  });

  it("a /loop is one polling task: its next wake-up has a new id and keeps the first one's start", () => {
    const wake = (id: string, at: string) => ({
      id,
      schedule: at,
      recurring: false,
      prompt: "<<autonomous-loop-dynamic>>",
    });
    let t = reduceTasks(undefined, stop(1_000, [], [wake("w1", "7 14 12 10 *")]));
    t = reduceTasks(t, { sessionId: SID, event: "UserPromptSubmit", at: 900_000 });
    t = reduceTasks(t, stop(910_000, [], [wake("w2", "22 14 12 10 *")]));
    expect(t?.tasks).toEqual([
      {
        id: "w2",
        kind: "schedule",
        description: "<<autonomous-loop-dynamic>>",
        schedule: "22 14 12 10 *",
        since: 1_000,
      },
    ]);
    // another prompt is another task
    t = reduceTasks(t, stop(920_000, [], [wake("w2", "22 14 12 10 *"), { ...CRON, id: "c9" }]));
    expect(t?.tasks.map((x) => [x.id, x.since])).toEqual([
      ["w2", 1_000],
      ["c9", 920_000],
    ]);
    // and a command is never matched by what it is called
    const again = reduceTasks(
      reduceTasks(undefined, stop(1_000, [SLEEPER], [])),
      stop(2_000, [{ ...SLEEPER, id: "b2" }], []),
    );
    expect(again?.tasks[0]?.since).toBe(2_000);
  });

  it("a subagent's events leave it alone, and the end of the session takes it away", () => {
    const t = reduceTasks(undefined, stop(5_000, [WATCHER], []));
    expect(reduceTasks(t, { ...stop(6_000, [], []), agentId: "a1" })).toBe(t);
    expect(reduceTasks(t, { sessionId: SID, event: "PostToolUse", at: 6_000 })).toBe(t);
    expect(reduceTasks(t, { sessionId: SID, event: "UserPromptSubmit", at: 6_000 })).toBe(t);
    expect(reduceTasks(t, { sessionId: SID, event: "SessionEnd", at: 7_000 })).toBeUndefined();
    // a shell left running still ends the turn: the state is not moved by any of this
    const started = reduceStatus(undefined, { sessionId: SID, event: "UserPromptSubmit", at: 1 });
    expect(reduceStatus(started, stop(5_000, [WATCHER], [CRON]))?.state).toBe("waiting");
  });

  it("a command counts once it has outlived a minute. a wake-up counts at once", () => {
    const t = reduceTasks(undefined, stop(5_000, [SLEEPER], [CRON]));
    expect(liveTasks(t, 5_000 + TASK_MIN_MS - 1).map((x) => x.id)).toEqual(["73e8c792"]);
    expect(liveTasks(t, 5_000 + TASK_MIN_MS).map((x) => x.id)).toEqual(["bjtknaehh", "73e8c792"]);
    expect(liveTasks(undefined, 5_000)).toEqual([]);
  });
});

/** a UserPromptSubmit as claude 2.1.296 sends it: no `source` (probed 2026-10-20) */
const submit = (prompt: string, at: number, extra: Record<string, unknown> = {}) =>
  parseStatusEvent(
    { session_id: SID, hook_event_name: "UserPromptSubmit", prompt, prompt_id: "p", ...extra },
    at,
  ) as StatusEvent;

const BG_DONE =
  '<task-notification>\n<task-id>bpkrrp69r</task-id>\n<tool-use-id>toolu_01</tool-use-id>\n<status>completed</status>\n<summary>Background command "sleep 8" completed (exit code 0)</summary>\n</task-notification>';
const MONITOR =
  '<task-notification>\n<task-id>bjl4z7mrj</task-id>\n<summary>Monitor event: "tick watch"</summary>\n<event>tick-one</event>\n</task-notification>';

describe("needs-you leaves only on a reply", () => {
  const ended: LiveStatus = {
    state: "waiting",
    at: 10,
    lastEventAt: 10,
    detail: "Should I keep going?",
    question: "Should I keep going?",
  };
  const on = (
    prev: LiveStatus | undefined,
    ev: Partial<StatusEvent> & { event: string; at: number },
  ) => reduceStatus(prev, { sessionId: SID, ...ev });

  it("a turn claude starts itself runs, and keeps what needed him", () => {
    for (const ev of [submit(BG_DONE, 20), submit(MONITOR, 20)]) {
      expect(ev.own).toBe(true);
      const s = reduceStatus(ended, ev);
      expect(s).toMatchObject({ state: "running", kept: ended });
      expect(needing(s)).toEqual(ended);
    }
    // a tool call after the turn ended, with no prompt: claude woke itself
    expect(on(ended, { event: "PostToolUse", at: 20, toolName: "Bash" })).toMatchObject({
      state: "running",
      kept: ended,
    });
    // a failed turn is kept the same way
    const failed: LiveStatus = { state: "failed", at: 10, lastEventAt: 10, detail: "overloaded" };
    expect(reduceStatus(failed, submit(MONITOR, 20))?.kept).toEqual(failed);
  });

  it("his prompt answers it. claude's own turn's end stands in its place", () => {
    const woke = reduceStatus(ended, submit(BG_DONE, 20));
    // the turn's tools and asks' ends carry it
    const working = on(woke, { event: "PostToolUse", at: 21, toolName: "Read" });
    expect(working?.kept).toEqual(ended);
    // his prompt: no
    expect(reduceStatus(working, submit("yes go ahead", 22))?.kept).toBeUndefined();
    expect(needsYou(reduceStatus(working, submit("yes go ahead", 22)))).toBe(false);
    // the wake-up's own end, a fresh one
    const next = on(working, { event: "Stop", at: 30, message: "done: 3 PRs open" });
    expect(next).toMatchObject({ state: "waiting", at: 30, woke: true });
    expect(next?.kept).toBeUndefined();
    // a main-thread ask during it: new, and his answer to it is a reply
    const asked = on(working, { event: "PermissionRequest", at: 23, toolName: "Bash" });
    expect(asked?.kept).toBeUndefined();
    expect(needsYou(on(asked, { event: "PostToolUse", at: 24, toolName: "Bash" }))).toBe(false);
  });

  it("a <task-notification> is claude's own with any source, so a claude that calls a pushed notice `sdk` still keeps what he has not answered", () => {
    const notice =
      "<task-notification><summary>worker d7b6bcc2 in kirby is done. call worker_status for its result</summary></task-notification>";
    for (const source of [undefined, "sdk", "user", "system"]) {
      expect(submit(notice, 1, source ? { source } : {}).own).toBe(true);
    }
    expect(submit(BG_DONE, 1, { source: "sdk" }).own).toBe(true);
  });

  it("the hook's source, when claude sends one, decides. one it does not know is his", () => {
    const own = ["system", "loop_wakeup", "schedule_wakeup", "poll_event"];
    for (const source of own) expect(submit("check the build", 1, { source }).own).toBe(true);
    for (const source of ["user", "sdk", "something-new"]) {
      expect(submit("check the build", 1, { source }).own).toBeUndefined();
    }
    expect(submit("check the build", 1).own).toBeUndefined();
    // a payload cut at the byte cap keeps it
    expect(
      parseTruncatedEvent(
        `{"session_id":"${SID}","hook_event_name":"UserPromptSubmit","source":"system","prompt":"aaaa`,
      ).source,
    ).toBe("system");
  });

  it("a cron or a /loop firing is its schedule's prompt, as its last Stop listed it", () => {
    const tasks = (description: string): SessionTasks => ({
      at: 1,
      tasks: [{ id: "c1", kind: "schedule", description, since: 1 }],
    });
    // CronCreate and /loop 1m with a prompt fire it as written
    expect(firedBy(tasks("say: cron fired"), "say: cron fired")).toBe(true);
    // a dynamic /loop schedules and fires its own command
    const loop = "/loop check whether the file exists and say yes or no";
    expect(firedBy(tasks(loop), loop)).toBe(true);
    // a /loop with no prompt: claude's autonomous check, first and every tick after
    for (const marker of ["<<autonomous-loop>>", "<<autonomous-loop-dynamic>>"]) {
      expect(firedBy(tasks(marker), "# Autonomous loop check\n\nYou're being invoked")).toBe(true);
      expect(firedBy(tasks(marker), "# Autonomous loop tick\n\nRun the autonomous check")).toBe(
        true,
      );
    }
    expect(firedBy(tasks("say: cron fired"), "say: cron fired please")).toBe(false);
    expect(firedBy(tasks("<<autonomous-loop>>"), "check the build")).toBe(false);
    expect(firedBy(undefined, "say: cron fired")).toBe(false);
    const command: SessionTasks = {
      at: 1,
      tasks: [{ id: "b1", kind: "command", description: "say: cron fired", since: 1 }],
    };
    expect(firedBy(command, "say: cron fired")).toBe(false);
  });

  it("an agent asking on claude's own turn, and going, gives back what was kept", () => {
    const woke = reduceStatus(ended, submit(BG_DONE, 20));
    const asked = on(woke, { event: "PermissionRequest", at: 21, toolName: "Bash", agentId: "a1" });
    expect(asked).toMatchObject({ state: "permission", agentId: "a1" });
    expect(asked?.resume).toEqual(woke);
    for (const end of [
      { event: "SubagentStop", at: 22, agentId: "a1" },
      { event: "PostToolUse", at: 22, agentId: "a1" },
    ]) {
      expect(on(asked, end)).toMatchObject({ state: "running", kept: ended });
    }
  });

  it("the end of a session keeps what needs him, and only that", () => {
    const end = (prev: LiveStatus) => on(prev, { event: "SessionEnd", at: 50 });
    expect(end(ended)).toEqual(ended);
    // mid-way through claude's own turn: what it kept
    expect(end(reduceStatus(ended, submit(BG_DONE, 20)) as LiveStatus)).toEqual(ended);
    const ask: LiveStatus = { state: "permission", at: 10, lastEventAt: 10, detail: "Bash" };
    expect(end(ask)).toEqual(ask);
    expect(end({ ...ended, seen: true })).toBeUndefined();
    expect(end({ state: "running", at: 10, lastEventAt: 10 })).toBeUndefined();
  });
});
