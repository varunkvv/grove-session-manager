import {
  formatRelativeTime,
  highlightRanges,
  KIND_WORD,
  type LimitSeverity,
  modelFamily,
  type Recap,
  type Runtime,
} from "@grove/core/pure";
import {
  type ButtonHTMLAttributes,
  type CSSProperties,
  type HTMLAttributes,
  type MouseEvent,
  type ReactNode,
  type Ref,
  type SelectHTMLAttributes,
  useEffect,
  useId,
  useRef,
  useState,
} from "react";
import type { AgentsView, ChatMode, ChatWorker, ProjectId, WorkerOf } from "../../shared/ipc.ts";
import type { OutputGlyphKind, PrGlyphKind, PrLook } from "../logic/outputs.ts";
import type { Slice } from "../logic/usage.ts";
import { projectHues, runningFor, type SessionState } from "../logic/views.ts";
import { optionId } from "../state/actions.ts";
import { useStore } from "../state/store.ts";

export function cx(...parts: Array<string | false | null | undefined>): string {
  return parts.filter(Boolean).join(" ");
}

export type IconName =
  | "inbox"
  | "branch"
  | "folder"
  | "plus"
  | "search"
  | "chevron"
  | "x"
  | "warning"
  | "check"
  | "chart"
  | "file"
  | "arrow"
  | "stop"
  | "more"
  | "copy"
  | "pencil"
  | "undo"
  | "external";

const PATHS: Record<IconName, ReactNode> = {
  inbox: (
    <path d="M2.25 9.25 4.4 3.5h7.2l2.15 5.75v2.5a1 1 0 0 1-1 1h-9.5a1 1 0 0 1-1-1v-2.5ZM2.25 9.25h3.25a2.5 2.5 0 0 0 5 0h3.25" />
  ),
  branch: (
    <>
      <circle cx="4.5" cy="3.5" r="1.5" />
      <circle cx="4.5" cy="12.5" r="1.5" />
      <circle cx="11.5" cy="5.5" r="1.5" />
      <path d="M4.5 5v6M11.5 7c0 2.5-3 2.5-7 4" />
    </>
  ),
  folder: (
    <path d="M1.75 4.25c0-.55.45-1 1-1h3l1.5 1.5h6c.55 0 1 .45 1 1v6.5c0 .55-.45 1-1 1H2.75c-.55 0-1-.45-1-1v-8Z" />
  ),
  plus: <path d="M8 3v10M3 8h10" />,
  search: (
    <>
      <circle cx="7" cy="7" r="4.25" />
      <path d="m10.25 10.25 3 3" />
    </>
  ),
  chevron: <path d="m6 4 4 4-4 4" />,
  x: <path d="m4 4 8 8M12 4l-8 8" />,
  warning: <path d="M8 2.25 14.25 13H1.75L8 2.25ZM8 6.5v3M8 11.25v.01" />,
  check: <path d="m3.5 8.5 3 3 6-7" />,
  chart: <path d="M3.5 13V8.5M8 13V3M12.5 13V6" />,
  file: (
    <path d="M4 1.75h4.75L12 5v8.25a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10.5a1 1 0 0 1 1-1ZM8.75 1.75V5H12" />
  ),
  arrow: <path d="M8 13V3.5M3.75 7.5 8 3.25l4.25 4.25" />,
  stop: <rect x="4.25" y="4.25" width="7.5" height="7.5" rx="1.5" fill="currentColor" />,
  pencil: <path d="M10.75 2.75 13.25 5.25 5.5 13H3v-2.5l7.75-7.75ZM9.25 4.25l2.5 2.5" />,
  undo: <path d="M5.5 3.5 2.75 6.25 5.5 9M2.75 6.25h6.5a3.75 3.75 0 0 1 0 7.5H7" />,
  // out of grove, into another app
  external: (
    <path d="M9.25 2.75h4v4M13.25 2.75 7.5 8.5M11.25 9.5v2.75a1 1 0 0 1-1 1h-6.5a1 1 0 0 1-1-1v-6.5a1 1 0 0 1 1-1H6.5" />
  ),
  copy: (
    <>
      <rect x="5.25" y="5.25" width="8" height="8" rx="1.5" />
      <path d="M10.75 5.25V3.75a1 1 0 0 0-1-1h-6a1 1 0 0 0-1 1v6a1 1 0 0 0 1 1h1.5" />
    </>
  ),
  more: (
    <>
      <circle cx="3.5" cy="8" r="0.9" fill="currentColor" />
      <circle cx="8" cy="8" r="0.9" fill="currentColor" />
      <circle cx="12.5" cy="8" r="0.9" fill="currentColor" />
    </>
  ),
};

export function Icon({
  name,
  size = 14,
  className,
  faint,
}: {
  name: IconName;
  size?: number;
  className?: string;
  /** the icon grey: 3:1, never for words */
  faint?: boolean;
}) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx("shrink-0", faint && "text-faint", className)}
      aria-hidden="true"
    >
      {PATHS[name]}
    </svg>
  );
}

export function Spinner({ size = 12 }: { size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      className="spinner shrink-0 text-fg-3"
      aria-hidden="true"
    >
      <circle
        cx="8"
        cy="8"
        r="6"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="2"
      />
      <path
        d="M14 8a6 6 0 0 0-6-6"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinecap="round"
      />
    </svg>
  );
}

/** local reads are fast, so most of the time nothing flashes */
export function Loading() {
  const [late, setLate] = useState(false);
  useEffect(() => {
    const t = setTimeout(() => setLate(true), 300);
    return () => clearTimeout(t);
  }, []);
  if (!late) return null;
  return (
    <div className="flex justify-center pt-24" data-testid="loading">
      <Spinner />
    </div>
  );
}

type ButtonVariant = "primary" | "secondary" | "ghost" | "quiet" | "link";
type ButtonSize = "sm" | "md" | "lg";

const VARIANTS: Record<ButtonVariant, string> = {
  // the accent: the one action a screen is for
  primary: "bg-accent-solid text-on-solid font-medium enabled:hover:opacity-90",
  // row actions
  secondary:
    "border border-line-strong bg-canvas text-fg-2 enabled:hover:bg-raised enabled:hover:text-fg",
  // Cancel, Start in the background
  ghost: "text-fg-2 enabled:hover:bg-raised enabled:hover:text-fg",
  // Edit project, Add folder…
  quiet: "text-fg-3 enabled:hover:bg-raised enabled:hover:text-fg",
  link: "font-medium text-accent enabled:hover:underline focus-visible:underline",
};
/**
 * in a conversation (a card's buttons) the words grow with the text size, and the button's height
 * with them. anywhere else the height is what it always was: the variant never applies there, so
 * nothing moves (a changed height on the Latest button, over the conversation, moved a pixel)
 */
const SIZES: Record<ButtonSize, string> = {
  sm: "h-6 in-[.reading]:h-[calc(1.5rem*var(--text-scale))] gap-1.5 px-2 text-sm",
  md: "h-7 in-[.reading]:h-[calc(1.75rem*var(--text-scale))] gap-1.5 px-3 text-body",
  lg: "h-8 in-[.reading]:h-[calc(2rem*var(--text-scale))] gap-1.5 px-3 text-body",
};

export function Button({
  variant = "secondary",
  size = "md",
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: ButtonSize }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        // a disabled button keeps its pointer: its title says why, and a click stops on it
        "no-drag fade disabled:opacity-40",
        // a link sits in a line of prose: no height, no padding
        variant === "link"
          ? "inline p-0 align-baseline"
          : cx("inline-flex shrink-0 items-center justify-center rounded-md", SIZES[size]),
        VARIANTS[variant],
        className,
      )}
    />
  );
}

export function IconButton({
  label,
  raised,
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & {
  label: string;
  /** it sits on the raised ground, where a raised hover would vanish */
  raised?: boolean;
  ref?: Ref<HTMLButtonElement>;
}) {
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      {...rest}
      className={cx(
        "no-drag fade inline-flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-fg-4 hover:text-fg",
        raised ? "hover:bg-active" : "hover:bg-raised",
        className,
      )}
    >
      {children}
    </button>
  );
}

export function Kbd({ children }: { children: ReactNode }) {
  return (
    <kbd className="inline-flex h-[18px] min-w-[18px] items-center justify-center rounded-sm border border-line-strong bg-canvas px-1 font-sans text-meta leading-none text-fg-4">
      {children}
    </kbd>
  );
}

/** the way out of a panel, with the key that does the same */
export function EscButton({ onClick }: { onClick: () => void }) {
  return (
    <button
      type="button"
      aria-label="Close"
      onClick={onClick}
      data-testid="panel-close"
      className="no-drag fade flex h-7 shrink-0 items-center gap-1.5 rounded-md px-1.5 text-fg-3 hover:bg-raised hover:text-fg"
    >
      <Icon name="x" size={12} />
      <Kbd>esc</Kbd>
    </button>
  );
}

