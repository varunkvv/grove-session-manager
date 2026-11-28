import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { beforeAll, describe, expect, it } from "vitest";
import { migrateReferences } from "../../src/combos/migrateReferences.ts";
import { combosFilePath, loadCombos } from "../../src/combos/store.ts";
import {
  clearGitLog,
  ensureWorktrees,
  gitLog,
  reconcileCombo,
  taskVerdict,
  taskWorktrees,
  teardownCombo,
} from "../../src/git/worktrees.ts";
import type { MergedPr } from "../../src/github/prs.ts";
import type { FolderStatus, TeardownOutcome } from "../../src/types.ts";
import {
  git,
  makeCombo,
  makeRepo,
  type RepoSnapshot,
  reference,
  snapshotRepo,
  worktree,
} from "../helpers/git.ts";
import { makeSandbox } from "../helpers/transcript.ts";

describe("teardownCombo", () => {
  const base = makeSandbox("grove-wt-teardown-");
  const api = path.join(base, "src", "api");
  const web = path.join(base, "src", "web");
  const lib = path.join(base, "src", "lib");
  const notes = path.join(base, "src", "notes");
  const before = new Map<string, RepoSnapshot>();

  const root = path.join(base, "ws", "alpha");
  const alpha = makeCombo(root, [
    worktree(api),
    worktree(web, { kind: "new", name: "vv/teardown" }),
    worktree(lib, { kind: "existing", name: "release" }),
    reference(notes),
  ]);
  const [apiTree, webTree, libTree] = ["api", "web", "lib"].map((name) => path.join(root, name));

  beforeAll(async () => {
    await makeRepo(api);
    await makeRepo(web);
    await makeRepo(lib, { branches: ["release"] });
    mkdirSync(notes, { recursive: true });
    writeFileSync(path.join(notes, "todo.md"), "- ship it\n");
    for (const repo of [api, web, lib]) before.set(repo, await snapshotRepo(repo));
  });

  it("an uncommitted change is `skipped-dirty` and stays on disk. clean worktrees are removed, nothing else is", async () => {
    await ensureWorktrees(alpha);
    writeFileSync(path.join(root, "CLAUDE.md"), "# alpha\n");
    mkdirSync(path.join(root, ".claude"));
    writeFileSync(path.join(root, ".claude", "settings.json"), "{}\n");
    writeFileSync(path.join(webTree!, "scratch.txt"), "two days of work\n");

    clearGitLog();
    const heard: TeardownOutcome[] = [];
    const outcomes = await teardownCombo(alpha, { onOutcome: (o) => heard.push(o) });

    expect(outcomes).toMatchObject([
      { target: apiTree, action: "removed" },
      { target: webTree, action: "skipped-dirty", dirtyPaths: ["scratch.txt"] },
      { target: libTree, action: "removed" },
      { target: notes, action: "untouched" },
    ]);
    expect(heard).toEqual(outcomes);
    // plain removes only. nothing here can pass --force.
    expect(gitLog).toEqual([
      ["worktree", "remove", apiTree],
      ["worktree", "remove", webTree],
      ["worktree", "remove", libTree],
    ]);
    expect(outcomes[1]!.git).toMatchObject({ exitCode: 128 });

    expect(readFileSync(path.join(webTree!, "scratch.txt"), "utf8")).toBe("two days of work\n");
    expect(existsSync(apiTree!)).toBe(false);
    expect(existsSync(libTree!)).toBe(false);
    expect(readFileSync(path.join(root, "CLAUDE.md"), "utf8")).toBe("# alpha\n");
    expect(readFileSync(path.join(root, ".claude", "settings.json"), "utf8")).toBe("{}\n");
    expect(readFileSync(path.join(notes, "todo.md"), "utf8")).toBe("- ship it\n");
    expect((await reconcileCombo(alpha)).map((s) => s.state)).toEqual([
      "absent",
      "ok",
      "absent",
      "reference",
    ]);
  });

  it("once the change is gone the worktree goes too, and its branch stays", async () => {
    rmSync(path.join(webTree!, "scratch.txt"));
    clearGitLog();
    const outcomes = await teardownCombo(alpha);

    expect(outcomes[1]).toMatchObject({ target: webTree, action: "removed" });
    expect(gitLog).toEqual([["worktree", "remove", webTree]]);
    expect(existsSync(webTree!)).toBe(false);
    // the combo root is ours to keep even when it holds no worktree any more
    expect(existsSync(path.join(root, "CLAUDE.md"))).toBe(true);
    expect(await git(web, "rev-parse", "--verify", "refs/heads/vv/teardown")).toBe(
      before.get(web)!.head,
    );
  });

  it("building the combo again attaches to the branch the teardown left behind", async () => {
    clearGitLog();
    const outcomes = await ensureWorktrees(alpha);
    expect(outcomes.map((o) => o.action)).toEqual([
      "created",
      "attached",
      "created",
      "not-applicable",
    ]);
    expect(gitLog[1]).toEqual(["worktree", "add", webTree, "vv/teardown"]);
    expect(await git(webTree!, "branch", "--show-current")).toBe("vv/teardown");
  });

  it("tracked edits, a staged rename and a pile of new files: dirtyPaths names them, ten at most", async () => {
    writeFileSync(path.join(libTree!, "README.md"), "# lib, edited\n");
    await git(webTree!, "mv", "README.md", "README.rst");
    for (let i = 0; i < 12; i++) writeFileSync(path.join(apiTree!, `note-${i}.txt`), "x\n");

    const outcomes = await teardownCombo(alpha);
    expect(outcomes.map((o) => o.action)).toEqual([
      "skipped-dirty",
      "skipped-dirty",
      "skipped-dirty",
      "untouched",
    ]);
    expect(outcomes[0]!.dirtyPaths).toHaveLength(10);
    expect(outcomes[0]!.dirtyPaths![0]).toMatch(/^note-\d+\.txt$/);
    // the old name of a rename is a separate token in -z output. it is not a dirty path.
    expect(outcomes[1]!.dirtyPaths).toEqual(["README.rst"]);
    expect(outcomes[2]!.dirtyPaths).toEqual(["README.md"]);

    // the test's own cleanup. nothing in core passes --force
    for (const [origin, tree] of [
      [api, apiTree],
      [web, webTree],
      [lib, libTree],
    ] as const) {
      await git(origin, "worktree", "remove", "--force", tree!);
    }
    expect((await reconcileCombo(alpha)).map((s) => s.state)).toEqual([
      "absent",
      "absent",
      "absent",
      "reference",
    ]);
  });

  it("a foreign directory at the target is left alone", async () => {
    const foreignRoot = path.join(base, "ws", "foreign");
    const combo = makeCombo(foreignRoot, [worktree(api), reference(notes)]);
    const squatter = path.join(foreignRoot, "api");
    mkdirSync(squatter, { recursive: true });
    writeFileSync(path.join(squatter, "thesis.txt"), "years of work\n");

    clearGitLog();
    expect(await teardownCombo(combo)).toMatchObject([
      { target: squatter, action: "untouched" },
      { action: "untouched" },
    ]);

    expect(gitLog).toEqual([]);
    expect(readFileSync(path.join(squatter, "thesis.txt"), "utf8")).toBe("years of work\n");
    expect(readFileSync(path.join(notes, "todo.md"), "utf8")).toBe("- ship it\n");
  });

  it("a full clone at the target is left alone too", async () => {
    const cloneRoot = path.join(base, "ws", "clone");
    const combo = makeCombo(cloneRoot, [worktree(api)]);
    mkdirSync(cloneRoot, { recursive: true });
    await git(base, "clone", "-q", api, path.join(cloneRoot, "api"));

    clearGitLog();
    expect(await teardownCombo(combo)).toMatchObject([{ action: "untouched" }]);
    expect(gitLog).toEqual([]);
    expect(await git(path.join(cloneRoot, "api"), "rev-parse", "HEAD")).toBe(before.get(api)!.head);
  });

  it("a locked worktree is `skipped-locked`", async () => {
    const lockedRoot = path.join(base, "ws", "locked");
    const combo = makeCombo(lockedRoot, [worktree(api)]);
    const tree = path.join(lockedRoot, "api");
    await ensureWorktrees(combo);
    await git(api, "worktree", "lock", "--reason", "on a usb stick", tree);

    clearGitLog();
    expect(await teardownCombo(combo)).toMatchObject([{ action: "skipped-locked" }]);
    expect(gitLog).toEqual([["worktree", "remove", tree]]);
    expect(existsSync(path.join(tree, "README.md"))).toBe(true);

    await git(api, "worktree", "unlock", tree);
    expect(await teardownCombo(combo)).toMatchObject([{ action: "removed" }]);
  });

  it("a stale entry is pruned and reported `removed`. the branch it held is kept", async () => {
    const staleRoot = path.join(base, "ws", "stale");
    const combo = makeCombo(staleRoot, [worktree(web, { kind: "new", name: "vv/stale" })]);
    await ensureWorktrees(combo);
    rmSync(path.join(staleRoot, "web"), { recursive: true, force: true });
    expect(await reconcileCombo(combo)).toMatchObject([{ state: "stale" }]);

    clearGitLog();
    expect(await teardownCombo(combo)).toMatchObject([{ action: "removed" }]);
    expect(gitLog).toEqual([["worktree", "prune"]]);
    expect(await reconcileCombo(combo)).toMatchObject([{ state: "absent" }]);
    expect(await git(web, "worktree", "list", "--porcelain")).not.toContain(staleRoot);
    expect(await git(web, "rev-parse", "--verify", "refs/heads/vv/stale")).toBe(
      before.get(web)!.head,
    );
  });

  it("tearing down a combo that was never built touches nothing", async () => {
    const neverRoot = path.join(base, "ws", "never");
    clearGitLog();
    const outcomes = await teardownCombo(makeCombo(neverRoot, [worktree(api), reference(notes)]));
    expect(outcomes.map((o) => o.action)).toEqual(["untouched", "untouched"]);
    expect(gitLog).toEqual([]);
    expect(existsSync(neverRoot)).toBe(false);
  });

  it("after all of it the origin clones are intact, and no branch made for a worktree was deleted", async () => {
    for (const repo of [api, web, lib]) {
      const now = await snapshotRepo(repo);
      const was = before.get(repo)!;
      expect(now.status).toBe("");
      expect(now.head).toBe(was.head);
      expect(now.branch).toBe("main");
      expect(now.branches).toEqual(expect.arrayContaining(was.branches));
      expect(await git(repo, "worktree", "list", "--porcelain")).not.toContain("prunable");
    }
    expect((await snapshotRepo(web)).branches).toEqual([
      "refs/heads/main",
      "refs/heads/vv/stale",
      "refs/heads/vv/teardown",
    ]);
    expect((await snapshotRepo(lib)).branches).toEqual(["refs/heads/main", "refs/heads/release"]);
    // the root and what the app keeps in it outlive every teardown
    expect(readFileSync(path.join(root, "CLAUDE.md"), "utf8")).toBe("# alpha\n");
    expect(existsSync(path.join(root, ".claude", "settings.json"))).toBe(true);
  });
});

