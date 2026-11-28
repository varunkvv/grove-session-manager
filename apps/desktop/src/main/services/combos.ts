import { type FSWatcher, watch } from "node:fs";
import path from "node:path";
import {
  type BranchRef,
  type Combo,
  type ComboFolder,
  type ComboSyncReport,
  comboDirSlug,
  combosFilePath,
  type Disposable,
  ensureRoot,
  ensureWorktrees,
  type FolderOutcome,
  type FolderStatus,
  loadCombos,
  type MergedPr,
  mergedKey,
  type PrepareOptions,
  type ProjectId,
  parseGithubRemote,
  prepareComboOpen,
  projectIdOf,
  reconcileCombo,
  remoteUrl,
  repairCombo,
  repairFolder,
  samePath,
  syncComboFiles,
  syncComboSettings,
  type TeardownOutcome,
  targetDirFor,
  taskVerdict,
  taskWorktrees,
  teardownCombo,
  updateCombos,
  validateComboName,
  validateComboRoot,
  validateFolders,
  watchComboStatusHooks,
  workspaceFilePath,
} from "@grove/core";
import type { ToastMessage, WorktreeList, WorktreeRow } from "../../shared/ipc.ts";
import { TEARDOWN_WORD } from "../../shared/teardown.ts";
import { AppError } from "../errors.ts";
import { log } from "../log.ts";
import type { OpQueue } from "../opQueue.ts";
import type { CleanDraft } from "./draft.ts";
import {
  type Busy,
  buildComboView,
  buildFolderViews,
  type ComboRuntime,
  type ComboView,
  emptyRuntime,
  folderKey,
  isRemaining,
  mergeStatus,
  type OutcomeContext,
  outcomeToast,
  statusFromOutcome,
} from "./views.ts";

export type Lane = "mutate" | "read";

/** a task worktree as it was judged: the commit it was at is what git is told to expect */
interface Task {
  folder: ComboFolder;
  row: WorktreeRow;
  target: string;
  head?: string;
}

/** the merged PRs of each branch by `mergedKey`, from github. null: gh is off */
export type MergedHeads = (refs: BranchRef[]) => Promise<Map<string, MergedPr[]> | null>;

const COMBOS_DEBOUNCE_MS = 200;

export interface ComboServiceOptions {
  appRoot: string;
  queue: OpQueue<Lane>;
  gitPath?: string;
  onCombosChanged: (combos: ComboView[], problem?: string) => void;
  onFolders: (view: ComboView) => void;
  onToast: (toast: ToastMessage) => void;
  /** combos moved, so session -> combo has to be worked out again */
  onModelChanged: (combos: Combo[]) => void;
  /**
   * take what 0.10 installed for the record out of every project. off in a dev build outside
   * GROVE_ROOT, which never edits the projects of the app installed next to it
   */
  cleanRecord?: boolean;
  /** every combo sync that ran, with what it wrote */
  onSynced?: (combo: Combo, report: ComboSyncReport) => void;
}

export class ComboService {
  private readonly opts: ComboServiceOptions;
  private combos: Combo[] = [];
  private problem?: string;
  /** keyed by combo root, which never changes for the life of a combo */
  private runtimes = new Map<string, ComboRuntime>();
  private watcher: FSWatcher | null = null;
  /** one per combo root, on its `.claude` dir. see watchStatusHooks below. */
  private hookWatchers = new Map<string, Disposable>();
  private debounce: NodeJS.Timeout | null = null;
  private selfWriteUntil = 0;
  /** the last sync of each combo, by root: what it could not write is the project's `syncProblem` */
  private reports = new Map<string, ComboSyncReport>();

  constructor(opts: ComboServiceOptions) {
    this.opts = opts;
  }

  list(): Combo[] {
    return this.combos;
  }

  views(): ComboView[] {
    return this.combos.map((c) =>
      buildComboView(c, this.runtimes.get(c.root), workspaceFilePath(c)),
    );
  }

  problemMessage(): string | undefined {
    return this.problem;
  }

