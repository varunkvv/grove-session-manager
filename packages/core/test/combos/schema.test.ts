import { readFileSync, writeFileSync } from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { workspaceFolders } from "../../src/combos/folders.ts";
import { normalizeCombosFile, targetDirFor } from "../../src/combos/schema.ts";
import { combosFilePath, loadCombos } from "../../src/combos/store.ts";
import { makeSandbox } from "../helpers/transcript.ts";

const APP = "/Users/you/claude-ws";

describe("combo model", () => {
  it("string folders load as references (older format)", () => {
    const { combos, problems } = normalizeCombosFile(
      {
        combos: [
          { name: "legacy", root: `${APP}/legacy`, folders: ["/Users/you/src/api", "~/src/logs"] },
        ],
      },
      APP,
      "/Users/you",
    );
    expect(problems).toEqual([]);
    expect(combos[0]!.folders).toEqual([
      { path: "/Users/you/src/api", mode: "reference" },
      { path: "/Users/you/src/logs", mode: "reference" },
    ]);
  });

  it("the documented shape loads as written, worktree without a branch means detached", () => {
    const { combos } = normalizeCombosFile(
      {
        combos: [
          {
            name: "prod-debug",
            root: `${APP}/prod-debug`,
            note: "incident triage",
            folders: [
              { path: "/Users/you/src/api", mode: "worktree", branch: { kind: "detach" } },
              {
                path: "/Users/you/src/shared",
                mode: "worktree",
                branch: { kind: "new", name: "prod-debug" },
              },
              { path: "/Users/you/src/web", mode: "worktree" },
              { path: "/Users/you/src/logs", mode: "reference" },
            ],
          },
        ],
      },
      APP,
    );
    const c = combos[0]!;
    expect(c.note).toBe("incident triage");
    expect(c.folders.map((f) => f.branch?.kind)).toEqual(["detach", "new", "detach", undefined]);
    expect(targetDirFor(c, c.folders[1]!)).toBe(`${APP}/prod-debug/shared`);
    expect(targetDirFor(c, { ...c.folders[0]!, as: "api-copy" })).toBe(
      `${APP}/prod-debug/api-copy`,
    );
    expect(targetDirFor(c, c.folders[3]!)).toBe("/Users/you/src/logs");
  });

  it("a missing root defaults to <appRoot>/<slug of the name>", () => {
    const { combos } = normalizeCombosFile({ combos: [{ name: "ENG 218!", folders: [] }] }, APP);
    expect(combos[0]!.root).toBe(path.join(APP, "eng-218"));
  });

  it("one broken combo is reported and kept aside, the rest still load", () => {
    const broken = {
      name: "bad",
      folders: [{ path: "/x", mode: "worktree", branch: { kind: "new" } }],
    };
    const { combos, problems, rejected } = normalizeCombosFile(
      {
        combos: [
          broken,
          { name: "good", folders: [] },
          { folders: [] },
          { name: "GOOD", folders: [] },
        ],
      },
      APP,
    );
    expect(combos.map((c) => c.name)).toEqual(["good"]);
    expect(problems.map((p) => p.combo)).toEqual(["bad", undefined, "GOOD"]);
    expect(rejected).toHaveLength(3);
    expect(rejected[0]).toBe(broken);
  });

  it("unknown keys survive, junk input yields nothing and never throws", () => {
    const { combos } = normalizeCombosFile(
      {
        combos: [
          { name: "x", colour: "teal", folders: [{ path: "/a", mode: "reference", pinned: true }] },
        ],
      },
      APP,
    );
    expect(combos[0]).toMatchObject({ colour: "teal" });
    expect(combos[0]!.folders[0]).toMatchObject({ pinned: true });
    for (const junk of [null, 3, "x", [], {}, { combos: "no" }]) {
      expect(normalizeCombosFile(junk, APP).combos).toEqual([]);
    }
  });

  it("archived is kept only when it is true, and no other key moves for it", () => {
    const { combos, problems } = normalizeCombosFile(
      {
        combos: [
          { name: "away", prefix: "AWAY", colour: "teal", archived: true, folders: [] },
          { name: "said-no", archived: false, folders: [] },
          { name: "said-yes", archived: "yes", folders: [] },
          { name: "plain", folders: [] },
        ],
      },
      APP,
    );
    expect(problems).toEqual([]);
    expect(combos.map((c) => c.archived)).toEqual([true, undefined, undefined, undefined]);
    // a value that is not `true` does not stay as a key that reads as one
    expect(combos.map((c) => "archived" in c)).toEqual([true, false, false, false]);
    expect(combos[0]).toMatchObject({ prefix: "AWAY", colour: "teal" });
  });

  it("orchestrating is kept only when it is true", () => {
    const { combos, problems } = normalizeCombosFile(
      {
        combos: [
          { name: "on", orchestrating: true, folders: [] },
          { name: "said-no", orchestrating: false, folders: [] },
          { name: "said-yes", orchestrating: "yes", folders: [] },
          { name: "plain", folders: [] },
        ],
      },
      APP,
    );
    expect(problems).toEqual([]);
    expect(combos.map((c) => c.orchestrating)).toEqual([true, undefined, undefined, undefined]);
    expect(combos.map((c) => "orchestrating" in c)).toEqual([true, false, false, false]);
  });

  it("a project's model and effort stay as words, and anything else is dropped", () => {
    const { combos, problems } = normalizeCombosFile(
      {
        combos: [
          { name: "set", model: "opus", effort: "xhigh", folders: [] },
          { name: "odd", model: "--dangerously-skip-permissions", effort: 3, folders: [] },
          { name: "plain", folders: [] },
        ],
      },
      APP,
    );
    expect(problems).toEqual([]);
    expect(combos.map((c) => [c.model, c.effort])).toEqual([
      ["opus", "xhigh"],
      [undefined, undefined],
      [undefined, undefined],
    ]);
    expect("model" in combos[1]!).toBe(false);
  });

  it("a key grove no longer reads, like 0.10's card prefix, stays with its combo, and loading never writes", async () => {
    const app = makeSandbox("grove-schema-");
    const text = JSON.stringify({
      combos: [
        { name: "auth-sso", prefix: "AUTH", folders: [] },
        { name: "notes", folders: [] },
      ],
    });
    writeFileSync(combosFilePath(app), text);
    const { combos } = await loadCombos(app);
    expect(combos.map((c) => c.prefix)).toEqual(["AUTH", undefined]);
    expect(readFileSync(combosFilePath(app), "utf8")).toBe(text);
  });
});

describe("workspaceFolders", () => {
  it("workspaceFolders(combo)[0] === combo.root, then references only", () => {
    const { combos } = normalizeCombosFile(
      {
        combos: [
          {
            name: "prod-debug",
            root: `${APP}/prod-debug`,
            folders: [
              { path: "/Users/you/src/api", mode: "worktree" },
              { path: "/Users/you/src/logs", mode: "reference" },
              "/Users/you/src/docs",
            ],
          },
        ],
      },
      APP,
    );
    const combo = combos[0]!;
    expect(workspaceFolders(combo)[0]).toBe(combo.root);
    // worktrees are children of the root. listing them again would show them twice.
    expect(workspaceFolders(combo)).toEqual([
      combo.root,
      "/Users/you/src/logs",
      "/Users/you/src/docs",
    ]);
  });
});