/**
 * a double-click on a row whose first click opens a panel. the panel takes half the screen and the
 * rows reflow, so the second click lands on whatever is under the pointer by then: the panel,
 * another row, a button, the list's scrollbar. the pair belongs to the row its first click was on:
 * that click remembers the row, and the second press opens that row's session wherever it lands.
 *
 * the second press, not `dblclick`: a press on a scrollbar is followed by no click and no
 * dblclick, and in a long list the scrollbar is what the middle of a row ends up under
 */
export function useRowDoubleClick<T>(run: (row: T) => void) {
  const first = useRef<T | null>(null);
  return {
    /** from the row's own click */
    clicked: (row: T) => {
      first.current = row;
    },
    /** for the element that holds the list and the panel */
    root: {
      onMouseDownCapture: (e: MouseEvent) => {
        if (e.detail === 2 && first.current) run(first.current);
      },
      onClickCapture: (e: MouseEvent) => {
        // 1 is a first click and 0 a key on a button: either starts over
        if (e.detail < 2) first.current = null;
        // the second click is nobody's
        else if (first.current) {
          e.stopPropagation();
          // a link in the panel would otherwise be followed
          e.preventDefault();
        }
      },
    },
  };
}

/** the width a panel was last dragged to, or null for its default. kept across windows */
export function useStoredWidth(key: string): [number | null, (px: number | null) => void] {
  const [px, setPx] = useState<number | null>(() => {
    try {
      const n = Number(localStorage.getItem(key));
      return n > 0 ? n : null;
    } catch {
      return null;
    }
  });
  return [
    px,
    (next) => {
      setPx(next);
      // localStorage can throw. a width that does not stick is no reason to fail
      try {
        if (next === null) localStorage.removeItem(key);
        else localStorage.setItem(key, String(Math.round(next)));
      } catch {}
    },
  ];
}

const clamp = (n: number, lo: number, hi: number) => Math.min(Math.max(n, lo), Math.max(lo, hi));

/**
 * a pane beside a conversation or a list, with its left edge to drag. `storageKey` keeps the width
 * it was dragged to, across windows, and `fallback` is the width until then. `atLeast` widens it
 * for something inside that needs the room, without forgetting the width the user chose
 */
export function SidePane({
  storageKey,
  fallback,
  atLeast,
  children,
}: {
  storageKey: string;
  fallback: string;
  atLeast?: number;
  children: ReactNode;
}) {
  const [width, setWidth] = useStoredWidth(storageKey);
  const base = width === null ? fallback : `${width}px`;
  return (
    <div
      className="relative flex min-h-0 shrink-0 max-w-[calc(100%-360px)]"
      style={{ width: atLeast ? `max(${base}, ${atLeast}px)` : base }}
    >
      <WidthHandle
        edge="left"
        min={240}
        reserve={360}
        label="Resize pane"
        testId="pane-resize"
        onWidth={setWidth}
      />
      {children}
    </div>
  );
}

/**
 * the edge of a panel that drags its width. the panel is the handle's parent, and the room it may
 * take is the width of the panel's parent less `reserve`, what the rest of the screen needs. the
 * width follows the pointer on the panel itself and is only handed back on release, so the
 * content does not re-lay out for every pixel. a double click, or Enter, goes back to the default
 */
export function WidthHandle({
  edge,
  min,
  reserve,
  label,
  testId,
  onWidth,
}: {
  /** which edge of the panel the handle sits on */
  edge: "left" | "right";
  min: number;
  reserve: number;
  label: string;
  testId?: string;
  /** px to keep, or null to go back to the default */
  onWidth: (px: number | null) => void;
}) {
  const drag = useRef<{ x: number; start: number; room: number; last: number } | null>(null);
  // the width a screen reader is told: read when the handle takes focus, as it is then
  const [now, setNow] = useState(0);
  // a handle on a right edge grows its panel dragged right, a handle on a left edge dragged left
  const sign = edge === "right" ? 1 : -1;
  const panelOf = (el: HTMLElement) => el.parentElement as HTMLElement;
  const room = (el: HTMLElement) => (panelOf(el).parentElement?.clientWidth ?? 0) - reserve;
  return (
    <div
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuenow={now}
      tabIndex={0}
      data-testid={testId}
      className={cx(
        "no-drag group absolute inset-y-0 z-20 w-2 cursor-col-resize",
        edge === "right" ? "-right-1" : "-left-1",
      )}
      onPointerDown={(e) => {
        if (e.button !== 0) return;
        const el = e.currentTarget;
        const panel = panelOf(el);
        el.setPointerCapture(e.pointerId);
        const start = panel.getBoundingClientRect().width;
        drag.current = { x: e.clientX, start, room: room(el), last: start };
        document.body.style.cursor = "col-resize";
        document.body.style.userSelect = "none";
        el.dataset.dragging = "";
      }}
      onPointerMove={(e) => {
        const d = drag.current;
        if (!d) return;
        d.last = clamp(d.start + sign * (e.clientX - d.x), min, d.room);
        panelOf(e.currentTarget).style.width = `${d.last}px`;
      }}
      onPointerUp={(e) => {
        const d = drag.current;
        if (!d) return;
        drag.current = null;
        delete e.currentTarget.dataset.dragging;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
        // a click that did not move keeps the default
        if (d.last !== d.start) onWidth(d.last);
      }}
      onPointerCancel={(e) => {
        drag.current = null;
        delete e.currentTarget.dataset.dragging;
        document.body.style.cursor = "";
        document.body.style.userSelect = "";
      }}
      onFocus={(e) => setNow(Math.round(panelOf(e.currentTarget).getBoundingClientRect().width))}
      onDoubleClick={() => onWidth(null)}
      onKeyDown={(e) => {
        const step = e.shiftKey ? 64 : 16;
        const dir = e.key === "ArrowRight" ? 1 : e.key === "ArrowLeft" ? -1 : 0;
        if (dir) {
          e.preventDefault();
          // the keys are not the list's while the handle has them
          e.stopPropagation();
          const el = e.currentTarget;
          const start = panelOf(el).getBoundingClientRect().width;
          onWidth(clamp(start + sign * dir * step, min, room(el)));
        }
        if (e.key === "Enter") onWidth(null);
      }}
    >
      <span className="pointer-events-none absolute inset-y-0 left-1/2 w-px -translate-x-1/2 bg-transparent transition-colors group-hover:bg-line-strong group-focus-visible:bg-accent-solid group-data-[dragging]:w-0.5 group-data-[dragging]:bg-accent-solid" />
    </div>
  );
}

/**
 * a list screen and the row that is open in it. the list keeps the left and scrolls by itself, the
 * panel takes the right half behind a line, or the width it was dragged to. the list is a
 * container: a row drops its where cells as it narrows, and beside the panel its state is the mark
 * alone. `root` is what `useRowDoubleClick` gives
 */
export function Split({
  panel,
  label,
  testId,
  root,
  from,
  children,
}: {
  /** what is open, or nothing */
  panel: ReactNode;
  label?: string;
  /** the list's scroller */
  testId?: string;
  root: ReturnType<typeof useRowDoubleClick>["root"];
  /** what the list was narrowed by. a new one starts it over from its top */
  from?: string;
  children: ReactNode;
}) {
  const peek = useStore((s) => s.peek);
  const scroller = useRef<HTMLDivElement>(null);
  // biome-ignore lint/correctness/useExhaustiveDependencies: `from` is when, not what
  useEffect(() => {
    scroller.current?.scrollTo({ top: 0 });
  }, [from]);
  const shown = !!panel;
  const [panelWidth, setPanelWidth] = useStoredWidth("grove.width.panel");
  // the list narrows when the panel opens and the rows above the open one grow: it stays on
  // screen. a landing names the row before its list has arrived, so this waits for the panel
  useEffect(() => {
    if (peek && shown)
      document.getElementById(optionId(peek))?.scrollIntoView({ block: "nearest" });
  }, [peek, shown]);
  return (
    <div className="flex h-full" {...root}>
      {/* the gutter stays, so the column does not move when the list grows long enough to scroll */}
      <div
        ref={scroller}
        className="@container h-full min-w-0 flex-1 overflow-y-auto [scrollbar-gutter:stable]"
        data-scroller
        data-testid={testId}
      >
        <div className="mx-auto max-w-[860px] px-4 pt-8 pb-16">{children}</div>
      </div>
      {panel && (
        <section
          aria-label={label}
          className="relative h-full shrink-0 border-l border-line max-w-[calc(100%-320px)]"
          style={{ width: panelWidth ?? "50%" }}
          data-testid="panel"
        >
          <WidthHandle
            edge="left"
            min={280}
            reserve={320}
            label="Resize panel"
            testId="panel-resize"
            onWidth={setPanelWidth}
          />
          {panel}
        </section>
      )}
    </div>
  );
}

