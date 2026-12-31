import { useEffect, useId, useRef, useState } from "react";
import { Calendar, Globe, Users, MapPin, Clock, MessageSquare, Download, SquareArrowRight, Link2, ArrowUpRight, Smartphone, Monitor, UserPlus, Play, X, ChevronLeft, ChevronRight, FileText, ArrowLeft, Home, Star, Newspaper, Package, Mail, type LucideIcon } from "lucide-react";
import { MediaLabel, MediaScrim } from "./MediaOverlay";
import SectionTile, { type SectionTileTone } from "./SectionTile";
import { localKey, readLocal, writeLocalBackground } from "@/app/lib/local-store";
import { mailtoHref } from "../lib/mailto-href";
import ContactPhone from "./ContactPhone";
import { usePageCore } from "../hooks/use-page-core";
import Button, { buttonClasses } from "./Button";
import FormattedTextCore, { type FormattedTextEnv } from "./FormattedTextCore";
import type { ParseOptions } from "@/app/lib/text-format";
import PageReportWindow from "./PageReportWindow";
import SchreibUns from "./SchreibUns";
import type { PageData } from "@/app/lib/page-report";
import { aregolandAppAddress } from "@/app/lib/page-report-net";
import { HouseLanguage, HouseText, NoticeBox } from "@/public-page/plain";
import { pageDate, pageDirection, pageNumber, pageWord, type PageWord } from "@/public-page/words";

/**
 * Öffentlicher Render eines Hauses (1178b, seit 1421 nach Entwurf A). Seit
 * 3400 liefert der Knoten des Hauses die Seite aus (card 6.73) — für unser
 * eigenes Haus unter aregoland.eu, für jedes andere unter der Adresse seines
 * Knotens.
 *
 * EINE SEITE ZUM SCROLLEN, keine Reiter. Die Bausteine stehen untereinander in
 * FESTER Reihenfolge — der Gründer schaltet sie an und aus, er schiebt sie
 * nicht. Genau das ist der Unterschied zwischen festen Bausteinen und einem
 * Webseiten-Baukasten, und darum liegt die Reihenfolge hier im Leser und nicht
 * als Spalte in der Tabelle.
 *
 * Datenquelle: `GET /public-space/<kürzel>` am Knoten des Hauses
 * (daemon/public-page.js) — Haus-Angaben, die eingeschalteten Bausteine
 * ([[6.102]]), öffentliche Termine und freigegebene Dateien (Card 6.94).
 *
 * WAS NICHT DA IST, STEHT NICHT DA. Ein ausgeschalteter Baustein ist kein
 * leerer Platz mit einer Null daneben — er ist nicht auf der Seite. Bis 1421
 * standen hier vier Kacheln mit „0 öffentlich" / „0 zum Laden" und hinter
 * „Neuigkeiten" ein fest verdrahtetes „Inhalte werden noch nicht
 * synchronisiert"; das konnte niemand abschalten, und genau dieser Zustand ist
 * am ersten Tag der Normalfall. Eine Seite mit nur einem Impressum ist KURZ,
 * nicht KAPUTT.
 *
 * SPRACHE (6785, Aras Q1927): die Seite spricht die Sprache des Besuchers
 * (`pageWord`, src/public-page/words.ts). Was das Haus selbst geschrieben hat,
 * steht unverändert da und trägt die Sprache des Hauses (`HouseText`). Was mit
 * einer Meldung gespeichert wird, bleibt der feste Name (`gespeichert`).
 */

export interface PublicSpaceData {
  slug: string;
  space: {
    id: string;
    name: string;
    description: string;
    language: string;
    tags: string[];
    /** Nur da, wenn der Gründer den Kopf-Baustein eingeschaltet hat (P16). */
    member_count?: number;
    created_at: string;
    /** Die Kennung des HAUSES — steht am Datei-Siegel, nie eine Geräte-Kennung. */
    al_h_id: string | null;
  } | null;
  impressum: {
    name: string;
    address: string;
    contact: string;
    vertretung?: string;
    register?: string;
    ustid?: string;
  };
  granted_at: string;
  events: Array<{
    post_id: string;
    title: string;
    event_date: string;
    event_time: string | null;
    event_location: string | null;
    event_end_time: string | null;
    description: string | null;
    rrule: string | null;
    updated_at: string;
  }>;
  // Card 6.94: die Dateien, die der GRÜNDER freigegeben hat — Datei für Datei,
  // nie automatisch aus der Raum-Sicht abgeleitet. `public_url` zeigt in den
  // Speicher des HAUSES; über uns läuft kein einziges Byte davon.
  downloads?: Array<{
    entry_id: string;
    title: string;
    description: string | null;
    version: string | null;
    file_name: string;
    size_bytes: number;
    content_hash: string;
    public_url: string | null;
    seal_json: string | null;
    updated_at: string;
  }>;
  /** Die eingeschalteten Bausteine — ein ausgeschalteter fehlt hier ganz. */
  site?: { blocks: Record<string, SiteBlock> };
  show_member_count?: boolean;
}

/**
 * Ein Baustein, wie er vom Server kommt. Die Felder je Kennung stehen in
 * `SITE_BLOCKS` (`signaling-server/server.js`); was dort nicht steht, kommt gar
 * nicht erst an — gefiltert wird beim Schreiben UND beim Lesen.
 */
interface SiteBlock {
  updated_at?: string;
  heading?: string;
  text?: string;
  address?: string;
  phone?: string;
  email?: string;
  hours?: string;
  invite?: string;
  /** 3312az: oben offen statt als Kachel — fehlt es, steht nur Willkommen offen. */
  open?: boolean;
  items?: Array<{ title?: string; text?: string; date?: string; url?: string }>;
}

