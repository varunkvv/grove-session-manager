import { describe, expect, it } from "vitest";
import { keysLabel, ORCHESTRATING_KEYS, pressed } from "../../src/renderer/logic/chatKeys.ts";
import { acceleratorOf, keyLabel } from "../../src/renderer/logic/keys.ts";

const press = (
  code: string,
  mods: Partial<Record<"metaKey" | "ctrlKey" | "altKey" | "shiftKey", boolean>>,
) => ({
  code,
  metaKey: false,
  ctrlKey: false,
  altKey: false,
  shiftKey: false,
  ...mods,
});

describe("the summon key", () => {
  it("is written down the way electron and the mac each name it", () => {
    expect(acceleratorOf(press("KeyG", { ctrlKey: true, altKey: true, metaKey: true }))).toBe(
      "Control+Alt+Command+G",
    );
    expect(keyLabel("Control+Alt+Command+G")).toBe("⌃⌥⌘G");
    expect(acceleratorOf(press("Space", { altKey: true, shiftKey: true }))).toBe("Alt+Shift+Space");
    expect(acceleratorOf(press("F5", { metaKey: true }))).toBe("Command+F5");
  });

  it("takes no key without ctrl, opt or cmd, and no modifier on its own", () => {
    expect(acceleratorOf(press("KeyG", {}))).toBeNull();
    expect(acceleratorOf(press("KeyG", { shiftKey: true }))).toBeNull();
    expect(acceleratorOf(press("MetaLeft", { metaKey: true }))).toBeNull();
  });
});

describe("the orchestrating key", () => {
  const keys = ORCHESTRATING_KEYS;
  const event = (
    o: Partial<Record<"key" | "metaKey" | "shiftKey" | "altKey" | "ctrlKey", unknown>>,
  ) =>
    ({
      key: "o",
      metaKey: false,
      shiftKey: false,
      altKey: false,
      ctrlKey: false,
      ...o,
    }) as Parameters<typeof pressed>[0];

  it("is said the way macOS menus say it, and is only cmd-shift-O", () => {
    expect(keysLabel(keys)).toBe("⇧⌘O");
    expect(pressed(event({ metaKey: true, shiftKey: true }), keys)).toBe(true);
    expect(pressed(event({ key: "O", metaKey: true, shiftKey: true }), keys)).toBe(true);
    // cmd-O is the app menu's, and cmd-opt-O is the output style
    expect(pressed(event({ metaKey: true }), keys)).toBe(false);
    expect(pressed(event({ metaKey: true, altKey: true }), keys)).toBe(false);
    expect(pressed(event({ metaKey: true, shiftKey: true, altKey: true }), keys)).toBe(false);
  });
});