/** the only places monospace is allowed: paths, branches, SHAs and commands */
export function Mono({
  children,
  className,
  title,
}: {
  children: ReactNode;
  className?: string;
  title?: string;
}) {
  return (
    <span title={title} className={cx("font-mono text-meta", className)}>
      {children}
    </span>
  );
}

export function Segmented<T extends string>({
  value,
  options,
  onChange,
  label,
  size = "md",
  disabled,
}: {
  value: T;
  options: Array<{
    value: T;
    label: string;
    disabled?: boolean;
    testId?: string;
    /** classes for the segment while it is the selected one, in place of the neutral ones */
    tint?: string;
  }>;
  onChange: (v: T) => void;
  label: string;
  size?: "sm" | "md";
  /** the whole group */
  disabled?: boolean;
}) {
  return (
    <div
      role="radiogroup"
      aria-label={label}
      aria-disabled={disabled || undefined}
      className={cx(
        "no-drag inline-flex shrink-0 rounded-md border border-line-strong bg-raised p-0.5 text-sm",
        disabled && "opacity-60",
      )}
    >
      {options.map((o) => {
        const checked = o.value === value;
        return (
          <button
            key={o.value}
            type="button"
            role="radio"
            aria-checked={checked}
            disabled={disabled || o.disabled}
            data-testid={o.testId}
            onClick={() => onChange(o.value)}
            className={cx(
              "fade rounded-sm",
              // a disabled group is dimmed whole, once
              !disabled && "disabled:opacity-40",
              size === "md" ? "h-[26px] px-3" : "h-[22px] px-2",
              checked && o.tint && !disabled
                ? cx("font-medium", o.tint)
                : cx(
                    checked
                      ? "bg-canvas font-medium outline outline-1 outline-line-strong"
                      : !disabled && "hover:text-fg",
                    checked && !disabled ? "text-fg" : "text-fg-3",
                  ),
            )}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/**
 * neutral on purpose: the accent is for state that needs attention, and a preference is not that.
 * ultracode is the one switch with a colour: it is what costs
 */
export function Switch({
  checked,
  onChange,
  label,
  testId,
  disabled,
  ultra,
}: {
  checked: boolean;
  onChange: (next: boolean) => void;
  label: string;
  testId?: string;
  /** it means nothing while another switch is off */
  disabled?: boolean;
  ultra?: boolean;
}) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      data-testid={testId}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx(
        "no-drag fade relative h-4 w-7 shrink-0 rounded-full disabled:opacity-40",
        checked ? (ultra ? "bg-ultra" : "bg-fg-2") : "bg-line-strong",
      )}
    >
      <span
        className={cx(
          "fade absolute top-0.5 h-3 w-3 rounded-full bg-canvas",
          checked ? "left-3.5" : "left-0.5",
        )}
      />
    </button>
  );
}

/**
 * how far a long job got: a thin track and its fill. neutral, like a switch: a download is not
 * something that needs the person
 */
export function ProgressBar({
  value,
  max,
  label,
  testId,
}: {
  value: number;
  max: number;
  label: string;
  testId?: string;
}) {
  const share = max > 0 ? Math.min(1, Math.max(0, value / max)) : 0;
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.round(share * 100)}
      data-testid={testId}
      className="h-1 w-full overflow-hidden rounded-full bg-line-strong"
    >
      <div
        className="h-full rounded-full bg-fg-3 transition-[width] duration-200 motion-reduce:transition-none"
        style={{ width: `${share * 100}%` }}
      />
    </div>
  );
}

/** the fill of a usage limit's bar, by how close it is: grey while fine, then the state hues */
const LIMIT_FILL: Record<LimitSeverity, string> = {
  // grove's accent while the account is fine: the same purple as the menu bar's bar
  normal: "bg-accent-solid",
  warning: "bg-hue-orange",
  critical: "bg-hue-red",
};

/**
 * how much of a usage limit is used: a track and its fill. neutral like a progress bar while the
 * account says it is fine, and a state's colour only close to the limit or at it
 */
export function LimitBar({
  percent,
  severity,
  label,
  className,
}: {
  /** 0 to 100 */
  percent: number;
  severity: LimitSeverity;
  label: string;
  className?: string;
}) {
  const share = Math.min(100, Math.max(0, percent));
  return (
    <div
      role="meter"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={Math.floor(share)}
      data-testid="limit-bar"
      data-severity={severity}
      className={cx("h-2 w-full overflow-hidden rounded-full bg-line-strong", className)}
    >
      <div
        className={cx(
          "h-full rounded-full transition-[width] duration-200 motion-reduce:transition-none",
          share > 0 && "min-w-[2px]",
          LIMIT_FILL[severity],
        )}
        style={{ width: `${share}%` }}
      />
    </div>
  );
}

/** native <dialog>: focus trap, Escape and the backdrop come from the platform */
export function Modal({
  open,
  onClose,
  title,
  width = 560,
  children,
  footer,
  testId,
}: {
  open: boolean;
  onClose: () => void;
  title: string;
  width?: number;
  children: ReactNode;
  footer?: ReactNode;
  testId?: string;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    if (open && !el.open) {
      el.showModal();
      // showModal hands the keyboard to the first focusable, the close button. a dialog says where
      // it starts instead
      el.querySelector<HTMLElement>("[data-autofocus]")?.focus();
    }
    if (!open && el.open) el.close();
  }, [open]);
  if (!open) return null;
  return (
    <dialog
      ref={ref}
      data-testid={testId}
      aria-label={title}
      style={{ width }}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      onMouseDown={(e) => {
        if (e.target === ref.current) onClose();
      }}
    >
      <div className="flex max-h-[calc(100vh-80px)] flex-col">
        <header className="flex items-center justify-between px-5 pt-4 pb-3">
          <h2 className="text-title font-semibold">{title}</h2>
          <IconButton label="Close" onClick={onClose}>
            <Icon name="x" />
          </IconButton>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 pb-4">{children}</div>
        {footer && (
          <footer className="flex items-center justify-end gap-2 border-t border-line px-5 py-3">
            {footer}
          </footer>
        )}
      </div>
    </dialog>
  );
}

export function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: ReactNode;
  children: ReactNode;
}) {
  return (
    // biome-ignore lint/a11y/noLabelWithoutControl: the control is passed in as children
    <label className="block">
      <span className="mb-1.5 block text-sm font-medium text-fg-2">{label}</span>
      {children}
      {hint && <span className="mt-1.5 block text-sm text-fg-4">{hint}</span>}
    </label>
  );
}

/** in a conversation (a card's field) its height grows with the text size, as a button's does */
export const inputClass =
  "no-drag h-8 in-[.reading]:h-[calc(2rem*var(--text-scale))] w-full rounded-md border border-line-strong bg-canvas px-2.5 text-body text-fg placeholder:text-fg-4";

/**
 * a select the way the other fields look. `appearance: none` takes the platform's arrow away, and
 * without one a select reads as a text field - so it gets the app's own chevron back.
 */
export function Select({
  className,
  wrapClassName,
  children,
  ...rest
}: SelectHTMLAttributes<HTMLSelectElement> & { wrapClassName?: string }) {
  return (
    <div className={cx("relative", wrapClassName)}>
      <select className={cx(inputClass, "pr-7", className)} {...rest}>
        {children}
      </select>
      <Icon
        name="chevron"
        size={10}
        className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rotate-90 text-fg-3"
      />
    </div>
  );
}

/** text with the search's words marked, the same way everywhere a query is shown */
export function Highlighted({ text, tokens }: { text: string; tokens: readonly string[] }) {
  const ranges = highlightRanges(text, tokens);
  if (ranges.length === 0) return <>{text}</>;
  const out: ReactNode[] = [];
  let at = 0;
  for (const [start, end] of ranges) {
    if (start > at) out.push(text.slice(at, start));
    out.push(<mark key={start}>{text.slice(start, end)}</mark>);
    at = end;
  }
  if (at < text.length) out.push(text.slice(at));
  return <>{out}</>;
}

// ---------- colour means something, and is given here and nowhere else: a screen passes a state,
// a project or a count, never a colour.

/**
 * a tooltip-dated relative time: `3m ago`, core's words. with `since`, how long something has been
 * going on: `for 12m`
 */
export function Time({ at, since, className }: { at: number; since?: number; className?: string }) {
  const now = useStore((s) => s.now);
  return (
    <span
      className={cx("shrink-0 text-sm tabular-nums text-fg-4", className)}
      title={new Date(since ?? at).toLocaleString()}
    >
      {since === undefined ? formatRelativeTime(at, now) : runningFor(since, now)}
    </span>
  );
}