  find(name: string): Combo {
    const combo = this.combos.find((c) => c.name === name);
    if (!combo) throw new AppError("no-combo", `There is no combo called "${name}".`);
    return combo;
  }

  /** a project by basename(root). the first of two that share one, as the project list shows */
  byId(id: ProjectId): Combo {
    const combo = this.combos.find((c) => projectIdOf(c) === id);
    if (!combo) throw new AppError("no-project", `There is no project called "${id}".`);
    return combo;
  }

  async load(announce = false): Promise<void> {
    const loaded = await loadCombos(this.opts.appRoot);
    this.combos = loaded.combos;
    this.problem =
      loaded.status === "invalid"
        ? loaded.message
        : loaded.problems.length > 0
          ? loaded.problems.map((p) => (p.combo ? `${p.combo}: ${p.message}` : p.message)).join(" ")
          : undefined;
    for (const root of [...this.runtimes.keys()]) {
      if (!this.combos.some((c) => c.root === root)) this.runtimes.delete(root);
    }
    if (announce) {
      this.opts.onCombosChanged(this.views(), this.problem);
      this.opts.onModelChanged(this.combos);
    }
  }

  /** people edit combos.json by hand. the app follows it rather than fighting it. */
  watchFile(): void {
    const file = combosFilePath(this.opts.appRoot);
    try {
      this.watcher = watch(path.dirname(file), { persistent: false }, (_event, name) => {
        if (name?.toString() !== path.basename(file)) return;
        if (Date.now() < this.selfWriteUntil) return;
        if (this.debounce) clearTimeout(this.debounce);
        this.debounce = setTimeout(() => void this.reloadFromDisk(), COMBOS_DEBOUNCE_MS);
      });
    } catch (e) {
      log.warn("combos.json watch:", e);
    }
  }

  private async reloadFromDisk(): Promise<void> {
    await this.load(true);
    // a combo added by hand reports its sessions without anyone opening it first
    void this.syncAll();
    void this.reconcileAll();
  }

  syncReport(root: string): ComboSyncReport | undefined {
    return this.reports.get(root);
  }

  // --- reads -------------------------------------------------------------

  /** coalesced per combo: a burst of focus events costs one git pass */
  reconcile(combo: Combo, dirty = false): Promise<void> {
    return this.opts.queue.run(
      "read",
      async () => {
        const runtime = this.runtime(combo.root);
        runtime.checking = true;
        this.pushFolders(combo);
        try {
          const statuses = await reconcileCombo(combo, { gitPath: this.opts.gitPath, dirty });
          this.applyStatuses(combo, statuses);
          runtime.reconciled = true;
          runtime.checkedAt = Date.now();
        } catch (e) {
          log.error("reconcile", combo.name, e);
        } finally {
          runtime.checking = false;
          this.pushFolders(combo);
        }
      },
      { key: `reconcile:${combo.root}:${dirty ? "dirty" : "plain"}` },
    );
  }

  async reconcileAll(dirty = false): Promise<void> {
    await Promise.all(this.combos.map((c) => this.reconcile(c, dirty)));
  }

  /** window focus. never while a mutation is in flight - it would fight for the same git locks. */
  reconcileOnFocus(): void {
    if (this.opts.queue.busy("mutate")) return;
    void this.reconcileAll(false);
  }

  // --- mutations ---------------------------------------------------------

  /**
   * one lane for every combo, not one per combo: two combos can share an origin clone, and git
   * does not queue behind another `worktree add` in the same repo, it fails.
   */
  private mutate<T>(run: () => Promise<T>): Promise<T> {
    return this.opts.queue.run("mutate", run);
  }

  /** every combo reports session status, including ones made before that existed, and none is left with 0.10's record in it */
  async syncAll(): Promise<void> {
    for (const combo of this.list()) {
      await this.sync(combo).catch((e) => log.warn("sync", combo.name, e));
    }
    this.watchStatusHooks();
  }

  private async sync(combo: Combo): Promise<void> {
    const report = await syncComboFiles(this.opts.appRoot, combo, {
      cleanRecord: this.opts.cleanRecord,
    });
    this.reports.set(combo.root, report);
    this.opts.onSynced?.(combo, report);
  }

