import { useEffect, useId, useState } from "react";
import {
  Newspaper, Calendar, FileText, Globe, ChevronRight,
  ArrowLeft, Users, MapPin, Clock, Info, MessageSquare,
  Package, Download, ShieldCheck, Fingerprint, Flag, Check,
} from "lucide-react";
import { MediaScrim, MEDIA_SURFACE, MEDIA_SURFACE_HOVER } from "./MediaOverlay";
import Button from "./Button";
import NoticeBox from "./NoticeBox";
import InlineError from "./InlineError";
import RadioCardGroup from "./RadioCardGroup";

/**
 * Aufgabe 1178b — Öffentlicher Render eines Hauses unter aregoland.eu/<slug>.
 *
 * Datenquellen:
 *   - public_space_urls  → Slug + Impressum
 *   - public_spaces      → Haus-Metadaten (Name, Beschreibung, Mitgliederzahl, Tags)
 *   - calendar_feed      → Events (gefiltert auf is_public = 1, kommt vom Gründer-Push
 *                          via /spaces/:id/calendar-broadcast inkl. public-Flag)
 *
 * Im ersten Wurf (Sub b) sind News-Posts und Channels Stubs („Inhalte werden noch
 * nicht synchronisiert") — die Publikations-Pipeline für arbiträre Haus-Inhalte
 * kommt mit Sub c. Aregoland Official lebt weiter unter / als hardcodierter
 * Sonderfall (siehe PublicOfficialSpace.tsx).
 */

type Tab = "overview" | "news" | "events" | "downloads" | "impressum";

interface PublicSpaceData {
  slug: string;
  space: {
    id: string;
    name: string;
    description: string;
    language: string;
    tags: string[];
    member_count: number;
    created_at: string;
  } | null;
  impressum: {
    name: string;
    address: string;
    contact: string;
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
  news: { available: boolean; items: Array<unknown> };
  channels: { available: boolean; items: Array<unknown> };
}

const TAB_LABEL: Record<Tab, string> = {
  overview: "Übersicht",
  news: "Neuigkeiten",
  events: "Termine",
  downloads: "Dateien",
  impressum: "Impressum",
};

function formatBytes(n: number): string {
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

/**
 * Wer das Siegel ausgestellt hat — die Aregoland-Kennung des Hauses. Sie IST der
 * Fingerabdruck des Schlüssels, mit dem unterschrieben wurde; wer sie von
 * woanders kennt, kann die Datei damit dem Haus zuordnen. Wir rechnen die
 * Unterschrift auf dieser Seite NICHT nach — und behaupten es auch nicht.
 */
function sealSigner(sealJson: string | null): string | null {
  if (!sealJson) return null;
  try {
    const seal = JSON.parse(sealJson) as { founder_id?: unknown };
    return typeof seal.founder_id === 'string' && seal.founder_id ? seal.founder_id : null;
  } catch {
    return null;
  }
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
 * Der Melde-Weg (Aufgabe 1421, Card 6.103).
 *
 * DSA Art. 16 verlangt für Hosting-Dienste ein Melde- und Abhilfeverfahren,
 * ohne Größen-Ausnahme. Bis 1421 hatte diese Seite keinen: kein Knopf, kein
 * Hinweis, kein Wort. Drei Sachen stehen dabei nicht zur Auswahl:
 *
 *   * Er steht auf JEDER Seite, auch der fast leeren — darum sitzt er im
 *     äußeren Rahmen und nicht in einem Reiter.
 *   * Er braucht KEIN KONTO. Die Seite ist ohne Konto erreichbar, also muss
 *     der Weg es auch sein; wer erst eines anlegen muss, meldet nicht.
 *   * Er fragt NIEMANDEN NACH DEM ALTER (**R12**).
 *
 * Er ist kein Baustein, den der Gründer einschaltet: die Pflicht ist unsere,
 * nicht seine. Darum gibt es hier auch keine Bedingung, unter der er fehlt.
 */
const MELDE_GRUENDE = [
  { value: 'illegal',   label: 'Verstößt gegen ein Gesetz' },
  { value: 'impressum', label: 'Impressum fehlt oder stimmt nicht' },
  { value: 'privacy',   label: 'Hier stehen Daten über mich' },
  { value: 'scam',      label: 'Betrug oder Täuschung' },
  { value: 'minors',    label: 'Gefährdet Kinder oder Jugendliche' },
  { value: 'other',     label: 'Etwas anderes' },
] as const;

const DETAIL_MAX = 4000;

/**
 * Die Felder tragen die Theme-Rollen direkt statt des kanonischen
 * Eingabefeldes (0.1.37). Das ist kein Eigenbau aus Bequemlichkeit: `TextField`
 * zieht `useTranslation` mit, und damit käme der ganze Wortschatz-Apparat der
 * App in dieses Bündel — genau das, was der eigene Bau der öffentlichen Seite
 * abgeschafft hat (Deckblatt 1163, **P10**: ein Besucher, der ein Impressum
 * lesen will, lädt nicht die halbe App). Knopf, Hinweis, Absage und die
 * Grund-Auswahl sind dagegen die kanonischen Bausteine — die kommen ohne
 * Wortschatz aus. Ein wortschatz-freies Eingabefeld fehlt; das ist gemeldet
 * (**P3**: fehlt ein Baustein, wird er definiert, nicht im Screen erfunden).
 */
const FELD_KLASSE =
  "w-full bg-surface border border-line-strong rounded-xl px-3 py-2 text-sm text-fg " +
  "placeholder:text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent";

function MeldeFuss({ slug, hausName }: { slug: string; hausName: string }) {
  const [offen, setOffen] = useState(false);
  const [grund, setGrund] = useState<string>('illegal');
  const [detail, setDetail] = useState('');
  const [stelle, setStelle] = useState('');
  const [email, setEmail] = useState('');
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [nummer, setNummer] = useState<string | null>(null);
  const formId = useId();
  const detailId = `${formId}-detail`;
  const stelleId = `${formId}-stelle`;
  const emailId = `${formId}-email`;

  async function senden() {
    setLaeuft(true);
    setFehler(null);
    try {
      const r = await fetch(`/public-space/${encodeURIComponent(slug)}/report`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason: grund, detail, where: stelle, email }),
      });
      const json = await r.json().catch(() => null);
      // **P16** — bestätigt wird erst, wenn die Meldung wirklich angekommen ist.
      // Was nicht abgeschickt wurde, gilt als nicht geschehen; ein „danke" für
      // eine Meldung, die niemand hat, wäre die schlimmste Antwort von allen.
      if (r.ok && json?.ok && json?.reference) {
        setNummer(String(json.reference));
        return;
      }
      setFehler(
        r.status === 429 ? 'Gerade kamen viele Meldungen von hier. Bitte in ein paar Minuten noch einmal.'
        : json?.error === 'detail_required' ? 'Bitte schreib kurz, worum es geht.'
        : 'Die Meldung ist nicht angekommen. Bitte versuch es noch einmal.',
      );
    } catch {
      setFehler('Die Meldung ist nicht angekommen — keine Verbindung. Bitte versuch es noch einmal.');
    } finally {
      setLaeuft(false);
    }
  }

