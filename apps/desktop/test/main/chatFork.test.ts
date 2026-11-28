// a fork from before the first message: a new chat in the same place, with the project's
// orchestrating default stamped on it. through main's ipc as a chat window calls it
import { mkdtempSync, realpathSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const fake = vi.hoisted(() => ({
  handlers: new Map<string, (event: unknown, ...args: unknown[]) => Promise<unknown>>(),
}));

vi.mock("electron", () => ({
  ipcMain: {
    handle: (name: string, fn: (event: unknown, ...args: unknown[]) => Promise<unknown>) =>
      fake.handlers.set(name, fn),
  },
}));

import { type Deps, registerIpc } from "../../src/main/ipc.ts";

const SID = "ffffffff-0000-4000-8000-000000000002";
const sender = {};
const event = { sender, senderFrame: { url: "app://renderer/index.html" } };
const dir = realpathSync(mkdtempSync(path.join(os.tmpdir(), "grove-fork-")));

const setOrchestrating = vi.fn(async (..._a: unknown[]) => {});
const open = vi.fn();
const fresh = new Map<string, { project?: string; where: unknown }>();
let byId: (id: string) => unknown = () => ({ orchestrating: true });

registerIpc({
  env: {},
  sessions: {
    byId: () => [{ sessionId: SID, key: SID, cwd: dir, comboName: "p", comboRelation: "root" }],
  },
  combos: { list: () => [{ name: "p", root: dir, folders: [] }], byId: (id: string) => byId(id) },
  projects: { hitFor: () => ({ project: "p" }) },
  chatWindows: {
    has: () => true,
    sessionOf: (s: unknown) => (s === sender ? SID : undefined),
    open,
  },
  fresh,
  chat: { uploads: dir, setOrchestrating },
} as unknown as Deps);

const fork = () => fake.handlers.get("grove:chatFork")?.(event, null, "");

describe("a fork from the start", () => {
  beforeEach(() => {
    setOrchestrating.mockClear();
    open.mockClear();
    fresh.clear();
  });

  it("starts with orchestrating on when its project does", async () => {
    expect(await fork()).toMatchObject({ ok: true });
    const [to] = [...fresh.keys()];
    expect(setOrchestrating).toHaveBeenCalledWith(to, expect.anything(), true);
    expect(open).toHaveBeenCalledWith(to, undefined);
  });

  it("is left off when its project does not", async () => {
    byId = () => ({});
    expect(await fork()).toMatchObject({ ok: true });
    expect(setOrchestrating).not.toHaveBeenCalled();
    expect(fresh.size).toBe(1);
  });

  it("still forks when the project is gone, or the switch cannot be written", async () => {
    byId = () => {
      throw new Error("There is no project called p.");
    };
    expect(await fork()).toMatchObject({ ok: true });
    expect(setOrchestrating).not.toHaveBeenCalled();
    expect(fresh.size).toBe(1);
    expect(open).toHaveBeenCalledTimes(1);

    byId = () => ({ orchestrating: true });
    setOrchestrating.mockRejectedValueOnce(new Error("orchestrating.json is not valid JSON"));
    expect(await fork()).toMatchObject({ ok: true });
    expect(fresh.size).toBe(2);
    expect(open).toHaveBeenCalledTimes(2);
  });
});