  /**
   * a session already running when the hook set changed writes the settings it loaded at startup
   * back over ours, dropping the events we added, and says nothing. so the file is watched rather
   * than synced once. idempotent: call it whenever the combo list may have moved.
   */
  private watchStatusHooks(): void {
    for (const [root, w] of this.hookWatchers) {
      if (!this.combos.some((c) => c.root === root)) {
        w.dispose();
        this.hookWatchers.delete(root);
      }
    }
    for (const combo of this.combos) {
      // a missing root stays missing: the sync no longer recreates it
      if (this.hookWatchers.has(combo.root) || this.reports.get(combo.root)?.skipped) continue;
      // null while the combo has no `.claude` dir yet. the next sync picks it up.
      const { appRoot, cleanRecord } = this.opts;
      const w = watchComboStatusHooks(appRoot, combo, {
        onError: (e) => log.warn("status hook watch:", e),
        // a session that ran through the upgrade writes its start-up copy back, 0.10's record and all
        ...(cleanRecord ? { resync: () => syncComboSettings(appRoot, combo, true) } : {}),
      });
      if (w) this.hookWatchers.set(combo.root, w);
    }
  }

  ensure(combo: Combo, context: OutcomeContext, repairStale = false): Promise<FolderOutcome[]> {
    // before it is queued, not when the lane gets round to it: otherwise a new combo reads
    // "Not created yet" for an instant, and anything waiting on "Creating" sees nothing to wait for
    this.setBusyAll(combo, "creating");
    return this.mutate(async () => {
      await ensureRoot(combo);
      // there from the first session on, not only after the first "open"
      await this.sync(combo).catch((e) => log.warn("sync", combo.name, e));
      this.watchStatusHooks();
      try {
        const outcomes = await ensureWorktrees(combo, {
          gitPath: this.opts.gitPath,
          repairStale,
          onOutcome: (o) => this.applyOutcome(combo, o, context),
        });
        return outcomes;
      } finally {
        this.clearBusy(combo);
        void this.reconcile(combo);
      }
    });
  }

  repair(combo: Combo, folderPath?: string): Promise<FolderOutcome[]> {
    return this.mutate(async () => {
      await ensureRoot(combo);
      const targets = folderPath
        ? combo.folders.filter(
            (f) => samePath(f.path, folderPath) || samePath(targetDirFor(combo, f), folderPath),
          )
        : combo.folders;
      for (const f of targets) this.setBusy(combo, f, "creating");
      this.pushFolders(combo);
      try {
        if (folderPath) {
          const outcome = await repairFolder(combo, folderPath, {
            gitPath: this.opts.gitPath,
            onOutcome: (o) => this.applyOutcome(combo, o, "repair"),
          });
          return [outcome];
        }
        return await repairCombo(combo, {
          gitPath: this.opts.gitPath,
          onOutcome: (o) => this.applyOutcome(combo, o, "repair"),
        });
      } finally {
        this.clearBusy(combo);
        void this.reconcile(combo);
      }
    });
  }

  /** `extra`: folders to tear down that are not in the combo, as the task worktrees on delete */
  teardown(combo: Combo, extra: ComboFolder[] = []): Promise<TeardownOutcome[]> {
    this.setBusyAll(combo, "removing");
    return this.mutate(async () => {
      try {
        const folders = [...combo.folders, ...extra];
        return await teardownCombo({ ...combo, folders }, { gitPath: this.opts.gitPath });
      } finally {
        this.clearBusy(combo);
        void this.reconcile(combo, true);
      }
    });
  }

  open(
    combo: Combo,
    sessionId?: string,
    /** a new conversation instead of a session, with its prompt, and the editor taking it */
    land: Pick<PrepareOptions, "newConversation" | "prompt" | "editor"> = {},
  ): Promise<{ workspaceFile: string; outcomes: FolderOutcome[]; warnings: string[] }> {
    return this.mutate(async () => {
      this.setBusyAll(combo, "creating");
      try {
        const report = await prepareComboOpen(this.opts.appRoot, combo, {
          sessionId,
          ...land,
          gitPath: this.opts.gitPath,
          source: "app",
          onOutcome: (o) => this.applyOutcome(combo, o, "open"),
        });
        return {
          workspaceFile: report.workspaceFile,
          outcomes: report.outcomes,
          warnings: report.warnings.map((w) => w.message),
        };
      } finally {
        this.clearBusy(combo);
        void this.reconcile(combo);
      }
    });
  }

