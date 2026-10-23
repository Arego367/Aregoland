/**
 * Die Webseite-Sektion in den Haus-Einstellungen (Deckblatt 1421k, Entwurf A).
 *
 * Hier stellt der Gründer ein, was von seinem Haus im offenen Internet steht —
 * auf dem Knoten seines Hauses, unter seiner eigenen Adresse, nicht bei uns
 * (3400cx, card 0.1.102 „Webseite only with a node and the founder's own
 * domain"). Drei Zustände: kein Knoten für das ganze Haus, ein Knoten ohne
 * eigene Adresse, ein Knoten mit Adresse — nur im dritten stehen die Bausteine.
 * **Feste Bausteine zum An- und Ausschalten, kein
 * Seiten-Editor** — wer eine große Webseite will, baut sie woanders.
 *
 * Die drei Sätze, die diese Datei trägt:
 *
 *   * **Nichts ist von allein an** (**P16**). Kein Baustein kommt vorbelegt,
 *     auch die Haus-Beschreibung nicht. Eine frisch freigeschaltete Adresse
 *     zeigt nur das Impressum.
 *   * **Der erste Druck schaltet nicht ein, er fragt** (**S6**). Der Dialog
 *     nennt Feld für Feld, was hinausgeht, und sagt den einen Satz: dieser
 *     Baustein verlässt die Ende-zu-Ende-Verschlüsselung. Erst der zweite
 *     Druck schaltet.
 *   * **Beim Ausschalten die Wahrheit.** Von der Seite ist er sofort weg —
 *     was andere schon kopiert haben, kann niemand zurückholen. Das steht da,
 *     statt es zu verschweigen (**S7**).
 *
 * Eigene Datei, weil `SpacesScreen.tsx` schon über 16.000 Zeilen hat. Sie hängt
 * dort als eine `SettingsSection` wie jede andere.
 */

import { appLocale } from "@/app/lib/clock-format";
import { useEffect, useState } from "react";
import {
  Globe, FileText, Home, Star, MapPin, Newspaper, Calendar, Package,
  Lock, Pencil, Users, Link2, Smartphone, UserPlus,
} from "lucide-react";
import Button from "../Button";
import InlineError from "../InlineError";
import NoticeBox from "../NoticeBox";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import Toggle from "../Toggle";
import SectionTile, { type SectionTileTone } from "../SectionTile";
import WebsiteBlockSheet, { BAUSTEIN_FORMULARE } from "./WebsiteBlockSheet";
import {
  publishSiteBlock, siteBlockBrauchtInhalt, siteBlockHatInhalt, siteBlockOffen, SITE_OFFEN_BAUSTEINE,
  SITE_LIMITS, sitePublishErrorText,
  type SiteBlockId, type SiteBlockPayload, type SitePublishError,
} from "@/app/lib/space-site-publish";
import { pageNodeState, type PageNodeState } from "@/app/lib/space-site-node";
import { useTranslation } from "@/i18n/react";

/** Ein Baustein, wie ihn der Gründer sieht. */
interface BausteinDef {
  id: SiteBlockId;
  name: string;
  ton: SectionTileTone;
  icon: typeof Globe;
  /** Das Impressum trägt ein Schloss statt eines Schalters — Pflicht (§ 5 DDG). */
  pflicht?: boolean;
  /** Was hinausgeht — Feld für Feld, für den Dialog vor dem Einschalten (S6). */
  raus: string[];
}

/**
 * Die feste Liste. Sie ist nicht erweiterbar, und das ist der Unterschied
 * zwischen festen Bausteinen und einem Baukasten. Die Reihenfolge hier ist die
 * Reihenfolge auf der Seite.
 */
