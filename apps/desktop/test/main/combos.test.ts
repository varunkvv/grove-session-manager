import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { type BranchRef, ensureWorktrees, type MergedPr, mergedKey } from "@grove/core";
import { describe, expect, it } from "vitest";
import { git, makeRepo } from "../../../../packages/core/test/helpers/git.ts";
import { OpQueue } from "../../src/main/opQueue.ts";
import { ComboService, type MergedHeads } from "../../src/main/services/combos.ts";

describe("archiving a project", () => {
  it("is one key in combos.json: the prefix, the unknown keys, the other entries and the folder are as they were", async () => {
    const app = realpathSync(mkdtempSync(path.join(os.tmpdir(), "grove-combos-")));
    const file = path.join(app, "combos.json");
    const before = {
      $comment: "hand edited",
      combos: [
        // every project of a 0.10 install still has its card prefix
        { name: "auth-sso", root: `${app}/auth-sso`, prefix: "AUTH", colour: "teal", folders: [] },
        {
          name: "notes",
          root: `${app}/notes`,
          prefix: "NOTE",
          folders: [],
        },
        // an entry grove could not load is kept aside and written back
        { name: "broken", folders: [{ mode: "worktree" }] },
      ],
    };
    writeFileSync(file, JSON.stringify(before, null, 2));
    const saved = () => JSON.parse(readFileSync(file, "utf8"));
    const told = { projects: 0, model: 0 };
    const svc = new ComboService({
      appRoot: app,
      queue: new OpQueue({ mutate: 1, read: 4 }),
      onCombosChanged: () => told.projects++,
      onFolders: () => {},
      onToast: () => {},
      onModelChanged: () => told.model++,
    });
    await svc.load();

    await svc.setArchived("auth-sso", true);
    expect(saved()).toEqual({
      ...before,
      combos: [{ ...before.combos[0], archived: true }, before.combos[1], before.combos[2]],
    });
    expect(svc.list().map((c) => c.archived)).toEqual([true, undefined]);
    // the page is told, and the sessions are looked at again: its quiet ones leave the home screen
    expect(told).toEqual({ projects: 1, model: 1 });
    // nothing is made or moved on disk: no project folder, no file in one
    expect(readdirSync(app)).toEqual(["combos.json"]);

    // brought back: the key is gone, not `false`, and the file is what it was
    await svc.setArchived("auth-sso", false);
    expect(saved()).toEqual(before);
    expect(told).toEqual({ projects: 2, model: 2 });
    await expect(svc.setArchived("no-such", true)).rejects.toMatchObject({ code: "no-combo" });
  });
});

describe("orchestrating by default", () => {
  it("is a true key in combos.json when on, and the key is gone when it is off", async () => {
    const app = realpathSync(mkdtempSync(path.join(os.tmpdir(), "grove-combos-")));
    const file = path.join(app, "combos.json");
    const plain = { name: "notes", root: `${app}/notes`, folders: [] };
    writeFileSync(file, JSON.stringify({ combos: [plain] }, null, 2));
    const saved = () => JSON.parse(readFileSync(file, "utf8")).combos;
    const svc = new ComboService({
      appRoot: app,
      queue: new OpQueue({ mutate: 1, read: 4 }),
      onCombosChanged: () => {},
      onFolders: () => {},
      onToast: () => {},
      onModelChanged: () => {},
    });
    await svc.load();

    await svc.update("notes", { name: "notes", folders: [], orchestrating: true });
    expect(saved()).toEqual([{ ...plain, orchestrating: true }]);
    expect(svc.find("notes").orchestrating).toBe(true);
    // saving the form again with it on changes nothing else
    await svc.update("notes", { name: "notes", folders: [], orchestrating: true });
    expect(saved()).toEqual([{ ...plain, orchestrating: true }]);

    await svc.update("notes", { name: "notes", folders: [] });
    expect(saved()).toEqual([plain]);
    expect(svc.find("notes").orchestrating).toBeUndefined();
  });
});