describe("task worktrees", () => {
  const base = makeSandbox("grove-wt-task-");
  const api = path.join(base, "src", "api");
  const root = path.join(base, "ws", "beta");
  const combo = makeCombo(root, [reference(api)]);
  const clean = path.join(root, "worktrees", "api-clean");
  const dirty = path.join(root, "worktrees", "api-dirty");
  const outside = path.join(base, "elsewhere", "api-outside");

  beforeAll(async () => {
    await makeRepo(api);
    await git(api, "worktree", "add", clean, "-b", "task/clean");
    await git(api, "worktree", "add", dirty, "-b", "task/dirty");
    await git(api, "worktree", "add", outside, "-b", "task/outside");
    writeFileSync(path.join(dirty, "wip.txt"), "unsaved\n");
  });

  it("finds the worktrees inside worktrees/ and ignores the rest", async () => {
    const { folders: found } = await taskWorktrees(combo);
    expect(found.map((f) => f.as).sort()).toEqual(["worktrees/api-clean", "worktrees/api-dirty"]);
    expect(found.every((f) => f.mode === "worktree" && f.path === api)).toBe(true);
    expect(existsSync(path.join(root, "worktrees", "api-clean"))).toBe(true);
  });

  it("removes a clean one and refuses a dirty one", async () => {
    const { folders: found } = await taskWorktrees(combo);
    const outcomes = await teardownCombo({ ...combo, folders: [...combo.folders, ...found] });
    const byAs = Object.fromEntries(outcomes.map((o) => [o.folder.as ?? "", o.action]));
    expect(byAs).toMatchObject({
      "worktrees/api-clean": "removed",
      "worktrees/api-dirty": "skipped-dirty",
    });
    expect(existsSync(clean)).toBe(false);
    expect(existsSync(path.join(dirty, "wip.txt"))).toBe(true);
    expect(existsSync(outside)).toBe(true);
    expect(existsSync(api)).toBe(true);
  });
});

