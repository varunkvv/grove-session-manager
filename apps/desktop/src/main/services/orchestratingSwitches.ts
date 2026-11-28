import { readFile } from "node:fs/promises";
import path from "node:path";
import { isObject, readJsonGuarded, stringifyLike, writeFileAtomic } from "@grove/core";
import { AppError } from "../errors.ts";
import { log } from "../log.ts";

/**
 * what a chat session was last told about orchestrating: on, or explicitly off. a choice the person
 * made for that session, so it lives beside reviewed.json and combos.json, not in `.grove/`, and it
 * outlives the app: a session is the way it was left when it is next opened. no entry is off.
 *
 * ```json
 * { "<session id>": { "at": 1758600000000, "on": true } }
 * ```
 *
 * generous on read: an entry without `on` and a bare `true` are on. entries and fields that are
 * not understood, and the file's indentation, survive a write. a file that is not valid JSON, or
 * not an object, is never written over.
 *
 * it came from `routing.json` (a session was on when it had an entry, and off when it had none).
 * that file is read when this one is missing, and never written or deleted: an older grove still
 * reads it.
 */
export class OrchestratingSwitches {
  private readonly file: string;
  private readonly old: string;
  private on: ReadonlySet<string> = new Set();
  /** writes run one after another: each reads the file when its turn comes, so none undoes another */
  private writing: Promise<unknown> = Promise.resolve();

  constructor(appRoot: string) {
    this.file = path.join(appRoot, "orchestrating.json");
    this.old = path.join(appRoot, "routing.json");
  }

  async load(): Promise<void> {
    try {
      await this.change(() => false);
    } catch (e) {
      log.warn("orchestrating:", e instanceof Error ? e.message : e);
    }
  }

  has(id: string): boolean {
    return this.on.has(id);
  }

  async set(id: string, on: boolean): Promise<void> {
    if (!id) return;
    await this.change((raw, now) => {
      const entry = raw[id];
      raw[id] = { ...(isObject(entry) ? entry : {}), at: now, on };
      return true;
    });
  }

  /** /clear: the session goes on under a new id, on or off as it was. one write, so neither half is lost */
  async move(from: string, to: string): Promise<void> {
    if (!from || !to || from === to) return;
    await this.change((raw, now) => {
      const entry = raw[from];
      if (entry !== true && !isObject(entry)) return false;
      raw[to] = entry === true ? { at: now, on: true } : entry;
      delete raw[from];
      return true;
    });
  }

  /** `edit` changes the entries and says whether it did. what is on is read again from the result */
  private change(edit: (raw: Record<string, unknown>, now: number) => boolean): Promise<void> {
    const run = this.writing.then(async () => {
      const { raw, text, migrated } = await this.read();
      if (edit(raw, Date.now()) || migrated) {
        await writeFileAtomic(this.file, stringifyLike(raw, text));
      }
      this.on = onIn(raw);
    });
    this.writing = run.catch(() => {});
    return run;
  }

  /**
   * the entries as they stand. orchestrating.json missing: routing.json's, every key that was on
   * made `on: true`, and `migrated` so the whole of it is written at once - a write of one key
   * would otherwise leave the rest behind for good. routing.json that cannot be read is left
   * alone and nothing is written at all: a file with one key in it would end the fallback, so the
   * next start tries it again
   */
  private async read(): Promise<{
    raw: Record<string, unknown>;
    text?: string;
    migrated: boolean;
  }> {
    const read = await readJsonGuarded(this.file);
    if (read.status === "ok") {
      if (!isObject(read.value)) {
        throw new AppError(
          "unexpected-shape",
          "orchestrating.json is not an object of session ids, so it was left untouched.",
        );
      }
      return { raw: { ...read.value }, text: read.text, migrated: false };
    }
    // a file with nothing in it is an empty one, as if it were not there. a file that could not be
    // read at all is not: that stays untouched
    const blank =
      read.status === "invalid" &&
      (await readFile(this.file, "utf8").then(
        (t) => t.trim() === "",
        () => false,
      ));
    if (read.status === "invalid" && !blank) {
      throw new AppError(
        "invalid-json",
        `orchestrating.json is not valid JSON and was left untouched: ${read.message}`,
      );
    }
    const before = await readJsonGuarded(this.old);
    if (before.status === "ok" && isObject(before.value)) {
      const raw: Record<string, unknown> = {};
      const now = Date.now();
      for (const [id, v] of Object.entries(before.value)) {
        raw[id] = v === true ? { at: now, on: true } : isObject(v) ? { ...v, on: true } : v;
      }
      return { raw, migrated: Object.keys(raw).length > 0 };
    }
    if (before.status === "invalid") {
      throw new AppError(
        "invalid-json",
        `routing.json is not valid JSON and was left untouched, so no switch was written: ${before.message}`,
      );
    }
    if (before.status === "ok") {
      throw new AppError(
        "unexpected-shape",
        "routing.json is not an object of session ids, so it was left untouched and no switch was written.",
      );
    }
    return { raw: {}, migrated: false };
  }
}

/** the sessions that are on: a bare `true`, or an entry that does not say `on: false` */
function onIn(raw: Record<string, unknown>): Set<string> {
  const on = new Set<string>();
  for (const [id, v] of Object.entries(raw)) {
    if (v === true || (isObject(v) && v.on !== false)) on.add(id);
  }
  return on;
}