/** Größe für Menschen, in der Schreibweise der Sprache („9,5 MB“). */
function formatBytes(n: number): string {
  const zahl = pageNumber;
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${zahl(n / 1024, 1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${zahl(n / (1024 * 1024), 1)} MB`;
  return `${zahl(n / (1024 * 1024 * 1024), 2)} GB`;
}

/** Ein Absatz-Block aus Klartext — Leerzeilen trennen, Einzelzeilen bleiben. */
/**
 * 3400da (card 0.1.102 piece 8): die langen Texte eines Hauses formatiert —
 * Überschriften, Listen, fett, kursiv und der Hinweis-Kasten, in der Dichte der
 * Haus-Seite (0.1.28: eine Zeile bleibt eine Zeile). Links bleiben Text (3312k).
 * Der Kern ohne den Wortschatz-Apparat (0.39) — seine zwei Namen stehen hier.
 */
const SEITEN_PARSE: ParseOptions = { boxes: true, keepBreaks: true, links: false };
const seitenEnv = (): FormattedTextEnv => ({
  labels: { codeBlock: pageWord("codeBlock"), table: pageWord("table") },
  renderLink: (_href, children, key) => <span key={key}>{children}</span>,
});

function Absaetze({ text }: { text: string }) {
  return (
    <HouseText as="div">
      <FormattedTextCore
        text={text}
        variant="reader"
        parse={SEITEN_PARSE}
        env={seitenEnv()}
        className="[&>:first-child]:mt-0 [&>:last-child]:mb-0"
      />
    </HouseText>
  );
}

/**
 * Ein langer Text steht angerissen da, mit „Ganzen Text lesen" darunter — eine
 * Datenschutzerklärung hat rund 10.000 Zeichen und würde die Seite sonst
 * erschlagen. Aufgeklappt bleibt sie offen.
 */
function LangerText({ text, titel }: { text: string; titel: string }) {
  const [offen, setOffen] = useState(false);
  const lang = text.length > 900;
  return (
    <div>
      <div className={!offen && lang ? "max-h-[240px] overflow-hidden relative" : undefined}>
        <Absaetze text={text} />
        {!offen && lang && (
          <div
            aria-hidden="true"
            className="absolute inset-x-0 bottom-0 h-16 bg-gradient-to-b from-transparent to-background"
          />
        )}
      </div>
      {lang && (
        <Button variant="ghost" size="sm" onClick={() => setOffen((o) => !o)} aria-expanded={offen}>
          {offen ? pageWord("showLess") : pageWord("readAll", { n: text.length })}
        </Button>
      )}
      <span className="sr-only">{titel}</span>
    </div>
  );
}

/** Überschrift eines Bausteins — überall gleich, damit die Seite ruhig bleibt. */
function BlockTitel({ children }: { children: React.ReactNode }) {
  return <h2 className="text-lg font-bold text-fg mb-3">{children}</h2>;
}

// ── Der Weg in die App (3312o, card 0.1.102) ─────────────────────────────────

type Plattform = "android" | "windows" | "linux" | "mac";
type Geraet = Plattform | "iphone" | "ipad";

const PLATTFORM_NAME: Record<Plattform, string> = {
  android: "Android", windows: "Windows", linux: "Linux", mac: "Mac",
};
const geraetName = (g: Geraet): string => ({
  android: pageWord("deviceAndroid"), iphone: "iPhone", ipad: "iPad",
  windows: pageWord("deviceWindows"), linux: pageWord("deviceLinux"), mac: "Mac",
})[g];

/** Für welches System ist diese Datei? Aus der Endung — sonst gehört sie nicht in die App-Karte. */
function plattformVonDatei(name: string): Plattform | null {
  const n = name.toLowerCase();
  if (n.endsWith(".apk")) return "android";
  if (n.endsWith(".exe") || n.endsWith(".msi")) return "windows";
  if (n.endsWith(".appimage") || n.endsWith(".deb")) return "linux";
  if (n.endsWith(".dmg")) return "mac";
  return null;
}

/**
 * Welches Gerät hält der Besucher? Aus der Browser-Kennung. Ein iPad meldet sich
 * seit iPadOS 13 als Mac — ein „Mac“ mit Touch ist darum ein iPad.
 */
function geraetVomBrowser(ua: string, touchPunkte: number): Geraet | null {
  if (/android/i.test(ua)) return "android";
  if (/iphone|ipod/i.test(ua)) return "iphone";
  if (/ipad/i.test(ua) || (/macintosh/i.test(ua) && touchPunkte > 1)) return "ipad";
  if (/windows/i.test(ua)) return "windows";
  if (/macintosh|mac os x/i.test(ua)) return "mac";
  if (/linux|x11|cros/i.test(ua)) return "linux";
  return null;
}

type Download = NonNullable<PublicSpaceData["downloads"]>[number];

/** `inert` als Attribut — React 18 kennt es nicht als Prop (Muster aus `LockShield`). */
const INERT = { inert: "" } as unknown as { inert?: string };

/**
 * Die Karte „So fängst du an“ und die feste Leiste unten (Aras, 3312k: Karte
 * UND Leiste). Die Leiste kommt, sobald der Knopf der Karte oben aus dem Bild
 * ist, und geht wieder, wenn er zurück ist. Versteckt ist sie `inert`: kein
 * zweiter Tab-Halt, nichts für die Sprachausgabe.
 *
 * Der Knopf führt in die APP, nicht ins Haus — ins Haus kommt man nur mit einer
 * Einladung.
 */
function ZurApp({ programme }: { programme: Download[] }) {
  const knopfRef = useRef<HTMLAnchorElement>(null);
  const [leiste, setLeiste] = useState(false);

  useEffect(() => {
    const knopf = knopfRef.current;
    if (!knopf || typeof IntersectionObserver === "undefined") return;
    const beobachter = new IntersectionObserver(([eintrag]) => {
      // Nur nach OBEN hinaus zählt: unter dem Bildrand (beim ersten Laden auf
      // einem kleinen Bildschirm) steht der Knopf noch vor dem Besucher.
      setLeiste(!eintrag.isIntersecting && eintrag.boundingClientRect.bottom < 0);
    });
    beobachter.observe(knopf);
    return () => beobachter.disconnect();
  }, []);

  const geraet = typeof navigator === "undefined"
    ? null
    : geraetVomBrowser(navigator.userAgent, navigator.maxTouchPoints ?? 0);
  const mitPlattform = programme
    .map((d) => ({ d, plattform: plattformVonDatei(d.file_name) }))
    .filter((x): x is { d: Download; plattform: Plattform } => x.plattform !== null);
  const meine = mitPlattform.filter((x) => x.plattform === geraet);
  const andere = mitPlattform.filter((x) => x.plattform !== geraet);
  // Zwei Dateien für dasselbe System (AppImage und deb): die Endung unterscheidet sie.
  const mehrfach = (p: Plattform) => mitPlattform.filter((x) => x.plattform === p).length > 1;
  const endung = (name: string) => name.slice(name.lastIndexOf("."));

  const appKnopf = (ref?: React.Ref<HTMLAnchorElement>) => <AppKnopf knopfRef={ref} />;

  return (
    <>
      <section className="min-w-0 bg-surface border border-line rounded-2xl p-4">
        <h2 className="text-lg font-bold text-fg mb-1">{pageWord("startTitle")}</h2>
        <p className="text-sm text-fg-muted mb-3">{pageWord("startText")}</p>
        {appKnopf(knopfRef)}
        <p className="text-xs text-fg-muted text-center mt-2">{pageWord("opensApp")}</p>

        {mitPlattform.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold text-fg-muted mb-1.5">{pageWord("orProgram")}</p>
            {meine.map(({ d, plattform }) => (
              <a
                key={d.entry_id}
                href={d.public_url!}
                download={d.file_name}
                rel="noopener noreferrer"
                className="flex items-center gap-3 w-full min-h-14 px-2.5 py-2 mb-1.5 rounded-xl border border-accent bg-accent-soft text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="w-10 h-10 rounded-lg bg-accent text-accent-fg flex items-center justify-center shrink-0">
                  {plattform === "android" ? <Smartphone size={20} aria-hidden="true" /> : <Monitor size={20} aria-hidden="true" />}
                </span>
                <span className="flex-1 min-w-0">
                  <span className="text-sm font-semibold">
                    {PLATTFORM_NAME[plattform]}{mehrfach(plattform) ? ` (${endung(d.file_name)})` : ""}
                  </span>{" "}
                  <span className="inline-block align-middle px-2 py-0.5 text-[10px] font-semibold rounded-full bg-accent text-accent-fg">{pageWord("forYourDevice")}</span>
                  <span className="block text-xs text-fg-muted break-all">{d.file_name} · {formatBytes(d.size_bytes)}</span>
                </span>
                <span className="inline-flex items-center gap-1 text-sm font-semibold text-accent shrink-0">
                  <Download size={16} aria-hidden="true" />{pageWord("download")}
                </span>
              </a>
            ))}
            {meine.length === 0 && geraet && (
              <p className="text-xs text-fg-muted mb-1.5">
                {pageWord("noProgram", { device: geraetName(geraet) })}
              </p>
            )}
            {andere.length > 0 && (
              <div className="flex flex-wrap justify-center gap-1.5 mt-2">
                {andere.map(({ d, plattform }) => (
                  <a
                    key={d.entry_id}
                    href={d.public_url!}
                    download={d.file_name}
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 min-h-11 px-3 rounded-full border border-line-strong text-sm text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                  >
                    <Download size={14} aria-hidden="true" />
                    {PLATTFORM_NAME[plattform]}{mehrfach(plattform) ? ` (${endung(d.file_name)})` : ""} · {formatBytes(d.size_bytes)}
                  </a>
                ))}
              </div>
            )}
          </div>
        )}
      </section>

      <AppLeiste sichtbar={leiste} />
    </>
  );
}

/** Der Link „App öffnen“ im Aussehen des Knopfs (0.1.7) — in der Karte und in der Leiste derselbe. */
function AppKnopf({ knopfRef, inLeiste = false }: { knopfRef?: React.Ref<HTMLAnchorElement>; inLeiste?: boolean }) {
  return (
    <a
      ref={knopfRef}
      // Wohin „App öffnen“ führt: fest, für jedes Haus (der Baustein `app` hat
      // keine Felder) — nur auf dem Dev-Host die Dev-App daneben (3405j).
      href={aregolandAppAddress()}
      className={buttonClasses({ variant: "primary", size: "lg", block: true, className: `gap-2 rounded-full min-h-[52px] text-base${inLeiste ? " md:max-w-[420px]" : ""}` })}
    >
      <SquareArrowRight size={18} aria-hidden="true" />
      {pageWord("openApp")}
    </a>
  );
}

/**
 * Die feste Leiste unten. Versteckt ist sie `inert`; „weniger Bewegung“: ohne
 * Gleiten. Sie MISST ihre eigene Höhe und legt sie als `--app-leiste-h` an die
 * Seite — der Rahmen hält unten genau so viel plus 16 px frei (3312az, card
 * 0.1.102 piece 7). Bis dahin stand dort fest `pb-24` (96 px) gegen eine
 * Leiste von 106 px; dass die Fußzeile frei blieb, lag nur an ihrem eigenen
 * Innenabstand. Mit größerer Schrift wächst die Leiste — der Platz jetzt mit.
 * `m-0`: auf der ersten Seite steht sie im `space-y-8`-Rahmen, der ihr sonst
 * 32 px Abstand unten gab — versteckt lugte sie dann 25 px ins Bild (3397e).
 *
 * 5530fv: Safari (iPhone) paints its own toolbar in the colour it finds at a
 * fixed bar on the page's edge. This one had none of its own, only the fade in
 * it, so Safari took the button's blue. Now the bar names the page's colour; it
 * is painted below the fade only (`content-box`), so the look stays.
 */
const LEISTEN_AUSLAUF = 23; // px of the fade above the solid part
function AppLeiste({ sichtbar }: { sichtbar: boolean }) {
  const leisteRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = leisteRef.current;
    if (!el) return;
    const setze = () => document.documentElement.style.setProperty("--app-leiste-h", `${el.offsetHeight}px`);
    setze();
    if (typeof ResizeObserver === "undefined") return;
    const beobachter = new ResizeObserver(setze);
    beobachter.observe(el);
    return () => beobachter.disconnect();
  }, []);
  return (
    <div
      ref={leisteRef}
      {...(sichtbar ? {} : INERT)}
      aria-hidden={sichtbar ? undefined : true}
      data-app-leiste={sichtbar ? "an" : "aus"}
      style={{ paddingTop: LEISTEN_AUSLAUF, backgroundClip: "content-box" }}
      className={`fixed inset-x-0 bottom-0 z-20 m-0 bg-background transition-transform duration-200 motion-reduce:transition-none ${sichtbar ? "translate-y-0" : "translate-y-[110%]"}`}
    >
      {/* 3568 (card 0.1.102 piece 9): so breit wie die erste Seite; der Knopf
          darin ab 768 px höchstens 420 px, in der Mitte. */}
      <div
        style={{ marginTop: -LEISTEN_AUSLAUF, backgroundImage: `linear-gradient(to top, var(--background) calc(100% - ${LEISTEN_AUSLAUF}px), transparent)` }}
        className="relative mx-auto w-full max-w-[1600px] flex justify-center px-3.5 pt-2.5 pb-3.5"
      >
        <AppKnopf inLeiste />
      </div>
    </div>
  );
}

/** Der Platz unten, den die Leiste braucht: ihre gemessene Höhe plus 16 px. */
const LEISTEN_PLATZ = { paddingBottom: "calc(var(--app-leiste-h, 106px) + 16px)" } as const;

// ── Dateien nach Art (3312ae, card 0.1.102 piece 6) ──────────────────────────

const BILD_ENDUNGEN = [".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"];
const VIDEO_ENDUNGEN = [".mp4", ".webm", ".mov"];
const hatEndung = (name: string, endungen: string[]) => endungen.some((e) => name.toLowerCase().endsWith(e));

/** Länge eines Films für Menschen („1:05“, „1:02:07“). */
function laenge(sekunden: number): string {
  const s = Math.round(sekunden);
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const r = String(s % 60).padStart(2, "0");
  return h > 0 ? `${h}:${String(m).padStart(2, "0")}:${r}` : `${m}:${r}`;
}

/** Der Speicher-Anbieter einer Datei („s3.example.com“) — leer, wenn die Adresse nicht taugt. */
function anbieter(url: string | null): string {
  try { return new URL(url ?? "").host; } catch { return ""; }
}

/**
 * Der Bild-Platzhalter (Glyph aus 0.1.26, `ImagePlaceholder`) — hier nachgezogen,
 * weil `ImageWithFallback` den Wortschatz der App mitbringt und der nicht in
 * dieses Bündel darf (vite.public.config.ts). Er schweigt für die
 * Sprachausgabe: die Stelle sagt es mit eigenem Text.
 */
function PlatzhalterGlyph({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 88 88" fill="none" stroke="currentColor" strokeLinejoin="round" strokeWidth="3.7"
      aria-hidden="true" className={`opacity-50 ${className ?? ""}`}>
      <rect x="16" y="16" width="56" height="56" rx="6" />
      <path d="m16 58 16-18 32 32" />
      <circle cx="53" cy="35" r="7" />
    </svg>
  );
}

/** Ein Bild vom Speicher des Hauses, erst nach dem Tipp gesetzt; kommt es nicht, steht der Platzhalter. */
function FremdBild({ src, alt, className, fehlerKlasse }: { src: string; alt: string; className: string; fehlerKlasse: string }) {
  const [fehler, setFehler] = useState(false);
  if (fehler) {
    return (
      <span className={`flex items-center justify-center ${fehlerKlasse}`}>
        <PlatzhalterGlyph className="w-full h-full max-w-[88px] max-h-[88px]" />
      </span>
    );
  }
  return <img src={src} alt={alt} referrerPolicy="no-referrer" onError={() => setFehler(true)} className={className} />;
}

/**
 * Die freigegebenen Dateien, nach Art sortiert (Aras, 3312y): Bilder als Raster
 * mit Vollbild, Videos als Spieler, alles andere zum Laden. Prüfsumme und
 * Siegel stehen nicht mehr auf der Seite — sie bleiben in den Daten und in der
 * App. Ein Bild auf dieser Seite sieht jeder im Netz; darum gibt der Gründer
 * weiterhin jede Datei einzeln frei, und nichts geht von selbst hinaus.
 *
 * Vor dem Antippen lädt nichts (3401, card 0.1.102 piece 6): jedes Bild und
 * jeder Film kommt vom Speicher des Gründers, und schon das Laden schickt dem
 * Anbieter die IP des Besuchers. Erst ein Tipp setzt die Quelle. Was geladen
 * ist, merkt sich nur dieser Besuch (Zustand der Komponente, nichts gespeichert).
 */
function DateienBaustein({ dateien }: { dateien: Download[] }) {
  const bilder = dateien.filter((d) => hatEndung(d.file_name, BILD_ENDUNGEN));
  const videos = dateien.filter((d) => hatEndung(d.file_name, VIDEO_ENDUNGEN));
  const zumLaden = dateien.filter((d) => !bilder.includes(d) && !videos.includes(d));
  const [gross, setGross] = useState<number | null>(null);
  const [geladen, setGeladen] = useState<ReadonlySet<string>>(() => new Set());
  const kachelRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const laden = (ids: string[]) => setGeladen((alt) => new Set([...alt, ...ids]));
  const allesDa = [...bilder, ...videos].every((d) => geladen.has(d.entry_id));

  const unterTitel = "text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-2";

  return (
    <div className="space-y-5">
      {bilder.length > 0 && (
        <div>
          <div className="flex items-center justify-between gap-2 mb-2">
            <p className={unterTitel.replace(" mb-2", "")}>{pageWord("pictures")}</p>
            {!allesDa && (
              <Button variant="secondary" size="sm" onClick={() => laden([...bilder, ...videos].map((d) => d.entry_id))}>
                {pageWord("loadAll")}
              </Button>
            )}
          </div>
          <div className="grid grid-cols-3 gap-1.5">
            {bilder.map((d, i) => {
              const da = geladen.has(d.entry_id);
              return (
                <button
                  key={d.entry_id}
                  ref={(el) => { kachelRefs.current[i] = el; }}
                  type="button"
                  onClick={() => (da ? setGross(i) : laden([d.entry_id]))}
                  aria-label={pageWord(da ? "view" : "loadItem", { title: d.title })}
                  className="relative aspect-square overflow-hidden rounded-xl bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  {da ? (
                    <>
                      <FremdBild src={d.public_url!} alt="" className="absolute inset-0 w-full h-full object-cover" fehlerKlasse="absolute inset-0 text-fg-muted p-6" />
                      {/* On its own surface (6748): on the scrim a white picture left 3:1. */}
                      <span className="absolute inset-x-0 bottom-0 flex p-1">
                        <MediaLabel className="min-w-0 text-[11px] font-semibold text-start">
                          <HouseText className="min-w-0 line-clamp-2 break-words">{d.title}</HouseText>
                        </MediaLabel>
                      </span>
                    </>
                  ) : (
                    <>
                      <span className="absolute inset-0 flex items-center justify-center text-fg-muted p-6">
                        <PlatzhalterGlyph className="w-full h-full max-w-[88px] max-h-[88px]" />
                      </span>
                      <HouseText className="absolute inset-x-0 bottom-0 p-1.5 text-[11px] font-semibold text-fg text-start line-clamp-2">
                        {d.title}
                      </HouseText>
                    </>
                  )}
                </button>
              );
            })}
          </div>
        </div>
      )}

      {videos.length > 0 && (
        <div className="space-y-3">
          <p className={unterTitel}>{pageWord("videos")}</p>
          {videos.map((d) => (
            <VideoKachel key={d.entry_id} datei={d} geladen={geladen.has(d.entry_id)} onLaden={() => laden([d.entry_id])} />
          ))}
        </div>
      )}

      {zumLaden.length > 0 && (
        <div className="space-y-2">
          <p className={unterTitel}>{pageWord("toDownload")}</p>
          {zumLaden.map((d) => (
            <div key={d.entry_id} className="flex items-center gap-3 bg-surface border border-line rounded-xl p-3">
              <span className="w-10 h-10 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
                <FileText size={18} aria-hidden="true" />
              </span>
              <div className="flex-1 min-w-0">
                <HouseText as="h3" className="text-sm font-bold break-words">{d.title}</HouseText>
                <p className="text-[11px] text-fg-muted break-all">{d.file_name} · {formatBytes(d.size_bytes)}</p>
              </div>
              <a
                href={d.public_url!}
                download={d.file_name}
                rel="noopener noreferrer"
                referrerPolicy="no-referrer"
                aria-label={pageWord("loadItem", { title: d.title })}
                className={buttonClasses({ variant: "primary", size: "sm", className: "gap-1.5 rounded-xl" })}
              >
                <Download size={14} aria-hidden="true" />
                {pageWord("download")}
              </a>
            </div>
          ))}
        </div>
      )}

      <p className="text-xs text-fg-muted">{pageWord("filesNote")}</p>

      {gross !== null && bilder[gross] && (
        <Vollbild
          bilder={bilder}
          index={gross}
          geladen={geladen}
          onLaden={(id) => laden([id])}
          onWechsel={setGross}
          onZu={() => {
            const zurueck = kachelRefs.current[gross];
            setGross(null);
            // Der Fokus geht dorthin zurück, wo er herkam.
            requestAnimationFrame(() => zurueck?.focus());
          }}
        />
      )}
    </div>
  );
}

/**
 * Ein Film auf der Seite. Vor dem Antippen nur eine schwarze Kachel mit Titel
 * und Größe — keine Quelle, also auch keine Kopfdaten vom Anbieter. Ein Tipp
 * lädt und startet ihn (der Tipp des Besuchers, kein Autoplay); kam er über
 * „Alle laden“, lädt er nur die Kopfdaten und wartet. Nie in Schleife.
 */
function VideoKachel({ datei, geladen, onLaden }: { datei: Download; geladen: boolean; onLaden: () => void }) {
  const [dauer, setDauer] = useState<number | null>(null);
  const [starten, setStarten] = useState(false);
  const spieler = useRef<HTMLVideoElement>(null);
  const groesseId = useId();

  useEffect(() => {
    if (geladen && starten) spieler.current?.play().catch(() => { /* der Spieler bleibt mit Bedienung stehen */ });
  }, [geladen, starten]);

  if (!geladen) {
    return (
      <button
        type="button"
        onClick={() => { setStarten(true); onLaden(); }}
        aria-label={pageWord("loadAndPlay", { title: datei.title })}
        aria-describedby={groesseId}
        className="relative block w-full aspect-video overflow-hidden rounded-xl bg-black focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
      >
        <span className="absolute inset-x-0 top-0 flex p-2">
          <MediaLabel className="min-w-0 text-xs font-semibold text-start">
            <Play size={12} className="shrink-0" aria-hidden="true" />
            <span className="min-w-0 break-words"><HouseText>{datei.title}</HouseText> · <span id={groesseId}>{formatBytes(datei.size_bytes)}</span></span>
          </MediaLabel>
        </span>
        <span className="absolute inset-0 m-auto w-14 h-14 rounded-full bg-white/10 text-white flex items-center justify-center">
          <Play size={24} aria-hidden="true" />
        </span>
      </button>
    );
  }

  return (
    <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
      <video
        ref={spieler}
        src={datei.public_url!}
        controls
        preload={starten ? "auto" : "metadata"}
        playsInline
        className="absolute inset-0 w-full h-full"
        aria-label={datei.title}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDauer(d);
        }}
      />
      {/* On its own surface (6748): on the scrim a bright film left 2.6:1. */}
      <span className="pointer-events-none absolute inset-x-0 top-0 flex p-2">
        <MediaLabel className="min-w-0 text-xs font-semibold">
          <Play size={12} className="shrink-0" aria-hidden="true" />
          <span className="min-w-0 break-words"><HouseText>{datei.title}</HouseText>{dauer !== null ? ` · ${laenge(dauer)}` : ` · ${formatBytes(datei.size_bytes)}`}</span>
        </MediaLabel>
      </span>
    </div>
  );
}

/**
 * Ein Bild groß, auf Schwarz: eingepasst, mit Titel, Zurück, Weiter, Laden und
 * Schließen (44 px). Escape schließt, die Pfeiltasten blättern; der Fokus steht
 * beim Öffnen auf „Schließen“ und geht beim Schließen zur Kachel zurück.
 *
 * Unter dem Bild die Angaben zur Datei (3401) — die einzige Stelle der Seite,
 * die den Speicher-Anbieter nennt. Blättert man auf ein noch nicht geladenes
 * Bild, steht in der Mitte der Platzhalter mit „Bild laden“, und „Laden“ unten
 * ist aus, bis es da ist.
 */
function Vollbild({ bilder, index, geladen, onLaden, onWechsel, onZu }: {
  bilder: Download[];
  index: number;
  geladen: ReadonlySet<string>;
  onLaden: (entryId: string) => void;
  onWechsel: (i: number) => void;
  onZu: () => void;
}) {
  const zuRef = useRef<HTMLButtonElement>(null);
  const d = bilder[index];
  const da = geladen.has(d.entry_id);
  const host = anbieter(d.public_url);
  const vor = index > 0 ? index - 1 : null;
  const nach = index < bilder.length - 1 ? index + 1 : null;

  useEffect(() => { zuRef.current?.focus(); }, []);
  useEffect(() => {
    // Von rechts nach links gelesen liegt „Zurück“ rechts.
    const [tasteVor, tasteNach] = pageDirection() === "rtl" ? ["ArrowRight", "ArrowLeft"] : ["ArrowLeft", "ArrowRight"];
    const taste = (e: KeyboardEvent) => {
      if (e.key === "Escape") onZu();
      else if (e.key === tasteVor && vor !== null) onWechsel(vor);
      else if (e.key === tasteNach && nach !== null) onWechsel(nach);
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, [vor, nach, onWechsel, onZu]);

  const leiseKnopf = "inline-flex items-center justify-center gap-1 min-h-11 min-w-11 px-3 rounded-full text-sm font-semibold text-white bg-white/10 hover:bg-white/20 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

  return (
    <div role="dialog" aria-modal="true" aria-label={d.title} className="fixed inset-0 z-50 bg-black flex flex-col">
      <div className="flex items-center gap-2 p-2">
        <HouseText as="p" className="flex-1 min-w-0 text-sm font-semibold text-white truncate px-2">{d.title}</HouseText>
        <button ref={zuRef} type="button" onClick={onZu} aria-label={pageWord("close")} className={leiseKnopf}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center p-2">
        {da ? (
          <FremdBild key={d.entry_id} src={d.public_url!} alt={d.title} className="max-w-full max-h-full object-contain" fehlerKlasse="w-24 h-24 text-white" />
        ) : (
          <div className="flex flex-col items-center gap-3 text-white">
            <PlatzhalterGlyph className="w-24 h-24" />
            <HouseText as="p" className="text-sm font-semibold text-center">{d.title}</HouseText>
            <button type="button" onClick={() => onLaden(d.entry_id)} className={leiseKnopf}>{pageWord("loadPicture")}</button>
          </div>
        )}
      </div>
      <div className="px-4 text-xs text-white space-y-0.5">
        <p className="break-all">{d.file_name} · {formatBytes(d.size_bytes)}</p>
        {d.updated_at && <p>{pageWord("sharedOn", { date: formatDate(d.updated_at) })}</p>}
        {host && (
          <p className="break-all">
            {pageWord("from", { host })} ·{" "}
            <a href={d.public_url!} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="underline underline-offset-2 inline-flex items-center min-h-11">
              {pageWord("directLink")}
            </a>
          </p>
        )}
      </div>
      <div className="flex items-center justify-between gap-2 p-3">
        <button type="button" disabled={vor === null} onClick={() => vor !== null && onWechsel(vor)} className={leiseKnopf}>
          <ChevronLeft size={18} className="rtl-mirror" aria-hidden="true" />{pageWord("back")}
        </button>
        {da ? (
          <a href={d.public_url!} download={d.file_name} rel="noopener noreferrer" referrerPolicy="no-referrer" className={leiseKnopf}>
            <Download size={16} aria-hidden="true" />{pageWord("download")}
          </a>
        ) : (
          <button type="button" disabled className={leiseKnopf}>
            <Download size={16} aria-hidden="true" />{pageWord("download")}
          </button>
        )}
        <button type="button" disabled={nach === null} onClick={() => nach !== null && onWechsel(nach)} className={leiseKnopf}>
          {pageWord("next")}<ChevronRight size={18} className="rtl-mirror" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/** Die Links des Hauses (3312o) — die einzige Stelle, an der eine Adresse ein Link wird. */
function LinkListe({ items }: { items: Array<{ title?: string; url?: string }> }) {
  return (
    <div className="space-y-1.5">
      {items.map((l, i) => {
        let host = "";
        try { host = new URL(l.url ?? "").hostname.replace(/^www\./, ""); } catch { return null; }
        return (
          <a
            key={i}
            href={l.url}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-3 min-h-14 px-2.5 py-2 bg-surface border border-line rounded-xl text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
          >
            <span className="w-10 h-10 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
              <Link2 size={18} aria-hidden="true" />
            </span>
            <span className="flex-1 min-w-0">
              <HouseText className="block text-sm font-semibold break-words">{l.title}</HouseText>
              <span className="block text-xs text-fg-muted break-all">{host}</span>
            </span>
            <ArrowUpRight size={16} className="text-accent shrink-0 rtl-mirror" aria-hidden="true" />
            <span className="sr-only">{pageWord("newTab")}</span>
          </a>
        );
      })}
    </div>
  );
}

function formatDate(iso: string): string {
  if (!iso) return "";
  try {
    const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
    return pageDate(d, { day: "2-digit", month: "long", year: "numeric" });
  } catch {
    return iso;
  }
}

/**
 * Fußzeilen-Verweis: gedämpft wie die Zeile ringsum, aber mit vollem Tap-Ziel
 * (**R5**). Ein Ort für alle Verweise der Fußzeile — ein zweiter Klassen-String
 * liefe von der gemessenen Farbe weg. Gemessen in
 * `public-space-farben.spec.ts`, das jede dieser Stellen namentlich erfasst:
 * 7,69:1 im dunklen und 7,14:1 im hellen Bild gegen 4,5:1 gefordert.
 */
const FUSS_LINK =
  'text-[11px] text-fg-muted underline underline-offset-2 inline-flex items-center min-h-[44px]';

/** Telefon und E-Mail im Kontakt (3312o): wie die Fußzeilen-Verweise, in Lesegröße. */
const KONTAKT_LINK =
  'text-sm text-fg-muted underline underline-offset-2 inline-flex items-center min-h-[44px]';

/**
 * Der Weg zu AREGOLANDS eigenen Rechtsseiten (1420ar).
 *
 * Er steht auf JEDER öffentlichen Haus-Seite: wer `aregoland.eu/<kürzel>`
 * besucht, ist auf UNSEREM Server. Das Impressum des Hauses sagt ihm, wer das HAUS verantwortet — nicht,
 * wer Aregoland betreibt. Diese Lücke kann kein Haus schließen, und keins soll
 * sie schließen müssen; sie ist unsere Pflicht, nicht die des Gründers.
 *
 * Bis hierher gab es den Weg nicht. Der einzige Verweis der Fußzeile sprang in
 * den Datenschutz-BAUSTEIN des Hauses — und stand dort „Datenschutz kommt
 * Bald.", las ein Besucher auf `aregoland.de`, Aregoland habe keine
 * Datenschutzerklärung. Die gibt es unter `/datenschutz` längst; von der Seite
 * aus kam nur niemand hin (gemessen in 1420aq).
 *
 * ZWEI SACHEN, ZWEI VERANTWORTLICHE — und die Beschriftung trägt das. Der
 * Haus-Verweis heißt „Datenschutz dieses Hauses", unserer „Datenschutz von
 * Aregoland". Der Zusatz steht ausdrücklich IM LINKTEXT und nicht nur im Satz
 * davor: eine Sprachausgabe liest Verweise auch einzeln und außerhalb ihres
 * Satzes vor, und zwei Verweise namens „Datenschutz" mit verschiedenen Zielen
 * wären dort nicht auseinanderzuhalten (WCAG 2.4.4).
 *
 * Die Ziele sind statische Dateien an eigenen `location =`-Zeilen
 * (`deploy/nginx/aregoland.conf`) im selben `server`-Block wie `/<kürzel>` und
 * die Wurzel. Sie gelten damit auf allen drei Wurzel-Domains, brauchen kein
 * Konto und hängen an keinem Baustein — auch nicht daran, ob das Haus gerade
 * trägt.
 */
// 3400t: absolute — die Seite steht auch auf dem Knoten eines Hauses, unter
// dessen eigener Adresse; dort gibt es Aregolands Rechtsseiten nicht.
const AREGOLAND_WURZEL = "https://aregoland.eu";
const PLATTFORM_RECHTSSEITEN = [
  { href: `${AREGOLAND_WURZEL}/impressum`, text: 'imprintOf' },
  { href: `${AREGOLAND_WURZEL}/datenschutz`, text: 'privacyOf' },
  // 1718: DSA Art. 14 — wer hier ohne Konto landet, erreicht die Hilfe der App
  // nicht; die Bedingungen müssen trotzdem dastehen.
  { href: `${AREGOLAND_WURZEL}/nutzungsbedingungen`, text: 'termsOf' },
] as const satisfies ReadonlyArray<{ href: string; text: PageWord }>;

/**
 * Die Fußzeile der Seite. Sie trägt den Verweis auf Aregolands eigene
 * Rechtsseiten (§ 5 DDG, Art. 13 DSGVO) — UNSERE Pflicht und nicht die des
 * Gründers, darum steht er ohne Bedingung da. Das Einzige, was hier vom Gründer
 * abhängt, ist der Verweis auf SEINEN eigenen Datenschutz-Abschnitt.
 */
function Fusszeile({
  hausName,
  hatDatenschutz,
}: {
  hausName: string;
  /** Ob es den Datenschutz-Abschnitt wirklich gibt — sonst steht kein Verweis. */
  hatDatenschutz: boolean;
}) {
  return (
    <div className="mt-8 border-t border-line px-4 lg:px-8 py-5">
      <div className="flex items-center gap-3 flex-wrap">
        <p className="text-[11px] text-fg-muted">© <HouseText>{hausName}</HouseText></p>
        {/* Ein Verweis steht nur da, wenn er trägt. Ein Link auf einen
            Abschnitt, den es nicht gibt, wäre ein „geht nicht" ohne Grund
            (**P14**) — und auf einer Seite, an der fast nichts an ist, wären
            das die meisten. */}
        {/* 3312az: Impressum und Rechtstexte des Hauses stehen in „Rechtliches“
            (`#recht`). Das Impressum ist damit von jeder Seite aus einen Tipp
            weit — auch aus jedem Fenster (§ 5 DDG: unmittelbar erreichbar). */}
        <a href="#recht" className={FUSS_LINK}>
          {pageWord("imprintHouse")}
        </a>
        {hatDatenschutz && (
          <a href="#recht" className={FUSS_LINK}>
            {pageWord("privacyHouse")}
          </a>
        )}
        {/* 3400 (card 0.1.104 ①): wer etwas auf dieser Seite sieht, das nicht
            in Ordnung ist, meldet es — ohne Konto, an den Gründer und/oder an
            uns. In der Zeile des Hauses, denn die Meldung geht an das Haus. */}
        <a href="#melden" className={FUSS_LINK}>
          {pageWord("reportContent")}
        </a>
      </div>

      {/* Unsere eigene Angabe — sie steht IMMER, an keine Bedingung geknüpft.
          Der Haus-Verweis darüber hängt daran, ob es den Abschnitt gibt; dieser
          hier darf das nicht, sonst fehlte er genau auf der fast leeren Seite,
          die am ersten Tag der Normalfall ist. */}
      <div className="flex items-center gap-x-3 flex-wrap">
        <p className="text-[11px] text-fg-muted">{pageWord("runsOn")}</p>
        {PLATTFORM_RECHTSSEITEN.map((seite) => (
          <a key={seite.href} href={seite.href} className={FUSS_LINK}>
            {pageWord(seite.text)}
          </a>
        ))}
      </div>
    </div>
  );
}