describe("task worktrees of a project with working copies only", () => {
  const base = makeSandbox("grove-wt-task-legacy-");
  const api = path.join(base, "src", "api");
  const root = path.join(base, "ws", "gamma");
  const combo = makeCombo(root, [worktree(api)]);
  const dirty = path.join(root, "worktrees", "api-dirty");

  beforeAll(async () => {
    await makeRepo(api);
    await git(api, "worktree", "add", dirty, "-b", "task/dirty");
    writeFileSync(path.join(dirty, "wip.txt"), "unsaved\n");
  });

  it("finds them through the working copy's clone, and git refuses the dirty one", async () => {
    const { folders, unchecked } = await taskWorktrees(combo);
    expect(unchecked).toEqual([]);
    expect(folders.map((f) => f.as)).toEqual(["worktrees/api-dirty"]);
    const outcomes = await teardownCombo({ ...combo, folders: [...combo.folders, ...folders] });
    expect(outcomes.find((o) => o.folder.as === "worktrees/api-dirty")?.action).toBe(
      "skipped-dirty",
    );
    expect(existsSync(path.join(dirty, "wip.txt"))).toBe(true);
  });

  it("names a clone it could not list while worktrees/ has something in it", async () => {
    const gone = path.join(base, "src", "gone");
    const lost = { ...combo, folders: [{ path: gone, mode: "reference" as const }] };
    expect((await taskWorktrees(lost)).unchecked.map((u) => u.repo)).toEqual([gone]);
    // nothing in worktrees/: nothing to lose
    const empty = { ...lost, root: path.join(base, "ws", "empty") };
    expect((await taskWorktrees(empty)).unchecked).toEqual([]);
  });
});