  return (
    <div className="mt-8 border-t border-line px-4 py-5">
      <div className="flex items-center gap-3 flex-wrap">
        <p className="text-[11px] text-fg-muted flex-1 min-w-0">© {hausName}</p>
        {!offen && !nummer && (
          <Button
            variant="ghost"
            size="sm"
            onClick={() => setOffen(true)}
            aria-expanded={false}
            aria-controls={formId}
          >
            <Flag size={14} aria-hidden="true" />
            Diese Seite melden
          </Button>
        )}
      </div>

      {/* Die gelungene Meldung hinterlässt nichts Sichtbares — darum steht die
          Bestätigung als accent-Box mit Haken an derselben Stelle wie sonst die
          Absage, und sie bleibt stehen (0.1.12). Kein Erfolgs-Toast. */}
      {nummer && (
        <NoticeBox tone="accent" icon={<Check size={14} aria-hidden="true" />} className="mt-3">
          Deine Meldung ist bei Aregoland angekommen. Merk dir die Nummer{' '}
          <span className="font-mono font-bold">{nummer}</span>, wenn du nachfragen willst.
        </NoticeBox>
      )}

      {offen && !nummer && (
        <div id={formId} className="mt-4 space-y-4">
          <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
            Deine Meldung geht an <b>Aregoland</b>, nicht an dieses Haus. Du brauchst dafür kein Konto,
            und wir fragen dich nicht nach deinem Alter.
          </NoticeBox>

          <div>
            <p className="text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-2">Worum geht es?</p>
            <RadioCardGroup
              options={MELDE_GRUENDE.map((g) => ({ value: g.value, label: g.label }))}
              value={grund}
              onChange={setGrund}
              ariaLabel="Grund der Meldung"
            />
          </div>

          <div>
            <label htmlFor={detailId} className="block text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-1">
              Was genau?
            </label>
            <textarea
              id={detailId}
              className={`${FELD_KLASSE} min-h-[104px] resize-y`}
              value={detail}
              maxLength={DETAIL_MAX}
              onChange={(e) => setDetail(e.target.value)}
              placeholder="Beschreib kurz, was hier nicht stimmt."
            />
            <p className="text-[10px] text-fg-muted text-end mt-1">
              {detail.length} / {DETAIL_MAX}
            </p>
          </div>

          <div>
            <label htmlFor={stelleId} className="block text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-1">
              Wo auf der Seite? <span className="normal-case font-normal tracking-normal">(freiwillig)</span>
            </label>
            <input
              id={stelleId}
              className={FELD_KLASSE}
              value={stelle}
              maxLength={200}
              onChange={(e) => setStelle(e.target.value)}
              placeholder="z. B. im Impressum"
            />
          </div>

          <div>
            <label htmlFor={emailId} className="block text-[11px] font-bold text-fg-muted uppercase tracking-wider mb-1">
              Deine E-Mail <span className="normal-case font-normal tracking-normal">(freiwillig — nur, wenn du eine Antwort willst)</span>
            </label>
            <input
              id={emailId}
              type="email"
              className={FELD_KLASSE}
              value={email}
              maxLength={200}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="du@example.org"
            />
          </div>

          <div className="flex gap-2">
            <Button variant="secondary" onClick={() => { setOffen(false); setFehler(null); }} disabled={laeuft}>
              Abbrechen
            </Button>
            <Button
              variant="primary"
              onClick={senden}
              disabled={laeuft || detail.trim().length < 5}
              aria-describedby={fehler ? `${formId}-fehler` : undefined}
            >
              {laeuft ? 'Wird gesendet…' : 'Melden'}
            </Button>
          </div>
          {/* Die Absage steht als Zeile unter dem Knopf und bleibt stehen, bis
              der nächste Versuch startet (0.1.56) — kein Toast, der weg ist,
              bevor der Melder überlegt hat, was er ändern soll. */}
          {fehler && <InlineError id={`${formId}-fehler`}>{fehler}</InlineError>}
        </div>
      )}
    </div>
  );
}