type Glyph = Exclude<SessionState, "working" | "watching">;

const GLYPH: Record<Glyph, ReactNode> = {
  permission: <path d="M8 4.5v4.2M8 11.4v.01" />,
  turn: <path d="M6.2 6.3a1.9 1.9 0 1 1 2.9 1.6c-.7.45-1.1.85-1.1 1.6M8 11.7v.01" />,
  failed: <path d="m5.8 5.8 4.4 4.4M10.2 5.8l-4.4 4.4" />,
  stopped: <rect x="5.75" y="5.75" width="4.5" height="4.5" rx="0.75" fill="black" />,
};

/**
 * a disc with its glyph cut out of it. the mask keeps everything but the glyph, so the cut-out is
 * a real hole that shows whatever is behind it: white, the hover grey or the dark ground. white
 * and black are mask luminance, not colours
 */
function Disc({ glyph, size }: { glyph: Glyph; size: number }) {
  // ids must be unique per svg on the page, and some useId characters do not survive `url(#…)`
  const id = `g${useId().replace(/[^\w-]/g, "")}`;
  return (
    <svg width={size} height={size} viewBox="0 0 16 16" className="shrink-0" aria-hidden="true">
      <mask id={id}>
        <rect width="16" height="16" fill="white" />
        <g
          fill="none"
          stroke="black"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        >
          {GLYPH[glyph]}
        </g>
      </mask>
      <circle cx="8" cy="8" r="7" fill="currentColor" mask={`url(#${id})`} />
    </svg>
  );
}

/** one colour per state, everywhere it shows: the mark takes the hue, the word its 4.5:1 twin */
const STATES: Record<SessionState, { word: string; mark: string; tone: string }> = {
  permission: { word: KIND_WORD.permission, mark: "text-hue-orange", tone: "text-waiting" },
  turn: { word: KIND_WORD.turn, mark: "text-accent", tone: "text-accent" },
  failed: { word: KIND_WORD.failed, mark: "text-hue-red", tone: "text-danger" },
  stopped: { word: KIND_WORD.stopped, mark: "text-hue-red", tone: "text-danger" },
  working: { word: "Working", mark: "text-hue-green", tone: "text-working" },
  // working's green, so it reads as alive: its mark is what tells the two apart
  watching: { word: "Watching", mark: "text-hue-green", tone: "text-working" },
};

/** the state's word, for aria labels */
export const stateWord = (state: SessionState): string => STATES[state].word;

/**
 * something left running between turns: working's dot as a ring, and still. beside a watching
 * session's word, each task in its panel, and grove chat's count of agents still running
 */
export function TaskMark() {
  return (
    <svg
      width={8}
      height={8}
      viewBox="0 0 8 8"
      className="shrink-0 text-hue-green"
      aria-hidden="true"
    >
      <circle cx="4" cy="4" r="3.25" fill="none" stroke="currentColor" strokeWidth="1.5" />
    </svg>
  );
}

/**
 * how many agents a session has working, after its title: the green ring and `2 running` while any
 * run, else `3 done` quiet. a list says only the running ones, but a row that needs him says the
 * done too: agents all done under a session that waits is the one that is stuck
 */
export function AgentCount({
  agents,
  showDone,
  ring = true,
}: {
  agents?: AgentsView;
  showDone?: boolean;
  /** a watching row's state already has the ring: two side by side read as one thing said twice */
  ring?: boolean;
}) {
  if (!agents) return null;
  const { running, done } = agents;
  if (!running && !(showDone && done)) return null;
  return (
    <span
      data-testid="agent-count"
      data-running={running}
      data-done={done}
      title={`${running} running, ${done} done`}
      className={cx(
        "flex shrink-0 items-center gap-1.5 text-sm tabular-nums",
        running ? "text-fg-3" : "text-fg-4",
      )}
    >
      {running ? ring && <TaskMark /> : <Icon name="check" size={10} />}
      <span>
        {running || done}
        <span className={ring ? "hidden @xl:inline" : undefined}>
          {running ? " agents" : " agents done"}
        </span>
      </span>
    </span>
  );
}

/**
 * what a session that needs the person asks of them, under its description: one line, after a
 * small turn-arrow in the state's colour. the arrow is what keeps it from reading as a second
 * description
 */
export function NeedsLine({ state, text }: { state: SessionState; text: string }) {
  return (
    <p className="mt-0.5 flex min-w-0 items-center gap-1.5" title={text}>
      <svg
        width={10}
        height={10}
        viewBox="0 0 10 10"
        className={cx("shrink-0", STATES[state].mark)}
        aria-hidden="true"
      >
        <path
          d="M2 1.5v3.5a1.5 1.5 0 0 0 1.5 1.5H8.5M6.5 4.5l2 2-2 2"
          fill="none"
          stroke="currentColor"
          strokeWidth="1.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
      </svg>
      <span className="min-w-0 truncate text-fg-3" data-testid="inbox-summary">
        {text}
      </span>
    </p>
  );
}

/**
 * where the word gives way to its mark alone: a list beside the panel, the head of a narrow panel.
 * a menu (⌘K's Windows) is never narrow enough to drop it
 */
const WORD = { list: "hidden @xl:inline", panel: "hidden @md:inline", menu: "" };

/** what a session is at */
export function StateLabel({
  state,
  within,
  className,
  working,
}: {
  state: SessionState;
  within: keyof typeof WORD;
  className?: string;
  /** it needs him and works all the same, on a turn claude started itself */
  working?: boolean;
}) {
  const s = STATES[state];
  return (
    <span
      data-testid="state"
      data-state={state}
      title={working ? `${s.word} · Working` : s.word}
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap font-medium",
        s.tone,
        className,
      )}
    >
      {working && state !== "working" && (
        <span
          data-testid="state-working"
          className="live-pulse size-1.5 shrink-0 rounded-full bg-hue-green"
        />
      )}
      <span className={cx("flex size-3 items-center justify-center", s.mark)}>
        {state === "working" ? (
          // a running session breathes
          <span className="live-pulse size-2 rounded-full bg-hue-green" />
        ) : state === "watching" ? (
          <TaskMark />
        ) : (
          <Disc glyph={state} size={12} />
        )}
      </span>
      <span className={WORD[within]}>{s.word}</span>
    </span>
  );
}

/** written out whole: tailwind only emits the classes it can see */
const PROJECT_FILL = [
  "bg-project-1",
  "bg-project-2",
  "bg-project-3",
  "bg-project-4",
  "bg-project-5",
  "bg-project-6",
  "bg-project-7",
  "bg-project-8",
  "bg-project-9",
];

/** a project's own colour, beside its name wherever a row says which project it is */
export function ProjectMark({ id, title }: { id: ProjectId; title?: string }) {
  const hue = useStore((s) => projectHues(s.projects).get(id)) ?? 1;
  return (
    <span
      aria-hidden="true"
      data-testid="project-mark"
      data-hue={hue}
      title={title}
      className={cx("size-2 shrink-0 rounded-[2px]", PROJECT_FILL[hue - 1])}
    />
  );
}

/** written out whole, as the fills are: a project's soft ground and its line in the full hue */
const PROJECT_BAND = [
  "bg-project-1-soft border-project-1",
  "bg-project-2-soft border-project-2",
  "bg-project-3-soft border-project-3",
  "bg-project-4-soft border-project-4",
  "bg-project-5-soft border-project-5",
  "bg-project-6-soft border-project-6",
  "bg-project-7-soft border-project-7",
  "bg-project-8-soft border-project-8",
  "bg-project-9-soft border-project-9",
];

/**
 * a chat window's header ground and its bottom line: its project's band, so a cascade of windows
 * says which project each one is. which project only: never a state, never changed on blur. a
 * session in no project keeps the plain line
 */
export function useProjectBand(id: ProjectId | undefined): string {
  const hue = useStore((s) => (id ? projectHues(s.projects).get(id) : undefined));
  return (hue && PROJECT_BAND[hue - 1]) || "border-line";
}

/**
 * the fill of a slice of usage: a project's own colour, the same its mark has in the sidebar, and
 * two greys that are nobody's: every session in no project, and what a list folded into Other
 */
function useSliceFill(slice: Slice): string {
  const hue = useStore((s) =>
    typeof slice === "string" ? 0 : (projectHues(s.projects).get(slice.project) ?? 0),
  );
  if (slice === "other") return "bg-line-strong";
  // a project that has left the list since has no colour of its own any more
  return hue ? (PROJECT_FILL[hue - 1] ?? "bg-faint") : "bg-faint";
}

