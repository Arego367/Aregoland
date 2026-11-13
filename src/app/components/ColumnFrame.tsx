/**
 * 4873 — the column frame (`0 App Module.md` 0.1.120): one module on a wide
 * window in up to three equal columns.
 *
 * The module only names its chain of levels — level 1 its main view, level 2
 * what is opened there, level 3 what level 2 opens. A level that is not open
 * is not in the list; there is never an empty column. The arithmetic and the
 * device memory live in `lib/column-frame.ts`.
 *
 * Each level brings its own page (AppHeader + body). The frame tells that
 * header two things through {@link ColumnSlotContext}: whether it carries the
 * profile picture (only the rightmost column with a header does) and whether
 * it offers „Spalte ausblenden". At one column the context stays empty and the
 * page is exactly the page of today.
 */
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { useTranslation } from "@/i18n/react";
import { cn } from "./ui/utils";
import { ColumnPageContext, ColumnSlotContext, ColumnWindowContext, type ColumnSlot } from "./column-slot";
import {
  COLUMN_KEY_STEP_PX,
  columnLayout,
  loadColumnMemory,
  pairShare,
  resizePair,
  saveColumnMemory,
  withEqualWidths,
  withHidden,
  type ColumnMemory,
} from "@/app/lib/column-frame";

export interface ColumnLevel {
  /** Stable per level of this module (memory key): e.g. "list", "page". */
  id: string;
  /** Shown on the strip when the column is hidden. */
  title: string;
  /** The level's whole page, header included. */
  node: ReactNode;
  /** A window's content standing as a column (contact details …): it has no AppHeader. */
  headerless?: boolean;
  /**
   * 4873n: a page that an EARLIER level opens over itself (Alltag's task page).
   * Its `node` is unused: the frame gives the column an empty slot and hands it
   * down as {@link ColumnPageContext}; the page portals into it instead of over
   * the screen. At one column the slot is not there and the page is today's.
   */
  portal?: boolean;
}

interface ColumnFrameProps {
  /** Memory key of the module ("settings", "kreis" …). */
  module: string;
  /** The open levels, main view first. */
  levels: readonly ColumnLevel[];
}

function initialWidth(): number {
  return typeof window === "undefined" ? 0 : window.innerWidth;
}

function isRtl(el: Element | null): boolean {
  return !!el && getComputedStyle(el).direction === "rtl";
}

