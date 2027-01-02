import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from "react";
import { Plus } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import ColorPicker, { type ColorPickerOption } from "./ColorPicker";
import Badge from "./Badge";
import Button from "./Button";
import TextField from "./TextField";
import { createPortal } from "react-dom";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "./AppHeader";
import { PageBar } from "./PageBar";
import { PALETTE_SOLID_CLASS, isPaletteTone } from "@/app/lib/palette-color";
import {
  COLOR_ROW_CHANGED_EVENT,
  readyColors,
  colorSentence,
  eventColorPaint,
  hexOf,
  inkFor,
  loadColorRow,
  needsOutline,
  normalizeHex,
  readyName,
  saveColorRow,
  shortColorName,
  toEventColor,
  type EventColor,
  type ReadyColor,
} from "@/app/lib/event-colors";

const noop = () => {};

// The colour choice of the whole app (`0 App Module.md` 0.1.42, „Free colour for
// appointments“, sheet `Termin-Fassung6-4115.html`; everywhere since 4319,
// sheet `Farbwahl-Ueberall-4319.html`): the person's own row with visible names
// and a „+“ in ONE wrapping row, and the sheet „Farbe wählen“. The row is ONE
// for the whole app — a colour added here stands at every other place.

function swatchOption(value: EventColor, label: string): ColorPickerOption<string> {
  if (isPaletteTone(value)) return { value, label, solidClass: PALETTE_SOLID_CLASS[value] };
  return { value, label, color: value, ink: inkFor(value), outline: needsOutline(value) };
}

/** A small colour dot for a chip or a line — never the only carrier of meaning. */
function ColorDot({ value, className = "h-4 w-4" }: { value: EventColor; className?: string }) {
  const tone = isPaletteTone(value);
  return (
    <span
      aria-hidden="true"
      className={`${className} rounded-full shrink-0 ${tone ? PALETTE_SOLID_CLASS[value] : ""}`}
      style={tone ? undefined : { backgroundColor: value, boxShadow: needsOutline(value) ? "inset 0 0 0 1px rgba(128,128,128,.6)" : undefined }}
    />
  );
}

export default function EventColorField({
  value,
  onChange,
  previewTitle,
  ariaLabel,
}: {
  value: string;
  onChange: (value: EventColor) => void;
  /** The preview line in the sheet: the name of what is being coloured (the
   *  kind's word while the name is empty, 4319). */
  previewTitle: string;
  ariaLabel: string;
}) {
  const { t } = useTranslation();
  const [row, setRow] = useState<EventColor[]>(() => loadColorRow());
  const [sheetOpen, setSheetOpen] = useState(false);
  useEffect(() => {
    const reload = () => setRow(loadColorRow());
    window.addEventListener(COLOR_ROW_CHANGED_EVENT, reload);
    return () => window.removeEventListener(COLOR_ROW_CHANGED_EVENT, reload);
  }, []);

  // "" = nothing chosen (a task's „Keine Farbe“, 2847): then NO swatch is
  // selected, and the sheet opens on the first colour of the row.
  const current = value === "" ? null : toEventColor(value);
  // An entry whose colour was removed from the row keeps it — and shows it,
  // or nothing in the row would be selected.
  const shown = current === null || row.includes(current) ? row : [...row, current];

  const changeRow = (next: EventColor[]) => {
    setRow(next);
    saveColorRow(next);
  };

  return (
    <>
      <div className="flex flex-wrap items-center gap-1">
        <ColorPicker<string>
          className="contents"
          value={current ?? ""}
          onChange={(v) => onChange(toEventColor(v))}
          ariaLabel={ariaLabel}
          showLabels
          options={shown.map((v) => swatchOption(v, shortColorName(v, t)))}
        />
        <button
          type="button"
          onClick={() => setSheetOpen(true)}
          aria-label={t("common.colors.more")}
          className="inline-flex flex-col items-center justify-center gap-1 min-w-[44px] min-h-[44px] rounded-2xl px-2 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent"
        >
          <span aria-hidden="true" className="flex h-8 w-8 items-center justify-center rounded-full border border-dashed border-line-strong text-fg-muted">
            <Plus size={16} />
          </span>
        </button>
      </div>
      {sheetOpen && (
        <EventColorSheet
          row={row}
          current={current ?? row[0]}
          previewTitle={previewTitle}
          onRemove={(v) => changeRow(row.filter((x) => x !== v))}
          onClose={() => setSheetOpen(false)}
          onTake={(v) => {
            if (!row.includes(v)) changeRow([...row, v]);
            onChange(v);
            setSheetOpen(false);
          }}
        />
      )}
    </>
  );
}

// ── Colour maths for the field and the bar (HSV, like every colour field) ──