/** a slice's mark beside its name: what keys a list row and a tooltip row to the bars */
export function SliceMark({ slice }: { slice: Slice }) {
  return (
    <span aria-hidden="true" className={cx("size-2 shrink-0 rounded-[2px]", useSliceFill(slice))} />
  );
}

/** a slice's part of a bar. the caller gives it its size and place, never its colour */
export function SliceFill({
  slice,
  className,
  style,
}: {
  slice: Slice;
  className?: string;
  style?: CSSProperties;
}) {
  return (
    <div
      data-slice={typeof slice === "string" ? slice : slice.project}
      className={cx(useSliceFill(slice), className)}
      style={style}
    />
  );
}

/**
 * one number of a row of them, and the one the chart under them draws: picking it is a radio. the
 * picked one is tinted with the accent, like the row of the sidebar that is on screen
 */
export function StatTile({
  label,
  value,
  note,
  hint,
  selected,
  onSelect,
  footer,
  testId,
}: {
  label: string;
  value: string;
  /** under the value: how it compares with the range before. a space is kept when there is none */
  note?: string;
  /** what the number is, as its tooltip */
  hint: string;
  selected: boolean;
  onSelect: () => void;
  /** under the note: a limit's bar, in account mode */
  footer?: ReactNode;
  testId: string;
}) {
  return (
    <button
      type="button"
      role="radio"
      aria-checked={selected}
      title={hint}
      data-testid={testId}
      onClick={onSelect}
      className={cx(
        "no-drag fade flex min-w-0 flex-1 flex-col rounded-lg border px-4 pt-3 pb-3.5 text-left",
        selected ? "border-accent-line bg-accent-soft" : "border-line hover:bg-raised",
      )}
    >
      <span className={cx("truncate text-sm font-medium", selected ? "text-fg-2" : "text-fg-3")}>
        {label}
      </span>
      {/* proportional figures: a large number set in tabular ones looks loose */}
      <span className="mt-1.5 truncate text-figure font-semibold text-fg" data-testid="tile-value">
        {value}
      </span>
      <span
        className="mt-0.5 h-[18px] truncate text-sm tabular-nums text-fg-4"
        data-testid="tile-note"
      >
        {note}
      </span>
      {footer}
    </button>
  );
}

/** how many sessions need the person: filled, so it is found in a column of names */
function CountPill({ n, testId }: { n: number; testId?: string }) {
  if (n <= 0) return null;
  return (
    <span
      data-testid={testId}
      className="inline-flex h-[18px] min-w-[18px] shrink-0 items-center justify-center rounded-full bg-accent-solid px-1.5 text-meta font-semibold leading-none tabular-nums text-on-solid"
    >
      {n}
    </span>
  );
}

/** a row of the sidebar. the one on screen is tinted with the accent, not grey */
export function SideItem({
  selected,
  mark,
  label,
  count,
  onClick,
  onDoubleClick,
  testId,
  id,
  quiet,
}: {
  selected: boolean;
  /** an icon, or a project's mark */
  mark: ReactNode;
  label: string;
  /** how many of its sessions need the person. a screen that is not a list of sessions has none */
  count?: number;
  onClick: () => void;
  /** a project's: a new session in it. the first click of the two has already gone to it */
  onDoubleClick?: () => void;
  testId: string;
  id?: string;
  /** an archived project: its name is a grey lighter until it is the one on screen */
  quiet?: boolean;
}) {
  return (
    <button
      type="button"
      aria-current={selected ? "page" : undefined}
      title={onDoubleClick ? `${label} - double-click for a new session` : label}
      data-testid={testId}
      data-id={id}
      data-count={count}
      onClick={onClick}
      onDoubleClick={onDoubleClick}
      className={cx(
        "no-drag fade flex h-7 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-body",
        selected
          ? "bg-accent-soft font-medium text-fg"
          : cx(quiet ? "text-fg-4" : "text-fg-2", "hover:bg-active hover:text-fg"),
      )}
    >
      <span className="flex w-3.5 shrink-0 justify-center">{mark}</span>
      <span className="min-w-0 flex-1 truncate">{label}</span>
      {count !== undefined && <CountPill n={count} testId="count" />}
    </button>
  );
}

/**
 * a group of the sidebar that folds, as Older does in a list: closed until it is asked for, with
 * how many it holds. closed, it also says how many sessions in it need the person: putting a
 * project away never hides that
 */
export function SideGroup({
  label,
  n,
  count,
  open,
  onToggle,
  testId,
}: {
  label: string;
  /** how many rows it holds */
  n: number;
  /** how many sessions under it need the person. only shown while it is closed */
  count: number;
  open: boolean;
  onToggle: () => void;
  testId: string;
}) {
  return (
    <button
      type="button"
      aria-expanded={open}
      data-testid={testId}
      onClick={onToggle}
      className="no-drag fade flex h-7 w-full shrink-0 items-center gap-2 rounded-md px-2 text-left text-sm font-medium text-fg-3 hover:bg-active hover:text-fg"
    >
      <span className="flex w-3.5 shrink-0 justify-center">
        <Icon name="chevron" size={10} faint className={cx(open && "rotate-90")} />
      </span>
      <span className="min-w-0 flex-1 truncate">
        {label}
        <span className="ml-2 font-normal tabular-nums text-fg-4">{n}</span>
      </span>
      <CountPill n={open ? 0 : count} testId="count" />
    </button>
  );
}

const RECAP_ROWS: ReadonlyArray<[keyof Recap, string]> = [
  ["goal", "Goal"],
  ["done", "Done"],
  ["state", "Now"],
  ["needs", "Needs you"],
];

/**
 * what a session was for and where it stands: the one tinted surface of the panel, so it is what
 * the eye lands on. the lines are plain text on purpose. a model wrote them from an agent's
 * output, so they are never markdown and never a link
 */
export function RecapBlock({ lines, goal = true }: { lines: Recap; goal?: boolean }) {
  return (
    <dl
      data-testid="recap"
      // the recap is read: it grows with the text size, its label column with it
      className="reading selectable space-y-1.5 rounded-lg bg-accent-soft px-3 py-2.5 @md:px-4 @md:py-3"
    >
      {/* a session's description says what it is for, and is not written again every turn */}
      {RECAP_ROWS.filter(([key]) => goal || key !== "goal").map(([key, label]) => (
        // the label runs into its line in a narrow panel, where every row of text counts, and
        // has a column of its own once there is room
        <div
          key={key}
          className="@md:grid @md:grid-cols-[calc(72px*var(--text-scale,1))_1fr] @md:gap-x-3"
        >
          <dt
            className={cx(
              "mr-2 inline text-sm font-medium @md:mr-0 @md:block",
              // what is asked of the person is the accent's, like Your turn
              key === "needs" ? "text-accent" : "text-fg-3",
            )}
          >
            {label}
          </dt>
          <dd data-testid={`recap-${key}`} className="inline break-words text-fg @md:block">
            {lines[key]}
          </dd>
        </div>
      ))}
    </dl>
  );
}

const RUNTIME_WORD: Record<Exclude<Runtime, "vscode">, string> = {
  terminal: "Terminal",
  background: "Background",
  // claude -p runs and SDK apps: no window to land in
  elsewhere: "Headless",
  closed: "Closed",
  // grove chat runs it
  grove: "Grove",
};

export function RuntimeChip({ runtime }: { runtime: Runtime }) {
  const editor = useStore((s) => s.editor?.label ?? "Editor");
  return (
    <span
      data-testid="runtime-chip"
      data-runtime={runtime}
      className="inline-flex h-[18px] shrink-0 items-center whitespace-nowrap rounded-sm border border-line-strong bg-raised px-1.5 text-meta leading-none text-fg-3"
    >
      {runtime === "vscode" ? editor : RUNTIME_WORD[runtime]}
    </span>
  );
}

/**
 * the one popover shape: the switcher and the palette. no keys here: the global handler knows an
 * overlay is open from the store.
 *
 * both layers are `no-drag`. app-region is inherited, and the switcher's overlay is drawn inside the
 * top bar: left alone it is a window drag region, where macOS takes a click as the start of a drag
 */
export function Overlay({
  open,
  onClose,
  style,
  className,
  testId,
  children,
}: {
  open: boolean;
  onClose: () => void;
  /** fixed position of the panel. the caller measures its anchor */
  style: CSSProperties;
  className?: string;
  testId: string;
  children: ReactNode;
}) {
  if (!open) return null;
  return (
    <>
      <div
        className="no-drag fixed inset-0 z-40"
        onMouseDown={onClose}
        data-testid="overlay-backdrop"
      />
      <div
        className={cx(
          "no-drag fixed z-50 rounded-lg border border-line-strong bg-overlay overlay-shadow",
          className,
        )}
        style={style}
        data-testid={testId}
      >
        {children}
      </div>
    </>
  );
}