describe("the verdict on a task worktree", () => {
  const folder = { path: "/src/api", mode: "worktree" as const };
  const healthy: FolderStatus = {
    folder,
    target: "/ws/worktrees/api-x",
    state: "ok",
    branch: "x",
    detached: false,
    head: "abc123",
    locked: false,
    dirty: false,
  };
  const pr = (n: number, headRefOid: string, baseRefName = "main"): MergedPr => ({
    number: n,
    url: `https://github.com/o/r/pull/${n}`,
    headRefOid,
    baseRefName,
    defaultBranch: "main",
  });
  const verdict = (over: Partial<FolderStatus>, merged?: MergedPr[]) =>
    taskVerdict({ ...healthy, ...over }, merged);

  it("goes only for a PR github merged that ended on this very commit", () => {
    expect(verdict({}, [pr(13, "abc123")])).toEqual({ merged: pr(13, "abc123") });
    // a branch name that was used twice: the PR that matches is the one
    expect(verdict({}, [pr(20, "ffff"), pr(13, "abc123")])).toEqual({ merged: pr(13, "abc123") });
  });

  it("keeps one that is not a healthy worktree, with git's message", () => {
    for (const state of ["stale", "foreign", "missing-origin", "absent"] as const) {
      expect(verdict({ state, message: "why" }, [pr(1, "abc123")]), state).toEqual({ keep: "why" });
    }
    expect(verdict({ state: "stale" }, [pr(1, "abc123")])).toHaveProperty("keep");
  });

  it("keeps a locked one, one with no branch, and one it could not check", () => {
    const merged = [pr(1, "abc123")];
    expect(verdict({ locked: true }, merged)).toEqual({ keep: "locked" });
    expect(verdict({ detached: true }, merged)).toEqual({ keep: "no branch" });
    expect(verdict({ branch: undefined }, merged)).toEqual({ keep: "no branch" });
    expect(verdict({ dirty: undefined }, merged)).toEqual({ keep: "could not check for changes" });
  });

  it("keeps a dirty one even when github merged its commit", () => {
    expect(verdict({ dirty: true }, [pr(1, "abc123")])).toEqual({ keep: "uncommitted changes" });
  });

  it("keeps what github was not asked about, or has no merged PR for, or merged at another commit", () => {
    expect(verdict({}, undefined)).toEqual({ keep: "could not ask github" });
    expect(verdict({}, [])).toEqual({ keep: "no merged PR" });
    expect(verdict({}, [pr(13, "ffff")])).toEqual({ keep: "HEAD is not what #13 merged" });
    // no commit known: nothing matches
    expect(verdict({ head: undefined }, [pr(13, "abc123")])).toEqual({
      keep: "HEAD is not what #13 merged",
    });
  });

  it("keeps one whose PR was merged into another branch, a stacked PR", () => {
    expect(verdict({}, [pr(14, "abc123", "feature/base")])).toEqual({
      keep: "PR merged into feature/base, not main",
    });
    // the same commit also merged to the default branch by another PR: that one counts
    expect(verdict({}, [pr(14, "abc123", "feature/base"), pr(15, "abc123")])).toEqual({
      merged: pr(15, "abc123"),
    });
  });

  it("the order is the list's: a locked, dirty, unmerged one says locked", () => {
    expect(verdict({ locked: true, dirty: true }, [])).toEqual({ keep: "locked" });
    expect(verdict({ dirty: true }, undefined)).toEqual({ keep: "uncommitted changes" });
  });
});