  // --- the combos.json file ----------------------------------------------

  validateName(name: string, self?: string): { slug: string; root: string; problem?: string } {
    const { slug, problem } = validateComboName(name, this.combos, self);
    const existing = self ? this.combos.find((c) => c.name === self) : undefined;
    return { slug, root: existing?.root ?? path.join(this.opts.appRoot, slug || "…"), problem };
  }

  /** everything wrong with a draft, in one list, before anything is written */
  problemsWithDraft(draft: CleanDraft, self?: string): string[] {
    const problems: string[] = [];
    const { slug, problem } = validateComboName(draft.name, this.combos, self);
    if (problem) problems.push(problem);
    const existing = self ? this.combos.find((c) => c.name === self) : undefined;
    const combo: Combo = {
      name: draft.name,
      root: existing?.root ?? path.join(this.opts.appRoot, comboDirSlug(draft.name) || slug),
      folders: draft.folders,
    };
    problems.push(...validateFolders(combo));
    problems.push(
      ...validateComboRoot(
        combo,
        this.combos.filter((c) => c !== existing),
        this.opts.appRoot,
      ).problems,
    );
    return problems;
  }

  private async save(mutateList: (combos: Combo[]) => Combo[]): Promise<void> {
    // our own write must not look like a hand edit and trigger a reload
    this.selfWriteUntil = Date.now() + 1500;
    const res = await updateCombos(this.opts.appRoot, mutateList);
    if (!res.ok) throw new AppError(res.error.code, res.error.message);
    await this.load(true);
  }

  async create(draft: CleanDraft): Promise<Combo> {
    const root = path.join(this.opts.appRoot, comboDirSlug(draft.name));
    const combo: Combo = {
      name: draft.name,
      root,
      folders: draft.folders,
      ...(draft.note ? { note: draft.note } : {}),
      ...(draft.model ? { model: draft.model } : {}),
      ...(draft.effort ? { effort: draft.effort } : {}),
      ...(draft.orchestrating ? { orchestrating: true as const } : {}),
    };
    await this.save((combos) => [...combos, combo]);
    return this.find(draft.name);
  }

  /**
   * the root is the combo's identity: it is where Claude's sessions live and what VS Code
   * remembers the workspace by. a rename changes the display name only.
   */
  async update(
    name: string,
    draft: CleanDraft,
  ): Promise<{ combo: Combo; kept: TeardownOutcome[] }> {
    const before = this.find(name);
    const removed = before.folders.filter(
      (old) =>
        old.mode === "worktree" && !draft.folders.some((f) => folderKey(f) === folderKey(old)),
    );
    const kept: TeardownOutcome[] = [];
    if (removed.length > 0) {
      kept.push(...(await this.teardown({ ...before, folders: removed })).filter(isRemaining));
    }
    // a worktree git would not give up stays in the combo, so nothing is left orphaned on disk
    const keptFolders = removed.filter((f) =>
      kept.some((k) => folderKey(k.folder as ComboFolder) === folderKey(f)),
    );
    const next: Combo = {
      ...before,
      name: draft.name,
      folders: [...draft.folders, ...keptFolders],
      ...(draft.note ? { note: draft.note } : {}),
      ...(draft.model ? { model: draft.model } : {}),
      ...(draft.effort ? { effort: draft.effort } : {}),
      ...(draft.orchestrating ? { orchestrating: true as const } : {}),
    };
    if (!draft.note) delete next.note;
    if (!draft.model) delete next.model;
    if (!draft.effort) delete next.effort;
    if (!draft.orchestrating) delete next.orchestrating;
    await this.save((combos) => combos.map((c) => (c.root === before.root ? next : c)));
    return { combo: this.find(draft.name), kept };
  }