function hexToHsv(hex: string): [number, number, number] {
  const n = parseInt(hex.slice(1), 16);
  const r = ((n >> 16) & 255) / 255, g = ((n >> 8) & 255) / 255, b = (n & 255) / 255;
  const mx = Math.max(r, g, b), mn = Math.min(r, g, b), d = mx - mn;
  let h = 0;
  if (d) {
    if (mx === r) h = ((g - b) / d) % 6;
    else if (mx === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }
  return [Math.round(h), mx ? d / mx : 0, mx];
}

function hsvToHex(h: number, s: number, v: number): `#${string}` {
  const f = (n: number) => {
    const k = (n + h / 60) % 6;
    return v - v * s * Math.max(0, Math.min(k, 4 - k, 1));
  };
  return `#${[f(5), f(3), f(1)].map((x) => Math.round(x * 255).toString(16).padStart(2, "0")).join("").toUpperCase()}`;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

const SHADES: { shade: ReadyColor["shade"]; key: string }[] = [
  { shade: "light", key: "common.colors.groupLight" },
  { shade: "strong", key: "common.colors.groupStrong" },
  { shade: "dark", key: "common.colors.groupDark" },
  { shade: "gray", key: "common.colors.groupGray" },
];

function EventColorSheet({
  row,
  current,
  previewTitle,
  onRemove,
  onTake,
  onClose,
}: {
  row: EventColor[];
  current: EventColor;
  previewTitle: string;
  onRemove: (value: EventColor) => void;
  onTake: (value: EventColor) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  // `picked` is what „Übernehmen“ sets: a tone name stays a tone name, so the
  // eight palette tones keep moving with light/dark.
  const [picked, setPicked] = useState<EventColor>(current);
  const [hsv, setHsv] = useState<[number, number, number]>(() => hexToHsv(hexOf(current)));
  const [code, setCode] = useState<string>(() => hexOf(current));
  const fieldRef = useRef<HTMLDivElement>(null);
  const barRef = useRef<HTMLDivElement>(null);

  const fromHsv = (next: [number, number, number]) => {
    setHsv(next);
    const hex = hsvToHex(next[0], next[1], next[2]);
    setCode(hex);
    setPicked(hex);
  };
  const pickReady = (c: ReadyColor) => {
    setPicked(c.value);
    setCode(c.hex);
    setHsv(hexToHsv(c.hex));
  };
  const typeCode = (raw: string) => {
    setCode(raw);
    const hex = normalizeHex(raw);
    if (!hex) return;
    const ready = readyColors().find((c) => c.hex === hex);
    setPicked(ready ? ready.value : hex);
    setHsv(hexToHsv(hex));
  };

  const dragField = (e: PointerEvent<HTMLDivElement>) => {
    const r = fieldRef.current?.getBoundingClientRect();
    if (!r) return;
    fromHsv([hsv[0], clamp01((e.clientX - r.left) / r.width), clamp01(1 - (e.clientY - r.top) / r.height)]);
  };
  const dragBar = (e: PointerEvent<HTMLDivElement>) => {
    const r = barRef.current?.getBoundingClientRect();
    if (!r) return;
    const x = clamp01((e.clientX - r.left) / r.width);
    const ltr = document.documentElement.dir !== "rtl";
    fromHsv([Math.round((ltr ? x : 1 - x) * 360) % 360, hsv[1], hsv[2]]);
  };
  const startDrag = (move: (e: PointerEvent<HTMLDivElement>) => void) => (e: PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    move(e);
  };
  const keyField = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 0.1 : 0.02;
    const rtl = document.documentElement.dir === "rtl" ? -1 : 1;
    const d: Record<string, [number, number]> = {
      ArrowRight: [step * rtl, 0], ArrowLeft: [-step * rtl, 0], ArrowUp: [0, step], ArrowDown: [0, -step],
    };
    const m = d[e.key];
    if (!m) return;
    e.preventDefault();
    fromHsv([hsv[0], clamp01(hsv[1] + m[0]), clamp01(hsv[2] + m[1])]);
  };
  const keyBar = (e: KeyboardEvent<HTMLDivElement>) => {
    const step = e.shiftKey ? 20 : 2;
    const rtl = document.documentElement.dir === "rtl" ? -1 : 1;
    const d: Record<string, number> = { ArrowRight: step * rtl, ArrowLeft: -step * rtl, ArrowUp: step, ArrowDown: -step };
    if (d[e.key] === undefined) return;
    e.preventDefault();
    fromHsv([(hsv[0] + d[e.key] + 360) % 360, hsv[1], hsv[2]]);
  };

  const pickedHex = hexOf(picked);
  const paint = eventColorPaint(picked);
  const canRemove = row.length > 1;
  const name = colorSentence(picked, t);
  const knob = "absolute rounded-full border-[3px] border-white -translate-x-1/2 -translate-y-1/2 pointer-events-none shadow-[0_0_0_1px_rgba(0,0,0,.4),0_1px_4px_rgba(0,0,0,.5)]";

  // 5812 (0.1.124 „The page pattern"): „Farbe wählen" is a page of its own —
  // the one header (back closes without taking), each group a card under its
  // heading (Farben Auswahl, Eigene Farbe with field, hue bar and Farbcode,
  // Hell, Kräftig, Dunkel, Grautöne, Vorschau), „Übernehmen" fixed in the bar.
  // Before 5812 a BottomSheet. It opens from forms, pages and their sheets,
  // so it stands above all of them (z-[75]). The field is used in many places
  // without the account menu at hand — the header's menu is a noop here.
  const heading = (text: string) => (
    <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{text}</h3>
  );
  const card = "bg-surface rounded-2xl border border-line divide-y divide-line";
  return createPortal(
    <div className="inset-visible z-[75] flex flex-col bg-background text-fg font-sans safe-edges" data-color-page="">
      <AppHeader title={t("common.colors.sheetTitle")} onBack={onClose} onOpenProfile={noop} onOpenQRCode={noop} onOpenSettings={noop} />
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-6">
          {/* „Farben Auswahl“ — the row as chips; the last one cannot go. */}
          <section>
            {heading(t("common.colors.selection"))}
            <div className={`${card} p-3`}>
          <div className="flex flex-wrap gap-1.5">
            {row.map((v) => {
              const label = shortColorName(v, t);
              const content = (
                <span className="inline-flex items-center gap-1.5">
                  <ColorDot value={v} />
                  {label}
                </span>
              );
              return canRemove ? (
                <Badge key={v} onRemove={() => onRemove(v)} removeLabel={t("common.colors.remove", { name: label })}>{content}</Badge>
              ) : (
                <Badge key={v}>{content}</Badge>
              );
            })}
          </div>
            </div>
          </section>

          {/* „Eigene Farbe“ — saturation/brightness field and hue bar, both by finger and by keys; the code. */}
          <section>
            {heading(t("common.colors.own"))}
            <div className={card}>
              <div className="p-3 space-y-3">
                <div
                  ref={fieldRef}
                  role="slider"
                  tabIndex={0}
                  aria-label={t("common.colors.field")}
                  aria-valuetext={name}
                  aria-valuenow={Math.round(hsv[1] * 100)}
                  onPointerDown={startDrag(dragField)}
                  onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) dragField(e); }}
                  onKeyDown={keyField}
                  className="relative h-[170px] rounded-xl touch-none cursor-crosshair focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  style={{ background: `linear-gradient(to top,#000,rgba(0,0,0,0)),linear-gradient(to right,#fff,hsl(${hsv[0]},100%,50%))` }}
                >
                  <span
                    className={`${knob} h-6 w-6`}
                    style={{ left: `${hsv[1] * 100}%`, top: `${(1 - hsv[2]) * 100}%`, background: pickedHex }}
                  />
                </div>
                <div
                  ref={barRef}
                  role="slider"
                  tabIndex={0}
                  aria-label={t("common.colors.hue")}
                  aria-valuemin={0}
                  aria-valuemax={359}
                  aria-valuenow={hsv[0]}
                  onPointerDown={startDrag(dragBar)}
                  onPointerMove={(e) => { if (e.currentTarget.hasPointerCapture(e.pointerId)) dragBar(e); }}
                  onKeyDown={keyBar}
                  className="relative h-7 rounded-full touch-none cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rtl:-scale-x-100"
                  style={{ background: "linear-gradient(to right,#f00,#ff0,#0f0,#0ff,#00f,#f0f,#f00)" }}
                >
                  <span className={`${knob} top-1/2 h-7 w-7`} style={{ left: `${(hsv[0] / 360) * 100}%`, background: `hsl(${hsv[0]},100%,50%)` }} />
                </div>

              </div>
              <div className="p-3">
                <TextField
                  label={t("common.colors.code")}
                  value={code}
                  onChange={typeCode}
                  placeholder="#RRGGBB"
                />
              </div>
            </div>
          </section>

          {/* The ready colours — what already stands in the row is not offered again. */}
          {SHADES.map(({ shade, key }) => {
            const offered = readyColors().filter((c) => c.shade === shade && !row.includes(c.value));
            if (offered.length === 0) return null;
            return (
              <section key={shade}>
                {heading(t(key))}
                <div className={`${card} p-3`}>
                  <ColorPicker<string>
                    className="grid grid-cols-[repeat(auto-fill,minmax(min(100%,calc(6ch+16px)),1fr))] gap-1"
                    value={picked}
                    onChange={(v) => { const c = offered.find((x) => x.value === v); if (c) pickReady(c); }}
                    ariaLabel={t(key)}
                    showLabels
                    options={offered.map((c) => swatchOption(c.value, shade === "gray" ? readyName(c, t) : t(c.baseKey)))}
                  />
                </div>
              </section>
            );
          })}

          <section>
            {heading(t("common.colors.preview"))}
            <div className={card}>
              <div className="p-3 flex items-center gap-3">
                <ColorDot value={picked} className="h-8 w-8" />
                <div className={`flex-1 min-w-0 rounded px-1.5 py-0.5 text-xs font-semibold truncate ${paint.className}`} style={paint.style}>
                  {previewTitle}
                </div>
              </div>
              <p className="p-3 text-sm text-fg" aria-live="polite">{name}</p>
            </div>
          </section>
        </div>
      </div>
      <PageBar>
        <Button block className="font-bold" onClick={() => onTake(isPaletteTone(picked) ? picked : (normalizeHex(code) ?? picked))}>
          {t("common.colors.take")}
        </Button>
      </PageBar>
    </div>,
    document.body,
  );
}