/** a row inside an Overlay. `data-active` is the keyboard's row */
export const menuItemClass =
  "fade flex h-8 w-full items-center gap-2 rounded-md px-2 text-left text-body text-fg-2 data-[active]:bg-raised data-[active]:text-fg";

// ---------- grove chat

/**
 * what an agent waits on the person for, in its chat: a question, a plan, a permission. your
 * turn's soft accent band, as the recap's needs line and the pinned group have it
 */
export function AskCard({
  label,
  testId,
  children,
}: {
  label: string;
  testId: string;
  children: ReactNode;
}) {
  return (
    <section data-testid={testId} className="mt-6 rounded-lg bg-accent-soft px-4 py-3">
      <h3 className="text-sm font-medium text-accent">{label}</h3>
      {children}
    </section>
  );
}

/** one option of a question. picked: the accent's selected look */
export function Choice({
  picked,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { picked: boolean }) {
  return (
    <button
      type="button"
      aria-pressed={picked}
      {...rest}
      className={cx(
        "fade w-full rounded-md border px-3 py-2 text-left",
        picked
          ? "border-accent-line bg-canvas text-fg"
          : "border-line-strong bg-canvas text-fg-2 hover:text-fg",
        className,
      )}
    />
  );
}

/** a multi-select option's box: ticked in the accent's selected look, as a picked Choice is */
export function CheckBox({ checked }: { checked: boolean }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        // in the middle of the first line, at any text size
        "mt-[calc((var(--text-body--line-height)_-_14px)/2)] flex size-3.5 shrink-0 items-center justify-center rounded-sm border",
        checked ? "border-accent-line bg-accent-soft text-accent" : "border-line-strong",
      )}
    >
      {checked && <Icon name="check" size={10} />}
    </span>
  );
}

export const MODE_WORD: Record<ChatMode, string> = {
  default: "Manual",
  acceptEdits: "Accept edits",
  plan: "Plan",
  bypassPermissions: "Bypass permissions",
  auto: "Auto",
  dontAsk: "Don't ask",
};

/** what each mode does, in a line: the mode menu's second line */
export const MODE_HINT: Record<ChatMode, string> = {
  default: "Asks before each edit and command",
  acceptEdits: "Edits files without asking, asks before commands",
  plan: "Reads and plans, changes nothing until you approve",
  auto: "Approves what passes a safety check, pauses on anything risky",
  bypassPermissions: "Runs every tool without asking",
  dontAsk: "Turns down anything that would need approval",
};

/**
 * a mode's mark. colour only where it says something: plan is the accent, a mode that runs every
 * tool without asking (or turns everything down) is the danger red, the rest have none - and no
 * mark, so the toolbar's word sits where the others do
 */
export function ModeDot({ mode }: { mode?: ChatMode }) {
  const tone =
    mode === "plan"
      ? "bg-accent"
      : mode === "bypassPermissions" || mode === "dontAsk"
        ? "bg-danger"
        : undefined;
  if (!tone) return null;
  return <span aria-hidden="true" className={cx("size-1.5 shrink-0 rounded-full", tone)} />;
}

const WORDS = { running: "Running", done: "Done", failed: "Failed", stopped: "Stopped" };

/**
 * a subagent's state, in the agent tree's words (context/agent-tree.md): Running with working's
 * breathing dot, Done and Stopped quiet, Failed in the danger colour. a finished one says how long
 * it took after the word
 */
export function AgentState({
  state,
  took,
}: {
  state: "running" | "done" | "failed" | "stopped";
  took?: string;
}) {
  return (
    <span
      data-testid="agent-state"
      data-state={state}
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 text-sm",
        state === "running" ? "text-working" : state === "failed" ? "text-danger" : "text-fg-4",
      )}
    >
      {state === "running" && <span className="live-pulse size-1.5 rounded-full bg-hue-green" />}
      {WORDS[state]}
      {took && <span className="tabular-nums text-fg-4">{took}</span>}
    </span>
  );
}

const WORKER_WORDS: Record<ChatWorker["state"], string> = {
  working: "Working",
  blocked: "Blocked",
  done: "Done",
  failed: "Failed",
  stopped: "Stopped",
  unknown: "Not listed yet",
};

/** a worker's state: colour only where it says something, as a session's does */
export function WorkerState({ state }: { state: ChatWorker["state"] }) {
  return (
    <span
      data-testid="worker-state"
      data-state={state}
      className={cx(
        "inline-flex shrink-0 items-center gap-1.5 text-sm",
        state === "working"
          ? "text-working"
          : state === "blocked"
            ? "text-waiting"
            : state === "failed"
              ? "text-danger"
              : "text-fg-4",
      )}
    >
      {state === "working" && <span className="live-pulse size-1.5 rounded-full bg-hue-green" />}
      {state === "blocked" && <span className="size-1.5 rounded-full bg-hue-orange" />}
      {WORKER_WORDS[state]}
    </span>
  );
}

/**
 * the chat that started a worker: its title, a way back to it when it can be opened, and plain
 * words when it cannot (its transcript is gone)
 */
export function StartedBy({ by, onOpen }: { by: WorkerOf; onOpen: () => void }) {
  return (
    <span className="flex min-w-0 items-center gap-1 text-sm text-fg-3" data-testid="started-by">
      <span className="shrink-0">Started by</span>
      {by.key || by.open ? (
        <button
          type="button"
          data-testid="started-by-open"
          title="Open that chat"
          onClick={onOpen}
          className="fade min-w-0 truncate rounded-sm text-fg-2 underline-offset-2 hover:text-fg hover:underline"
        >
          {by.title}
        </button>
      ) : (
        <span className="min-w-0 truncate">{by.title ?? "a chat that is gone"}</span>
      )}
    </span>
  );
}

/**
 * how full a conversation is, as a ring: the stroke goes round as it fills. it turns the danger
 * colour in its last tenth before claude compacts by itself, the one time it needs a look
 */
export function ContextRing({ used, limit }: { used: number; limit: number }) {
  const f = Math.max(0, Math.min(1, used / limit));
  const c = 2 * Math.PI * 5.5;
  return (
    <svg
      width={14}
      height={14}
      viewBox="0 0 14 14"
      aria-hidden="true"
      data-testid="context-ring"
      className={cx("shrink-0", f >= 0.9 ? "text-danger" : "text-fg-3")}
    >
      <circle
        cx="7"
        cy="7"
        r="5.5"
        fill="none"
        stroke="currentColor"
        strokeOpacity="0.25"
        strokeWidth="2"
      />
      <circle
        cx="7"
        cy="7"
        r="5.5"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeDasharray={`${c * f} ${c}`}
        transform="rotate(-90 7 7)"
      />
    </svg>
  );
}

/**
 * what an edit changes, line by line: added in green, taken out in red, the lines around them and
 * where each hunk starts quiet. lines come as `editDiff` makes them, their first character the mark
 */
export function Diff({ lines, className }: { lines: readonly string[]; className?: string }) {
  return (
    <pre
      className={cx(
        "selectable max-h-72 overflow-auto rounded-md bg-canvas py-1.5 font-mono text-meta",
        className,
      )}
      data-testid="diff"
    >
      {lines.map((l, i) => (
        <span
          // biome-ignore lint/suspicious/noArrayIndexKey: a diff's lines are in place
          key={i}
          className={cx(
            "block px-3 whitespace-pre-wrap break-words",
            l[0] === "+"
              ? "text-hue-green"
              : l[0] === "-"
                ? "text-hue-red"
                : l[0] === "@" || l[0] === "…"
                  ? "text-fg-4"
                  : "text-fg-3",
          )}
        >
          {l || " "}
        </span>
      ))}
    </pre>
  );
}

/** puts words on the clipboard, and says so with a check for a moment */
export function CopyButton({
  text,
  label = "Copy",
  className,
}: {
  /** what to copy, asked for at the click: a code block reads its own words then */
  text: () => string;
  label?: string;
  className?: string;
}) {
  const [done, setDone] = useState(false);
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 1500);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <IconButton
      label={done ? "Copied" : label}
      data-testid="copy"
      className={className}
      onClick={() =>
        void window.grove.chatCopy(text()).then((o) => {
          if (o.ok) setDone(true);
        })
      }
    >
      <Icon name={done ? "check" : "copy"} size={12} />
    </IconButton>
  );
}

/** an MCP server's state, as the … menu's list says it */
export const MCP_WORD: Record<string, string> = {
  connected: "Connected",
  pending: "Connecting",
  failed: "Failed",
  "needs-auth": "Needs sign-in",
  disabled: "Off",
};

