import { useEffect, useRef, useState } from "react";
import {
  Calendar, Globe, Users, MapPin, Clock, Info, MessageSquare,
  Download, SquareArrowRight, Link2, ArrowUpRight,
  Smartphone, Monitor, UserPlus, Play, X, ChevronLeft, ChevronRight, FileText,
} from "lucide-react";
import { MediaScrim } from "./MediaOverlay";
import { mailtoHref } from "../lib/mailto-href";
import Button, { buttonClasses } from "./Button";
import NoticeBox from "./NoticeBox";

/**
 * Öffentlicher Render eines Hauses unter aregoland.eu/<kürzel> (1178b, seit
 * 1421 nach Entwurf A).
 *
 * EINE SEITE ZUM SCROLLEN, keine Reiter. Die Bausteine stehen untereinander in
 * FESTER Reihenfolge — der Gründer schaltet sie an und aus, er schiebt sie
 * nicht. Genau das ist der Unterschied zwischen festen Bausteinen und einem
 * Webseiten-Baukasten, und darum liegt die Reihenfolge hier im Leser und nicht
 * als Spalte in der Tabelle.
 *
 * Datenquellen:
 *   - public_space_urls  → Kürzel + Impressum-Schnappschuss aus dem Antrag
 *   - public_spaces      → Haus-Metadaten (Name, Sprache, Schlagworte)
 *   - public_space_site  → die Bausteine, die der Gründer eingeschaltet hat
 *                          ([[6.102]], Push über /spaces/:id/site-block)
 *   - calendar_feed      → Termine (nur is_public = 1)
 *   - public_space_downloads → freigegebene Dateien (Card 6.94)
 *
 * WAS NICHT DA IST, STEHT NICHT DA. Ein ausgeschalteter Baustein ist kein
 * leerer Platz mit einer Null daneben — er ist nicht auf der Seite. Bis 1421
 * standen hier vier Kacheln mit „0 öffentlich" / „0 zum Laden" und hinter
 * „Neuigkeiten" ein fest verdrahtetes „Inhalte werden noch nicht
 * synchronisiert"; das konnte niemand abschalten, und genau dieser Zustand ist
 * am ersten Tag der Normalfall. Eine Seite mit nur einem Impressum ist KURZ,
 * nicht KAPUTT.
 */

interface PublicSpaceData {
  slug: string;
  /**
   * A RESTING page (the founder put it to sleep): the server answers
   * `{ slug, dormant: true }` with no content at all — not a 404, because
   * the address is still reserved for its founder.
   */
  dormant?: boolean;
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
  items?: Array<{ title?: string; text?: string; date?: string; url?: string }>;
}

