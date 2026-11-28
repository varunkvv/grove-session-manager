import type { Combo } from "@grove/core";
import { describe, expect, it } from "vitest";
import { AppError } from "../../src/main/errors.ts";
import type { BackgroundService, Dispatched } from "../../src/main/services/background.ts";
import { parseStartAgent, startBackground } from "../../src/main/services/startAgent.ts";

describe("the request as the page sent it", () => {
  it("keeps a background session's ask as typed, trimmed", () => {
    expect(
      parseStartAgent({ project: "chat", where: "background", prompt: "  run the suite\n" }),
    ).toEqual({ project: "chat", where: "background", prompt: "run the suite" });
    expect(
      parseStartAgent({
        project: "chat",
        where: "background",
        prompt: "run the suite",
        throughTerminal: true,
      }),
    ).toEqual({
      project: "chat",
      where: "background",
      prompt: "run the suite",
      throughTerminal: true,
    });
  });

  it("the editor takes no ask: a plain new conversation, whatever was sent", () => {
    for (const raw of [
      { project: "chat", where: "editor" },
      { project: "chat", where: "editor", prompt: "fix the login page" },
      // the editor path has no terminal either
      { project: "chat", where: "editor", prompt: 4, throughTerminal: true },
    ]) {
      expect(parseStartAgent(raw), JSON.stringify(raw)).toEqual({
        project: "chat",
        where: "editor",
        prompt: "",
      });
    }
  });

  it("the background needs one: claude --bg has nothing to do without it", () => {
    for (const raw of [
      { project: "chat", where: "background" },
      { project: "chat", where: "background", prompt: " \n " },
    ]) {
      try {
        parseStartAgent(raw);
      } catch (e) {
        expect(e).toBeInstanceOf(AppError);
        expect((e as AppError).code).toBe("no-prompt");
        continue;
      }
      throw new Error(`started: ${JSON.stringify(raw)}`);
    }
  });

  it("a pasted wall of text is cut", () => {
    const got = parseStartAgent({
      project: "chat",
      where: "background",
      prompt: "x".repeat(30_000),
    });
    expect(got.prompt).toHaveLength(20_000);
  });

  it("refuses anything else", () => {
    for (const raw of [
      null,
      "chat",
      { where: "editor" },
      { project: "", where: "editor" },
      { project: "chat", where: "terminal" },
    ]) {
      expect(() => parseStartAgent(raw), JSON.stringify(raw)).toThrow(AppError);
    }
  });
});

describe("a background session in a project", () => {
  const combo: Combo = {
    name: "chat",
    root: "/ws/chat",
    model: "haiku",
    effort: "low",
    folders: [],
  };

  function dispatching(res: Dispatched) {
    const calls: Array<{ args: readonly string[]; cwd: string }> = [];
    const background: Pick<BackgroundService, "dispatch"> = {
      dispatch: async (args, o) => {
        calls.push({ args, cwd: o.cwd });
        return res;
      },
    };
    return { background, calls };
  }
  const out = { code: 0, stdout: "", stderr: "" };

  it("runs `claude --bg` in the project root with its model and effort, the prompt after --", async () => {
    const { background, calls } = dispatching({
      ok: true,
      id: "d7b6bcc2",
      sessionId: "uuid-1",
      out,
    });
    const got = await startBackground({ background }, combo, "run the suite");
    expect(got).toEqual({ shortId: "d7b6bcc2", sessionId: "uuid-1" });
    expect(calls).toEqual([
      {
        args: ["--bg", "--model", "haiku", "--effort", "low", "--", "run the suite"],
        cwd: "/ws/chat",
      },
    ]);
  });

  it("extra flags go before the prompt, which can still start with a dash", async () => {
    const { background, calls } = dispatching({ ok: true, out });
    const got = await startBackground(
      { background },
      { ...combo, model: undefined, effort: undefined },
      "--help",
      ["--agent", "planner"],
    );
    expect(got).toEqual({ shortId: undefined, sessionId: undefined });
    expect(calls[0]?.args).toEqual(["--bg", "--agent", "planner", "--", "--help"]);
  });

  it("a folder claude never trusted is the not-trusted error", async () => {
    const { background } = dispatching({ ok: false, notTrusted: true, out: { ...out, code: 1 } });
    const err = await startBackground({ background }, combo, "go").catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe("not-trusted");
    expect(err.message).toContain("/ws/chat");
  });

  it("a failed exit says what claude said, the last three lines", async () => {
    const { background } = dispatching({
      ok: false,
      notTrusted: false,
      out: { code: 1, stdout: "", stderr: "a\nb\nc\nAPI Error" },
    });
    const err = await startBackground({ background }, combo, "go").catch((e) => e);
    expect(err).toBeInstanceOf(AppError);
    expect(err.code).toBe("claude-failed");
    expect(err.message).toBe("claude --bg failed: b c API Error");
  });
});