/**
 * 3400 (card 0.1.104 ⑥): die Fußzeile einer Seite, die AREGOLAND selbst gehört
 * — die Prüfseite `aregoland.eu/echtheit`. Kein Haus, also nur unsere Zeile.
 */
/** `report` (7240): „Inhalt melden“ to „Schreib uns“, on a page of ours that shows what people wrote. */
export function AregolandFusszeile({ report = false }: { report?: boolean }) {
  return (
    <div className="mt-8 border-t border-line px-4 py-5">
      <div className="flex items-center gap-x-3 flex-wrap">
        <p className="text-[11px] text-fg-muted">© Aregoland</p>
        {PLATTFORM_RECHTSSEITEN.map((seite) => (
          <a key={seite.href} href={seite.href} className={FUSS_LINK}>
            {pageWord(seite.text)}
          </a>
        ))}
        {report && <a href="/support" className={FUSS_LINK}>{pageWord("reportContent")}</a>}
      </div>
    </div>
  );
}

// ── Die erste Seite bleibt kurz (3312az, card 0.1.102 piece 7) ──────────────

/**
 * Wie der Besucher die Kacheln sehen will — groß mit Vorschau oder klein.
 * Nur in diesem Browser: kein Konto, kein Server, kein Cookie.
 */
const KACHEL_GROESSE_KEY = localKey("aregoland_public_kachel_groesse", {
  stays: "device",
  why: "Eine Ansichts-Wahl des Besuchers einer öffentlichen Haus-Seite — nur in diesem Browser, ohne Konto, nichts geht an einen Server.",
});

