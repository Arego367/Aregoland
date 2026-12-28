import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef, useState,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";
import { ChevronRight } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "./Button";
import LiveRegion from "./LiveRegion";
import { FullScreenDialog } from "@/app/components/ui/AppDialog";
import { callCovers, OverCallContext } from "@/app/components/ui/call-cover";
import { writeBannerRowBottom } from "@/app/lib/banner-row-inset";

/**
 * Die Banner-Zeile der Schale: EIN Platz für alles, was app-weit über dem
 * Bildschirm-Bereich steht (Deckblatt 1966, Card 0.1.79 und 0.35).
 *
 * WAS DARIN STEHT, und in welcher Reihenfolge, sagt {@link BANNER_ORDER}. Jedes
 * Banner bringt seinen Zustand als {@link BannerEntry} herein; welcher davon
 * offen steht, entscheidet allein diese Reihenfolge — nie die Ankunft. Zwei
 * Geräte im selben Zustand zeigen sonst verschiedene Zeilen, und ein Eintrag,
 * der dazwischenspringt, schiebt den Satz weg, den jemand gerade liest (P13).
 *
 * WARUM NUR EINER OFFEN STEHT. Die Zeile hat einen Deckel (40 % des Fensters,
 * 1966an), und der ist R5: darunter muss ein benutzbarer Bildschirm bleiben.
 * Gemessen bei drei stehenden Zuständen war der dritte bei 1280 × 720 zu 0 %
 * sichtbar und bei 320 × 256 schon der zweite — und nichts wies auf sie hin
 * (1966au). Ein Zustand, der am kürzesten Möglichen gebaut ist (Symbol, Titel,
 * 44-px-Trefferfläche), ist 52 px hoch; bei 320 × 256 gibt der Deckel 102 px
 * her. Zwei davon sind 130 px und passen nicht. „Jeden kürzer machen" kann es
 * also nicht — es gibt keine Form, die mehr als einen Zustand bei dieser Größe
 * auf dem Schirm hält.
 *
 * ALSO: der oberste steht offen, und die übrigen stehen hinter EINER Zeile, die
 * sagt wie viele es sind und sie öffnet — ein echter Knopf, mit der Tastatur
 * erreichbar, außerhalb der Rollfläche, damit er nie wegrollen kann. Ein Zähler,
 * der die Gründe ERSETZT, wäre weniger als nichts (P14 verlangt den Grund); ein
 * Zähler, der auf sie FÜHRT, ist ein Verzeichnis. Der Preis steht ausgesprochen
 * in Card 0.1.79: der zweite Grund ist ein Tipp entfernt statt auf dem Schirm.
 *
 * LEER HEISST LEER: keine Polsterung, keine Karte, kein Haarstrich, 0 px hoch,
 * und der geschriebene Wert 0. Stünde die Polsterung immer da, schöbe sie jeden
 * Bildschirm der App dauerhaft nach unten. Die Banner selbst bleiben dabei an
 * ihrem Platz im Baum (`display: contents` an den Hüllen): ihr Ansage-Bereich
 * ist derselbe DOM-Knoten wie vorher, sonst käme er beim Erscheinen mit seinem
 * Text herein und bliebe stumm (0.1.64, gemessen 1745f).
 *
 * SIE SCHREIBT IHRE UNTERKANTE an `<html>` (`--banner-row-bottom`): dort beginnt
 * jede Fläche, die fest am Fenster hängt (`inset-visible`, die Dialoge, der
 * Anruf-Streifen, die Meldungen) — sonst läge sie über den Bannern.
 *
 * Gemessen war das in drei Specs (jeder stehende Zustand auffindbar, bei
 * einem, zwei und ALLEN, die Zahl aus {@link BANNER_ORDER} gelesen, an drei
 * Fenstergrößen; dazu Umbruch und Hinweis-Ansichten). Der Schnitt 2870a69d
 * hat alle drei gelöscht; kein Lauf hält das mehr.
 */