/** an MCP server's mark: working's green when connected, danger when it failed, quiet otherwise */
export function McpDot({ status }: { status: string }) {
  return (
    <span
      aria-hidden="true"
      className={cx(
        "size-1.5 shrink-0 rounded-full",
        status === "connected"
          ? "bg-hue-green"
          : status === "failed"
            ? "bg-danger"
            : "bg-line-strong",
      )}
    />
  );
}

/** lines in and out, as git says them: +12 in green, -3 in red. nothing for a binary file */
export function DiffCount({ added, removed }: { added?: number; removed?: number }) {
  if (added === undefined && removed === undefined) return null;
  return (
    <span className="shrink-0 font-mono text-meta tabular-nums" data-testid="diff-count">
      <span className="text-hue-green">+{added ?? 0}</span>{" "}
      <span className="text-hue-red">-{removed ?? 0}</span>
    </span>
  );
}

/** ultracode is on: beside the model, in its own colour */
export function UltraChip() {
  return (
    <span
      data-testid="ultra-chip"
      className="inline-flex h-[18px] shrink-0 items-center rounded-full bg-ultra-soft px-1.5 text-meta font-medium text-ultra"
    >
      Ultracode
    </span>
  );
}

/** the orchestrating agents are on for this session: beside the model, dashed while they wait for claude to restart */
export function OrchestratingChip({ pending }: { pending?: boolean }) {
  return (
    <span
      data-testid="orchestrating-chip"
      title={pending ? "Starts when claude restarts" : "Orchestrating agents are on"}
      className={cx(
        "inline-flex h-[18px] shrink-0 items-center rounded-full bg-accent-soft px-1.5 text-meta font-medium text-accent",
        pending && "border border-dashed border-accent",
      )}
    >
      Orchestrating
    </span>
  );
}

/** an orchestrating agent's tier: green for haiku, the accent for sonnet, ultra for opus */
const TIER = {
  haiku: { dot: "bg-hue-green", ring: "border-hue-green", tint: "bg-hue-green/15 text-hue-green" },
  sonnet: { dot: "bg-accent", ring: "border-accent", tint: "bg-accent-soft text-accent" },
  opus: { dot: "bg-ultra", ring: "border-ultra", tint: "bg-ultra-soft text-ultra" },
} as const;

/** the classes of a selected segment, for a Segmented of tiers */
export const tierTint = (model: keyof typeof TIER): string => TIER[model].tint;

/** 8px: filled while the agent is on, a ring while it is off */
export function TierDot({ model, on }: { model: keyof typeof TIER; on: boolean }) {
  return (
    <span
      aria-hidden
      className={cx(
        "h-2 w-2 shrink-0 rounded-full",
        on ? TIER[model].dot : cx("border", TIER[model].ring),
      )}
    />
  );
}

/**
 * which agent it is and what it ran on: `architect · opus · xhigh`, with the model's colour. what
 * its own transcript says, so an agent grove did not route reads the same. nothing when none of it
 * is known yet (a workflow row, an agent that has not answered)
 */
export function AgentTag({
  type,
  model,
  effort,
  className,
}: {
  type?: string;
  model?: string;
  effort?: string;
  className?: string;
}) {
  const family = modelFamily(model);
  const parts = [type, model ? (family ?? model) : undefined, effort].filter(Boolean);
  if (parts.length === 0) return null;
  const tier = family && family !== "fable" ? family : undefined;
  return (
    <span
      className={cx("flex min-w-0 shrink-0 items-center gap-1.5 text-sm text-fg-4", className)}
      title={[type, model, effort && `effort ${effort}`].filter(Boolean).join(" · ")}
      data-testid="agent-tag"
    >
      {family && (
        <span
          aria-hidden
          className={cx("h-2 w-2 shrink-0 rounded-full", tier ? TIER[tier].dot : "bg-fg-4")}
        />
      )}
      <span className="truncate">{parts.join(" · ")}</span>
    </span>
  );
}

/** a shipped agent that was changed */
export function EditedDot() {
  return (
    <span
      role="img"
      aria-label="Edited"
      title="Edited"
      className="h-1.5 w-1.5 shrink-0 rounded-full bg-accent"
    />
  );
}

export const EFFORT_WORD: Record<string, string> = {
  low: "Low",
  medium: "Medium",
  high: "High",
  xhigh: "Extra high",
  max: "Max",
};

/** a quiet button in grove chat's composer toolbar: the mode, the model */
export function ToolbarButton({
  className,
  children,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { ref?: Ref<HTMLButtonElement> }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        "no-drag fade inline-flex h-7 min-w-0 shrink-0 items-center gap-1.5 rounded-md px-2 text-sm text-fg-3 hover:bg-raised hover:text-fg aria-expanded:bg-raised aria-expanded:text-fg",
        className,
      )}
    >
      {children}
    </button>
  );
}

export interface MenuItem {
  key: string;
  label: string;
  description?: string;
  checked?: boolean;
  /** before the label: a mode's dot */
  mark?: ReactNode;
  /** the key that does the same, on the right */
  keys?: string;
  /** a line above it: the start of another kind of row */
  divider?: boolean;
  /** done with, still there to pick: a merged PR */
  dim?: boolean;
  /** a row that shows more rows under it: its chevron points down while they show */
  expands?: { open: boolean };
}

/**
 * a menu that opens upward from a toolbar button: rows to pick from, with the keyboard's row
 * marked, and whatever else the menu holds under them. the chat window has no store of open
 * overlays, so the menu takes the keys itself: arrows, Enter, Esc
 */
export function Menu({
  anchor,
  items,
  onPick,
  onClose,
  testId,
  width = 300,
  children,
  footer,
  down,
}: {
  /** the button it opens from */
  anchor: DOMRect;
  items: MenuItem[];
  onPick: (key: string) => void;
  onClose: () => void;
  testId: string;
  width?: number;
  /** under the rows: a note while they load, effort, a switch */
  children?: ReactNode;
  /** the last line: the key that does the same */
  footer?: string;
  /** opens down from a button at the top of the window, its right edge on the button's */
  down?: boolean;
}) {
  const at = Math.max(
    0,
    items.findIndex((i) => i.checked),
  );
  const [active, setActive] = useState(at);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => box.current?.focus(), []);
  // the rows came in after it opened (claude was starting): the keyboard starts on the checked one
  useEffect(() => setActive(at), [at]);
  // a menu taller than the window scrolls: the keyboard's row stays in sight
  useEffect(() => {
    box.current
      ?.querySelectorAll<HTMLElement>('[data-testid="menu-item"]')
      [active]?.scrollIntoView?.({ block: "nearest" });
  }, [active]);
  /** a column for the marks when any row has one, so the labels line up with or without */
  const marks = items.some((i) => i.mark);
  return (
    <Overlay
      open
      onClose={onClose}
      testId={testId}
      style={
        down
          ? {
              left: Math.max(8, Math.min(anchor.right - width, window.innerWidth - width - 8)),
              top: anchor.bottom + 6,
              width,
              // a long one (the model menu with More models open) scrolls within the window
              maxHeight: window.innerHeight - anchor.bottom - 14,
              overflowY: "auto",
            }
          : {
              left: Math.max(8, Math.min(anchor.left, window.innerWidth - width - 8)),
              bottom: window.innerHeight - anchor.top + 6,
              width,
              maxHeight: anchor.top - 14,
              overflowY: "auto",
            }
      }
    >
      <div
        ref={box}
        role="menu"
        tabIndex={-1}
        data-list
        className="p-1"
        // Tab walks on into what the menu holds under its rows (effort, a switch); out of the menu
        // is closed
        onBlur={(e) => {
          if (!e.currentTarget.contains(e.relatedTarget as Node | null)) onClose();
        }}
        onKeyDown={(e) => {
          const n = items.length;
          // a row's keys are the menu's. on a control under the rows, its own keys are its own
          const own =
            e.target === e.currentTarget ||
            (e.target as HTMLElement).getAttribute("role") === "menuitemradio";
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (!own) {
            return;
          } else if (n && (e.key === "ArrowDown" || e.key === "ArrowUp")) {
            e.preventDefault();
            setActive((a) => (a + (e.key === "ArrowDown" ? 1 : n - 1)) % n);
          } else if (n && (e.key === "Enter" || e.key === " ")) {
            e.preventDefault();
            const it = items[active];
            if (it) onPick(it.key);
          }
        }}
      >
        {items.map((it, i) => [
          it.divider && <div key={`${it.key}-line`} className="mx-2 my-1 border-t border-line" />,
          <button
            key={it.key}
            type="button"
            role="menuitemradio"
            aria-checked={!!it.checked}
            aria-expanded={it.expands?.open}
            data-testid="menu-item"
            data-key={it.key}
            data-active={i === active || undefined}
            onMouseEnter={() => setActive(i)}
            onFocus={() => setActive(i)}
            onClick={() => onPick(it.key)}
            className="fade flex w-full items-start gap-2 rounded-md px-2 py-1.5 text-left data-[active]:bg-raised"
          >
            {marks && <span className="flex h-5 min-w-1.5 shrink-0 items-center">{it.mark}</span>}
            <span className="min-w-0 flex-1">
              <span className={cx("block truncate text-body", it.dim ? "text-fg-4" : "text-fg")}>
                {it.label}
              </span>
              {it.description && <span className="block text-sm text-fg-4">{it.description}</span>}
            </span>
            {it.keys && (
              <span className="flex h-5 items-center">
                <Kbd>{it.keys}</Kbd>
              </span>
            )}
            <span className="flex h-5 w-3.5 items-center">
              {it.checked && <Icon name="check" size={12} className="text-fg-2" />}
              {it.expands && (
                <Icon
                  name="chevron"
                  size={9}
                  className={cx(it.expands.open && "rotate-90")}
                  faint
                />
              )}
            </span>
          </button>,
        ])}
        {children}
        {footer && (
          <p className="mt-1 border-t border-line px-2 pt-1.5 pb-0.5 text-meta text-fg-4">
            {footer}
          </p>
        )}
      </div>
    </Overlay>
  );
}