export default function PublicSpace({ slug }: { slug: string }) {
  const [activeTab, setActiveTab] = useState<Tab>("overview");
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
  // Ein Server ohne die Card-6.94-Welle liefert das Feld noch nicht — dann ist
  // der Bereich leer statt kaputt.
  const downloads = data.downloads ?? [];
  const upcomingEvents = events
    .map((e) => ({ ...e, ts: Date.parse(`${e.event_date}T${e.event_time ?? "00:00"}`) }))
    .filter((e) => Number.isFinite(e.ts))
    .sort((a, b) => a.ts - b.ts);

  return (
    <div className="min-h-screen bg-background text-fg font-sans">
      <div className="mx-auto max-w-[960px]">

        {/* ── Header ──────────────────────────────────────────────── */}
        {/* Banner = Medien-Fläche (0.1.27): Grund ist die Akzent-Rolle, die
            Aufschrift darauf bleibt weiss und liegt auf dem MediaScrim. */}
        <div
          className={`relative ${activeTab === "overview" ? "h-36" : "h-20"} overflow-hidden bg-accent transition-all duration-200`}
        >
          <MediaScrim side="bottom" />
          {activeTab !== "overview" && (
            <button
              onClick={() => setActiveTab("overview")}
              className={`absolute top-4 start-4 p-2 ${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER} backdrop-blur-md rounded-full z-20 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent min-w-[44px] min-h-[44px] flex items-center justify-center`}
              aria-label="Zurück"
            >
              <ArrowLeft className="rtl-mirror" size={20} aria-hidden="true" />
            </button>
          )}
          <div className="absolute bottom-0 start-0 p-4 w-full z-10">
            <h1 className={`font-bold text-white ${activeTab === "overview" ? "text-2xl" : "text-lg ms-14"}`}>
              {activeTab === "overview" ? space.name : TAB_LABEL[activeTab]}
            </h1>
            {activeTab === "overview" && (
              <p className="text-xs text-white mt-1 flex items-center gap-1">
                <Users size={11} aria-hidden="true" />
                {space.member_count} {space.member_count === 1 ? "Mitglied" : "Mitglieder"}
                <span className="mx-1 opacity-50">·</span>
                <span className="font-mono opacity-75">aregoland.eu/{slug}</span>
              </p>
            )}
          </div>
        </div>

        {/* ── Content ─────────────────────────────────────────────── */}
        <div className="px-4 py-4">

          {/* Overview */}
          {activeTab === "overview" && (
            <div className="space-y-4">
              {space.description && (
                <div className="bg-surface rounded-xl border border-line p-4">
                  <p className="text-sm text-fg-muted leading-relaxed whitespace-pre-line">{space.description}</p>
                </div>
              )}

              {space.tags.length > 0 && (
                <div className="flex flex-wrap gap-1.5">
                  {space.tags.map((tag) => (
                    <span key={tag} className="px-2 py-0.5 text-[10px] rounded-full bg-surface text-fg-muted border border-line">
                      {tag}
                    </span>
                  ))}
                </div>
              )}

              <div className="space-y-2">
                {([
                  { id: "news" as const, icon: Newspaper, tone: "bg-icon-amber-solid text-white", label: "Neuigkeiten", desc: "Beiträge des Hauses" },
                  { id: "events" as const, icon: Calendar, tone: "bg-icon-pink-solid text-white", label: "Termine", desc: `${upcomingEvents.length} öffentlich` },
                  { id: "downloads" as const, icon: Package, tone: "bg-icon-indigo-solid text-white", label: "Dateien", desc: `${downloads.length} zum Laden` },
                  { id: "impressum" as const, icon: FileText, tone: "bg-icon-green-solid text-white", label: "Impressum", desc: "Verantwortlich für diese Seite" },
                ]).map((tile) => {
                  const Icon = tile.icon;
                  return (
                    <button
                      key={tile.id}
                      onClick={() => setActiveTab(tile.id)}
                      className="w-full relative bg-surface hover:bg-surface border border-line rounded-2xl p-4 text-start transition-all group flex items-center gap-4"
                    >
                      {/* `tile.tone` ist längst ein voll-deckender Palette-Ton; das
                          frühere `bg-gradient-to-br` davor war eine tote Klasse ohne
                          Farb-Halte. Glyph weiss — die dokumentierte Paarung (0.1.2). */}
                      <div className={`w-12 h-12 rounded-xl ${tile.tone} flex items-center justify-center shrink-0`}>
                        <Icon size={22} className="text-white" aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-bold text-fg group-hover:text-accent transition-colors">{tile.label}</div>
                        <div className="text-[11px] text-fg-muted mt-0.5 leading-snug">{tile.desc}</div>
                      </div>
                      <ChevronRight size={16} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
                    </button>
                  );
                })}
              </div>

              <div className="bg-accent-soft border border-accent/30 rounded-xl p-3 flex items-start gap-2">
                <Info size={14} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-[11px] text-accent leading-relaxed">
                  Diese Seite zeigt nur Inhalte, die im Haus als öffentlich markiert sind. Der vollständige Haus-Inhalt ist nur in der Aregoland-App sichtbar.
                </p>
              </div>
            </div>
          )}

          {/* News — Stub für Sub b */}
          {activeTab === "news" && (
            <div className="flex flex-col items-center justify-center py-16 text-center">
              <div className="w-16 h-16 rounded-full bg-warning-soft flex items-center justify-center mb-4">
                <Newspaper size={28} className="text-warning" aria-hidden="true" />
              </div>
              <h2 className="text-lg font-bold mb-2">Inhalte werden noch nicht synchronisiert</h2>
              <p className="text-sm text-fg-muted leading-relaxed max-w-xs">
                Öffentliche Beiträge dieses Hauses werden im nächsten Aregoland-Update auf dieser Seite sichtbar.
              </p>
              <p className="text-[10px] text-fg-muted mt-3 max-w-xs leading-relaxed">
                In der Aregoland-App ist das Haus für Mitglieder bereits vollständig nutzbar.
              </p>
            </div>
          )}

          {/* Events */}
          {activeTab === "events" && (
            <div className="space-y-3">
              {upcomingEvents.length === 0 && (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <div className="w-16 h-16 rounded-full bg-icon-pink-soft flex items-center justify-center mb-4">
                    <Calendar size={28} className="text-icon-pink" aria-hidden="true" />
                  </div>
                  <h2 className="text-lg font-bold mb-2">Keine öffentlichen Termine</h2>
                  <p className="text-sm text-fg-muted leading-relaxed max-w-xs">
                    Dieses Haus hat aktuell keine als öffentlich markierten Termine.
                  </p>
                </div>
              )}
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
          )}

          {/* Dateien — Card 6.94. Was hier steht, hat der GRÜNDER Datei für Datei
              freigegeben; eine Ableitung aus der Raum-Sicht gibt es nicht. */}
          {activeTab === "downloads" && (
            <div className="space-y-3">
              {downloads.length === 0 && (
                <div className="flex flex-col items-center justify-center py-16 text-center">
                  <div className="w-16 h-16 rounded-full bg-icon-indigo-soft flex items-center justify-center mb-4">
                    <Package size={28} className="text-icon-indigo" aria-hidden="true" />
                  </div>
                  <h2 className="text-lg font-bold mb-2">Keine Dateien freigegeben</h2>
                  <p className="text-sm text-fg-muted leading-relaxed max-w-xs">
                    Dieses Haus stellt hier gerade nichts zum Laden bereit.
                  </p>
                </div>
              )}
              {downloads.map((d) => {
                const signer = sealSigner(d.seal_json);
                return (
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
                      {signer && (
                        <p className="text-[11px] text-fg-muted flex items-start gap-1.5 pt-1">
                          <ShieldCheck size={12} className="text-icon-green shrink-0 mt-0.5" aria-hidden="true" />
                          <span>
                            Signiert vom Haus <span className="font-mono break-all">{signer}</span>
                          </span>
                        </p>
                      )}
                    </div>
                  </div>
                );
              })}

              {downloads.length > 0 && (
                <div className="bg-surface border border-line rounded-xl p-3 flex items-start gap-2">
                  <Info size={14} className="text-fg-muted shrink-0 mt-0.5" aria-hidden="true" />
                  <p className="text-[11px] text-fg-muted leading-relaxed">
                    Diese Dateien liegen im Speicher des Hauses — Aregoland liefert sie nicht aus
                    und prüft ihren Inhalt nicht. Die Unterschrift und die Prüfsumme sagen dir,
                    von wem eine Datei kommt und ob sie unterwegs dieselbe geblieben ist; nachrechnen
                    musst du selbst. Dateien, die das Haus nur an bestimmte Konten gibt, stehen hier
                    gar nicht — die gibt es allein in der App.
                  </p>
                </div>
              )}
            </div>
          )}

          {/* Impressum */}
          {activeTab === "impressum" && (
            <div className="space-y-4">
              <div className="bg-surface border border-line rounded-xl p-5">
                <h3 className="text-sm font-bold mb-3 flex items-center gap-2">
                  <FileText size={14} className="text-accent" aria-hidden="true" />
                  Verantwortlich für diese Seite
                </h3>
                <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">Name</p>
                <p className="text-sm text-fg-muted whitespace-pre-line mb-4">{impressum.name}</p>
                <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1">Anschrift</p>
                <p className="text-sm text-fg-muted whitespace-pre-line mb-4">{impressum.address}</p>
                <p className="text-[10px] font-bold text-fg-muted uppercase tracking-wider mb-1 flex items-center gap-1">
                  <MessageSquare size={10} aria-hidden="true" />Kontakt
                </p>
                <p className="text-sm text-fg-muted whitespace-pre-line">{impressum.contact}</p>
              </div>
              <div className="bg-surface border border-line rounded-xl p-3 flex items-start gap-2">
                <Info size={14} className="text-fg-muted shrink-0 mt-0.5" aria-hidden="true" />
                <p className="text-[11px] text-fg-muted leading-relaxed">
                  Aregoland stellt nur die Plattform — die Verantwortung für Inhalte und Impressum-Angaben dieses Hauses liegt beim oben genannten Verantwortlichen (§ 5 DDG).
                </p>
              </div>
            </div>
          )}

        </div>

        {/* Der Melde-Weg sitzt AUSSERHALB der Reiter-Logik — er steht damit auf
            jeder Seite, auch auf der fast leeren, und lässt sich nicht durch
            einen Reiter-Wechsel verlieren. DSA Art. 16 gilt für Hosting-Dienste
            ohne Größen-Ausnahme, und die Pflicht ist unsere, nicht die des
            Gründers: es gibt darum keine Bedingung, unter der er hier fehlt. */}
        <MeldeFuss slug={slug} hausName={space.name} />
      </div>
    </div>
  );
}