describe("deleting a project", () => {
  it("is blocked, naming the repo, when a clone cannot be checked and worktrees/ has something in it", async () => {
    const app = realpathSync(mkdtempSync(path.join(os.tmpdir(), "grove-combos-")));
    const root = `${app}/auth-sso`;
    const gone = `${app}/src/gone`;
    mkdirSync(`${root}/worktrees/gone-task`, { recursive: true });
    const combo = { name: "auth-sso", root, folders: [{ path: gone, mode: "reference" }] };
    writeFileSync(path.join(app, "combos.json"), JSON.stringify({ combos: [combo] }));
    const svc = new ComboService({
      appRoot: app,
      queue: new OpQueue({ mutate: 1, read: 4 }),
      onCombosChanged: () => {},
      onFolders: () => {},
      onToast: () => {},
      onModelChanged: () => {},
    });
    await svc.load();

    const { remaining } = await svc.remove("auth-sso");
    expect(remaining).toHaveLength(1);
    expect(remaining[0]).toMatchObject({ action: "failed", target: gone });
    expect(remaining[0]?.message).toContain(gone);
    expect(svc.list().map((c) => c.name)).toEqual(["auth-sso"]);
  });
});

describe("task worktrees", () => {
  const NONE = "0".repeat(40);

  /**
   * a project with a clone of a github repo, a working copy of another repo, and task worktrees
   * in worktrees/. `says` is what the fake github answers per branch: the commit it merged, or
   * nothing merged
   */
  async function setup() {
    const app = realpathSync(mkdtempSync(path.join(os.tmpdir(), "grove-tasks-")));
    const api = await makeRepo(path.join(app, "src", "api"));
    await git(api, "remote", "add", "origin", "git@github.com:o/api.git");
    const web = await makeRepo(path.join(app, "src", "web"));
    const root = path.join(app, "proj");
    const combo = {
      name: "proj",
      root,
      folders: [
        { path: api, mode: "reference" as const },
        { path: web, mode: "worktree" as const, branch: { kind: "new" as const, name: "legacy" } },
      ],
    };
    mkdirSync(root, { recursive: true });
    writeFileSync(path.join(app, "combos.json"), JSON.stringify({ combos: [combo] }));
    await ensureWorktrees(combo);
    const tree = (name: string) => path.join(root, "worktrees", `api-${name}`);
    const names = ["merged", "dirty", "unmerged", "mismatch", "locked"];
    for (const n of names) await git(api, "worktree", "add", tree(n), "-b", `task/${n}`);
    await git(api, "worktree", "lock", tree("locked"));
    writeFileSync(path.join(tree("dirty"), "wip.txt"), "unsaved\n");
    const head = await git(tree("merged"), "rev-parse", "HEAD");

    const pr = (n: number, headRefOid: string): MergedPr => ({
      number: n,
      url: `https://github.com/o/api/pull/${n}`,
      headRefOid,
      baseRefName: "main",
      defaultBranch: "main",
    });
    const says = new Map<string, MergedPr[]>([
      ["task/merged", [pr(1, head)]],
      ["task/dirty", [pr(5, head)]],
      ["task/unmerged", []],
      ["task/mismatch", [pr(2, NONE)]],
      ["task/locked", [pr(6, head)]],
    ]);
    const asked: BranchRef[][] = [];
    let during: () => void | Promise<void> = () => {};
    const github: MergedHeads = async (refs) => {
      asked.push(refs);
      await during();
      return new Map(
        refs.flatMap((r) => (says.has(r.branch) ? [[mergedKey(r), says.get(r.branch) ?? []]] : [])),
      );
    };
    const svc = new ComboService({
      appRoot: app,
      queue: new OpQueue({ mutate: 1, read: 4 }),
      onCombosChanged: () => {},
      onFolders: () => {},
      onToast: () => {},
      onModelChanged: () => {},
    });
    await svc.load();
    return {
      svc,
      combo: svc.find("proj"),
      api,
      root,
      tree,
      head,
      pr,
      says,
      asked,
      github,
      onAsk: (f: () => void | Promise<void>) => {
        during = f;
      },
      branches: async () => (await git(api, "branch", "--format=%(refname:short)")).split("\n"),
    };
  }

  it("lists each one with its verdict, and not the working copy or the clone", async () => {
    const t = await setup();
    const { rows, unchecked } = await t.svc.worktreeList(t.combo, t.github);
    const by = Object.fromEntries(rows.map((r) => [r.name, r]));
    expect(Object.keys(by).sort()).toEqual([
      "api-dirty",
      "api-locked",
      "api-merged",
      "api-mismatch",
      "api-unmerged",
    ]);
    expect(by["api-merged"]).toEqual({
      name: "api-merged",
      branch: "task/merged",
      pr: { number: 1, url: "https://github.com/o/api/pull/1" },
    });
    expect(by["api-dirty"]?.keep).toBe("uncommitted changes");
    expect(by["api-locked"]?.keep).toBe("locked");
    expect(by["api-unmerged"]?.keep).toBe("no merged PR");
    expect(by["api-mismatch"]?.keep).toBe("HEAD is not what #2 merged");
    expect(rows.filter((r) => r.pr).map((r) => r.name)).toEqual(["api-merged"]);
    expect(unchecked).toEqual([]);
    // one ask for the whole project, about github's repo as the clone's origin names it
    expect(t.asked).toHaveLength(1);
    expect(
      t.asked[0]?.every((r) => r.host === "github.com" && r.owner === "o" && r.repo === "api"),
    ).toBe(true);
    // nothing was removed by looking
    expect(existsSync(t.tree("merged"))).toBe(true);
  });

  it("keeps every one when gh is off, a host is not github, or an answer is missing", async () => {
    const t = await setup();
    const off = await t.svc.worktreeList(t.combo, async () => null);
    expect(off.rows.filter((r) => r.pr)).toEqual([]);
    expect(off.rows.find((r) => r.name === "api-merged")?.keep).toBe("could not ask github");
    // a dirty one never gets to ask: what git says comes first
    expect(off.rows.find((r) => r.name === "api-dirty")?.keep).toBe("uncommitted changes");

    await git(t.api, "remote", "set-url", "origin", "/some/local/path");
    const local = await t.svc.worktreeList(t.combo, t.github);
    expect(local.rows.find((r) => r.name === "api-merged")?.keep).toBe("could not ask github");
    expect(t.asked).toHaveLength(0);
  });

  it("names a clone git would not list while worktrees/ has something in it", async () => {
    const app = realpathSync(mkdtempSync(path.join(os.tmpdir(), "grove-tasks-")));
    const root = `${app}/proj`;
    const gone = `${app}/src/gone`;
    mkdirSync(`${root}/worktrees/gone-task`, { recursive: true });
    const combo = { name: "proj", root, folders: [{ path: gone, mode: "reference" }] };
    writeFileSync(path.join(app, "combos.json"), JSON.stringify({ combos: [combo] }));
    const svc = new ComboService({
      appRoot: app,
      queue: new OpQueue({ mutate: 1, read: 4 }),
      onCombosChanged: () => {},
      onFolders: () => {},
      onToast: () => {},
      onModelChanged: () => {},
    });
    await svc.load();
    expect(await svc.worktreeList(svc.find("proj"), async () => new Map())).toEqual({
      rows: [],
      unchecked: ["gone"],
    });
  });

  it("removes the merged clean one and nothing else: the others, the working copy and every branch stay", async () => {
    const t = await setup();
    const before = await t.branches();
    const { rows, removed } = await t.svc.removeMerged(t.combo, t.github);
    expect(removed).toBe(1);
    expect(existsSync(t.tree("merged"))).toBe(false);
    for (const n of ["dirty", "unmerged", "mismatch", "locked"]) {
      expect(existsSync(t.tree(n)), n).toBe(true);
    }
    expect(readFileSync(path.join(t.tree("dirty"), "wip.txt"), "utf8")).toBe("unsaved\n");
    // the project's own working copy is not a task worktree
    expect(existsSync(path.join(t.root, "web", ".git"))).toBe(true);
    // the branch of the removed one stays, and so does every other
    expect(await t.branches()).toEqual(before);
    expect(await git(t.api, "rev-parse", "--verify", "refs/heads/task/merged")).toBe(t.head);
    expect(rows.map((r) => r.name).sort()).toEqual([
      "api-dirty",
      "api-locked",
      "api-mismatch",
      "api-unmerged",
    ]);
    expect(rows.every((r) => !r.pr)).toBe(true);
  });

  it("works out again at click time: a commit made after the list keeps the worktree", async () => {
    const t = await setup();
    expect((await t.svc.worktreeList(t.combo, t.github)).rows.find((r) => r.pr)?.name).toBe(
      "api-merged",
    );
    await git(t.tree("merged"), "commit", "--allow-empty", "-q", "-m", "one more");
    const { rows, removed } = await t.svc.removeMerged(t.combo, t.github);
    expect(removed).toBe(0);
    expect(existsSync(t.tree("merged"))).toBe(true);
    expect(rows.find((r) => r.name === "api-merged")?.keep).toBe("HEAD is not what #1 merged");
  });

  it("takes no names: a change that lands between the look and the remove is git's to refuse", async () => {
    const t = await setup();
    // after the look has seen it clean, before git removes it
    t.onAsk(() => writeFileSync(path.join(t.tree("merged"), "late.txt"), "typed just now\n"));
    const { rows, removed } = await t.svc.removeMerged(t.combo, t.github);
    expect(removed).toBe(0);
    expect(readFileSync(path.join(t.tree("merged"), "late.txt"), "utf8")).toBe("typed just now\n");
    expect(rows.find((r) => r.name === "api-merged")).toEqual({
      name: "api-merged",
      branch: "task/merged",
      keep: "kept - it has uncommitted changes",
    });
  });

  it("leaves one alone whose HEAD moved after the look: detached and committed, the commit is not lost", async () => {
    const t = await setup();
    // after the look judged it at the merged commit, before git removes it
    t.onAsk(async () => {
      await git(t.tree("merged"), "checkout", "-q", "--detach");
      await git(t.tree("merged"), "commit", "--allow-empty", "-q", "-m", "work on a detached head");
    });
    const { rows, removed } = await t.svc.removeMerged(t.combo, t.github);
    expect(removed).toBe(0);
    expect(existsSync(t.tree("merged"))).toBe(true);
    expect(await git(t.tree("merged"), "log", "-1", "--format=%s")).toBe("work on a detached head");
    expect(rows.find((r) => r.name === "api-merged")).toMatchObject({
      keep: "changed since the look",
    });
  });

  it("keeps one whose PR was merged into another branch: a stacked PR is not on main yet", async () => {
    const t = await setup();
    t.says.set("task/merged", [{ ...t.pr(3, t.head), baseRefName: "feature/base" }]);
    const { rows, removed } = await t.svc.removeMerged(t.combo, t.github);
    expect(removed).toBe(0);
    expect(existsSync(t.tree("merged"))).toBe(true);
    expect(rows.find((r) => r.name === "api-merged")?.keep).toBe(
      "PR merged into feature/base, not main",
    );
  });

  it("removes nothing when github has merged none", async () => {
    const t = await setup();
    t.says.set("task/merged", []);
    const { removed } = await t.svc.removeMerged(t.combo, t.github);
    expect(removed).toBe(0);
    expect(existsSync(t.tree("merged"))).toBe(true);
  });
});