const PR_PATH: Record<PrGlyphKind, string> = {
  open: "M4.5 5.1v5.8M11.5 10.9V6.5a2 2 0 0 0-2-2H7.4M8.9 3 7.4 4.5 8.9 6",
  draft: "M4.5 5.1v5.8M11.5 3.2v.01M11.5 7.2v.01",
  merged: "M4.5 5.1v5.8M4.5 5.1c0 2.6 2.2 3.9 5.4 3.9",
  closed: "M4.5 5.1v5.8M11.5 10.9V8M10 2.5l3 3M13 2.5l-3 3",
};

/** the git glyph, coloured by how it is going. merged moves its third node up beside the line */
const PR_TONE = { green: "text-hue-green", red: "text-hue-red", faint: "text-faint" } as const;

/** words in a PR's colours: green for good news (approved, lines added), red for bad */
export function PrWords({
  tone,
  children,
  className,
  ...rest
}: {
  tone: "green" | "red";
  children: ReactNode;
  className?: string;
} & HTMLAttributes<HTMLSpanElement>) {
  return (
    <span className={cx(PR_TONE[tone], className)} {...rest}>
      {children}
    </span>
  );
}

const DOT_TONE = { green: "bg-hue-green", red: "bg-hue-red", faint: "bg-faint" } as const;

/** a check's dot: red failed, faint still going, green passed */
export function CheckDot({ tone }: { tone: "green" | "red" | "faint" }) {
  return <span className={cx("size-2 shrink-0 rounded-full", DOT_TONE[tone])} />;
}

export function PrGlyph({ look, size = 12 }: { look: PrLook; size?: number }) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={cx("shrink-0", PR_TONE[look.tone])}
      aria-hidden
      data-glyph={look.glyph}
    >
      <circle cx="4.5" cy="3.5" r="1.6" />
      <circle cx="4.5" cy="12.5" r="1.6" />
      <circle cx="11.5" cy={look.glyph === "merged" ? 9 : 12.5} r="1.6" />
      <path d={PR_PATH[look.glyph]} />
    </svg>
  );
}

const OUTPUT_PATH: Record<Exclude<OutputGlyphKind, "pr">, ReactNode> = {
  issue: (
    <>
      <rect x="2.5" y="3" width="11" height="10" rx="1.5" />
      <path d="M5.25 6.5h5.5M5.25 9.5h3" />
    </>
  ),
  doc: (
    <path d="M4 1.75h4.75L12 5v8.25a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1v-10.5a1 1 0 0 1 1-1ZM8.75 1.75V5H12M5.5 8.5h5M5.5 11h3.5" />
  ),
  sheet: (
    <>
      <rect x="2.5" y="2.5" width="11" height="11" rx="1.5" />
      <path d="M2.5 6.5h11M2.5 10h11M7 6.5v7" />
    </>
  ),
  slides: (
    <>
      <rect x="2" y="3" width="12" height="8" rx="1.5" />
      <path d="M8 11v3M5.5 14h5" />
    </>
  ),
  design: (
    <>
      <circle cx="5" cy="5" r="2" />
      <rect x="8.5" y="8.5" width="5" height="5" rx="1" />
      <path d="M5 7v2.5a2 2 0 0 0 2 2h1.5" />
    </>
  ),
  message: (
    <path d="M2.5 4A1.5 1.5 0 0 1 4 2.5h8A1.5 1.5 0 0 1 13.5 4v5a1.5 1.5 0 0 1-1.5 1.5H7l-3 2.75V10.5A1.5 1.5 0 0 1 2.5 9V4Z" />
  ),
  artifact: (
    <path d="M8 2.25v3.5M8 10.25v3.5M2.25 8h3.5M10.25 8h3.5M4.4 4.4l2 2M9.6 9.6l2 2M11.6 4.4l-2 2M6.4 9.6l-2 2" />
  ),
  deploy: (
    <path d="M8 10.5V2.75M4.75 5.75 8 2.5l3.25 3.25M3 10.5v1.75a1 1 0 0 0 1 1h8a1 1 0 0 0 1-1V10.5" />
  ),
  calendar: (
    <>
      <rect x="2.5" y="3.5" width="11" height="10" rx="1.5" />
      <path d="M2.5 6.75h11M5.5 2v3M10.5 2v3" />
    </>
  ),
  link: (
    <path d="M6.75 9.25a2.5 2.5 0 0 0 3.5 0l2.5-2.5a2.5 2.5 0 0 0-3.5-3.5l-.75.75M9.25 6.75a2.5 2.5 0 0 0-3.5 0l-2.5 2.5a2.5 2.5 0 0 0 3.5 3.5l.75-.75" />
  ),
};

const PR_PLAIN: PrLook = { glyph: "open", tone: "faint", done: false };

/**
 * what an output is, as one small stroked icon per family of kinds. only a PR has a state colour,
 * every other kind takes the colour of the words beside it
 */
export function OutputGlyph({
  kind,
  look,
  size = 12,
}: {
  kind: OutputGlyphKind;
  look?: PrLook;
  size?: number;
}) {
  if (kind === "pr") return <PrGlyph look={look ?? PR_PLAIN} size={size} />;
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 16 16"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className="shrink-0"
      aria-hidden
      data-glyph={kind}
    >
      {OUTPUT_PATH[kind]}
    </svg>
  );
}

/**
 * grove chat's composer: what is attached, the message, and the toolbar under it, in one box. the
 * box takes the field's focus look, so the field inside it has none of its own
 */
export function ComposerFrame({ children }: { children: ReactNode }) {
  return (
    <div className="no-drag rounded-lg border border-line-strong bg-canvas focus-within:border-accent-line focus-within:outline-2 focus-within:outline-accent-soft">
      {children}
    </div>
  );
}

/** what the person sent: a block on the raised ground. queued: its outline only, until claude takes it */
export function PromptBlock({
  queued,
  className,
  children,
}: {
  queued?: boolean;
  className?: string;
  children: ReactNode;
}) {
  return (
    <div
      className={cx(
        "relative rounded-lg px-3 py-2",
        queued ? "border border-line-strong" : "bg-raised",
        className,
      )}
    >
      {children}
    </div>
  );
}

/** files dragged over a chat window: the whole window takes them */
export function DropOverlay() {
  return (
    <div
      className="pointer-events-none absolute inset-2 z-30 flex items-center justify-center rounded-lg border-2 border-dashed border-accent-line bg-accent-soft"
      data-testid="drop-overlay"
    >
      <span className="rounded-md bg-overlay px-3 py-1.5 text-body font-medium text-fg overlay-shadow">
        Drop to attach
      </span>
    </div>
  );
}

/**
 * the composer's send: the accent once there is something to send. while a turn runs and nothing
 * is typed it is the stop, neutral: stopping is not the screen's main action
 */
export function SendButton({
  ready,
  stop,
  className,
  ...rest
}: ButtonHTMLAttributes<HTMLButtonElement> & { ready: boolean; stop?: boolean }) {
  return (
    <button
      type="button"
      {...rest}
      className={cx(
        "no-drag fade inline-flex size-7 shrink-0 items-center justify-center rounded-md",
        stop
          ? "border border-line-strong bg-raised text-fg-2 hover:text-fg"
          : ready
            ? "bg-accent-solid text-on-solid hover:opacity-90"
            : "bg-raised text-fg-4",
        className,
      )}
    >
      <Icon name={stop ? "stop" : "arrow"} size={14} />
    </button>
  );
}