describe("removing only the picked task worktrees", () => {
  const base = makeSandbox("grove-wt-picked-");
  const api = path.join(base, "src", "api");
  const root = path.join(base, "ws", "delta");
  // a working copy of the combo, and a reference that is itself a worktree sitting in worktrees/
  const sitting = path.join(root, "worktrees", "api-ref");
  const combo = makeCombo(root, [
    worktree(api, { kind: "new", name: "legacy" }),
    reference(sitting),
  ]);
  const legacy = path.join(root, "api");
  const merged = path.join(root, "worktrees", "api-merged");
  const dirty = path.join(root, "worktrees", "api-dirty");
  const locked = path.join(root, "worktrees", "api-locked");

  beforeAll(async () => {
    await makeRepo(api);
    await git(api, "worktree", "add", sitting, "-b", "task/ref");
    await ensureWorktrees(combo);
    await git(api, "worktree", "add", merged, "-b", "task/merged");
    await git(api, "worktree", "add", dirty, "-b", "task/dirty");
    await git(api, "worktree", "add", locked, "-b", "task/locked");
    await git(api, "worktree", "lock", locked);
    writeFileSync(path.join(dirty, "wip.txt"), "unsaved\n");
  });

  it("lists neither the working copy nor a reference, even one that is a worktree inside worktrees/", async () => {
    const { folders } = await taskWorktrees(combo);
    expect(folders.map((f) => f.as).sort()).toEqual([
      "worktrees/api-dirty",
      "worktrees/api-locked",
      "worktrees/api-merged",
    ]);
  });

  it("reports branch, head, lock and changes for each, which is what the verdict reads", async () => {
    const { folders } = await taskWorktrees(combo);
    const statuses = await reconcileCombo({ ...combo, folders }, { dirty: true });
    const by = Object.fromEntries(statuses.map((s) => [path.basename(s.target), s]));
    expect(by["api-merged"]).toMatchObject({ state: "ok", branch: "task/merged", dirty: false });
    expect(by["api-merged"]?.head).toBe(await git(merged, "rev-parse", "HEAD"));
    expect(by["api-dirty"]).toMatchObject({ dirty: true });
    expect(by["api-locked"]).toMatchObject({ locked: true });
  });

  it("takes out the picked one with a plain remove and leaves the rest, the branch and the working copy", async () => {
    const { folders } = await taskWorktrees(combo);
    const just = folders.filter((f) => f.as === "worktrees/api-merged");
    expect(just).toHaveLength(1);

    clearGitLog();
    // the picked one only: combo.folders is not in the list
    const outcomes = await teardownCombo({ ...combo, folders: just });
    expect(outcomes.map((o) => o.action)).toEqual(["removed"]);
    expect(gitLog).toEqual([["worktree", "remove", merged]]);
    expect(existsSync(merged)).toBe(false);
    expect(existsSync(path.join(legacy, ".git"))).toBe(true);
    expect(existsSync(path.join(sitting, ".git"))).toBe(true);
    expect(await git(api, "rev-parse", "--verify", "refs/heads/task/merged")).toMatch(
      /^[0-9a-f]{40}$/,
    );
    expect(await git(api, "rev-parse", "--verify", "refs/heads/legacy")).toMatch(/^[0-9a-f]{40}$/);
  });

  it("git itself refuses a dirty and a locked one: nothing forces", async () => {
    const { folders } = await taskWorktrees(combo);
    clearGitLog();
    const outcomes = await teardownCombo({ ...combo, folders });
    const by = Object.fromEntries(outcomes.map((o) => [path.basename(o.target), o.action]));
    expect(by).toEqual({ "api-dirty": "skipped-dirty", "api-locked": "skipped-locked" });
    expect(gitLog.every((args) => !args.includes("--force") && !args.includes("-f"))).toBe(true);
    expect(readFileSync(path.join(dirty, "wip.txt"), "utf8")).toBe("unsaved\n");
    expect(existsSync(locked)).toBe(true);
  });
});