export default function ColumnFrame({ module, levels }: ColumnFrameProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(initialWidth);
  const [mem, setMem] = useState<ColumnMemory>(() => loadColumnMemory(module));

  useEffect(() => { setMem(loadColumnMemory(module)); }, [module]);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => setWidth(el.getBoundingClientRect().width || initialWidth());
    measure();
    if (typeof ResizeObserver === "undefined") {
      window.addEventListener("resize", measure);
      return () => window.removeEventListener("resize", measure);
    }
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  const commit = useCallback((next: ColumnMemory) => {
    setMem(next);
    saveColumnMemory(module, next);
  }, [module]);

  // A window over a page (contact details, „Filter bearbeiten" — a level marked
  // `headerless`) is a column only when it gets one beside the page it came
  // from; at one column the page stays and the window is today's dialog.
  const last = levels[levels.length - 1];
  const windowAlone = !!(last?.headerless || last?.portal) && levels.length > 1 && columnLayout(width, levels.map((l) => l.id), mem).cells.length < 2;
  const pageLevel = !!last?.portal && !windowAlone ? last : null;
  const [pageSlot, setPageSlot] = useState<HTMLDivElement | null>(null);
  const framed = windowAlone ? levels.slice(0, -1) : levels;
  const layout = columnLayout(width, framed.map((l) => l.id), mem);
  const { cells } = layout;
  const many = cells.length > 1;
  const byId = new Map(framed.map((l) => [l.id, l]));
  // 4873ab: the window is rendered at ONE place in the tree — a portal into a
  // container element of its own (`windowHome`) — and only that element moves:
  // into the window's column, or beside the grid where the window opens as its
  // dialog. So switching between the two by resizing never mounts the window
  // anew, and an unsaved edit carries over (0.17).
  const isWindow = !!last?.headerless && levels.length > 1;
  const windowInColumn = isWindow && !windowAlone;
  const [windowHome] = useState<HTMLDivElement | null>(() => (typeof document === "undefined" ? null : document.createElement("div")));
  const windowSlotRef = useRef<HTMLDivElement | null>(null);
  const windowParkRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    if (!windowHome) return;
    windowHome.className = windowInColumn ? "flex-1 min-h-0 flex flex-col" : "contents";
    const target = windowInColumn ? windowSlotRef.current : windowParkRef.current;
    if (target && windowHome.parentNode !== target) target.appendChild(windowHome);
  });
  useEffect(() => () => { windowHome?.remove(); }, [windowHome]);
  // The profile picture stands in the rightmost shown column that has a header.
  let menuAt = -1;
  for (let i = cells.length - 1; i >= 0; i--) {
    if (!cells[i].hidden && !byId.get(cells[i].id)?.headerless) { menuAt = i; break; }
  }

  const colRefs = useRef(new Map<string, HTMLDivElement>());
  const drag = useRef<{ a: string; b: string; x: number; pxA: number; pxB: number; frA: number; frB: number; rtl: boolean; latest: ColumnMemory } | null>(null);

  const pairPx = (a: string, b: string): [number, number] => [
    colRefs.current.get(a)?.getBoundingClientRect().width ?? 0,
    colRefs.current.get(b)?.getBoundingClientRect().width ?? 0,
  ];

  const resized = (base: ColumnMemory, a: string, b: string, frA: number, frB: number, pxA: number, pxB: number, dx: number): ColumnMemory => {
    const [na, nb] = resizePair(frA, frB, pxA, pxB, dx);
    return { fr: { ...base.fr, [a]: na, [b]: nb }, hidden: base.hidden };
  };

  const onGripDown = (e: PointerEvent<HTMLDivElement>, a: string, b: string, frA: number, frB: number) => {
    if (e.button !== 0) return;
    const [pxA, pxB] = pairPx(a, b);
    drag.current = { a, b, x: e.clientX, pxA, pxB, frA, frB, rtl: isRtl(rootRef.current), latest: mem };
    e.currentTarget.setPointerCapture?.(e.pointerId);
    e.preventDefault();
  };
  const onGripMove = (e: PointerEvent<HTMLDivElement>) => {
    const d = drag.current;
    if (!d) return;
    const dx = (e.clientX - d.x) * (d.rtl ? -1 : 1);
    d.latest = resized(mem, d.a, d.b, d.frA, d.frB, d.pxA, d.pxB, dx);
    setMem(d.latest);
  };
  const onGripUp = () => {
    const d = drag.current;
    drag.current = null;
    if (d) commit(d.latest);
  };
  const onGripKey = (e: KeyboardEvent<HTMLDivElement>, a: string, b: string, frA: number, frB: number) => {
    if (e.key === "Enter") { e.preventDefault(); commit(withEqualWidths(mem)); return; }
    if (e.key !== "ArrowLeft" && e.key !== "ArrowRight") return;
    e.preventDefault();
    const visual = e.key === "ArrowLeft" ? -COLUMN_KEY_STEP_PX : COLUMN_KEY_STEP_PX;
    const [pxA, pxB] = pairPx(a, b);
    commit(resized(mem, a, b, frA, frB, pxA, pxB, isRtl(rootRef.current) ? -visual : visual));
  };

  return (
    <div
      ref={rootRef}
      className="grid h-full w-full min-h-0"
      style={{ gridTemplateColumns: many ? layout.template : "minmax(0, 1fr)" }}
      data-column-frame={module}
      data-columns={cells.length}
    >
      <ColumnPageContext.Provider value={pageLevel ? pageSlot : null}>
      {cells.map((cell, i) => {
        const level = byId.get(cell.id)!;
        const edge = i > 0 && "border-s border-line";
        if (cell.hidden) {
          return (
            <button
              key={cell.id}
              type="button"
              onClick={() => commit(withHidden(mem, cell.id, false))}
              aria-label={t("columnFrame.show")}
              title={level.title}
              data-column={cell.id}
              data-column-hidden=""
              className={cn(
                "h-full min-h-0 bg-surface flex items-start justify-center pt-4 text-sm font-medium text-fg-muted hover:text-fg",
                "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:-outline-offset-2",
                edge,
              )}
            >
              <span className="[writing-mode:vertical-rl] truncate max-h-full">{level.title}</span>
            </button>
          );
        }
        const left = i > 0 ? cells[i - 1] : null;
        const grip = left && !left.hidden ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("columnFrame.width")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pairShare(left.fr, cell.fr)}
            tabIndex={0}
            data-column-grip=""
            className="absolute inset-y-0 -start-1 w-2 z-30 cursor-col-resize touch-none hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
            onPointerDown={(e) => onGripDown(e, left.id, cell.id, left.fr, cell.fr)}
            onPointerMove={onGripMove}
            onPointerUp={onGripUp}
            onPointerCancel={onGripUp}
            onDoubleClick={() => commit(withEqualWidths(mem))}
            onKeyDown={(e) => onGripKey(e, left.id, cell.id, left.fr, cell.fr)}
          />
        ) : null;
        const slot: ColumnSlot | null = many
          ? {
              accountMenu: i === menuAt,
              onHide: i < cells.length - 1 && !level.headerless ? () => commit(withHidden(mem, cell.id, true)) : undefined,
            }
          : null;
        return (
          <div
            key={cell.id}
            ref={(el) => { if (el) colRefs.current.set(cell.id, el); else colRefs.current.delete(cell.id); }}
            className={cn("relative flex flex-col min-h-0 min-w-0", edge)}
            data-column={cell.id}
          >
            {grip}
            {isWindow && level === last ? (
              <div ref={windowSlotRef} className="flex-1 min-h-0 flex flex-col" />
            ) : level === pageLevel ? (
              <div ref={setPageSlot} className="flex-1 min-h-0 flex flex-col" data-column-page="" />
            ) : (
              <ColumnSlotContext.Provider value={slot}>
                <div className="flex-1 min-h-0 flex flex-col">{level.node}</div>
              </ColumnSlotContext.Provider>
            )}
          </div>
        );
      })}
      </ColumnPageContext.Provider>
      <div ref={windowParkRef} className="contents" />
      {isWindow && windowHome && createPortal(
        <ColumnWindowContext.Provider value={windowInColumn}>{last.node}</ColumnWindowContext.Provider>,
        windowHome,
      )}
    </div>
  );
}