/** Ein Bereich der Seite: oben offen, als Kachel, oder allein in seinem Fenster. */
interface Bereich {
  /** Zugleich die Adresse des Fensters: `#<id>`. */
  id: string;
  titel: string;
  /** Der feste Name, der mit einer Meldung gespeichert wird — fehlt er, ist `titel` das Wort des Hauses (6785). */
  gespeichert?: string;
  /** Die Überschrift, wenn er oben offen steht — `null`: keine (Willkommen ohne eigene). */
  ueberschrift: string | null;
  ton: SectionTileTone;
  icon: LucideIcon;
  vorschau: string;
  /** Die Vorschau sind Worte der Seite, nicht des Hauses. */
  vorschauFest?: boolean;
  anzahl?: number;
  offen: boolean;
  inhalt: React.ReactNode;
}

/** Welches Fenster die Adresse verlangt. Alte Anker der Rechtstexte führen nach „Rechtliches“. */
function fensterAusAdresse(): string {
  if (typeof location === "undefined") return "";
  let roh = "";
  try { roh = decodeURIComponent(location.hash.slice(1)); } catch { return ""; }
  return roh.startsWith("recht") ? "recht" : roh;
}

const VORSCHAU = "mt-0.5 text-xs text-fg-muted leading-snug line-clamp-2 break-words";

