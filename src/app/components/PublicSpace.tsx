import { useEffect, useState } from "react";
import {
  Calendar, Globe, Users, MapPin, Clock, Info, MessageSquare,
  Download, Shield, Fingerprint,
} from "lucide-react";
import { MediaScrim } from "./MediaOverlay";
import Button from "./Button";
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
  items?: Array<{ title?: string; text?: string; date?: string }>;
}

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Ist diese Datei überhaupt gesiegelt? Nur das — WER gesiegelt hat, steht nicht
 * mehr hier drin.
 *
 * Bis 1421 zog diese Stelle die `founder_id` aus dem Siegel und die Seite
 * schrieb sie hin: „Signiert vom Haus <Kennung>". Der Satz sagte „Haus" und
 * zeigte die **Geräte-Kennung eines Menschen** — die einzige Person, die auf
 * dieser Seite überhaupt vorkam. Jetzt steht dort die **AL-H-ID des Hauses**,
 * die der Server nachschlägt (`readSpaceAlId`); er glaubt sie nicht dem Siegel.
 * Die Kennung, die der Satz ohnehin meinte.
 *
 * Wir rechnen die Unterschrift auf dieser Seite NICHT nach — und behaupten es
 * auch nicht (**S7**).
 */
function hasSeal(sealJson: string | null): boolean {
  if (!sealJson) return false;
  try {
    const seal = JSON.parse(sealJson) as { founder_id?: unknown };
    return typeof seal.founder_id === 'string' && seal.founder_id.length > 0;
  } catch {
    return false;
  }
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
  const zeigeDateien = !!blocks.dateien && downloads.length > 0;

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
    <div className="min-h-screen bg-background text-fg font-sans">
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

          {blocks.angebot && (blocks.angebot.items?.length ?? 0) > 0 && (
            <section>
              <BlockTitel>Was wir machen</BlockTitel>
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
                    <p className="text-sm text-fg-muted">{blocks.kontakt.phone}</p>
                  </div>
                )}
                {blocks.kontakt.email && (
                  <div>
                    <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1 flex items-center gap-1">
                      <MessageSquare size={10} aria-hidden="true" />E-Mail
                    </p>
                    <p className="text-sm text-fg-muted break-all">{blocks.kontakt.email}</p>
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
              freigegeben; eine Ableitung aus der Raum-Sicht gibt es nicht. */}
          {zeigeDateien && (
            <section>
              <BlockTitel>Dateien</BlockTitel>
              <div className="space-y-3">
                {downloads.map((d) => (
                  <div key={d.entry_id} className="bg-surface border border-line rounded-xl p-4">
                    <div className="flex items-start gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 flex-wrap">
                          <h3 className="text-sm font-bold">{d.title}</h3>
                          {d.version && (
                            <span className="px-2 py-0.5 text-[10px] rounded-full bg-surface-2 text-fg-muted">
                              {d.version}
                            </span>
                          )}
                        </div>
                        {d.description && (
                          <p className="text-xs text-fg-muted leading-relaxed whitespace-pre-line mt-1">{d.description}</p>
                        )}
                        <p className="text-[11px] text-fg-muted mt-1.5 break-all">
                          {d.file_name} · {formatBytes(d.size_bytes)}
                        </p>
                      </div>
                      {d.public_url ? (
                        <a
                          href={d.public_url}
                          download={d.file_name}
                          rel="noopener noreferrer"
                          className="shrink-0 inline-flex items-center gap-1.5 min-h-11 px-3 rounded-xl bg-accent text-accent-fg text-xs font-semibold hover:opacity-90 transition-opacity focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                          aria-label={`${d.title} herunterladen`}
                        >
                          <Download size={14} aria-hidden="true" />
                          Laden
                        </a>
                      ) : (
                        <span className="shrink-0 text-[11px] text-fg-muted max-w-[8rem] leading-snug">
                          Nur in der App zu laden
                        </span>
                      )}
                    </div>

                    {/* Die Prüfsumme steht sichtbar daneben — sie ist das, woran
                        ein Herunterladender nachrechnet, ob er genau diese Datei
                        bekommen hat. */}
                    <div className="mt-3 pt-3 border-t border-line space-y-1.5">
                      <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider flex items-center gap-1">
                        <Fingerprint size={10} aria-hidden="true" />SHA-256
                      </p>
                      <p className="text-[10px] text-fg-muted font-mono break-all leading-relaxed">{d.content_hash}</p>
                      {/* The line names the HOUSE (the AL-H-ID the server looks
                          up), never a person's device ID. It says that a seal is
                          there, not that it is valid: this page does not verify
                          it (no green check, no "signed by" claim). */}
                      {hasSeal(d.seal_json) && space.al_h_id && (
                        <p className="text-[11px] text-fg-muted flex items-start gap-1.5 pt-1">
                          <Shield size={12} className="text-fg-muted shrink-0 mt-0.5" aria-hidden="true" />
                          <span>
                            Trägt ein Siegel für das Haus <span className="font-mono break-all">{space.al_h_id}</span> — diese Seite prüft es nicht nach.
                          </span>
                        </p>
                      )}
                    </div>
                  </div>
                ))}
              </div>

              <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />} className="mt-3">
                Diese Dateien liegen im Speicher des Hauses — Aregoland liefert sie nicht aus
                und prüft ihren Inhalt nicht. Die Unterschrift und die Prüfsumme sagen dir,
                von wem eine Datei kommt und ob sie unterwegs dieselbe geblieben ist; nachrechnen
                musst du selbst. Dateien, die das Haus nur an bestimmte Konten gibt, stehen hier
                gar nicht — die gibt es allein in der App.
              </NoticeBox>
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