  /**
   * put away, or brought back. it is a key in combos.json and nothing else: the folder, the
   * working copies, the hooks and the sessions are as they were
   */
  async setArchived(name: string, archived: boolean): Promise<void> {
    const { root } = this.find(name);
    await this.save((combos) =>
      combos.map((c) => {
        if (c.root !== root) return c;
        // the key goes when it is not archived: the file never says `"archived": false`
        const { archived: _, ...rest } = c;
        return archived ? { ...rest, archived: true } : rest;
      }),
    );
  }

  /** removes clean worktrees first and refuses while any remain: nothing is left orphaned */
  async remove(name: string): Promise<{ remaining: TeardownOutcome[] }> {
    const combo = this.find(name);
    // the worktrees claude made under worktrees/ are found now, never stored
    const { folders: tasks, unchecked } = await taskWorktrees(combo, {
      gitPath: this.opts.gitPath,
    });
    const outcomes = await this.teardown(combo, tasks);
    const isTask = (o: TeardownOutcome) =>
      tasks.some((t) => t.as === o.folder.as && samePath(t.path, o.folder.path));
    // a task worktree git would not take out, for any reason, is work the Trash would hide.
    // a clone git could not list may hold some too: it blocks as well
    const remaining = [
      ...outcomes.filter((o) => (isTask(o) ? o.action !== "removed" : isRemaining(o))),
      ...unchecked.map(
        ({ repo, message }): TeardownOutcome => ({
          folder: { path: repo, mode: "reference" },
          target: repo,
          action: "failed",
          message: `could not check ${repo} for worktrees in worktrees/: ${message}`,
        }),
      ),
    ];
    if (remaining.length > 0) return { remaining };
    await this.save((combos) => combos.filter((c) => c.root !== combo.root));
    // its folder is about to go to the Trash: nothing of ours keeps watching it there
    this.watchStatusHooks();
    return { remaining: [] };
  }

  // --- task worktrees ----------------------------------------------------

  /** every task worktree of the project with its verdict, worked out now. nothing is stored */
  private async lookAtTasks(
    combo: Combo,
    mergedHeads: MergedHeads,
  ): Promise<{ tasks: Task[]; unchecked: string[] }> {
    const { gitPath } = this.opts;
    const { folders, unchecked } = await taskWorktrees(combo, { gitPath });
    const statuses = await reconcileCombo({ ...combo, folders }, { gitPath, dirty: true });
    const remotes = new Map<string, ReturnType<typeof parseGithubRemote>>();
    for (const repo of new Set(folders.map((f) => f.path))) {
      const url = await remoteUrl(repo, { gitPath });
      remotes.set(repo, url ? parseGithubRemote(url) : null);
    }
    // only a worktree that is on a branch of a github clone has anything to ask
    const refs = statuses.map((status, i): BranchRef | undefined => {
      const remote = remotes.get(folders[i]?.path ?? "");
      return remote && status.state === "ok" && status.branch
        ? { ...remote, branch: status.branch }
        : undefined;
    });
    const asks = refs.filter((r): r is BranchRef => !!r);
    const merged = asks.length > 0 ? await mergedHeads(asks) : null;
    const tasks = statuses.map((status, i) => {
      const ref = refs[i];
      const verdict = taskVerdict(status, ref && merged ? merged.get(mergedKey(ref)) : undefined);
      const row: WorktreeRow = {
        name: path.basename(status.target),
        ...(status.branch ? { branch: status.branch } : {}),
        ...("merged" in verdict
          ? { pr: { number: verdict.merged.number, url: verdict.merged.url } }
          : { keep: verdict.keep }),
      };
      return { folder: folders[i] as ComboFolder, row, target: status.target, head: status.head };
    });
    return { tasks, unchecked: unchecked.map((u) => path.basename(u.repo)) };
  }

  worktreeList(combo: Combo, mergedHeads: MergedHeads): Promise<WorktreeList> {
    return this.opts.queue.run("read", async () => {
      const { tasks, unchecked } = await this.lookAtTasks(combo, mergedHeads);
      return { rows: tasks.map((t) => t.row), unchecked };
    });
  }

