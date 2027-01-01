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
  /**
   * 4873aj: what is open in this level (a task id, a filter id …). When it
   * changes under the same `id`, the level counts as a new page: its
   * „unsaved" mark starts again. The frame does not remount `node`: the page in
   * it needs the same React `key` itself, or what one entry showed or held as a
   * draft stands in the next (7245: one Nest's name in the other's page).
   */
  key?: string;
}

interface ColumnFrameProps {
  /** Memory key of the module ("settings", "kreis" …). */
  module: string;
  /** The open levels, main view first. */
  levels: readonly ColumnLevel[];
  /**
   * 4873aj: the frame marks a level „unsaved" here once someone typed or
   * changed something in its column (a native `input`/`change` inside it —
   * also in a page standing in its slot), and drops the mark when the level
   * closes or its `key` changes. The module reads it before it replaces a
   * level (`useReplaceConfirm`).
   */
  unsaved?: { current: Set<string> };
  /**
   * 4873aj: page levels opened while the module still asks whether to replace
   * the one before — their pages get a slot that is not in the document, so
   * they stand nowhere until the answer.
   */
  limbo?: readonly string[];
}

function initialWidth(): number {
  return typeof window === "undefined" ? 0 : window.innerWidth;
}

function isRtl(el: Element | null): boolean {
  return !!el && getComputedStyle(el).direction === "rtl";
}

