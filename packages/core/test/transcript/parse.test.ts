import { describe, expect, it } from "vitest";
import { parseLines, parseTranscript } from "../../src/transcript/parse.ts";
import { pickTitle } from "../../src/transcript/title.ts";
import {
  agentName,
  aiTitle,
  assistantEntry,
  customTitle,
  lastPrompt,
  record,
  text,
  toJsonl,
  userEntry,
} from "../helpers/transcript.ts";

describe("head lifts", () => {
  it("cwd and gitBranch from head", () => {
    const meta = parseTranscript(
      toJsonl([
        record("queue-operation", { operation: "enqueue" }),
        userEntry("hello", { cwd: "/Users/you/src/api", gitBranch: "dev/eng-218" }),
      ]),
      null,
    );
    expect(meta.cwd).toBe("/Users/you/src/api");
    expect(meta.gitBranch).toBe("dev/eng-218");
    expect(meta.sessionId).toBe("e4c21fe2-66d7-4dda-b9e9-556afffba8e4");
    expect(meta.entrypoint).toBe("claude-vscode");
    expect(meta.version).toBe("2.1.278");
    expect(meta.createdAt).toBeTypeOf("number");
  });

  it("isSidechain first turn skipped, next used", () => {
    const meta = parseTranscript(
      toJsonl([
        userEntry("subagent task text", { isSidechain: true }),
        userEntry("the real first prompt"),
      ]),
      null,
    );
    expect(meta.firstPrompt).toBe("the real first prompt");
  });

  it("garbage line survives, rest parsed", () => {
    const meta = parseTranscript(
      toJsonl([
        "this is not json {{{",
        '{"truncated": ',
        userEntry("still here"),
        "[1,2,3]",
        aiTitle("Found it"),
      ]),
      null,
    );
    expect(meta.firstPrompt).toBe("still here");
    expect(meta.aiTitle).toBe("Found it");
    expect(meta.recognized).toBe(2);
  });

  it("only the FIRST cwd counts - it drifts later in real sessions", () => {
    const meta = parseTranscript(
      toJsonl([
        userEntry("start", { cwd: "/Users/you/src/docs" }),
        assistantEntry("moved", { cwd: "/Users/you/src/queue", gitBranch: "other" }),
      ]),
      null,
    );
    expect(meta.cwd).toBe("/Users/you/src/docs");
  });

  it("an all-machinery first entry falls through to the next user entry", () => {
    const meta = parseTranscript(
      toJsonl([
        userEntry([text("<ide_opened_file>x</ide_opened_file>")]),
        userEntry("second entry wins"),
      ]),
      null,
    );
    expect(meta.firstPrompt).toBe("second entry wins");
  });

  it("command-only session keeps a command as last-resort title", () => {
    const meta = parseTranscript(toJsonl([userEntry("<command-name>/mcp</command-name>")]), null);
    expect(meta.firstPrompt).toBeUndefined();
    expect(pickTitle(meta)).toEqual({ title: "/mcp", titleSource: "firstCommand" });
  });

  it("junk input never throws and yields nothing", () => {
    expect(parseTranscript("", null)).toEqual({ recognized: 0 });
    expect(parseTranscript("\n\n\u0000\u0001garbage", "more garbage")).toEqual({ recognized: 0 });
    expect(parseLines('{"a":1}\n{"broken\n')).toHaveLength(1);
  });
});