/** Die zugeklappten Bereiche als Kacheln — so viele je Reihe, wie Platz ist. */
function Kacheln({ bereiche, gross, onGroesse, onOeffne, kachelRefs }: {
  bereiche: Bereich[];
  gross: boolean;
  onGroesse: (gross: boolean) => void;
  onOeffne: (id: string) => void;
  kachelRefs: React.MutableRefObject<Record<string, HTMLButtonElement | null>>;
}) {
  // Sichtbar 36 px hoch, getroffen 44 px: der unsichtbare Rand oben und unten
  // liegt über nichts anderem (0.3).
  // Kein `overflow-hidden` an der Gruppe: es schnitte genau diesen Rand ab.
  const wahl = (an: boolean, seite: "s" | "e") =>
    `relative min-h-9 px-3 text-xs ${seite === "s" ? "rounded-s-full" : "rounded-e-full"} before:absolute before:inset-x-0 before:-inset-y-1 before:content-[''] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${an ? "bg-accent-soft text-accent font-semibold" : "text-fg-muted"}`;
  return (
    <section aria-label={pageWord("sections")} className="min-w-0">
      <div className="flex items-center justify-between mb-2">
        <p className="text-xs text-fg-muted">{pageWord("sections")}</p>
        <div role="group" aria-label={pageWord("tileSize")} className="inline-flex border border-line-strong rounded-full">
          <button type="button" aria-pressed={gross} onClick={() => onGroesse(true)} className={wahl(gross, "s")}>{pageWord("big")}</button>
          <button type="button" aria-pressed={!gross} onClick={() => onGroesse(false)} className={wahl(!gross, "e")}>{pageWord("small")}</button>
        </div>
      </div>
      <div
        className="grid gap-2"
        style={{ gridTemplateColumns: `repeat(auto-fill, minmax(${gross ? 150 : 104}px, 1fr))` }}
      >
        {bereiche.map((b) => (
          <button
            key={b.id}
            ref={(el) => { kachelRefs.current[b.id] = el; }}
            type="button"
            onClick={() => onOeffne(b.id)}
            data-kachel={b.id}
            className={`flex flex-col items-start text-start bg-surface border border-line rounded-2xl p-3 text-fg focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent ${gross ? "min-h-28" : "min-h-[84px]"}`}
          >
            <SectionTile icon={b.icon} tone={b.ton} className={gross ? "w-[34px] h-[34px] rounded-lg" : "w-[30px] h-[30px] rounded-lg"} />
            <span className={`mt-2 font-semibold break-words ${gross ? "text-sm" : "text-[13px]"}`}>
              {b.gespeichert ? b.titel : <HouseText>{b.titel}</HouseText>}
              {b.anzahl !== undefined && (
                <span className="ms-1.5 inline-block align-middle px-2 py-0.5 text-[10px] font-semibold rounded-full bg-surface-2 text-fg-muted">
                  {pageNumber(b.anzahl)}
                </span>
              )}
            </span>
            {gross && b.vorschau && (
              b.vorschauFest
                ? <span className={VORSCHAU}>{b.vorschau}</span>
                : <HouseText className={VORSCHAU}>{b.vorschau}</HouseText>
            )}
          </button>
        ))}
      </div>
    </section>
  );
}