/** Größe für Menschen, deutsch geschrieben („9,5 MB“) — die Seite spricht nur Deutsch. */
function formatBytes(n: number): string {
  const zahl = (wert: number, stellen: number) =>
    wert.toLocaleString("de-DE", { maximumFractionDigits: stellen });
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${zahl(n / 1024, 1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${zahl(n / (1024 * 1024), 1)} MB`;
  return `${zahl(n / (1024 * 1024 * 1024), 2)} GB`;
}

/** Ein Absatz-Block aus Klartext — Leerzeilen trennen, Einzelzeilen bleiben. */
function Absaetze({ text }: { text: string }) {
  return (
    <>
      {text.split(/\n{2,}/).map((absatz, i) => (
        <p key={i} className="text-sm text-fg-muted leading-relaxed whitespace-pre-line mb-3 last:mb-0">
          {absatz}
        </p>
      ))}
    </>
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
          {offen ? "Weniger zeigen" : `Ganzen Text lesen (${text.length.toLocaleString("de-DE")} Zeichen)`}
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

/**
 * Wohin „App öffnen“ führt. Fest, für jedes Haus: der Baustein `app` hat keine
 * Felder, also kann kein Haus den Knopf woandershin zeigen lassen.
 */
const APP_ADRESSE = "https://app.aregoland.eu";

type Plattform = "android" | "windows" | "linux" | "mac";
type Geraet = Plattform | "iphone" | "ipad";

const PLATTFORM_NAME: Record<Plattform, string> = {
  android: "Android", windows: "Windows", linux: "Linux", mac: "Mac",
};
const GERAET_NAME: Record<Geraet, string> = {
  android: "Android-Handy", iphone: "iPhone", ipad: "iPad",
  windows: "Windows-PC", linux: "Linux-PC", mac: "Mac",
};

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

  const appKnopf = (ref?: React.Ref<HTMLAnchorElement>) => (
    <a
      ref={ref}
      href={APP_ADRESSE}
      className={buttonClasses({ variant: "primary", size: "lg", block: true, className: "gap-2 rounded-full min-h-[52px] text-base" })}
    >
      <SquareArrowRight size={18} aria-hidden="true" />
      App öffnen
    </a>
  );

  return (
    <>
      <section className="bg-surface border border-line rounded-2xl p-4">
        <h2 className="text-lg font-bold text-fg mb-1">So fängst du an</h2>
        <p className="text-sm text-fg-muted mb-3">Aregoland läuft im Browser. Ohne Installation, ohne Namen.</p>
        {appKnopf(knopfRef)}
        <p className="text-xs text-fg-muted text-center mt-2">öffnet app.aregoland.eu</p>

        {mitPlattform.length > 0 && (
          <div className="mt-4">
            <p className="text-xs font-semibold text-fg-muted mb-1.5">Oder als Programm laden</p>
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
                  <span className="inline-block align-middle px-2 py-0.5 text-[10px] font-semibold rounded-full bg-accent text-accent-fg">Für dein Gerät</span>
                  <span className="block text-xs text-fg-muted break-all">{d.file_name} · {formatBytes(d.size_bytes)}</span>
                </span>
                <span className="inline-flex items-center gap-1 text-sm font-semibold text-accent shrink-0">
                  <Download size={16} aria-hidden="true" />Laden
                </span>
              </a>
            ))}
            {meine.length === 0 && geraet && (
              <p className="text-xs text-fg-muted mb-1.5">
                Für dein {GERAET_NAME[geraet]} gibt es kein Programm. Im Browser geht alles.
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

      {/* Die feste Leiste. Die Seite hält unten so viel Platz frei, wie sie hoch
          ist (`pb-24` am Rahmen), damit sie nie die Rechts-Verweise der
          Fußzeile verdeckt. „Weniger Bewegung“: ohne Gleiten. */}
      <div
        {...(leiste ? {} : INERT)}
        aria-hidden={leiste ? undefined : true}
        data-app-leiste={leiste ? "an" : "aus"}
        className={`fixed inset-x-0 bottom-0 z-20 transition-transform duration-200 motion-reduce:transition-none ${leiste ? "translate-y-0" : "translate-y-[110%]"}`}
      >
        <div className="mx-auto max-w-[960px] px-3.5 pt-2.5 pb-3.5 bg-gradient-to-t from-background from-70% to-transparent">
          {appKnopf()}
        </div>
      </div>
    </>
  );
}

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

/**
 * Die freigegebenen Dateien, nach Art sortiert (Aras, 3312y): Bilder als Raster
 * mit Vollbild, Videos als Spieler, alles andere zum Laden. Prüfsumme und
 * Siegel stehen nicht mehr auf der Seite — sie bleiben in den Daten und in der
 * App. Ein Bild auf dieser Seite sieht jeder im Netz; darum gibt der Gründer
 * weiterhin jede Datei einzeln frei, und nichts geht von selbst hinaus.
 */
function DateienBaustein({ dateien }: { dateien: Download[] }) {
  const bilder = dateien.filter((d) => hatEndung(d.file_name, BILD_ENDUNGEN));
  const videos = dateien.filter((d) => hatEndung(d.file_name, VIDEO_ENDUNGEN));
  const zumLaden = dateien.filter((d) => !bilder.includes(d) && !videos.includes(d));
  const [gross, setGross] = useState<number | null>(null);
  const kachelRefs = useRef<Array<HTMLButtonElement | null>>([]);

  const unterTitel = "text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-2";

  return (
    <div className="space-y-5">
      {bilder.length > 0 && (
        <div>
          <p className={unterTitel}>Bilder</p>
          <div className="grid grid-cols-3 gap-1.5">
            {bilder.map((d, i) => (
              <button
                key={d.entry_id}
                ref={(el) => { kachelRefs.current[i] = el; }}
                type="button"
                onClick={() => setGross(i)}
                aria-label={`${d.title} ansehen`}
                className="relative aspect-square overflow-hidden rounded-xl bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <img src={d.public_url!} alt="" loading="lazy" className="absolute inset-0 w-full h-full object-cover" />
                <MediaScrim side="bottom" />
                <span className="absolute inset-x-0 bottom-0 p-1.5 text-[11px] font-semibold text-white text-start line-clamp-2">
                  {d.title}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {videos.length > 0 && (
        <div className="space-y-3">
          <p className={unterTitel}>Videos</p>
          {videos.map((d) => <VideoKachel key={d.entry_id} datei={d} />)}
        </div>
      )}

      {zumLaden.length > 0 && (
        <div className="space-y-2">
          <p className={unterTitel}>Zum Laden</p>
          {zumLaden.map((d) => (
            <div key={d.entry_id} className="flex items-center gap-3 bg-surface border border-line rounded-xl p-3">
              <span className="w-10 h-10 rounded-lg bg-accent-soft text-accent flex items-center justify-center shrink-0">
                <FileText size={18} aria-hidden="true" />
              </span>
              <div className="flex-1 min-w-0">
                <h3 className="text-sm font-bold break-words">{d.title}</h3>
                <p className="text-[11px] text-fg-muted break-all">{d.file_name} · {formatBytes(d.size_bytes)}</p>
              </div>
              <a
                href={d.public_url!}
                download={d.file_name}
                rel="noopener noreferrer"
                aria-label={`${d.title} laden`}
                className={buttonClasses({ variant: "primary", size: "sm", className: "gap-1.5 rounded-xl" })}
              >
                <Download size={14} aria-hidden="true" />
                Laden
              </a>
            </div>
          ))}
        </div>
      )}

      <p className="text-xs text-fg-muted">Die Dateien liegen im Speicher des Hauses. Aregoland prüft ihren Inhalt nicht.</p>

      {gross !== null && bilder[gross] && (
        <Vollbild
          bilder={bilder}
          index={gross}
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

/** Ein Film auf der Seite: Spieler mit Bedienung, lädt nur die Kopfdaten, startet nie von selbst. */
function VideoKachel({ datei }: { datei: Download }) {
  const [dauer, setDauer] = useState<number | null>(null);
  return (
    <div className="relative aspect-video overflow-hidden rounded-xl bg-black">
      <video
        src={datei.public_url!}
        controls
        preload="metadata"
        playsInline
        className="absolute inset-0 w-full h-full"
        aria-label={datei.title}
        onLoadedMetadata={(e) => {
          const d = e.currentTarget.duration;
          if (Number.isFinite(d) && d > 0) setDauer(d);
        }}
      />
      <MediaScrim side="top" className="h-14 bottom-auto" />
      <span className="pointer-events-none absolute inset-x-0 top-0 p-2 text-xs font-semibold text-white flex items-center gap-1.5">
        <Play size={12} aria-hidden="true" />
        {datei.title}{dauer !== null ? ` · ${laenge(dauer)}` : ""}
      </span>
    </div>
  );
}

/**
 * Ein Bild groß, auf Schwarz: eingepasst, mit Titel, Zurück, Weiter, Laden und
 * Schließen (44 px). Escape schließt, die Pfeiltasten blättern; der Fokus steht
 * beim Öffnen auf „Schließen“ und geht beim Schließen zur Kachel zurück.
 */
function Vollbild({ bilder, index, onWechsel, onZu }: {
  bilder: Download[];
  index: number;
  onWechsel: (i: number) => void;
  onZu: () => void;
}) {
  const zuRef = useRef<HTMLButtonElement>(null);
  const d = bilder[index];
  const vor = index > 0 ? index - 1 : null;
  const nach = index < bilder.length - 1 ? index + 1 : null;

  useEffect(() => { zuRef.current?.focus(); }, []);
  useEffect(() => {
    const taste = (e: KeyboardEvent) => {
      if (e.key === "Escape") onZu();
      else if (e.key === "ArrowLeft" && vor !== null) onWechsel(vor);
      else if (e.key === "ArrowRight" && nach !== null) onWechsel(nach);
    };
    window.addEventListener("keydown", taste);
    return () => window.removeEventListener("keydown", taste);
  }, [vor, nach, onWechsel, onZu]);

  const leiseKnopf = "inline-flex items-center justify-center gap-1 min-h-11 min-w-11 px-3 rounded-full text-sm font-semibold text-white bg-white/10 hover:bg-white/20 disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-white";

  return (
    <div role="dialog" aria-modal="true" aria-label={d.title} className="fixed inset-0 z-50 bg-black flex flex-col">
      <div className="flex items-center gap-2 p-2">
        <p className="flex-1 min-w-0 text-sm font-semibold text-white truncate px-2">{d.title}</p>
        <button ref={zuRef} type="button" onClick={onZu} aria-label="Schließen" className={leiseKnopf}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="flex-1 min-h-0 flex items-center justify-center p-2">
        <img src={d.public_url!} alt={d.title} className="max-w-full max-h-full object-contain" />
      </div>
      <div className="flex items-center justify-between gap-2 p-3">
        <button type="button" disabled={vor === null} onClick={() => vor !== null && onWechsel(vor)} className={leiseKnopf}>
          <ChevronLeft size={18} aria-hidden="true" />Zurück
        </button>
        <a href={d.public_url!} download={d.file_name} rel="noopener noreferrer" className={leiseKnopf}>
          <Download size={16} aria-hidden="true" />Laden
        </a>
        <button type="button" disabled={nach === null} onClick={() => nach !== null && onWechsel(nach)} className={leiseKnopf}>
          Weiter<ChevronRight size={18} aria-hidden="true" />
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
              <span className="block text-sm font-semibold break-words">{l.title}</span>
              <span className="block text-xs text-fg-muted break-all">{host}</span>
            </span>
            <ArrowUpRight size={16} className="text-accent shrink-0" aria-hidden="true" />
            <span className="sr-only">(öffnet in einem neuen Tab)</span>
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
    return d.toLocaleDateString("de-DE", { day: "2-digit", month: "long", year: "numeric" });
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
const PLATTFORM_RECHTSSEITEN = [
  { href: '/impressum', text: 'Impressum von Aregoland' },
  { href: '/datenschutz', text: 'Datenschutz von Aregoland' },
  // 1718: DSA Art. 14 — wer hier ohne Konto landet, erreicht die Hilfe der App
  // nicht; die Bedingungen müssen trotzdem dastehen.
  { href: '/nutzungsbedingungen', text: 'Nutzungsbedingungen von Aregoland' },
] as const;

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
    <div className="mt-8 border-t border-line px-4 py-5">
      <div className="flex items-center gap-3 flex-wrap">
        <p className="text-[11px] text-fg-muted">© {hausName}</p>
        {/* Ein Verweis steht nur da, wenn er trägt. Ein Link auf einen
            Abschnitt, den es nicht gibt, wäre ein „geht nicht" ohne Grund
            (**P14**) — und auf einer Seite, an der fast nichts an ist, wären
            das die meisten. */}
        {hatDatenschutz && (
          <a href="#recht-datenschutz" className={FUSS_LINK}>
            Datenschutz dieses Hauses
          </a>
        )}
      </div>

      {/* Unsere eigene Angabe — sie steht IMMER, an keine Bedingung geknüpft.
          Der Haus-Verweis darüber hängt daran, ob es den Abschnitt gibt; dieser
          hier darf das nicht, sonst fehlte er genau auf der fast leeren Seite,
          die am ersten Tag der Normalfall ist. */}
      <div className="flex items-center gap-x-3 flex-wrap">
        <p className="text-[11px] text-fg-muted">Diese Seite läuft auf Aregoland.</p>
        {PLATTFORM_RECHTSSEITEN.map((seite) => (
          <a key={seite.href} href={seite.href} className={FUSS_LINK}>
            {seite.text}
          </a>
        ))}
      </div>
    </div>
  );
}

export default function PublicSpace({ slug, vonWurzel = false }: {
  slug: string;
  /**
   * Steht diese Seite auf einer WURZEL-Domain (`aregoland.de` statt
   * `aregoland.de/<kürzel>`)? Dann fällt die Kürzel-Zeile im Kopf weg (1420am).
   *
   * Grund: dort verweist sie auf einen Ort, an dem der Besucher längst ist —
   * die Adresse steht in seiner Adresszeile. Schlimmer noch, sie zeigt ihm eine
   * ANDERE Adresse als die, die er aufgerufen hat, und legt das Kürzel offen,
   * das ein Besucher nie zu sehen bekommen soll (Aras' Zusage, 1420s).
   */
  vonWurzel?: boolean;
}) {
  const [data, setData] = useState<PublicSpaceData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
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
      })
      .catch(() => { if (!cancelled) setError("network_error"); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [slug]);

  if (loading) {
    return (
      <div className="min-h-screen bg-background text-fg font-sans flex items-center justify-center">
        <p className="text-sm text-fg-muted">Lädt…</p>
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
        <p className="text-sm text-fg-muted">Konnte das Haus nicht laden. Bitte später erneut versuchen.</p>
      </div>
    );
  }

  // 2945: A resting page is not a missing one — the address stays reserved
  // for its founder and can come back. It carries no content and no name.
  if (!error && data?.dormant) {
    return (
      <div className="min-h-screen bg-background text-fg font-sans flex flex-col items-center justify-center px-6 text-center">
        <div className="w-16 h-16 rounded-full bg-surface-2 flex items-center justify-center mb-4">
          <Globe size={28} className="text-fg-muted" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold mb-2">Diese Seite ruht gerade</h1>
        <p className="text-sm text-fg-muted max-w-xs">
          Die URL <span className="font-mono text-fg-muted">aregoland.eu/{slug}</span> ist reserviert, aber im Moment nicht online.
        </p>
        <a href="/" className="mt-6 text-sm text-accent hover:text-accent underline">Zurück zu Aregoland</a>
      </div>
    );
  }

  if (error === "not_found" || !data || !data.space) {
    return (
      <div className="min-h-screen bg-background text-fg font-sans flex flex-col items-center justify-center px-6 text-center">
        <div className="w-16 h-16 rounded-full bg-danger-soft flex items-center justify-center mb-4">
          <Globe size={28} className="text-danger" aria-hidden="true" />
        </div>
        <h1 className="text-xl font-bold mb-2">Diese Seite existiert nicht</h1>
        <p className="text-sm text-fg-muted max-w-xs">
          Die URL <span className="font-mono text-fg-muted">aregoland.eu/{slug}</span> ist nicht aktiv.
        </p>
        <a href="/" className="mt-6 text-sm text-accent hover:text-accent underline">Zurück zu Aregoland</a>
      </div>
    );
  }

  if (error) {
    return (
      <div className="min-h-screen bg-background text-fg font-sans flex flex-col items-center justify-center px-6 text-center">
        <p className="text-sm text-fg-muted">Konnte das Haus nicht laden. Bitte später erneut versuchen.</p>
      </div>
    );
  }

  const { space, impressum, events } = data;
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

  // Termine und Dateien haben ihre eigenen Wege (calendar-broadcast,
  // downloads-broadcast) und ihren eigenen Schalter im Haus. Sie stehen auf der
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

  // Was im Kopf unter dem Namen steht. Beides kann fehlen — dann fällt die
  // ganze Zeile weg, statt als leerer Absatz Platz zu nehmen.
  const zeigeZahl = !!data.show_member_count && typeof space.member_count === "number";
  const zeigeKuerzel = !vonWurzel;

  const rechtstexte = ([
    ["recht:datenschutz", "Datenschutz"],
    ["recht:agb", "AGB"],
    ["recht:widerruf", "Widerruf"],
  ] as const).filter(([id]) => (blocks[id]?.text ?? "").trim().length > 0);

  return (
    // Mit „Zur App“ hält die Seite unten den Platz der festen Leiste frei, damit
    // sie nie die Rechts-Verweise der Fußzeile verdeckt (card 0.1.102).
    <div className={`min-h-screen bg-background text-fg font-sans${zeigeApp ? " pb-24" : ""}`}>
      <div className="mx-auto max-w-[960px]">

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
            <h1 className="font-bold text-white text-2xl">{space.name}</h1>
            {(zeigeZahl || zeigeKuerzel) && (
              <p className="text-xs text-white mt-1 flex items-center gap-1 flex-wrap">
                {/* Die Mitglieder-Zahl steht hier NUR, wenn der Gründer sie
                    eingeschaltet hat. Bis 1421 stand sie unbedingt da — für ein
                    Unternehmen ist „1 Mitglied" keine Angabe, die es machen will,
                    und abschalten konnte es das nicht (S6/P16). */}
                {zeigeZahl && (
                  <>
                    <Users size={11} aria-hidden="true" />
                    {space.member_count} {space.member_count === 1 ? "Mitglied" : "Mitglieder"}
                  </>
                )}
                {zeigeZahl && zeigeKuerzel && <span aria-hidden="true" className="mx-1 opacity-75">·</span>}
                {zeigeKuerzel && <span className="font-mono opacity-75">aregoland.eu/{slug}</span>}
              </p>
            )}
          </div>
        </div>

        {/* ── Die Bausteine, in fester Reihenfolge ─────────────────── */}
        <div className="px-4 py-6 space-y-8">

          {/* Die Beschreibung des Hauses (3312o): gespeichert war sie immer, auf
              der Seite stand sie nie. Erster Absatz unter dem Banner, nie IM
              Banner — dort würde sie gekappt (Aras, 3312k). Leer: nichts. */}
          {space.description?.trim() && (
            <p className="text-base text-fg leading-relaxed whitespace-pre-line">{space.description}</p>
          )}

          {zeigeApp && <ZurApp programme={programme} />}

          {/* Nur MIT Inhalt (1435): ein eingeschalteter, aber leerer Baustein
              stuende sonst als leerer Abschnitt bzw. als leere Karte auf der
              Seite. Der Server nimmt das seit 1435 gar nicht mehr an; hier
              steht der Riegel fuer die Zeilen, die es vorher schon gab. */}
          {(blocks.willkommen?.heading || blocks.willkommen?.text) && (
            <section>
              {blocks.willkommen.heading && <BlockTitel>{blocks.willkommen.heading}</BlockTitel>}
              {blocks.willkommen.text && <Absaetze text={blocks.willkommen.text} />}
            </section>
          )}

          {linkEintraege.length > 0 && (
            <section>
              <BlockTitel>Links</BlockTitel>
              <LinkListe items={linkEintraege} />
            </section>
          )}

          {blocks.angebot && (blocks.angebot.items?.length ?? 0) > 0 && (
            <section>
              {/* 3312x: die eigene Überschrift des Hauses, sonst wie bisher. */}
              <BlockTitel>{blocks.angebot.heading?.trim() || "Was wir machen"}</BlockTitel>
              <div className="space-y-2">
                {blocks.angebot.items!.map((eintrag, i) => (
                  <div key={i} className="bg-surface border border-line rounded-xl p-4">
                    {eintrag.title && <h3 className="text-sm font-bold mb-1">{eintrag.title}</h3>}
                    {eintrag.text && (
                      <p className="text-xs text-fg-muted leading-relaxed whitespace-pre-line">{eintrag.text}</p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* 3312ab (card 0.1.102 piece 5): der Weg ins Haus — nur mit allen
              drei Angaben. Knopf-Beschriftung und die Zeilen darunter stehen
              fest: Beitritte nimmt der Gründer immer von Hand an (6.7). */}
          {beitreten && (
            <section>
              <BlockTitel>{beitreten.heading}</BlockTitel>
              <p className="text-sm text-fg-muted leading-relaxed whitespace-pre-line mb-3">{beitreten.text}</p>
              <a
                href={beitreten.invite}
                className={buttonClasses({ variant: "primary", size: "md", block: true, className: "gap-2" })}
              >
                <UserPlus size={16} aria-hidden="true" />
                Haus beitreten
              </a>
              <p className="text-xs text-fg-muted text-center mt-2">
                Der Gründer nimmt dich von Hand auf. Das kann etwas dauern.
              </p>
              <p className="text-[11.5px] text-fg-muted text-center mt-0.5">öffnet app.aregoland.eu</p>
            </section>
          )}

          {blocks.kontakt && (blocks.kontakt.address || blocks.kontakt.phone || blocks.kontakt.email || blocks.kontakt.hours) && (
            <section>
              <BlockTitel>Kontakt</BlockTitel>
              <div className="bg-surface border border-line rounded-xl p-4 space-y-3">
                {blocks.kontakt.address && (
                  <div>
                    <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">Anschrift</p>
                    <p className="text-sm text-fg-muted whitespace-pre-line">{blocks.kontakt.address}</p>
                  </div>
                )}
                {blocks.kontakt.phone && (
                  <div>
                    <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">Telefon</p>
                    {/* 3312o: Telefon und E-Mail sind Felder, kein Freitext —
                        darum ein Link, ohne Ausnahme von „Text bleibt Text“. */}
                    <a href={`tel:${blocks.kontakt.phone.replace(/[^\d+]/g, "")}`} className={KONTAKT_LINK}>
                      {blocks.kontakt.phone}
                    </a>
                  </div>
                )}
                {blocks.kontakt.email && (
                  <div>
                    <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1 flex items-center gap-1">
                      <MessageSquare size={10} aria-hidden="true" />E-Mail
                    </p>
                    {/* 3347r: linked only as ONE plain address — a field with
                        `?cc=…` or a second recipient stays text (mailto-href.ts). */}
                    {mailtoHref(blocks.kontakt.email) ? (
                      <a href={mailtoHref(blocks.kontakt.email)!} className={`${KONTAKT_LINK} break-all`}>
                        {blocks.kontakt.email}
                      </a>
                    ) : (
                      <p className="text-sm text-fg-muted break-all">{blocks.kontakt.email}</p>
                    )}
                  </div>
                )}
                {blocks.kontakt.hours && (
                  <div>
                    <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1 flex items-center gap-1">
                      <Clock size={10} aria-hidden="true" />Öffnungszeiten
                    </p>
                    <p className="text-sm text-fg-muted whitespace-pre-line">{blocks.kontakt.hours}</p>
                  </div>
                )}
              </div>
            </section>
          )}

          {blocks.news && (blocks.news.items?.length ?? 0) > 0 && (
            <section>
              <BlockTitel>Neuigkeiten</BlockTitel>
              <div className="space-y-3">
                {blocks.news.items!.map((beitrag, i) => (
                  <article key={i} className="bg-surface border border-line rounded-xl p-4">
                    {beitrag.date && (
                      <p className="text-[11px] text-accent mb-1.5 flex items-center gap-1.5">
                        <Calendar size={11} aria-hidden="true" />
                        {formatDate(beitrag.date)}
                      </p>
                    )}
                    {beitrag.title && <h3 className="text-sm font-bold mb-1">{beitrag.title}</h3>}
                    {beitrag.text && (
                      <p className="text-xs text-fg-muted leading-relaxed whitespace-pre-line">{beitrag.text}</p>
                    )}
                  </article>
                ))}
              </div>
            </section>
          )}

          {zeigeTermine && (
            <section>
              <BlockTitel>Termine</BlockTitel>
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
                    <h3 className="text-sm font-bold mb-1">{ev.title}</h3>
                    {ev.event_location && (
                      <p className="text-[11px] text-fg-muted mb-2 flex items-center gap-1">
                        <MapPin size={10} aria-hidden="true" />{ev.event_location}
                      </p>
                    )}
                    {ev.description && (
                      <p className="text-xs text-fg-muted leading-relaxed whitespace-pre-line">{ev.description}</p>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Dateien — Card 6.94. Was hier steht, hat der GRÜNDER Datei für Datei
              freigegeben; eine Ableitung aus der Raum-Sicht gibt es nicht. Seit
              3312ae nach Art: Bilder, Videos, Zum Laden (card 0.1.102 piece 6). */}
          {zeigeDateien && (
            <section>
              <BlockTitel>Dateien</BlockTitel>
              <DateienBaustein dateien={offeneDateien} />
            </section>
          )}

          {rechtstexte.map(([id, titel]) => (
            <section key={id} id={id.replace(":", "-")}>
              <BlockTitel>{titel}</BlockTitel>
              <LangerText text={blocks[id]!.text!} titel={titel} />
            </section>
          ))}

          {/* Das Impressum steht IMMER — eine Seite unter unserer Domain ohne
              Verantwortlichen gibt es nicht (§ 5 DDG). Es ist damit auch das,
              was von einer Seite übrig bleibt, an der sonst nichts an ist: kurz,
              vollständig, und kein Hinweis auf etwas, das fehlt. */}
          <section>
            <BlockTitel>Impressum</BlockTitel>
            <div className="bg-surface border border-line rounded-xl p-5 space-y-4">
              <div>
                <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">Verantwortlich</p>
                <p className="text-sm text-fg-muted whitespace-pre-line">{impressum.name}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">Anschrift</p>
                <p className="text-sm text-fg-muted whitespace-pre-line">{impressum.address}</p>
              </div>
              <div>
                <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1 flex items-center gap-1">
                  <MessageSquare size={10} aria-hidden="true" />Kontakt
                </p>
                <p className="text-sm text-fg-muted whitespace-pre-line">{impressum.contact}</p>
              </div>
              {impressum.vertretung && (
                <div>
                  <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">Vertreten durch</p>
                  <p className="text-sm text-fg-muted whitespace-pre-line">{impressum.vertretung}</p>
                </div>
              )}
              {impressum.register && (
                <div>
                  <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">Register</p>
                  <p className="text-sm text-fg-muted whitespace-pre-line">{impressum.register}</p>
                </div>
              )}
              {/* „Umsatzsteuer", nicht „USt-IdNr." (1435): die haeufigste wahre
                  Angabe kleiner Haeuser ist eine VERNEINUNG — „Kleinunternehmer
                  nach § 19 UStG, keine Umsatzsteuer-Identifikationsnummer".
                  Unter einer Ueberschrift, die eine Nummer ankuendigt, stuende
                  sie schief. Die neutrale Ueberschrift traegt beides. */}
              {impressum.ustid && (
                <div>
                  <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">Umsatzsteuer</p>
                  <p className="text-sm text-fg-muted whitespace-pre-line">{impressum.ustid}</p>
                </div>
              )}
            </div>
            <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />} className="mt-3">
              Aregoland stellt nur die Plattform — die Verantwortung für Inhalte und
              Impressum-Angaben dieses Hauses liegt beim oben genannten Verantwortlichen (§ 5 DDG).
            </NoticeBox>
          </section>

        </div>

        {/* Die Fußzeile steht auf JEDER Seite, auch auf der fast leeren: der
            Verweis auf unsere Rechtsseiten ist unsere Pflicht, nicht die des
            Gründers, und hängt darum an keiner Bedingung. */}
        <Fusszeile
          hausName={space.name}
          hatDatenschutz={rechtstexte.some(([id]) => id === "recht:datenschutz")}
        />
      </div>
    </div>
  );
}