const BAUSTEINE: BausteinDef[] = [
  {
    id: "impressum", name: "Impressum", ton: "green", icon: FileText, pflicht: true,
    // „Umsatzsteuer", nicht „USt-IdNr." — gleiche Wortwahl wie das Feld im
    // Bearbeiten-Blatt und die Überschrift auf der Seite (1435). Eine
    // Aufzählung, die eine NUMMER ankündigt, passt nicht zu der Angabe, die
    // die meisten kleinen Häuser wirklich machen: einer Verneinung.
    raus: ["Name des Verantwortlichen", "Anschrift", "Kontakt", "Vertretung, Register und Umsatzsteuer, wenn du sie einträgst"],
  },
  {
    // 3312o (card 0.1.102): nur der Schalter. Text und Ziel des Knopfs stehen
    // fest — kein Haus kann ihn woandershin zeigen lassen.
    id: "app", name: "Zur App", ton: "indigo", icon: Smartphone,
    raus: ["dass oben auf der Seite der Knopf „App öffnen“ steht — er führt zu app.aregoland.eu"],
  },
  {
    id: "willkommen", name: "Willkommen", ton: "teal", icon: Home,
    raus: ["die Überschrift", "deinen Text"],
  },
  {
    id: "links", name: "Links", ton: "blue", icon: Link2,
    raus: ["Titel und Adresse jedes Links"],
  },
  {
    id: "angebot", name: "Angebot", ton: "amber", icon: Star,
    raus: ["Titel und Text jedes Eintrags"],
  },
  {
    // 3312ab: der Weg von außen ins Haus — über die Einladung des Hauses.
    id: "beitreten", name: "Haus beitreten", ton: "violet", icon: UserPlus,
    raus: ["die Überschrift", "deinen Text", "den Einladungslink — wer ihn hat, kann anfragen, ins Haus zu kommen"],
  },
  {
    id: "kontakt", name: "Kontakt", ton: "blue", icon: MapPin,
    raus: ["die Anschrift", "die Telefonnummer", "die E-Mail-Adresse", "die Öffnungszeiten"],
  },
  {
    id: "news", name: "Neuigkeiten", ton: "violet", icon: Newspaper,
    raus: ["jeden Beitrag mit Datum, Titel und Text", "NICHT: wer im Haus ihn geschrieben hat"],
  },
  {
    id: "recht:datenschutz", name: "Datenschutz", ton: "cyan", icon: FileText,
    raus: ["deinen ganzen Datenschutz-Text"],
  },
  {
    id: "recht:agb", name: "AGB", ton: "indigo", icon: FileText,
    raus: ["deinen ganzen AGB-Text"],
  },
  {
    id: "recht:widerruf", name: "Widerruf", ton: "pink", icon: FileText,
    raus: ["deine ganze Widerrufsbelehrung"],
  },
];

/** Termine und Dateien haben ihre eigenen Wege — hier nur der Schalter. */
const ANHAENGE: BausteinDef[] = [
  { id: "termine", name: "Termine", ton: "pink", icon: Calendar,
    raus: ["Titel, Datum, Uhrzeit und Ort jedes öffentlichen Termins", "NICHT: wer zugesagt hat"] },
  { id: "dateien", name: "Dateien", ton: "indigo", icon: Package,
    // 3312ae: Bilder und Videos stehen als Bild bzw. Film auf der Seite — das
    // muss der Gründer VOR dem Einschalten lesen (**S6**): jeder im Netz sieht sie.
    raus: ["Titel, Dateiname und Größe jeder freigegebenen Datei", "Bilder und Videos zeigt die Seite direkt — jeder im Netz sieht sie, auch Kinder", "Prüfsumme und die Kennung des HAUSES im Siegel gehen mit, die Seite zeigt sie nicht"] },
];

export interface WebsiteSectionProps {
  spaceId: string;
  /** Was gerade an ist — der Stand auf dem Gerät des Gründers (3400cw). */
  bausteine: Partial<Record<string, { enabled: boolean; payload: SiteBlockPayload }>>;
  /**
   * Das Impressum aus dem früheren Adress-Antrag (1435). Solange der Gründer
   * es nie angefasst hat, steht GENAU DAS auf der Seite — das Bearbeiten-Blatt
   * füllt seine Felder damit vor.
   */
  impressumSchnappschuss?: SiteBlockPayload;
  /** Nach jeder Änderung: den Stand neu holen. */
  onGeaendert: () => void;
  /** „Zur Knoten-Sektion" — öffnet den Abschnitt „Knoten". */
  onZuKnoten: () => void;
}