/**
 * Die Reihenfolge, in vier Bändern — danach, was zwischen dem Menschen und der
 * App steht, nie nach Ankunft (Card 0.1.79):
 *   0. in welcher Welt bin ich (nur auf der Spielwiese, 2650q),
 *   1. es kommt nichts an,
 *   2. dieses Gerät oder dieses Konto stimmt nicht,
 *   3. es gibt etwas Besseres.
 * Der erste stehende Zustand dieser Liste ist der offene.
 */
export const BANNER_ORDER = [
  // Band 0 — in welcher Welt bin ich. Nur auf dev (PlaygroundBanner): die eine
  // Tatsache, die ändert, wie alle anderen zu lesen sind — darum ganz oben
  // (Designer 2650av; 363z war genau diese Verwechslung). Wegtippbar bis zum
  // Neuladen: die Daten gehen jede Nacht, wer wiederkommt, muss es neu lesen.
  "playground",
  // 3461ac (designer, 0.1.79): on a test device the state `testumgebung` takes
  // the place of `playground` — the test mode decides, the two never stand together.
  "testumgebung",
  // Band 1 — es kommt nichts an.
  "listen-latch",
  "proof-missing",
  // 1902: Zuletzt im Band — die zwei darüber heißen, dass auf diesem Gerät
  // gar nichts ankommt; dieser, dass es ein ANDERES Fenster desselben Geräts
  // bekommt, und der Weg zurück ist ein Tipp.
  "line-elsewhere",
  // Band 2 — dieses Gerät oder dieses Konto stimmt nicht.
  "device-unlisted",
  "guardian-cert",
  // 1979f: Zuletzt im Band — die zwei darüber heißen, dass von diesem Konto
  // hier gar nichts geht, dieser, dass EINE Verwalter-Einstellung hängt
  // (0.1.89). Kein Kreuz: Band 3 ist das einzige mit einem, und dieser Zustand
  // ist nicht vorbei (**P16**).
  "guardian-setting-too-old",
  // Band 3 — es gibt etwas Besseres.
  "update-native",
  "update-desktop",
  // 4193p: „Neue Version bereit" — the content is fetched, a restart shows it.
  // Last in the band: the two above need an install, this one only a tap.
  "update-ready",
] as const;

export type BannerId = (typeof BANNER_ORDER)[number];
export type BannerTone = "warning" | "accent";

/** Weiche Tönung als Fläche, volle Ton-Farbe am Symbol — wie 0.1.13, ohne Rand und Rundung. */
const TONE: Record<BannerTone, { box: string; icon: string }> = {
  accent: { box: "bg-accent-soft", icon: "text-accent" },
  warning: { box: "bg-warning-soft", icon: "text-warning" },
};

interface Standing {
  id: BannerId;
  tone: BannerTone;
  title: string;
  icon: ReactNode;
}

interface RowContext {
  report: (id: BannerId, standing: Standing | null) => void;
  /** Der offene Zustand — der oberste stehende der Band-Reihenfolge. */
  openId: BannerId | null;
  /** Platz in der Vollbild-Fläche, solange sie offen ist (sonst `null`). */
  slots: Partial<Record<BannerId, HTMLElement | null>>;
}

const Ctx = createContext<RowContext | null>(null);

function rank(id: BannerId): number {
  const i = BANNER_ORDER.indexOf(id);
  return i < 0 ? BANNER_ORDER.length : i;
}

/**
 * Ein Zustand in der Zeile — Symbol, Titel, Beschreibung, darunter die Aktion.
 *
 * Er rendert sich NUR, wenn er der offene ist; steht die Vollbild-Fläche offen,
 * rendert er sich in seinen Platz darin (`createPortal`, dasselbe Bauteil und
 * damit derselbe Zustand — ein zweites Mal gerendert hätte ein weggetipptes
 * Update-Banner zwei getrennte „weggetippt"-Merker). Gemeldet wird er immer,
 * denn die Zeile zählt daraus, wie viele stehen.
 *
 * DIE AKTION STEHT UNTER DEM TEXT, über die volle Breite der Textspalte: die
 * Zeile ist die engste Stelle, die zwei Knöpfe an einem Eintrag trägt, und sie
 * muss bei 320 CSS-px halten. Rechts daneben blieben für den Text etwa 80 px —
 * zwei Wörter je Reihe, und der Grund würde zum Streifen. Jede Aktion ist
 * `secondary`, der Schließen-Knopf `ghost`/`icon`: die volle Stufe gehört der
 * EINEN Haupt-Aktion eines Dialogs oder einer Seite (0.1.7), und die Zeile ist
 * keins von beidem.
 */
