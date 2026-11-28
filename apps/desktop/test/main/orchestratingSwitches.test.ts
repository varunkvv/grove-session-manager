import {
  mkdirSync,
  mkdtempSync,
  readdirSync,
  readFileSync,
  realpathSync,
  writeFileSync,
} from "node:fs";
import os from "node:os";
import path from "node:path";
import { describe, expect, it } from "vitest";
import { OrchestratingSwitches } from "../../src/main/services/orchestratingSwitches.ts";

const tmp = () => realpathSync(mkdtempSync(path.join(os.tmpdir(), "grove-orchestrating-")));

const A = "aaaaaaaa-0000-4000-8000-000000000001";
const B = "bbbbbbbb-0000-4000-8000-000000000002";
const C = "cccccccc-0000-4000-8000-000000000003";

const NEW = "orchestrating.json";
const OLD = "routing.json";
const read = (root: string, name = NEW) => readFileSync(path.join(root, name), "utf8");
const json = (root: string, name = NEW) => JSON.parse(read(root, name));
const put = (root: string, name: string, text: string) =>
  writeFileSync(path.join(root, name), text);
const loaded = async (root: string) => {
  const s = new OrchestratingSwitches(root);
  await s.load();
  return s;
};

describe("the orchestrating switches", () => {
  it("records on and an explicit off, and both are there after a restart", async () => {
    const root = tmp();
    const s = await loaded(root);
    expect(s.has(A)).toBe(false);
    await s.set(A, true);
    await s.set(B, true);
    await s.set(B, false);
    expect(s.has(A)).toBe(true);
    expect(s.has(B)).toBe(false);
    expect(json(root)[A]).toMatchObject({ on: true });
    expect(json(root)[B]).toMatchObject({ on: false });

    const again = await loaded(root);
    expect(again.has(A)).toBe(true);
    expect(again.has(B)).toBe(false);
  });

  it("reads a bare true and an entry without `on` as on, and keeps what it does not understand", async () => {
    const root = tmp();
    put(
      root,
      NEW,
      `{\n    "${A}": true,\n    "${B}": { "at": 1, "why": "noisy" },\n    "nonsense": 12,\n    "${C}": { "at": 2, "on": false }\n}\n`,
    );
    const s = await loaded(root);
    expect(s.has(A)).toBe(true);
    expect(s.has(B)).toBe(true);
    expect(s.has(C)).toBe(false);
    expect(s.has("nonsense")).toBe(false);

    await s.set("dddddddd-0000-4000-8000-000000000004", true);
    const after = json(root);
    expect(after[A]).toBe(true);
    expect(after[B]).toMatchObject({ at: 1, why: "noisy" });
    expect(after.nonsense).toBe(12);
    expect(read(root)).toContain(`\n    "${A}"`);
    expect(read(root).endsWith("\n")).toBe(true);
  });

  it("move carries an on and an explicit off to the new id in one write", async () => {
    const root = tmp();
    const s = await loaded(root);
    await s.set(A, true);
    await s.set(B, false);

    await s.move(A, "a2");
    await s.move(B, "b2");
    expect(s.has("a2")).toBe(true);
    expect(s.has(A)).toBe(false);
    expect(s.has("b2")).toBe(false);
    const file = json(root);
    expect(file).not.toHaveProperty(A);
    expect(file).not.toHaveProperty(B);
    expect(file.a2).toMatchObject({ on: true });
    expect(file.b2).toMatchObject({ on: false });
    expect((await loaded(root)).has("a2")).toBe(true);

    // a session with no entry has nothing to carry, and nothing is written
    const before = read(root);
    await s.move(C, "c2");
    expect(read(root)).toBe(before);
  });

  it("move keeps a bare true on, and what else sits in the entry", async () => {
    const root = tmp();
    put(root, NEW, JSON.stringify({ [A]: true, [B]: { at: 1, on: false, why: "x" } }));
    const s = await loaded(root);
    await s.move(A, "a2");
    await s.move(B, "b2");
    expect(s.has("a2")).toBe(true);
    expect(json(root).b2).toEqual({ at: 1, on: false, why: "x" });
  });

  it("writes one after another, so a move and a set at the same time lose neither", async () => {
    const root = tmp();
    const s = await loaded(root);
    await s.set(A, true);
    await Promise.all([s.move(A, "a2"), s.set(B, true), s.set(C, false)]);
    const file = json(root);
    expect(Object.keys(file).sort()).toEqual(["a2", B, C].sort());
    expect(s.has("a2")).toBe(true);
    expect(s.has(B)).toBe(true);
    expect(s.has(C)).toBe(false);
  });

  describe("from routing.json", () => {
    it("converts every key that was on, once, and never touches routing.json", async () => {
      const root = tmp();
      const old = `{\n  "${A}": { "at": 1700000000000 },\n  "${B}": true,\n  "${C}": { "at": 5, "why": "kept" },\n  "nonsense": 12\n}\n`;
      put(root, OLD, old);

      const s = await loaded(root);
      expect(s.has(A) && s.has(B) && s.has(C)).toBe(true);
      const file = json(root);
      expect(file[A]).toEqual({ at: 1700000000000, on: true });
      expect(file[B]).toMatchObject({ on: true });
      expect(file[C]).toEqual({ at: 5, why: "kept", on: true });
      expect(file.nonsense).toBe(12);
      expect(read(root, OLD)).toBe(old);

      // the next start reads orchestrating.json only: an edit to routing.json is not seen again
      put(root, OLD, JSON.stringify({ [A]: { at: 9 }, other: { at: 9 } }));
      const again = await loaded(root);
      expect(again.has("other")).toBe(false);
      expect(json(root)[A]).toEqual({ at: 1700000000000, on: true });
    });

    it("a switch set before anything else is written does not lose the rest", async () => {
      const root = tmp();
      put(root, OLD, JSON.stringify({ [A]: { at: 1 }, [B]: { at: 2 } }));
      // load never ran: the first write has to bring the whole old file with it
      const s = new OrchestratingSwitches(root);
      await s.set(C, true);
      expect(Object.keys(json(root)).sort()).toEqual([A, B, C].sort());
      expect(json(root)[A]).toMatchObject({ on: true });
    });

    it("a routing.json that cannot be read writes nothing, even for a switch, until it is fixed", async () => {
      for (const bad of ["{ half written", "[1, 2]"]) {
        const root = tmp();
        put(root, OLD, bad);
        const s = await loaded(root);
        expect(s.has(A)).toBe(false);
        // a file with only this key would end the fallback: orchestrating.json would exist
        await expect(s.set(B, true)).rejects.toMatchObject({ name: "AppError" });
        await expect(s.move(A, B)).rejects.toMatchObject({ name: "AppError" });
        expect(readdirSync(root)).toEqual([OLD]);
        expect(read(root, OLD)).toBe(bad);
        expect(s.has(B)).toBe(false);

        // fixed by hand: the next start converts it
        put(root, OLD, JSON.stringify({ [A]: { at: 1 } }));
        const again = await loaded(root);
        expect(again.has(A)).toBe(true);
        await again.set(B, true);
        expect(Object.keys(json(root)).sort()).toEqual([A, B].sort());
      }
    });

    it("nothing on in routing.json writes nothing, and no files at all is fine", async () => {
      const root = tmp();
      put(root, OLD, "{}");
      expect((await loaded(root)).has(A)).toBe(false);
      expect(readdirSync(root)).toEqual([OLD]);
      const empty = tmp();
      await loaded(empty);
      expect(readdirSync(empty)).toEqual([]);
    });
  });

  describe("a file it cannot make sense of", () => {
    it("is never overwritten: not valid JSON, and not an object", async () => {
      for (const bad of ["{ half written", "[1, 2]", '"text"']) {
        const root = tmp();
        put(root, NEW, bad);
        put(root, OLD, JSON.stringify({ [A]: { at: 1 } }));
        const s = await loaded(root);
        expect(s.has(A)).toBe(false);
        await expect(s.set(B, true)).rejects.toMatchObject({ name: "AppError" });
        await expect(s.move(A, B)).rejects.toMatchObject({ name: "AppError" });
        expect(read(root)).toBe(bad);
        expect(s.has(B)).toBe(false);
      }
    });

    it("reads an empty or whitespace-only orchestrating.json as empty, and writes into it", async () => {
      for (const blank of ["", "  \n\t\n"]) {
        const root = tmp();
        put(root, NEW, blank);
        const s = await loaded(root);
        expect(s.has(A)).toBe(false);
        await s.set(A, true);
        expect(json(root)[A]).toMatchObject({ on: true });
        expect((await loaded(root)).has(A)).toBe(true);
      }
    });

    it("an empty orchestrating.json still brings routing.json along", async () => {
      const root = tmp();
      put(root, NEW, "\n");
      put(root, OLD, JSON.stringify({ [A]: { at: 1 } }));
      expect((await loaded(root)).has(A)).toBe(true);
      expect(json(root)[A]).toEqual({ at: 1, on: true });
    });

    it("a path that cannot be read as a file is not taken for an empty one", async () => {
      const root = tmp();
      mkdirSync(path.join(root, NEW));
      const s = await loaded(root);
      await expect(s.set(A, true)).rejects.toMatchObject({ name: "AppError" });
      expect(readdirSync(path.join(root, NEW))).toEqual([]);
    });

    it("does not stop a later write once it is fixed by hand", async () => {
      const root = tmp();
      put(root, NEW, "{ half written");
      const s = await loaded(root);
      await expect(s.set(A, true)).rejects.toBeInstanceOf(Error);
      put(root, NEW, "{}");
      await s.set(A, true);
      expect(json(root)[A]).toMatchObject({ on: true });
    });
  });
});