export default function PublicSpace({ slug, schreibUns, vorgelegt }: {
  slug: string;
  /**
   * 3480 (card 2.3.10): „Schreib uns“ an UNSEREN Support — `offen` auf
   * `aregoland.eu/support` und `/hilfe`, `kachel` auf unserer eigenen Wurzel.
   * Entschieden in public-main.tsx; jedes andere Haus (auch auf seiner
   * eigenen Domain oder seinem Knoten) bekommt den Bereich nicht.
   */
  schreibUns?: "offen" | "kachel";
  /**
   * 6785: die Antwort des Knotens liegt schon vor (Szenario
   * `house.public-page-words`) — nichts wird geholt, und statt der Adresse sagt
   * dieser Wert, welches Fenster offen steht. `data: null`: kein Haus.
   */
  vorgelegt?: { data: PublicSpaceData | null; fenster: string };
}) {
  const [data, setData] = useState<PublicSpaceData | null>(vorgelegt?.data ?? null);
  // 3400: when the page was loaded — a saved report names the second it was seen.
  const [gesehen, setGesehen] = useState(0);
  const [loading, setLoading] = useState(!vorgelegt);
  const [error, setError] = useState<string | null>(null);

  const ausDerAdresse = !vorgelegt;
  useEffect(() => {
    if (!ausDerAdresse) return;
    let cancelled = false;
    setLoading(true);
    setError(null);
    fetch(`/public-space/${encodeURIComponent(slug)}`)
      .then(async (r) => {
        if (cancelled) return;
        if (r.status === 404) { setError("not_found"); return; }
        if (!r.ok) { setError("server_error"); return; }
        const json: PublicSpaceData = await r.json();
        setData(json);
        setGesehen(Date.now());
      })
      .catch(() => { if (!cancelled) setError("network_error"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [slug, ausDerAdresse]);

  // 3312az: ein Bereich als eigenes Fenster — die Adresse `#<bereich>` sagt
  // welches. Zurück im Browser führt auf die erste Seite, ein Gründer kann
  // direkt auf `…#termine` verweisen.
  const [fenster, setFenster] = useState(() => vorgelegt?.fenster ?? fensterAusAdresse());
  const [gross, setGross] = useState(() => readLocal(KACHEL_GROESSE_KEY) !== "klein");
  const vonDerSeite = useRef(false);
  const seitenScroll = useRef(0);
  const zuletztOffen = useRef("");
  const kachelRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const fensterTitelRef = useRef<HTMLHeadingElement>(null);

  useEffect(() => {
    if (!ausDerAdresse) return;
    const folge = () => setFenster(fensterAusAdresse());
    window.addEventListener("hashchange", folge);
    return () => window.removeEventListener("hashchange", folge);
  }, [ausDerAdresse]);

  // Ins Fenster: nach oben, der Fokus auf seinen Titel. Zurück: dorthin, wo
  // man war, und der Fokus wieder auf die Kachel, von der man kam.
  useEffect(() => {
    if (!ausDerAdresse) return;
    if (fenster) {
      zuletztOffen.current = fenster;
      window.scrollTo(0, 0);
      fensterTitelRef.current?.focus();
    } else if (zuletztOffen.current) {
      const id = zuletztOffen.current;
      zuletztOffen.current = "";
      if (vonDerSeite.current) window.scrollTo(0, seitenScroll.current);
      vonDerSeite.current = false;
      kachelRefs.current[id]?.focus({ preventScroll: true });
    }
  }, [fenster, ausDerAdresse]);

  const oeffne = (id: string) => {
    vonDerSeite.current = true;
    seitenScroll.current = window.scrollY;
    window.location.hash = id;
  };
  const zurueck = () => {
    if (vonDerSeite.current) { window.history.back(); return; }
    // Direkt über `…#bereich` gekommen: es gibt kein „davor“ auf dieser Seite.
    window.history.replaceState(null, "", window.location.pathname + window.location.search);
    setFenster("");
  };
  const setzeGroesse = (g: boolean) => {
    setGross(g);
    writeLocalBackground(KACHEL_GROESSE_KEY, g ? "gross" : "klein");
  };

  // 4458k: the e-mail link's rule lives in the small page module — loaded
  // only when the page shows an address; until it stands the address is text.
  usePageCore(!!data?.site?.blocks?.kontakt?.email);

  if (loading) {
    return (
      <div className="min-h-screen bg-background text-fg font-sans flex items-center justify-center">
        <p className="text-sm text-fg-muted">{pageWord("loading")}</p>
      </div>
    );
  }

  // 2945: A failed load is said as such BEFORE the not-found guard. With the
  // error checked after it, `data` was always null on a network or server
  // error, so a visitor on a flaky line or during a 5xx read "Diese Seite
  // existiert nicht" for a page that exists.
  if (error === "network_error" || error === "server_error") {
    return (
      <div className="min-h-screen bg-background text-fg font-sans flex flex-col items-center justify-center px-6 text-center">
        <p className="text-sm text-fg-muted">{pageWord("loadFailed")}</p>
      </div>
    );
  }

  if (error === "not_found" || !data || !data.space) {
    return (
      <div className="min-h-screen bg-background text-fg font-sans flex flex-col items-center justify-center px-6 text-center">
        <div className="w-16 h-16 rounded-full bg-danger-soft flex items-center justify-center mb-4">
          <Globe size={28} className="text-danger" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold mb-2">{pageWord("notFound")}</h1>
        <a href={AREGOLAND_WURZEL} className="mt-6 text-sm text-accent hover:text-accent underline">{pageWord("backToAregoland")}</a>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-background text-fg font-sans flex flex-col items-center justify-center px-6 text-center">
        <p className="text-sm text-fg-muted">{pageWord("loadFailed")}</p>
      </div>
    );
  }

  const { space, impressum, events } = data;
  // 6785: was das Haus geschrieben hat, spricht die Sprache des Hauses.
  const gerahmt = (seite: React.ReactNode) => (
    <HouseLanguage.Provider value={space.language || undefined}>{seite}</HouseLanguage.Provider>
  );
  const blocks = data.site?.blocks ?? {};
  // Ein Server ohne die Card-6.94-Welle liefert das Feld noch nicht — dann ist
  // der Bereich leer statt kaputt.
  const downloads = data.downloads ?? [];
  const now = Date.now();
  const upcomingEvents = events
    .map((e) => ({ ...e, ts: Date.parse(`${e.event_date}T${e.event_time ?? "00:00"}`) }))
    .filter((e) => Number.isFinite(e.ts))
    // The server sends every public event; "Termine" shows what is still to
    // come. An event stays listed through its day; a recurring one (rrule)
    // stays, since its next date is not computed here.
    .filter((e) => !!e.rrule || Date.parse(`${e.event_date}T23:59:59`) >= now)
    .sort((a, b) => a.ts - b.ts);

  // Termine und Dateien haben ihre eigenen Wege zum Knoten und ihren eigenen
  // Schalter im Haus. Sie stehen auf der
  // Seite, wenn der Gründer den Baustein eingeschaltet hat UND wirklich etwas
  // freigegeben ist — ein eingeschalteter, aber leerer Abschnitt wäre wieder
  // die „0 öffentlich"-Kachel, die hier gerade verschwunden ist.
  const zeigeTermine = !!blocks.termine && upcomingEvents.length > 0;
  // 3312o: „Zur App“ und die Programme darin. Ein Programm steht in der Karte
  // nur, wenn „Dateien“ an ist und die Datei einen offenen Link hat — sonst ist
  // die Karte nur der Knopf, nie eine leere Fläche.
  const zeigeApp = !!blocks.app;
  const programme = blocks.dateien ? downloads.filter((d) => !!d.public_url) : [];
  const linkEintraege = (blocks.links?.items ?? []).filter((l) => !!l.title?.trim() && !!l.url);
  // 3312ab: „Haus beitreten“ nur mit allen drei Angaben, und nur mit einer
  // Einladung in unserer Form — der Server filtert schon, hier steht der zweite Riegel.
  const b = blocks.beitreten;
  const beitreten = b && b.heading?.trim() && b.text?.trim()
    && /^https:\/\/app\.aregoland\.eu\/\?invite=[A-HJ-NP-Z2-9]{6}$/.test(b.invite ?? "")
    ? b : null;
  // 3312ae: eine Datei ohne offenen Link steht gar nicht da — „Nur in der App
  // zu laden“ war ein Satz, mit dem ein Besucher nichts anfangen kann.
  const offeneDateien = downloads.filter((d) => !!d.public_url);
  const zeigeDateien = !!blocks.dateien && offeneDateien.length > 0;

  // Was im Kopf unter dem Namen steht. Fehlt es, fällt die ganze Zeile weg,
  // statt als leerer Absatz Platz zu nehmen. Keine Adresse: die Seite steht
  // unter der Domain ihres Knotens, eine Adresse bei Aregoland gibt es nicht.
  const zeigeZahl = !!data.show_member_count && typeof space.member_count === "number";

  const rechtstexte = ([
    ["recht:datenschutz", pageWord("privacy")],
    ["recht:agb", pageWord("terms")],
    ["recht:widerruf", pageWord("withdrawal")],
  ] as const).filter(([id]) => (blocks[id]?.text ?? "").trim().length > 0);

  // 3312az: „oben offen“ entscheidet der Gründer je Baustein; ohne Angabe steht
  // nur Willkommen offen. Spiegel von `siteBlockOffen` (space-site-publish.ts).
  const offen = (id: string) =>
    typeof blocks[id]?.open === "boolean" ? !!blocks[id]!.open : id === "willkommen";

  // ── Die Bereiche, in fester Reihenfolge ────────────────────────────────────
  // Nur MIT Inhalt (1435): ein eingeschalteter, aber leerer Baustein steht
  // weder offen noch als Kachel da.
  const bereiche: Bereich[] = [];

  // 3480: „Schreib uns“ — nur auf unserem eigenen Haus (Wurzel, /support, /hilfe).
  if (schreibUns) {
    bereiche.push({
      id: "schreiben", titel: pageWord("writeUs"), gespeichert: "Schreib uns", ueberschrift: pageWord("writeUs"), ton: "blue", icon: Mail,
      vorschau: pageWord("writeUsPreview"), vorschauFest: true, offen: schreibUns === "offen",
      inhalt: <SchreibUns />,
    });
  }

  if (blocks.willkommen?.heading || blocks.willkommen?.text) {
    bereiche.push({
      id: "willkommen", titel: blocks.willkommen.heading || pageWord("welcome"),
      gespeichert: blocks.willkommen.heading ? undefined : "Willkommen",
      ueberschrift: blocks.willkommen.heading || null, ton: "teal", icon: Home,
      vorschau: blocks.willkommen.text ?? "", offen: offen("willkommen"),
      inhalt: blocks.willkommen.text ? <Absaetze text={blocks.willkommen.text} /> : null,
    });
  }

  if (linkEintraege.length > 0) {
    bereiche.push({
      id: "links", titel: pageWord("links"), gespeichert: "Links", ueberschrift: pageWord("links"), ton: "blue", icon: Link2,
      vorschau: linkEintraege.map((l) => l.title).join(" · "), offen: offen("links"),
      inhalt: <LinkListe items={linkEintraege} />,
    });
  }

  if (blocks.angebot && (blocks.angebot.items?.length ?? 0) > 0) {
    // 3312x: die eigene Überschrift des Hauses, sonst wie bisher.
    const eigene = blocks.angebot.heading?.trim();
    const titel = eigene || pageWord("offer");
    bereiche.push({
      id: "angebot", titel, gespeichert: eigene ? undefined : "Was wir machen", ueberschrift: titel, ton: "amber", icon: Star,
      vorschau: blocks.angebot.items!.map((e) => e.title).filter(Boolean).join(" · "), offen: offen("angebot"),
      inhalt: (
        <div className="space-y-2">
          {blocks.angebot.items!.map((eintrag, i) => (
            <div key={i} className="bg-surface border border-line rounded-xl p-4">
              {eintrag.title && <HouseText as="h3" className="text-sm font-bold mb-1">{eintrag.title}</HouseText>}
              {eintrag.text && <Absaetze text={eintrag.text} />}
            </div>
          ))}
        </div>
      ),
    });
  }

  // 3312ab (card 0.1.102 piece 5): der Weg ins Haus — nur mit allen drei
  // Angaben. Knopf-Beschriftung und die Zeilen darunter stehen fest:
  // Beitritte nimmt der Gründer immer von Hand an (6.7).
  if (beitreten) {
    bereiche.push({
      id: "beitreten", titel: beitreten.heading!, ueberschrift: beitreten.heading!, ton: "violet", icon: UserPlus,
      vorschau: pageWord("joinHouse"), vorschauFest: true, offen: offen("beitreten"),
      inhalt: (
        <>
          <div className="mb-3"><Absaetze text={beitreten.text!} /></div>
          <a
            href={beitreten.invite}
            className={buttonClasses({ variant: "primary", size: "md", block: true, className: "gap-2" })}
          >
            <UserPlus size={16} aria-hidden="true" />
            {pageWord("joinHouse")}
          </a>
          <p className="text-xs text-fg-muted text-center mt-2">
            {pageWord("joinByHand")}
          </p>
          <p className="text-[11.5px] text-fg-muted text-center mt-0.5">{pageWord("opensApp")}</p>
        </>
      ),
    });
  }

  const k = blocks.kontakt;
  if (k && (k.address || k.phone || k.email || k.hours)) {
    bereiche.push({
      id: "kontakt", titel: pageWord("contact"), gespeichert: "Kontakt", ueberschrift: pageWord("contact"), ton: "blue", icon: MapPin,
      vorschau: [k.address?.split("\n")[0], k.phone, k.email].filter(Boolean).join(" · "), offen: offen("kontakt"),
      inhalt: (
        <div className="bg-surface border border-line rounded-xl p-4 space-y-3">
          {k.address && (
            <div>
              <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">{pageWord("address")}</p>
              <HouseText as="p" className="text-sm text-fg-muted whitespace-pre-line">{k.address}</HouseText>
            </div>
          )}
          {k.phone && (
            <div>
              <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">{pageWord("phone")}</p>
              {/* 3312o: Telefon und E-Mail sind Felder, kein Freitext —
                  darum ein Link, ohne Ausnahme von „Text bleibt Text“.
                  6188: only when a dialable number is left (ContactPhone). */}
              <ContactPhone phone={k.phone} linkClassName={KONTAKT_LINK} />
            </div>
          )}
          {k.email && (
            <div>
              <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1 flex items-center gap-1">
                <MessageSquare size={10} aria-hidden="true" />{pageWord("email")}
              </p>
              {/* 3347r: linked only as ONE plain address — a field with
                  `?cc=…` or a second recipient stays text (mailto-href.ts). */}
              {mailtoHref(k.email) ? (
                <a href={mailtoHref(k.email)!} className={`${KONTAKT_LINK} break-all`}>
                  {k.email}
                </a>
              ) : (
                <p className="text-sm text-fg-muted break-all">{k.email}</p>
              )}
            </div>
          )}
          {k.hours && (
            <div>
              <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1 flex items-center gap-1">
                <Clock size={10} aria-hidden="true" />{pageWord("hours")}
              </p>
              <HouseText as="p" className="text-sm text-fg-muted whitespace-pre-line">{k.hours}</HouseText>
            </div>
          )}
        </div>
      ),
    });
  }

  if (blocks.news && (blocks.news.items?.length ?? 0) > 0) {
    const erster = blocks.news.items![0];
    bereiche.push({
      id: "news", titel: pageWord("news"), gespeichert: "Neuigkeiten", ueberschrift: pageWord("news"), ton: "violet", icon: Newspaper,
      anzahl: blocks.news.items!.length,
      vorschau: [erster.title, erster.date && formatDate(erster.date)].filter(Boolean).join(" · "), offen: offen("news"),
      inhalt: (
        <div className="space-y-3">
          {blocks.news.items!.map((beitrag, i) => (
            <article key={i} className="bg-surface border border-line rounded-xl p-4">
              {beitrag.date && (
                <p className="text-[11px] text-accent mb-1.5 flex items-center gap-1.5">
                  <Calendar size={11} aria-hidden="true" />
                  {formatDate(beitrag.date)}
                </p>
              )}
              {beitrag.title && <HouseText as="h3" className="text-sm font-bold mb-1">{beitrag.title}</HouseText>}
              {beitrag.text && <Absaetze text={beitrag.text} />}
            </article>
          ))}
        </div>
      ),
    });
  }

  if (zeigeTermine) {
    const naechster = upcomingEvents[0];
    bereiche.push({
      id: "termine", titel: pageWord("events"), gespeichert: "Termine", ueberschrift: pageWord("events"), ton: "pink", icon: Calendar,
      anzahl: upcomingEvents.length,
      vorschau: pageWord("nextEvent", { title: naechster.title, date: formatDate(naechster.event_date) }), vorschauFest: true, offen: offen("termine"),
      inhalt: (
        <div className="space-y-3">
          {upcomingEvents.map((ev) => (
            <div key={ev.post_id} className="bg-surface border border-line rounded-xl p-4">
              <div className="flex items-center gap-2 mb-1.5 text-xs text-icon-pink">
                <Calendar size={12} aria-hidden="true" />
                <span>{formatDate(ev.event_date)}</span>
                {ev.event_time && (
                  <>
                    <span className="mx-1 text-fg-muted">·</span>
                    <Clock size={11} aria-hidden="true" />
                    <span>{ev.event_time}{ev.event_end_time ? ` – ${ev.event_end_time}` : ""}</span>
                  </>
                )}
              </div>
              <HouseText as="h3" className="text-sm font-bold mb-1">{ev.title}</HouseText>
              {ev.event_location && (
                <p className="text-[11px] text-fg-muted mb-2 flex items-center gap-1">
                  <MapPin size={10} aria-hidden="true" /><HouseText>{ev.event_location}</HouseText>
                </p>
              )}
              {ev.description && (
                <HouseText as="p" className="text-xs text-fg-muted leading-relaxed whitespace-pre-line">{ev.description}</HouseText>
              )}
            </div>
          ))}
        </div>
      ),
    });
  }

  // Dateien — Card 6.94. Was hier steht, hat der GRÜNDER Datei für Datei
  // freigegeben; eine Ableitung aus der Raum-Sicht gibt es nicht. Seit 3312ae
  // nach Art: Bilder, Videos, Zum Laden (card 0.1.102 piece 6).
  if (zeigeDateien) {
    const nBilder = offeneDateien.filter((d) => hatEndung(d.file_name, BILD_ENDUNGEN)).length;
    const nVideos = offeneDateien.filter((d) => hatEndung(d.file_name, VIDEO_ENDUNGEN)).length;
    const nLaden = offeneDateien.length - nBilder - nVideos;
    bereiche.push({
      id: "dateien", titel: pageWord("files"), gespeichert: "Dateien", ueberschrift: pageWord("files"), ton: "indigo", icon: Package,
      vorschau: [
        nBilder > 0 && pageWord("pictureCount", { n: nBilder }),
        nVideos > 0 && pageWord("videoCount", { n: nVideos }),
        nLaden > 0 && pageWord("downloadCount", { n: nLaden }),
      ].filter(Boolean).join(" · "),
      vorschauFest: true,
      offen: offen("dateien"),
      inhalt: <DateienBaustein dateien={offeneDateien} />,
    });
  }

  // „Rechtliches“ (Aras, 3312aw): Impressum und die Rechtstexte in EINER Kachel,
  // nie oben offen. Das Impressum steht IMMER — eine Seite unter unserer Domain
  // ohne Verantwortlichen gibt es nicht (§ 5 DDG); es ist damit auch das, was
  // von einer Seite übrig bleibt, an der sonst nichts an ist.
  const impressumKasten = (
    <>
      <div className="bg-surface border border-line rounded-xl p-5 space-y-4">
        <div>
          <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">{pageWord("responsible")}</p>
          <HouseText as="p" className="text-sm text-fg-muted whitespace-pre-line">{impressum.name}</HouseText>
        </div>
        <div>
          <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">{pageWord("address")}</p>
          <HouseText as="p" className="text-sm text-fg-muted whitespace-pre-line">{impressum.address}</HouseText>
        </div>
        <div>
          <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1 flex items-center gap-1">
            <MessageSquare size={10} aria-hidden="true" />{pageWord("contact")}
          </p>
          <HouseText as="p" className="text-sm text-fg-muted whitespace-pre-line">{impressum.contact}</HouseText>
        </div>
        {impressum.vertretung && (
          <div>
            <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">{pageWord("representedBy")}</p>
            <HouseText as="p" className="text-sm text-fg-muted whitespace-pre-line">{impressum.vertretung}</HouseText>
          </div>
        )}
        {impressum.register && (
          <div>
            <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">{pageWord("register")}</p>
            <HouseText as="p" className="text-sm text-fg-muted whitespace-pre-line">{impressum.register}</HouseText>
          </div>
        )}
        {/* „Umsatzsteuer", nicht „USt-IdNr." (1435): die haeufigste wahre
            Angabe kleiner Haeuser ist eine VERNEINUNG — „Kleinunternehmer
            nach § 19 UStG, keine Umsatzsteuer-Identifikationsnummer".
            Unter einer Ueberschrift, die eine Nummer ankuendigt, stuende
            sie schief. Die neutrale Ueberschrift traegt beides. */}
        {impressum.ustid && (
          <div>
            <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">{pageWord("vat")}</p>
            <HouseText as="p" className="text-sm text-fg-muted whitespace-pre-line">{impressum.ustid}</HouseText>
          </div>
        )}
      </div>
      <NoticeBox tone="info" className="mt-3">
        {pageWord("platformOnly")}
      </NoticeBox>
    </>
  );
  bereiche.push({
    id: "recht", titel: pageWord("legal"), gespeichert: "Rechtliches", ueberschrift: pageWord("legal"), ton: "green", icon: FileText,
    vorschau: [pageWord("imprint"), ...rechtstexte.map(([, titel]) => titel)].join(" · "), vorschauFest: true, offen: false,
    inhalt: (
      <div className="space-y-8">
        <section>
          <BlockTitel>{pageWord("imprint")}</BlockTitel>
          {impressumKasten}
        </section>
        {rechtstexte.map(([id, titel]) => (
          <section key={id} id={id.replace(":", "-")}>
            <BlockTitel>{titel}</BlockTitel>
            <LangerText text={blocks[id]!.text!} titel={titel} />
          </section>
        ))}
      </div>
    ),
  });

  const fussZeile = (
    // Die Fußzeile steht auf JEDER Seite und in jedem Fenster: der Verweis auf
    // unsere Rechtsseiten ist unsere Pflicht, nicht die des Gründers, und hängt
    // darum an keiner Bedingung.
    <Fusszeile
      hausName={space.name}
      hatDatenschutz={rechtstexte.some(([id]) => id === "recht:datenschutz")}
    />
  );

  // ── „Inhalt melden“ (3400, card 0.1.104 ②/③) — ein Fenster der Seite ───────
  if (fenster === "melden") {
    return gerahmt(
      <div className="min-h-screen bg-background text-fg font-sans">
        <div className="mx-auto max-w-[960px]">
          <PageReportWindow
            data={data as unknown as PageData}
            seenAt={gesehen || Date.now()}
            slug={data.slug || slug}
            houseName={space.name}
            bereiche={bereiche.map((b) => ({ id: b.id, titel: b.titel, gespeichert: b.gespeichert ?? b.titel }))}
            onZurueck={zurueck}
          />
          {fussZeile}
        </div>
      </div>
    );
  }

  // ── Ein Bereich allein, in seinem Fenster ──────────────────────────────────
  const imFenster = bereiche.find((b) => b.id === fenster);
  if (imFenster) {
    return gerahmt(
      <div className="min-h-screen bg-background text-fg font-sans" style={zeigeApp ? LEISTEN_PLATZ : undefined}>
        <div className="mx-auto max-w-[960px]">
          <div className="sticky top-0 z-10 bg-background border-b border-line flex items-center gap-1 px-1.5 py-1">
            <button
              type="button"
              onClick={zurueck}
              aria-label={pageWord("back")}
              className="w-11 h-11 rounded-full flex items-center justify-center text-fg hover:bg-fg/10 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ArrowLeft size={20} className="rtl-mirror" aria-hidden="true" />
            </button>
            <h1 ref={fensterTitelRef} tabIndex={-1} className="text-lg font-bold text-fg truncate focus:outline-none">
              {imFenster.gespeichert ? imFenster.titel : <HouseText>{imFenster.titel}</HouseText>}
            </h1>
          </div>
          <div className="px-4 py-6">
            {imFenster.inhalt}
          </div>
          {fussZeile}
        </div>
        {/* In einem Fenster steht die Leiste von Anfang an (card 0.1.102 piece 7). */}
        {zeigeApp && <AppLeiste sichtbar />}
      </div>
    );
  }

  const oben = bereiche.filter((b) => b.offen);
  const zu = bereiche.filter((b) => !b.offen);

  return gerahmt(
    // Mit „Zur App“ hält die Seite unten den Platz der festen Leiste frei —
    // ihre gemessene Höhe plus 16 px —, damit sie nie die Rechts-Verweise der
    // Fußzeile verdeckt (card 0.1.102).
    <div className="min-h-screen bg-background text-fg font-sans" style={zeigeApp ? LEISTEN_PLATZ : undefined}>
      {/* 3568 (card 0.1.102 piece 9): die erste Seite nutzt die Breite bis
          1600 px; ein Fenster und „Inhalt melden“ bleiben bei 960. */}
      <div className="mx-auto w-full max-w-[1600px]">

        {/* ── Kopf ────────────────────────────────────────────────── */}
        {/* Banner = Medien-Fläche (0.1.27): Grund ist die Akzent-Rolle, die
            Aufschrift darauf bleibt weiss und liegt auf dem MediaScrim. Feste
            Höhe — es gibt keine Reiter mehr, zwischen denen er wachsen müsste.

            Die zwei gedämpften Stellen sind auf DENSELBEN Wert gezogen (1436).
            Der Trennpunkt stand auf `opacity-50` und riss damit WCAG-AA in
            beiden Fassungen — an echten Bildpunkten gemessen 3,17:1 (dunkel)
            und 4,40:1 (hell) gegen 4,5:1. Das Kürzel daneben trug schon
            `opacity-75` und hielt (5,03 / 8,04); es bleibt darum, wie es war.
            75 % für beide statt Voll-Weiss für beide: die Aufschrift soll ruhig
            bleiben, und gemessen ist sie es auch mit Marge. Wer den Punkt
            wieder dämpft, macht ihn unlesbar — festgehalten in
            `tests/public-space-farben.spec.ts`. */}
        <div className="relative h-36 overflow-hidden bg-accent">
          <MediaScrim side="bottom" />
          <div className="absolute bottom-0 start-0 p-4 w-full z-10">
            <HouseText as="h1" className="font-bold text-white text-2xl text-start">{space.name}</HouseText>
            {zeigeZahl && (
              <p className="text-xs text-white mt-1 flex items-center gap-1 flex-wrap">
                {/* Die Mitglieder-Zahl steht hier NUR, wenn der Gründer sie
                    eingeschaltet hat. Bis 1421 stand sie unbedingt da — für ein
                    Unternehmen ist „1 Mitglied" keine Angabe, die es machen will,
                    und abschalten konnte es das nicht (S6/P16). */}
                {zeigeZahl && (
                  <>
                    <Users size={11} aria-hidden="true" />
                    {pageWord("memberCount", { n: space.member_count! })}
                  </>
                )}
              </p>
            )}
          </div>
        </div>

        <div className="px-4 py-6 lg:px-8 lg:py-8 space-y-8">

          {/* Die Beschreibung des Hauses (3312o): gespeichert war sie immer, auf
              der Seite stand sie nie. Erster Absatz unter dem Banner, nie IM
              Banner — dort würde sie gekappt (Aras, 3312k). Leer: nichts. */}
          {space.description?.trim() && (
            <HouseText as="p" className="max-w-[72ch] text-base text-fg leading-relaxed whitespace-pre-line">{space.description}</HouseText>
          )}

          {/* Der Baukasten (3568, card 0.1.102 piece 9): ein Raster, so viele
              Spalten wie Platz ist (je mindestens 340 px) — Handy 1, Tablet 2,
              PC 3. Die Kästen einer Reihe sind gleich hoch. Unter 640 px eine
              Spalte mit 32 px Abstand: genau die Seite von vorher. Die feste
              Leiste in „Zur App“ ist `fixed` und nimmt keine Zelle. */}
          <div className="grid gap-8 sm:gap-4 grid-cols-[repeat(auto-fit,minmax(min(100%,340px),1fr))]">

            {zeigeApp && <ZurApp programme={programme} />}

            {/* Oben offen: was der Gründer so gewählt hat, in fester Reihenfolge.
                Ab 640 px im Kasten der Karte (0.1.29), darunter ohne. */}
            {oben.map((b) => (
              <section key={b.id} id={`bereich-${b.id}`} className="min-w-0 sm:bg-surface sm:border sm:border-line sm:rounded-2xl sm:p-4">
                {b.ueberschrift && <BlockTitel>{b.gespeichert ? b.ueberschrift : <HouseText>{b.ueberschrift}</HouseText>}</BlockTitel>}
                {b.inhalt}
              </section>
            ))}

            {/* Alles andere zugeklappt — eine Kachel öffnet den Bereich als Fenster. */}
            {zu.length > 0 && (
              <Kacheln bereiche={zu} gross={gross} onGroesse={setzeGroesse} onOeffne={oeffne} kachelRefs={kachelRefs} />
            )}

          </div>

        </div>

        {fussZeile}
      </div>
    </div>
  );
}
