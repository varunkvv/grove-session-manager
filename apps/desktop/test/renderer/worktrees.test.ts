import { beforeEach, describe, expect, it } from "vitest";
import { interpret } from "../../src/renderer/logic/keyboard.ts";
import { groupWorktrees, removedTitle, removeLabel } from "../../src/renderer/logic/worktrees.ts";
import {
  go,
  goOutputs,
  goUsage,
  openRow,
  openWorktrees,
  perform,
  switchProject,
} from "../../src/renderer/state/actions.ts";
import { useStore } from "../../src/renderer/state/store.ts";
import type { WorktreeRow } from "../../src/shared/ipc.ts";

const pr = (n: number) => ({ number: n, url: `https://github.com/o/r/pull/${n}` });
const row = (name: string, o: Partial<WorktreeRow> = {}): WorktreeRow => ({
  name,
  branch: `task/${name}`,
  ...o,
});

describe("the worktrees panel's list", () => {
  it("puts the merged ones first and the kept ones after, each by name", () => {
    const g = groupWorktrees({
      rows: [
        row("web-b", { keep: "no merged PR" }),
        row("api-z", { pr: pr(3) }),
        row("api-a", { keep: "locked" }),
        row("api-m", { pr: pr(1) }),
      ],
      unchecked: [],
    });
    expect(g.merged.map((r) => r.name)).toEqual(["api-m", "api-z"]);
    expect(g.kept.map((r) => r.name)).toEqual(["api-a", "web-b"]);
    expect(g.notes).toEqual([]);
  });

  it("says which clone it could not check, so its worktrees are not silently missing", () => {
    expect(groupWorktrees({ rows: [], unchecked: ["api", "web"] }).notes).toEqual([
      "could not check api",
      "could not check web",
    ]);
  });

  it("does not reorder what main sent", () => {
    const rows = [row("b", { pr: pr(2) }), row("a", { pr: pr(1) })];
    groupWorktrees({ rows, unchecked: [] });
    expect(rows.map((r) => r.name)).toEqual(["b", "a"]);
  });

  it("words the button and the toast", () => {
    expect(removeLabel(0)).toBe("Remove 0 merged");
    expect(removeLabel(4)).toBe("Remove 4 merged");
    expect(removedTitle(0)).toBe("Nothing was removed");
    expect(removedTitle(1)).toBe("Removed 1 worktree");
    expect(removedTitle(3)).toBe("Removed 3 worktrees");
  });
});

describe("the panel beside a project's sessions", () => {
  const s = () => useStore.getState();
  beforeEach(() => {
    useStore.setState(useStore.getInitialState(), true);
    s().set({ ready: true, project: "auth" });
    go("sessions");
  });

  it("opens in a session's place, and a row click swaps it back", () => {
    openRow("sessions", "s-1");
    openWorktrees();
    expect(s()).toMatchObject({ worktrees: true, peek: null });
    openRow("sessions", "s-2");
    expect(s()).toMatchObject({ worktrees: false, peek: "s-2" });
  });

  it("Escape closes it, and it counts as a panel for the keyboard", () => {
    openWorktrees();
    const ctx = {
      overlay: false,
      chat: false,
      view: "sessions" as const,
      inText: false,
      inSearch: false,
      inControl: false,
      query: "",
      reply: false,
      panel: s().peek !== null || s().worktrees,
      canGoBack: false,
      formDirty: false,
      pageSize: 10,
    };
    const key = {
      key: "Escape",
      meta: false,
      alt: false,
      shift: false,
      ctrl: false,
      composing: false,
    };
    expect(interpret(ctx, key)).toEqual({ type: "close-panel" });
    perform({ type: "close-panel" });
    expect(s()).toMatchObject({ worktrees: false, peek: null });
  });

  it("does not follow the person to another project, the inbox, usage or outputs", () => {
    for (const leave of [() => switchProject("billing"), () => go("inbox"), goUsage, goOutputs]) {
      openWorktrees();
      leave();
      expect(s().worktrees).toBe(false);
    }
  });
});