export function BannerEntry({
  id, tone, icon, title, description, actions, dismiss,
}: {
  id: BannerId;
  tone: BannerTone;
  icon: ReactNode;
  title: string;
  description?: ReactNode;
  /** Knöpfe unter dem Text. Alle `secondary` (0.1.7). */
  actions?: ReactNode;
  /** Nur für einen Zustand, der VORBEI sein kann (P16) — die zwei Update-Banner und die Spielwiese (bis zum Neuladen). */
  dismiss?: ReactNode;
}) {
  const ctx = useContext(Ctx);
  const report = ctx?.report;

  // Das Symbol steht bewusst NICHT in der Abhängigkeits-Liste: es ist bei jedem
  // Rendern ein neues Element, und ein Melden bei jedem Rendern meldete sich
  // selbst wieder an (Melden → neuer Zustand in der Zeile → Rendern → Melden).
  // Der Wert wird darum mitgeführt statt beobachtet; was den Eintrag wirklich
  // ändert — Kennung, Ton, Titel — steht in der Liste.
  const iconRef = useRef(icon);
  iconRef.current = icon;
  useEffect(() => {
    if (!report) return;
    report(id, { id, tone, title, icon: iconRef.current });
    return () => report(id, null);
  }, [report, id, tone, title]);

  const body = (
    <div className={`flex items-start gap-3 p-4 ${TONE[tone].box}`} data-banner-entry={id}>
      <span className={`shrink-0 ${TONE[tone].icon}`} aria-hidden="true">{icon}</span>
      <div className="flex-1 min-w-0">
        <div className="text-sm font-semibold text-fg">{title}</div>
        {description && <div className="text-xs text-fg-muted mt-1 leading-relaxed">{description}</div>}
        {/* 1966az: Die Aufschrift muss hier brechen können. Unter dem Text
            bleiben der Aktion 224 px, die längste im Haus gebaute Aufschrift
            misst 233 px (gemessen bei 320 CSS-px) — in der Zeile ist heute
            keine so lang, aber dann hielte der Wortlaut und nicht die Form.
            Genommen wird dem Knopf sein `whitespace-nowrap`/`shrink-0` NUR an
            dieser Stelle; `Button.tsx` bleibt unberührt, eine Änderung dort
            träfe jeden Knopf der App (0.1.7, derselbe Griff wie in 0.1.13). */}
        {actions && (
          <div className="mt-3 flex items-start gap-2 [&>*]:flex-1 [&>*]:min-w-0 [&>*]:max-w-full [&>*]:shrink [&>*]:whitespace-normal [&>*]:h-auto [&>*]:py-1.5">
            {actions}
          </div>
        )}
      </div>
      {dismiss && <div className="shrink-0">{dismiss}</div>}
    </div>
  );

  const slot = ctx?.slots[id];
  if (slot) return createPortal(body, slot);
  if (ctx && ctx.openId !== id) return null;
  return body;
}