  /**
   * takes out the task worktrees github has merged, a plain `git worktree remove` each, which
   * git refuses for uncommitted work or a lock. what goes is worked out here, now: the page never
   * names a worktree. only these folders are torn down, never combo.folders (a working copy of
   * the combo is not a task worktree). the branches stay. returns what is left
   */
  async removeMerged(
    combo: Combo,
    mergedHeads: MergedHeads,
  ): Promise<WorktreeList & { removed: number }> {
    const { tasks, unchecked } = await this.opts.queue.run("read", () =>
      this.lookAtTasks(combo, mergedHeads),
    );
    const picked = tasks.filter((t) => t.row.pr);
    const outcomes =
      picked.length === 0
        ? []
        : await this.mutate(() =>
            teardownCombo(
              { ...combo, folders: picked.map((t) => t.folder) },
              {
                gitPath: this.opts.gitPath,
                // one that moved since the look is left alone, under git's own lock
                expectHead: new Map(picked.flatMap((t) => (t.head ? [[t.target, t.head]] : []))),
              },
            ),
          );
    const outcomeOf = new Map(picked.map((t, i) => [t, outcomes[i]]));
    const rows: WorktreeRow[] = [];
    let removed = 0;
    for (const t of tasks) {
      const outcome = outcomeOf.get(t);
      if (outcome?.action === "removed") {
        removed++;
        continue;
      }
      // a removal git refused stays, with its words
      const { pr: _, ...rest } = t.row;
      const why =
        outcome?.action === "untouched" && outcome.message
          ? outcome.message
          : outcome && TEARDOWN_WORD[outcome.action].toLowerCase();
      rows.push(why ? { ...rest, keep: why } : t.row);
    }
    return { rows, unchecked, removed };
  }

  // --- runtime state -----------------------------------------------------

  private runtime(root: string): ComboRuntime {
    let runtime = this.runtimes.get(root);
    if (!runtime) {
      runtime = emptyRuntime();
      this.runtimes.set(root, runtime);
    }
    return runtime;
  }

  private applyStatuses(combo: Combo, statuses: FolderStatus[]): void {
    const runtime = this.runtime(combo.root);
    const next = new Map<string, FolderStatus>();
    for (const [i, status] of statuses.entries()) {
      const folder = combo.folders[i];
      if (!folder) continue;
      const key = folderKey(folder);
      next.set(key, mergeStatus(runtime.statuses.get(key), status));
    }
    runtime.statuses = next;
  }

  private applyOutcome(combo: Combo, outcome: FolderOutcome, context: OutcomeContext): void {
    const runtime = this.runtime(combo.root);
    const key = folderKey(outcome.folder);
    runtime.statuses.set(key, statusFromOutcome(runtime.statuses.get(key), outcome));
    runtime.busy.delete(key);
    this.pushFolders(combo);
    const toast = outcomeToast(outcome, context);
    if (toast) this.opts.onToast(toast);
  }

  private setBusy(combo: Combo, folder: ComboFolder, busy: Busy): void {
    if (folder.mode !== "worktree") return;
    this.runtime(combo.root).busy.set(folderKey(folder), busy);
  }

  private setBusyAll(combo: Combo, busy: Busy): void {
    for (const f of combo.folders) this.setBusy(combo, f, busy);
    this.pushFolders(combo);
  }

  private clearBusy(combo: Combo): void {
    this.runtime(combo.root).busy.clear();
    this.pushFolders(combo);
  }

  private pushFolders(combo: Combo): void {
    const runtime = this.runtimes.get(combo.root);
    const view = buildComboView(combo, runtime, workspaceFilePath(combo));
    view.folders = buildFolderViews(combo, runtime);
    this.opts.onFolders(view);
  }

  dispose(): void {
    this.watcher?.close();
    for (const w of this.hookWatchers.values()) w.dispose();
    this.hookWatchers.clear();
    if (this.debounce) clearTimeout(this.debounce);
  }
}