describe("a working copy migrate-references moved into worktrees/", () => {
  const base = makeSandbox("grove-wt-migrated-");
  const app = path.join(base, "app");
  const api = path.join(base, "src", "api");
  const root = path.join(app, "task");
  const moved = path.join(root, "worktrees", "api");

  beforeAll(async () => {
    await makeRepo(api);
    mkdirSync(root, { recursive: true });
    const legacy = makeCombo(root, [worktree(api, { kind: "new", name: "feat" })]);
    await ensureWorktrees(legacy);
    writeFileSync(
      combosFilePath(app),
      JSON.stringify({ combos: [{ name: "task", root, folders: legacy.folders }] }),
    );
    await migrateReferences(app, (await loadCombos(app)).combos, { apply: true });
  });

  // the folder is now a reference to the clone, so nothing of the combo is at the moved path:
  // it is a task worktree like any other, which is how delete already treats it. the same rules
  // decide it, and the clone itself is never listed
  it("is listed as a task worktree, and the reference clone is not", async () => {
    const [combo] = (await loadCombos(app)).combos;
    expect(combo?.folders).toEqual([{ path: api, mode: "reference" }]);
    const { folders } = await taskWorktrees(combo!);
    expect(folders.map((f) => f.as)).toEqual(["worktrees/api"]);
    const [status] = await reconcileCombo({ ...combo!, folders }, { dirty: true });
    expect(status).toMatchObject({ state: "ok", branch: "feat", dirty: false, target: moved });
  });

  it("keeps it when it has uncommitted changes, however merged", async () => {
    const [combo] = (await loadCombos(app)).combos;
    const { folders } = await taskWorktrees(combo!);
    writeFileSync(path.join(moved, "wip.txt"), "unsaved\n");
    const [status] = await reconcileCombo({ ...combo!, folders }, { dirty: true });
    const pr = {
      number: 1,
      url: "https://github.com/o/r/pull/1",
      headRefOid: status!.head!,
      baseRefName: "main",
      defaultBranch: "main",
    };
    expect(taskVerdict(status!, [pr])).toEqual({ keep: "uncommitted changes" });
    const [outcome] = await teardownCombo({ ...combo!, folders });
    expect(outcome?.action).toBe("skipped-dirty");
    expect(existsSync(path.join(moved, "wip.txt"))).toBe(true);
  });
});