export default function BannerRow({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const [standing, setStanding] = useState<Standing[]>([]);
  const [listOpen, setListOpen] = useState(false);
  /** Opened over a running call's window: then the list belongs above it, else a call covers it like any dialog. */
  const [listOverCall, setListOverCall] = useState(false);
  const [slots, setSlots] = useState<Partial<Record<BannerId, HTMLElement | null>>>({});
  /**
   * Je Zustand EIN gleichbleibender Ref-Griff. Eine bei jedem Rendern neu
   * gebaute Funktion hängt React ab und wieder an (erst `null`, dann der
   * Knoten) — mit einem Zustands-Wechsel darin dreht sich das endlos
   * („Maximum update depth exceeded", gemessen beim Bauen).
   */
  const slotSetters = useRef(new Map<BannerId, (el: HTMLElement | null) => void>());
  const slotRef = useCallback((id: BannerId) => {
    const known = slotSetters.current.get(id);
    if (known) return known;
    const setter = (el: HTMLElement | null) => {
      setSlots((prev) => (prev[id] === el || (!prev[id] && !el) ? prev : { ...prev, [id]: el }));
    };
    slotSetters.current.set(id, setter);
    return setter;
  }, []);
  /** Ist der Text des offenen Zustands länger als der Deckel hergibt? */
  const [cut, setCut] = useState(false);

  const report = useCallback((id: BannerId, next: Standing | null) => {
    setStanding((prev) => {
      const rest = prev.filter((s) => s.id !== id);
      const all = next ? [...rest, next] : rest;
      return all.sort((a, b) => rank(a.id) - rank(b.id));
    });
  }, []);

  const open = standing[0] ?? null;
  const others = standing.slice(1);
  const filled = standing.length > 0;

  // Schließt sich von selbst, sobald nichts mehr dahintersteht — sonst bliebe
  // eine leere Fläche stehen, die der Mensch nicht mehr zuordnen kann.
  useEffect(() => { if (others.length === 0) setListOpen(false); }, [others.length]);

  const ctx = useMemo<RowContext>(() => ({
    report,
    openId: open?.id ?? null,
    slots: listOpen ? slots : {},
  }), [report, open?.id, listOpen, slots]);

  // 1966af: Die Unterkante der Zeile an `<html>` schreiben — ab dort beginnt
  // jede Fläche, die über der App liegt. Leere Zeile = 0.
  const rowRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const write = () => {
      const r = row.getBoundingClientRect();
      // 6911: from the shell's own top edge — the shell follows the visible area
      // while the keyboard is open (`--vv-top`), and `--visible-top` adds that.
      writeBannerRowBottom(r.height > 0 ? r.bottom - document.body.getBoundingClientRect().top : 0);
    };
    write();
    const observer = new ResizeObserver(write);
    observer.observe(row);
    window.addEventListener("resize", write);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", write);
      writeBannerRowBottom(0);
    };
  }, []);

  // Der untere Kartenrand steht genau dann, wenn nichts vom offenen Zustand
  // verborgen ist — er sagt „hier ist es zu Ende". Fehlt er, geht der Text
  // weiter, und die Rollfläche ist dann ein benannter, fokussierbarer Bereich
  // (0.1.29), sonst käme niemand mit der Tastatur an den Rest.
  const scrollRef = useRef<HTMLDivElement | null>(null);
  useLayoutEffect(() => {
    const area = scrollRef.current;
    if (!area) return;
    const measure = () => setCut(area.scrollHeight > area.clientHeight + 1);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(area);
    for (const child of Array.from(area.children)) observer.observe(child);
    window.addEventListener("resize", measure);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
    };
  }, [open?.id, filled]);

  return (
    <Ctx.Provider value={ctx}>
      <div
        ref={rowRef}
        data-banner-row=""
        data-above-call=""
        // 7136: it stands bright above every dialog, menu and full-screen page, so it
        // works there, too (`overlay.tsx`); `pointer-events-auto` against the body's block.
        data-above-dialogs=""
        // Gefüllt: Deckel (40 % — die EINE Stelle, an der die Zahl steht),
        // 12 px rundum, Haarstrich gegen den Bildschirm-Bereich. Leer: nichts,
        // 0 px hoch. `overflow-clip` statt `hidden`: die Zeile selbst rollt nie
        // (1966af — ein `hidden`-Kasten lässt sich von Code rollen), gerollt
        // wird nur in der Karte darin.
        className={filled
          ? "shrink-0 pointer-events-auto max-h-[40%] overflow-clip p-3 border-b border-line flex flex-col"
          : "shrink-0"}
      >
        <div className={filled ? "mx-auto w-full max-w-2xl flex flex-col min-h-0" : "contents"}>
          <div
            className={filled
              ? `rounded-2xl border border-line overflow-hidden flex flex-col min-h-0 ${cut ? "border-b-0 rounded-b-none" : ""}`
              : "contents"}
          >
            <div
              ref={scrollRef}
              data-banner-scroll=""
              className={filled ? "overflow-y-auto min-h-0" : "contents"}
              // Nur wenn wirklich etwas übersteht: sonst stünde ein leerer
              // Rollbereich im Vorlese-Baum und im Tab-Weg.
              //
              // 1966bb: Die ROLLE gehört dazu, nicht nur der Name. Gemessen im
              // Zugänglichkeits-Baum von Chromium trug dieselbe Stelle ohne sie
              // `role: generic` mit Namen — und ein Name an `generic` wird nicht
              // weitergegeben (ARIA verbietet das Benennen dieser Rolle). Der
              // Mensch an der Sprachausgabe erfuhr also weder, dass hier ein
              // Rollbereich ist, noch wie er heißt. `region` und nicht `group`
              // wie am Diagnose-Kasten (0.1.10): den gibt es viermal
              // nebeneinander, diese Zeile genau einmal und ganz oben — sie
              // gehört in die Sprungliste, und wer sie sucht, sucht sie dort.
              role={filled && cut ? "region" : undefined}
              tabIndex={filled && cut ? 0 : undefined}
              aria-label={filled && cut ? open?.title : undefined}
            >
              {children}
            </div>
          </div>
          {/* Der Ansage-Bereich STEHT — leer, solange nur ein Zustand da ist,
              und die Bedingung liegt darin (0.1.64): käme er erst mit seinem
              Text herein, bliebe er beim Erscheinen stumm. Genau das wird
              vorgelesen, wenn ein zweiter Zustand dazukommt, der nicht der
              offene ist. Der Name des Knopfes trägt die Titel der anderen,
              damit „was steht da noch" nicht erst nach dem Öffnen beantwortet
              ist. */}
          <LiveRegion tone="polite" className="mt-2 shrink-0">
            {filled && others.length > 0 && (
              <Button
                variant="secondary"
                size="sm"
                data-banner-more=""
                className="w-full justify-between min-h-[44px]"
                aria-expanded={listOpen}
                onClick={(event) => {
                  // Safari gives a pressed button no focus, and the list returns it here.
                  event.currentTarget.focus({ preventScroll: true });
                  setListOverCall(callCovers());
                  setListOpen((was) => !was);
                }}
                aria-label={t("bannerRow.moreLabel", {
                  count: others.length,
                  titles: others.map((s) => s.title).join(", "),
                })}
              >
                <span className="flex items-center gap-2 min-w-0">
                  <span className={`shrink-0 ${TONE[others[0].tone].icon}`} aria-hidden="true">
                    {others[0].icon}
                  </span>
                  <span className="truncate">{t("bannerRow.more", { count: others.length })}</span>
                </span>
                <ChevronRight size={16} aria-hidden="true" className="shrink-0 rtl-mirror" />
              </Button>
            )}
          </LiveRegion>
        </div>
      </div>

      {/* Die ganze Länge aller stehenden Zustände — eine Fläche, die der Mensch
          selbst geöffnet hat und ansieht, darum darf sie rollen (0.1.8). Der
          Trennstrich hängt am Behälter (`divide-y`), nicht an jedem Kind: ein
          Kind, das gerade nichts rendert, gäbe dem ersten SICHTBAREN sonst einen
          Strich über sich (0.1.64). */}
      <OverCallContext.Provider value={listOverCall}>
      <FullScreenDialog
        layer="top"
        open={listOpen && others.length > 0}
        onClose={() => setListOpen(false)}
        title={t("bannerRow.allTitle")}
        padding="none"
      >
        <div className="mx-auto w-full max-w-2xl divide-y divide-line">
          {standing.map((s) => (
            <div key={s.id} ref={slotRef(s.id)} />
          ))}
        </div>
      </FullScreenDialog>
      </OverCallContext.Provider>
    </Ctx.Provider>
  );
}