export default function ColumnFrame({ module, levels, unsaved, limbo }: ColumnFrameProps) {
  const { t } = useTranslation();
  const rootRef = useRef<HTMLDivElement>(null);
  const [seenWidth, setWidth] = useState(initialWidth);
  // 6765: a module that opens or drops a level with the window's width renders
  // before the observer below answers. With the old width that one render put a
  // column out of the frame and mounted it anew — so a window that changed
  // since the last measure is measured here.
  const measuredWindow = useRef(initialWidth());
  const width = rootRef.current && initialWidth() !== measuredWindow.current
    ? rootRef.current.getBoundingClientRect().width || initialWidth()
    : seenWidth;
  const [mem, setMem] = useState<ColumnMemory>(() => loadColumnMemory(module));

  useEffect(() => { setMem(loadColumnMemory(module)); }, [module]);

  useLayoutEffect(() => {
    const el = rootRef.current;
    if (!el) return;
    const measure = () => {
      measuredWindow.current = initialWidth();
      setWidth(el.getBoundingClientRect().width || initialWidth());
    };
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
  // `headerless`) and a page an earlier level opens over itself (`portal`, 4873n)
  // are columns only when they get one beside what they came from; at one
  // column the trailing ones drop out of the frame and are today's dialog/page.
  const last = levels[levels.length - 1];
  const overlayish = (l: ColumnLevel) => !!(l.headerless || l.portal);
  let keep = levels.length;
  if (columnLayout(width, levels.map((l) => l.id), mem).cells.length < 2) {
    while (keep > 1 && overlayish(levels[keep - 1])) keep--;
  }
  const framed = levels.slice(0, keep);
  const windowAlone = !!last?.headerless && keep < levels.length;
  const layout = columnLayout(width, framed.map((l) => l.id), mem);
  const { cells } = layout;
  const many = cells.length > 1;
  const byId = new Map(framed.map((l) => [l.id, l]));
  // 4873ag: each shown `portal` level gets its own slot, handed down by id.
  const shownIds = new Set(cells.filter((c) => !c.hidden).map((c) => c.id));
  const [pageSlots, setPageSlots] = useState<Record<string, HTMLElement>>({});
  // One stable ref callback per id: a fresh one each render would be called
  // with null and the element again on every render, and loop through state.
  const slotRefs = useRef(new Map<string, (el: HTMLDivElement | null) => void>());
  const slotRef = (id: string) => {
    let fn = slotRefs.current.get(id);
    if (!fn) {
      fn = (el: HTMLDivElement | null) => setPageSlots((prev) => {
        if (el ? prev[id] === el : !(id in prev)) return prev;
        const next = { ...prev };
        if (el) next[id] = el; else delete next[id];
        return next;
      });
      slotRefs.current.set(id, fn);
    }
    return fn;
  };
  // The profile picture stands in the rightmost shown column that has a header.
  let menuAt = -1;
  for (let i = cells.length - 1; i >= 0; i--) {
    if (!cells[i].hidden && !byId.get(cells[i].id)?.headerless) { menuAt = i; break; }
  }
  // What the head in column `i` is told (rightmost head carries the menu, all
  // but the last may hide). Also handed to the pages standing in slots.
  const slotOf = (i: number, level: ColumnLevel): ColumnSlot | null => many
    ? {
        accountMenu: i === menuAt,
        onHide: i < cells.length - 1 && !level.headerless ? () => commit(withHidden(mem, level.id, true)) : undefined,
      }
    : null;
  const pagesValue = framed.some((l) => l.portal && shownIds.has(l.id))
    ? Object.fromEntries(Object.entries(pageSlots).filter(([id]) => shownIds.has(id)).map(([id, el]) => {
        const i = cells.findIndex((c) => c.id === id);
        return [id, { el, slot: slotOf(i, byId.get(id)!) }];
      }))
    : null;
  // 4873aj: limbo slots — detached elements, one per id, stable.
  const limboEls = useRef(new Map<string, HTMLElement>());
  const pagesWithLimbo = (() => {
    if (!limbo?.length || typeof document === "undefined") return pagesValue;
    const out: Record<string, { el: HTMLElement; slot: ColumnSlot | null }> = { ...(pagesValue ?? {}) };
    for (const id of limbo) {
      let el = limboEls.current.get(id);
      if (!el) { el = document.createElement("div"); limboEls.current.set(id, el); }
      out[id] = { el, slot: null };
    }
    return out;
  })();
  // 4873aj: the „unsaved" marks — set by a native input inside a column, dropped
  // when the level closes or what it shows (`key`) changes.
  const keysSeen = useRef(new Map<string, string | undefined>());
  useEffect(() => {
    if (!unsaved) return;
    const now = new Map(levels.map((l) => [l.id, l.key]));
    for (const id of [...unsaved.current]) {
      if (!now.has(id) || keysSeen.current.get(id) !== now.get(id)) unsaved.current.delete(id);
    }
    keysSeen.current = now;
  });
  const inputRefs = useRef(new Map<string, (el: HTMLDivElement | null) => void>());
  const inputRef = (id: string) => {
    let fn = inputRefs.current.get(id);
    if (!fn) {
      let attached: HTMLDivElement | null = null;
      const mark = () => { unsaved?.current.add(id); };
      fn = (el: HTMLDivElement | null) => {
        if (attached) { attached.removeEventListener("input", mark, true); attached.removeEventListener("change", mark, true); }
        attached = el;
        if (el) { el.addEventListener("input", mark, true); el.addEventListener("change", mark, true); }
      };
      inputRefs.current.set(id, fn);
    }
    return fn;
  };
  // A level that hosts a shown page (it opened it) must stay mounted even when
  // it dropped off on the left or was hidden — the page lives in its tree.
  const lastPortalAt = framed.reduce((at, l, i) => (l.portal && shownIds.has(l.id) ? i : at), -1);
  const isHost = (id: string) => {
    const i = framed.findIndex((l) => l.id === id);
    return i >= 0 && i < lastPortalAt && !overlayish(framed[i]);
  };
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
      <ColumnPageContext.Provider value={pagesWithLimbo}>
      {framed.map((level) => {
        const i = cells.findIndex((c) => c.id === level.id);
        const cell = i >= 0 ? cells[i] : null;
        // Neither shown nor hosting: not rendered (as before, a level that
        // dropped off on the left comes back with „Zurück").
        if (!cell && !isHost(level.id)) return null;
        const shown = !!cell && !cell.hidden;
        // The line between two columns lies OVER the column's start edge, it
        // takes no width: a column at its 400 px is 400 px of content (P147).
        const edge = !!cell && i > 0 && "before:absolute before:inset-y-0 before:start-0 before:w-px before:bg-line before:z-20 before:pointer-events-none";
        const left = cell && i > 0 ? cells[i - 1] : null;
        const grip = shown && left && !left.hidden ? (
          <div
            role="separator"
            aria-orientation="vertical"
            aria-label={t("columnFrame.width")}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-valuenow={pairShare(left.fr, cell!.fr)}
            tabIndex={0}
            data-column-grip=""
            className="absolute inset-y-0 -start-1 w-2 z-30 cursor-col-resize touch-none hover:bg-accent/40 focus-visible:bg-accent/40 focus-visible:outline-none"
            onPointerDown={(e) => onGripDown(e, left.id, cell!.id, left.fr, cell!.fr)}
            onPointerMove={onGripMove}
            onPointerUp={onGripUp}
            onPointerCancel={onGripUp}
            onDoubleClick={() => commit(withEqualWidths(mem))}
            onKeyDown={(e) => onGripKey(e, left.id, cell!.id, left.fr, cell!.fr)}
          />
        ) : null;
        const strip = cell?.hidden ? (
          <button
            type="button"
            onClick={() => commit(withHidden(mem, level.id, false))}
            aria-label={t("columnFrame.show")}
            title={level.title}
            data-column-hidden=""
            className={cn(
              "h-full min-h-0 bg-surface flex items-start justify-center pt-4 text-sm font-medium text-fg-muted hover:text-fg",
              "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent focus-visible:-outline-offset-2",
            )}
          >
            <span className="[writing-mode:vertical-rl] truncate max-h-full">{level.title}</span>
          </button>
        ) : null;
        const slot: ColumnSlot | null = shown ? slotOf(i, level) : null;
        // The content keeps one place under the cell's key whatever the cell
        // shows (column, strip, nothing) — so a host is never mounted anew.
        const content = cell?.hidden && !isHost(level.id) ? null : isWindow && level === last ? (
          <div ref={windowSlotRef} className="flex-1 min-h-0 flex flex-col" />
        ) : level.portal ? (
          <div ref={slotRef(level.id)} className="flex-1 min-h-0 flex flex-col" data-column-page={level.id} />
        ) : (
          <ColumnSlotContext.Provider value={slot}>
            <div className="flex-1 min-h-0 flex flex-col">{level.node}</div>
          </ColumnSlotContext.Provider>
        );
        return (
          <div
            key={level.id}
            ref={(el) => { if (el && shown) colRefs.current.set(level.id, el); else colRefs.current.delete(level.id); }}
            className={cn("relative flex flex-col min-h-0 min-w-0", edge, !cell && "hidden")}
            data-column={cell ? level.id : undefined}
            data-column-hidden={cell?.hidden ? "" : undefined}
            data-column-host={!cell ? level.id : undefined}
          >
            {grip}
            {strip}
            <div ref={inputRef(level.id)} className={cn("flex-1 min-h-0 flex flex-col", !shown && "hidden")}>{content}</div>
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
