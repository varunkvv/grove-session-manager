// a session started from grove, as the page asked for it. pure: the startAgent handler resolves
// the project and its root, then runs the editor or the background path.
import { type Combo, isObject } from "@grove/core";
import type { StartAgentRequest } from "../../shared/ipc.ts";
import { startDefaults } from "../../shared/newSession.ts";
import { AppError } from "../errors.ts";
import type { BackgroundService } from "./background.ts";
import { backgroundArgs } from "./newSession.ts";

/** a prompt is typed text. past this it was pasted by mistake */
const PROMPT_MAX = 20_000;

/** the request as the page sent it */
export function parseStartAgent(raw: unknown): StartAgentRequest {
  if (!isObject(raw) || typeof raw.project !== "string" || !raw.project) {
    throw new AppError("invalid", "Nothing to start.");
  }
  if (raw.where !== "editor" && raw.where !== "background") {
    throw new AppError("invalid", "Start it in the editor or in the background.");
  }
  // the editor takes none: what a session there should do is typed there
  const prompt =
    raw.where === "background" && typeof raw.prompt === "string"
      ? raw.prompt.trim().slice(0, PROMPT_MAX)
      : "";
  // `claude --bg` has nothing to do without one
  if (raw.where === "background" && !prompt) {
    throw new AppError(
      "no-prompt",
      "Say what it should do. A background session starts from that.",
    );
  }
  const req: StartAgentRequest = { project: raw.project, where: raw.where, prompt };
  if (raw.where === "background" && raw.throughTerminal === true) req.throughTerminal = true;
  return req;
}

export function notTrusted(cwd: string): AppError {
  return new AppError(
    "not-trusted",
    `Claude Code has not been trusted in ${cwd} from a terminal yet. Continue in Terminal asks once - after that, sessions there go to the background from here directly.`,
  );
}

/** a claude command that failed, as something a person can read */
export function claudeFailure(
  what: string,
  out: { code: number | null; stderr: string; stdout: string },
) {
  const said = (out.stderr || out.stdout).trim().split("\n").slice(-3).join(" ");
  return new AppError("claude-failed", said ? `${what}: ${said}` : `${what} (exit ${out.code}).`);
}

/**
 * a background session in the project, from what was typed and nothing added: the project's
 * CLAUDE.md says the rest, and its model and effort go when it has them. the project root is the
 * cwd, so its CLAUDE.md and hooks load. `extraArgs` go before the prompt. throws when it is not
 * trusted yet or claude failed
 */
export async function startBackground(
  deps: { background: Pick<BackgroundService, "dispatch"> },
  combo: Combo,
  prompt: string,
  extraArgs?: string[],
): Promise<{ shortId?: string; sessionId?: string }> {
  const res = await deps.background.dispatch(
    backgroundArgs(startDefaults(combo), prompt, extraArgs),
    { cwd: combo.root },
  );
  if (!res.ok) {
    throw res.notTrusted ? notTrusted(combo.root) : claudeFailure("claude --bg failed", res.out);
  }
  return { shortId: res.id, sessionId: res.sessionId };
}