export default function WebsiteSection({
  spaceId, bausteine, onGeaendert, onZuKnoten, impressumSchnappschuss,
}: WebsiteSectionProps) {
  const { t } = useTranslation();
  /** A lib refusal as text in the active language — translated at render, so a language switch follows. */
  const fehlerText = (e: SitePublishError | null): string | null => (e ? sitePublishErrorText(t, e) : null);
  const [frage, setFrage] = useState<{ def: BausteinDef; einschalten: boolean; payload?: SiteBlockPayload } | null>(null);
  /** Das offene Bearbeiten-Blatt (1435). `wollteEinschalten`: es kam aus dem Schalter. */
  const [blatt, setBlatt] = useState<{ def: BausteinDef; wollteEinschalten: boolean } | null>(null);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [fehler, setFehler] = useState<{ id: string; err: SitePublishError } | null>(null);

  // ── Der Knoten, auf dem die Seite liegt (3400cx) ─────────────────────────
  //
  // `undefined`: wird gelesen. `null`: ließ sich nicht lesen — dann steht das
  // da, statt „kein Knoten" zu behaupten (**P16**). Neu gelesen, wenn ein
  // Knoten aufgestellt oder entfernt wird (`use-inbox-listener.ts`).
  const [knoten, setKnoten] = useState<PageNodeState | null | undefined>(undefined);
  /** „Noch einmal" nach einem Lesefehler (3400dh): liest neu, die Box bleibt bis zur Antwort. */
  const [leseRunde, setLeseRunde] = useState(0);
  const [liestNeu, setLiestNeu] = useState(false);
  useEffect(() => {
    let abgebrochen = false;
    const lesen = () => {
      void pageNodeState(spaceId).then((k) => {
        if (abgebrochen) return;
        setKnoten(k);
        setLiestNeu(false);
      });
    };
    lesen();
    const knotenEvents = ["aregoland-space-node-registered", "aregoland-space-node-revoked"];
    for (const e of knotenEvents) window.addEventListener(e, lesen);
    return () => { abgebrochen = true; for (const e of knotenEvents) window.removeEventListener(e, lesen); };
  }, [spaceId, leseRunde]);

  const alle = [...BAUSTEINE, ...ANHAENGE];
  const anzahlAn = alle.filter((b) => bausteine[b.id]?.enabled).length;

  /**
   * Was in einem Baustein steht — beim Impressum ergänzt um den Schnappschuss
   * aus dem Adress-Antrag. Feld für Feld, genau wie der Server es beim Rendern
   * auflöst: der eigene Wert schlägt den Schnappschuss, ein leerer nicht.
   */
  function standVon(def: BausteinDef): SiteBlockPayload {
    const eigen = bausteine[def.id]?.payload ?? {};
    if (def.id !== "impressum" || !impressumSchnappschuss) return eigen;
    const gemischt: Record<string, unknown> = { ...eigen };
    for (const [feld, wert] of Object.entries(impressumSchnappschuss)) {
      if (!String((eigen as Record<string, unknown>)[feld] ?? "").trim()) gemischt[feld] = wert;
    }
    return gemischt as SiteBlockPayload;
  }

  /**
   * `payload` überschreibt den bekannten Stand — gebraucht direkt nach dem
   * Speichern im Blatt: der frisch eingetragene Text ist dann noch nicht vom
   * Server zurück, und ohne ihn schickte der Schalter den ALTEN (leeren) Stand
   * hinaus und überschriebe damit, was gerade eingetragen wurde.
   */
  async function schalte(def: BausteinDef, einschalten: boolean, payload?: SiteBlockPayload) {
    setLaeuft(def.id);
    setFehler(null);
    const stand = payload ?? standVon(def);
    const antwort = await publishSiteBlock(spaceId, def.id, einschalten, stand);
    setLaeuft(null);
    // 0.1.56: die Absage steht als Zeile unter der Zeile, die sie ausgelöst
    // hat — kein Toast, der weg ist, bevor der Gründer überlegt hat.
    if (!antwort.ok) { setFehler({ id: def.id, err: antwort }); return; }
    onGeaendert();
  }

  function zeile(def: BausteinDef) {
    const an = !!bausteine[def.id]?.enabled;
    const inhalt = standVon(def);
    const stand = standText(def, inhalt, an);
    // Ein Baustein ohne eigene Felder (Kopfzeile, Termine, Dateien) hat nichts
    // zu bearbeiten — dort steht darum KEIN Stift. Lieber kein Knopf als einer,
    // der sich der Sprachausgabe ankündigt und dann schweigt (**R5**/**P14**).
    const formular = BAUSTEIN_FORMULARE[def.id];
    return (
      <div key={def.id} className="border-t border-line first:border-t-0">
        <div className="flex items-center gap-3 py-2.5">
          <SectionTile icon={def.icon} tone={def.ton} className="w-8 h-8 rounded-lg shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold">{def.name}</p>
            <p className="text-[11px] text-fg-muted leading-snug">
              {def.pflicht && <span className="text-warning font-semibold">Pflicht · </span>}
              {stand}
            </p>
          </div>
          {/* 3312az (card 0.1.102 piece 7): steht der Baustein oben offen oder
              als Kachel? Nur an eingeschalteten Bausteinen, die oben stehen
              können. Ändert nicht, WAS hinausgeht — darum ohne Rückfrage. */}
          {an && SITE_OFFEN_BAUSTEINE.includes(def.id) && (() => {
            const offen = siteBlockOffen(def.id, inhalt);
            return (
              <Button
                variant={offen ? "soft" : "secondary"}
                size="sm"
                aria-pressed={offen}
                disabled={laeuft === def.id}
                onClick={() => void schalte(def, true, { ...inhalt, open: !offen })}
                className="text-[11px] px-2.5"
              >
                {/* Name as content: Android drops an aria-label on a toggle (3636). */}
                <span className="sr-only">{`${def.name}: oben offen`}</span>
                <span aria-hidden="true">{offen ? "oben offen" : "zugeklappt"}</span>
              </Button>
            );
          })()}
          {formular && (
            <Button
              variant="ghost"
              size="icon"
              aria-label={`${def.name} bearbeiten`}
              onClick={() => setBlatt({ def, wollteEinschalten: false })}
            >
              <Pencil size={15} aria-hidden="true" />
            </Button>
          )}
          {def.pflicht ? (
            // Kein Schalter, sondern ein Schloss mit Grund daneben: ein
            // gesperrter Schalter wäre ein „geht nicht" ohne Erklärung (P14).
            <span
              className="w-11 flex items-center justify-center text-fg-muted"
              title="Eine Seite ohne Verantwortlichen gibt es nicht (§ 5 DDG)"
            >
              <Lock size={16} aria-hidden="true" />
              <span className="sr-only">Steht immer — Pflichtangabe</span>
            </span>
          ) : (
            <Toggle
              checked={an}
              onChange={() => {
                // 1435: Einschalten, wo nichts drinsteht, führt nicht in eine
                // Absage, sondern dorthin, wo es weitergeht — ins Blatt. Nach
                // dem Speichern fragt der S6-Dialog wie sonst auch; der
                // Schalter selbst schaltet nach wie vor nicht (**P16**).
                if (!an && siteBlockBrauchtInhalt(def.id) && !siteBlockHatInhalt(def.id, standVon(def))) {
                  setFehler(null);
                  setBlatt({ def, wollteEinschalten: true });
                  return;
                }
                setFrage({ def, einschalten: !an });
              }}
              disabled={laeuft === def.id}
              aria-label={`${def.name} öffentlich zeigen`}
            />
          )}
        </div>
        {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
        <InlineError className="pb-2">{fehler?.id === def.id ? fehlerText(fehler.err) : null}</InlineError>
      </div>
    );
  }

  /** Der Weg zum Abschnitt „Knoten" — in den beiden Zuständen ohne Seite. */
  const zuKnoten = (
    <button type="button" onClick={onZuKnoten} className="inline-flex items-center min-h-11 text-[11px] font-medium text-warning underline">
      Zur Knoten-Sektion
    </button>
  );
  const kopf = (
    <p className="text-xs text-fg-muted leading-relaxed">
      Was hier an ist, steht im offenen Internet — lesbar ohne Aregoland-Konto.
    </p>
  );

  if (knoten === undefined) {
    return <div className="space-y-4">{kopf}<p className="text-[11px] text-fg-muted">Wird geladen …</p></div>;
  }
  if (knoten === null) {
    return (
      <div className="space-y-4">
        {kopf}
        {/* P14: der Weg weiter steht neben der Absage — wie beim Haus, wenn der Server nicht antwortet. */}
        <NoticeBox tone="warning">
          <p>Die Knoten deines Hauses ließen sich gerade nicht lesen. Versuch es gleich noch einmal.</p>
          <Button
            variant="secondary"
            size="sm"
            className="mt-2"
            disabled={liestNeu}
            onClick={() => { setLiestNeu(true); setLeseRunde((n) => n + 1); }}
          >
            Noch einmal
          </Button>
        </NoticeBox>
      </div>
    );
  }
  if (knoten.kind !== "domain") {
    // ① kein Knoten für das ganze Haus · ③ ein Knoten ohne eigene Adresse —
    // nur der Hinweis, keine Bausteine: ohne Knoten mit Adresse gibt es keine Seite.
    return (
      <div className="space-y-4">
        {kopf}
        <div className="bg-warning-soft border border-warning/30 rounded-xl p-3">
          <p className="text-xs text-warning leading-relaxed">
            {knoten.kind === "none"
              ? "Deine Webseite liegt auf einem Knoten deines Hauses, unter deiner eigenen Adresse — nicht bei Aregoland. Stell zuerst einen Knoten für das ganze Haus auf."
              : `Dein Knoten „${knoten.name}“ hat noch keine eigene Adresse. Ohne sie gibt es keine Webseite. Richte deine Domain am Knoten ein, dann steht deine Seite darunter.`}
          </p>
          {zuKnoten}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      {kopf}

      {/* ② Knoten mit Adresse: die Adresse, die der Knoten meldet — nur zum Lesen. */}
      <div className="bg-accent-soft border border-accent/30 rounded-xl p-3 flex items-center gap-3">
        <Globe size={18} className="text-accent shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-accent break-all">{adresseVon(knoten.url)}</p>
          <p className="text-[11px] text-fg-muted leading-snug">
            Auf deinem Knoten „{knoten.name}“. Adresse und Zertifikat richtest du am Knoten ein.
          </p>
          <p className="text-[11px] text-fg-muted">
            {anzahlAn === 0
              ? "Noch kein Baustein an — die Seite zeigt nur dein Impressum."
              : `${anzahlAn} von ${alle.length} Bausteinen öffentlich`}
          </p>
        </div>
      </div>
      {knoten.online ? (
        <p className="flex items-center gap-2 text-[11px] text-fg-muted">
          <span className="w-2 h-2 rounded-full bg-accent shrink-0" aria-hidden="true" />
          Knoten online — deine Seite ist erreichbar.
        </p>
      ) : (
        <NoticeBox tone="warning" icon={<span className="block w-2 h-2 rounded-full bg-surface-2 mt-1" />}>
          <b>Knoten offline</b> — deine Seite ist gerade nicht erreichbar. Sie ist wieder da, sobald der Knoten läuft.
        </NoticeBox>
      )}

      <div>
        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest mb-1">Bausteine</p>
        <div className="bg-surface border border-line rounded-xl px-3">
          {BAUSTEINE.map(zeile)}
        </div>
      </div>

      <div>
        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest mb-1">
          Aus dem Haus
        </p>
        <div className="bg-surface border border-line rounded-xl px-3">
          {ANHAENGE.map(zeile)}
        </div>
        <p className="text-[11px] text-fg-muted mt-1.5 leading-snug">
          Termine und Dateien kommen aus dem Haus selbst. Hier steht nur, ob sie auch
          auf der Webseite erscheinen.
        </p>
      </div>

      <div>
        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest mb-1">
          Was die Kopfzeile zeigt
        </p>
        <div className="bg-surface border border-line rounded-xl px-3">
          {zeile({
            id: "kopf", name: "Mitglieder-Zahl zeigen", ton: "green", icon: Users,
            raus: ["wie viele Menschen im Haus sind — nur die Zahl, nie ein Name"],
          })}
        </div>
      </div>

      {/* ── Der Dialog vor dem Schalten (S6) ──────────────────────── */}
      {/* Der kanonische Bestätigungs-Dialog (0.1.8), kein Eigenbau: Titel,
          Beschreibung, zwei Knöpfe — und die Feld-Liste als `children`
          dazwischen, genau dafür ist der Schlitz da. */}
      {/* delete-confirm-ok: Verstecken oder öffentlich schalten löscht nichts */}
      <ConfirmDialog
        open={!!frage}
        onOpenChange={(offen: boolean) => { if (!offen) setFrage(null); }}
        title={
          frage?.einschalten
            ? `„${frage.def.name}" öffentlich zeigen?`
            : `„${frage?.def.name ?? ""}" wieder verstecken?`
        }
        description={
          frage?.einschalten
            ? "Dieser Baustein verlässt die Ende-zu-Ende-Verschlüsselung. Ab dem Einschalten liegt er auf dem Knoten deines Hauses und kann von jedem im Internet gelesen werden — ohne Aregoland-Konto, ohne Anmeldung."
            : "Von deiner Seite ist der Baustein sofort weg. Was Suchmaschinen oder Leser bereits kopiert haben, können wir nicht zurückholen — das kann niemand."
        }
        confirmLabel={frage?.einschalten ? "Öffentlich schalten" : "Verstecken"}
        variant={frage?.einschalten ? "default" : "destructive"}
        busy={!!frage && laeuft === frage.def.id}
        onConfirm={() => {
          const f = frage;
          setFrage(null);
          if (f) void schalte(f.def, f.einschalten, f.payload);
        }}
      >
        {frage?.einschalten && (
          <div className="mb-5 p-3 bg-surface-2 rounded-xl text-[13px] leading-relaxed">
            <p className="font-semibold mb-1">Was hinausgeht:</p>
            <ul className="list-disc ps-5 space-y-0.5 text-fg-muted">
              {frage.def.raus.map((r) => <li key={r}>{r}</li>)}
            </ul>
            <p className="font-semibold mt-2 mb-1">Was nicht hinausgeht:</p>
            <p className="text-fg-muted">Alles andere aus dem Haus — Räume, Chats, Mitglieder.</p>
          </div>
        )}
      </ConfirmDialog>

      {/* ── Das Bearbeiten-Blatt (1435) ──────────────────────────────
          Es hängt HIER, nicht beim Aufrufer: bis 1435 trug der Stift-Knopf
          einen Kommentar („das Blatt hängt der Aufrufer ein") statt einer
          Handlung, einen Prop dafür gab es nie, und kein Gründer konnte je
          einen Baustein füllen. Wer die Sektion einbaut, bekommt das Blatt
          jetzt mit — es gibt nichts mehr zu verkabeln. */}
      {blatt && BAUSTEIN_FORMULARE[blatt.def.id] && (
        <WebsiteBlockSheet
          spaceId={spaceId}
          blockId={blatt.def.id}
          name={blatt.def.name}
          formular={BAUSTEIN_FORMULARE[blatt.def.id]!}
          payload={standVon(blatt.def)}
          enabled={!!bausteine[blatt.def.id]?.enabled}
          wollteEinschalten={blatt.wollteEinschalten}
          onClose={() => setBlatt(null)}
          onGespeichert={({ payload, wollteEinschalten }) => {
            const def = blatt.def;
            setBlatt(null);
            onGeaendert();
            // Kam das Blatt aus dem Schalter, geht es jetzt weiter, wo es
            // stehengeblieben ist: mit der Frage aus **S6**. Der frisch
            // eingetragene Stand reist mit — vom Server ist er noch nicht
            // zurück, und ohne ihn schickte der Schalter den alten hinaus.
            if (wollteEinschalten) setFrage({ def, einschalten: true, payload });
          }}
        />
      )}
    </div>
  );
}

/** Die Adresse des Knotens, wie ein Mensch sie liest — ohne „https://" und Schrägstrich am Ende. */
function adresseVon(url: string): string {
  try { const u = new URL(url); return u.host + (u.pathname === "/" ? "" : u.pathname); } catch { return url; }
}

/** Kurzer Stand einer Zeile — was drinsteht, nicht was möglich wäre. */
function standText(def: BausteinDef, payload: SiteBlockPayload | undefined, an: boolean): string {
  if (def.id === "kopf") return "Steht sonst in der Kopfzeile neben dem Namen";
  if (def.id === "app") return an ? "An · Knopf „App öffnen“ oben auf der Seite" : "Aus";
  if (def.id === "termine") return "Die als öffentlich markierten Termine des Hauses";
  if (def.id === "dateien") return "Die freigegebenen Dateien des Hauses";
  if (!siteBlockHatInhalt(def.id, payload)) return "Noch nichts eingetragen";
  const inhalt = (payload ?? {}) as Record<string, unknown>;

  const grenzen = SITE_LIMITS[def.id];
  if (grenzen?.maxEintraege) {
    const n = payload?.items?.length ?? 0;
    const anzahl = `${n} ${n === 1 ? "Eintrag" : "Einträge"}`;
    // 3312x: eine eigene Überschrift steht vorn — sie ist, was der Gründer wiedererkennt.
    const eigeneUeberschrift = String(payload?.heading ?? "").trim();
    return eigeneUeberschrift ? `${einzeilig(eigeneUeberschrift)} · ${anzahl}` : anzahl;
  }
  if (def.id === "impressum") {
    return [inhalt.name, inhalt.address].filter(Boolean).map(String).join(" · ");
  }
  // Die Überschrift zuerst — sie ist das, was der Gründer geschrieben hat und
  // wiedererkennt. Eine reine Zeichenzahl sagt ihm nicht, WAS dort steht.
  const kopf = String(inhalt.heading ?? "").trim();
  const text = String(inhalt.text ?? "");
  if (kopf && text.trim()) return `${einzeilig(kopf)} · ${text.length.toLocaleString(appLocale())} Zeichen`;
  if (kopf) return einzeilig(kopf);
  if (text.trim()) return `${text.length.toLocaleString(appLocale())} Zeichen`;

  // Alles Übrige — Kontakt zum Beispiel hat gar kein `text`-Feld und stand bis
  // 1435 auch mit voller Anschrift auf „Noch nichts eingetragen". Hier zählt,
  // was wirklich gefüllt ist.
  const gefuellt = Object.keys(grenzen?.felder ?? {})
    .map((feld) => String(inhalt[feld] ?? "").trim())
    .filter(Boolean);
  return gefuellt.slice(0, 2).map(einzeilig).join(" · ");
}

/** Erste Zeile, auf Zeilenbreite gekürzt — die Zeile hat nur eine Zeile. */
function einzeilig(wert: string): string {
  const erste = wert.split("\n")[0].trim();
  return erste.length > 40 ? `${erste.slice(0, 39)}…` : erste;
}