describe("appended metadata records", () => {
  it("title found only in the tail", () => {
    const head = toJsonl([userEntry("first prompt")]);
    const tail = toJsonl([assistantEntry("..."), aiTitle("ENG-412 testing gap analysis")]);
    const meta = parseTranscript(head, tail);
    expect(pickTitle(meta)).toEqual({
      title: "ENG-412 testing gap analysis",
      titleSource: "aiTitle",
    });
  });

  it("the last of two ai-titles wins, and the tail beats the head", () => {
    const head = toJsonl([userEntry("p"), aiTitle("old head title")]);
    const tail = toJsonl([aiTitle("first tail title"), aiTitle("final title")]);
    expect(parseTranscript(head, tail).aiTitle).toBe("final title");
    expect(parseTranscript(toJsonl([aiTitle("one"), aiTitle("two")]), null).aiTitle).toBe("two");
  });

  it("customTitle: tail > sidecar > head", () => {
    const head = toJsonl([userEntry("p"), customTitle("head name")]);
    expect(
      parseTranscript(head, toJsonl([customTitle("tail name")]), "sidecar name").customTitle,
    ).toBe("tail name");
    expect(parseTranscript(head, toJsonl([assistantEntry("x")]), "sidecar name").customTitle).toBe(
      "sidecar name",
    );
    expect(parseTranscript(head, toJsonl([assistantEntry("x")])).customTitle).toBe("head name");
  });

  it("agent-name sits between custom title and generated title", () => {
    const meta = parseTranscript(
      toJsonl([userEntry("p"), aiTitle("generated"), agentName("named at startup")]),
      null,
    );
    expect(pickTitle(meta).titleSource).toBe("agentName");
  });

  it("lastPrompt: null is a reset marker, not a title", () => {
    const meta = parseTranscript(
      toJsonl([lastPrompt(null), userEntry("<command-name>/x</command-name>")]),
      null,
    );
    expect(meta.lastPrompt).toBeUndefined();
    expect(pickTitle(meta).title).toBe("/x");
    const later = parseTranscript(toJsonl([lastPrompt("real last"), lastPrompt(null)]), null);
    expect(later.lastPrompt).toBe("real last");
  });

  it("lastActivityMs is the newest user/assistant timestamp, not a metadata record", () => {
    const tail = toJsonl([
      assistantEntry("a", { timestamp: "2026-09-01T10:00:00.000Z" }),
      userEntry("b", { timestamp: "2026-09-02T12:30:00.000Z" }),
      aiTitle("appended two weeks later, carries no timestamp"),
    ]);
    const meta = parseTranscript(toJsonl([userEntry("p")]), tail);
    expect(meta.lastActivityMs).toBe(Date.parse("2026-09-02T12:30:00.000Z"));
  });

  it("lastActivityMs counts a compaction's attachments, and never falls back to the head", () => {
    const head = toJsonl([userEntry("p", { timestamp: "2026-10-20T19:08:00.000Z" })]);
    const compacted = toJsonl([
      record("attachment", { timestamp: "2026-10-23T02:21:43.354Z" }),
      aiTitle("t"),
    ]);
    expect(parseTranscript(head, compacted).lastActivityMs).toBe(
      Date.parse("2026-10-23T02:21:43.354Z"),
    );
    // one line bigger than the tail chunk: nothing in it, the indexer uses mtime
    expect(parseTranscript(head, "").lastActivityMs).toBeUndefined();
  });

  it("gitBranch prefers the tail, pr-link and tag are lifted", () => {
    const head = toJsonl([userEntry("p", { gitBranch: "main" })]);
    const tail = toJsonl([
      assistantEntry("x", { gitBranch: "vv/feature" }),
      record("pr-link", {
        prNumber: 1042,
        prUrl: "https://github.com/o/r/pull/1042",
        prRepository: "o/r",
      }),
      record("tag", { tag: "incident" }),
    ]);
    const meta = parseTranscript(head, tail);
    expect(meta.gitBranch).toBe("vv/feature");
    expect(meta.pr).toEqual({ number: 1042, url: "https://github.com/o/r/pull/1042", repo: "o/r" });
    expect(meta.tag).toBe("incident");
  });

  it("'HEAD' and '.invalid' are not branches (detached checkout, reftable repo)", () => {
    const head = toJsonl([userEntry("p", { gitBranch: "vv/real" })]);
    expect(
      parseTranscript(head, toJsonl([assistantEntry("x", { gitBranch: ".invalid" })])).gitBranch,
    ).toBe("vv/real");
    expect(
      parseTranscript(toJsonl([userEntry("p", { gitBranch: "HEAD" })]), null).gitBranch,
    ).toBeUndefined();
  });

  it("only a positively identified teleport marker is a stub", () => {
    expect(parseTranscript('{"type":"teleported-from","messageCount":0}\n', null).stub).toBe(true);
    expect(parseTranscript(toJsonl([userEntry("p")]), null).stub).toBeUndefined();
    expect(parseTranscript("garbage\n", null).stub).toBeUndefined();
  });

  it("an sdk session with no prompt from a person is a script", () => {
    const sdk = { entrypoint: "sdk-ts" };
    const human = { origin: { kind: "human" } };
    const script = parseTranscript(toJsonl([userEntry("p", sdk), assistantEntry("a", sdk)]), null);
    expect(script.script).toBe(true);
    // grove stamps its prompts, wherever they land in the file
    const grove = [userEntry("p", { ...sdk, ...human }), assistantEntry("a", sdk)];
    expect(parseTranscript(toJsonl(grove), null).script).toBeUndefined();
    expect(parseTranscript(toJsonl(grove.slice(1)), toJsonl(grove)).script).toBeUndefined();
    // not sdk, or nothing said yet: not flagged
    expect(parseTranscript(toJsonl([userEntry("p")]), null).script).toBeUndefined();
    expect(parseTranscript(toJsonl([assistantEntry("a", sdk)]), null).script).toBeUndefined();
  });

  it("a window that sees only tool results of an sdk chat does not flag it as a script", () => {
    const sdk = { entrypoint: "sdk-ts" };
    const result = userEntry([{ type: "tool_result", tool_use_id: "t1", content: "ok" }], sdk);
    const meta = userEntry("reminder", { ...sdk, isMeta: true });
    expect(
      parseTranscript(toJsonl([result, assistantEntry("a", sdk)]), null).script,
    ).toBeUndefined();
    expect(parseTranscript(toJsonl([meta, result]), null).script).toBeUndefined();
    // a real prompt next to tool results still makes a script
    expect(parseTranscript(toJsonl([result, userEntry("p", sdk)]), null).script).toBe(true);
  });

  it("a worker's notice grove pushed is not a prompt from a script, so a chat that begins with one is not hidden", () => {
    const sdk = { entrypoint: "sdk-ts" };
    const notice = userEntry(
      [
        text(
          "<task-notification><summary>worker d7b6bcc2 in kirby is done. call worker_status for its result</summary></task-notification>",
        ),
      ],
      sdk,
    );
    // claude 2.1.332 writes it with no origin: it is no user turn of a script, and none of a person's
    expect(
      parseTranscript(toJsonl([notice, assistantEntry("a", sdk)]), null).script,
    ).toBeUndefined();
    // a person's prompt after it is the chat's own
    const human = userEntry("hello", { ...sdk, origin: { kind: "human" } });
    expect(parseTranscript(toJsonl([notice, human]), null).script).toBeUndefined();
    // a script's own prompt is still one, notice or not
    expect(parseTranscript(toJsonl([notice, userEntry("p", sdk)]), null).script).toBe(true);
    // in a string content too
    const plain = userEntry("<task-notification><summary>x</summary></task-notification>", sdk);
    expect(parseTranscript(toJsonl([plain]), null).script).toBeUndefined();
  });

  it("a transcript that talks about transcripts cannot hijack a field", () => {
    const meta = parseTranscript(
      toJsonl([userEntry('grep for "customTitle":"evil" and "aiTitle":"also evil" in the file')]),
      null,
    );
    expect(meta.customTitle).toBeUndefined();
    expect(meta.aiTitle).toBeUndefined();
  });
});
