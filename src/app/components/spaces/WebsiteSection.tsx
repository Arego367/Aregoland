/**
 * Die Webseite-Sektion in den Haus-Einstellungen (Deckblatt 1421k, Entwurf A).
 *
 * Hier stellt der Gründer ein, was von seinem Haus unter `aregoland.eu/<kürzel>`
 * im offenen Internet steht. **Feste Bausteine zum An- und Ausschalten, kein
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
 *   * **Beim Ausschalten die Wahrheit.** Von unserer Seite ist er sofort weg —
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
  Lock, Pencil, Trash2, Users, Link2, Smartphone, UserPlus,
} from "lucide-react";
import Button from "../Button";
import InlineError from "../InlineError";
import { ConfirmDialog } from "@/app/components/ui/AppDialog";
import Toggle from "../Toggle";
import TextField from "../TextField";
import ReadoutField from "../ReadoutField";
import SectionTile, { type SectionTileTone } from "../SectionTile";
import { adresseText, type HausAdresse } from "@/app/lib/space-site-publish";
import ActionRow from "../ActionRow";
import WebsiteBlockSheet, { BAUSTEIN_FORMULARE } from "./WebsiteBlockSheet";
import {
  publishSiteBlock, renewSite, siteBlockBrauchtInhalt, siteBlockHatInhalt, siteBlockOffen, SITE_OFFEN_BAUSTEINE,
  claimEigeneAdresse, dropEigeneAdresse, fetchEigeneAdressen, verifyEigeneAdresse,
  SITE_LIMITS, SITE_WARN_DAYS, sitePublishErrorText,
  type EigeneAdresse, type SiteBlockId, type SiteBlockPayload, type SitePublishError,
} from "@/app/lib/space-site-publish";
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
  slug: string;
  /**
   * ALLE Adressen des Hauses (1545, [[6.111]]) — vom Server, nicht hier
   * zusammengebaut. Bis dahin stand an zwei Stellen fest `aregoland.eu/{slug}`,
   * und für unser eigenes Haus war das schlicht falsch: es liegt auf der blanken
   * Wurzel und hat gar kein Kürzel zu zeigen (Aras, 1435m: „ja ich will es weg.
   * Ich sehe es in der App aber drin!").
   *
   * Leer heißt: der Server hat noch nichts gesagt (kein Netz, älterer Stand).
   * Dann fällt die Anzeige auf `slug` zurück — weniger wissen, aber nie etwas
   * Falsches behaupten (**P16**).
   */
  adressen?: HausAdresse[];
  /** Was gerade an ist — kommt aus /public-space/<slug> bzw. dem lokalen Stand. */
  bausteine: Partial<Record<string, { enabled: boolean; payload: SiteBlockPayload }>>;
  /**
   * Das Impressum aus dem Adress-Antrag (1435). Solange der Gründer es nie
   * angefasst hat, steht GENAU DAS auf der Seite — das Bearbeiten-Blatt füllt
   * seine Felder damit vor, statt drei leere Zeilen zu zeigen und den
   * Schnappschuss beim ersten Speichern zu verdrängen.
   */
  impressumSchnappschuss?: SiteBlockPayload;
  /** Nach jeder Änderung: den Stand neu holen. */
  onGeaendert: () => void;
  /** Wann die Seite ausläuft (ISO). Fehlt sie, gibt es noch keine Laufzeit. */
  laeuftBis?: string | null;
  /** Ruht die Seite gerade? Dann ist der Knopf „zurückholen", nicht „verlängern". */
  ruht?: boolean;
}

export default function WebsiteSection({
  spaceId, slug, adressen, bausteine, onGeaendert, laeuftBis, ruht = false, impressumSchnappschuss,
}: WebsiteSectionProps) {
  const { t } = useTranslation();
  /** A lib refusal as text in the active language — translated at render, so a language switch follows. */
  const fehlerText = (e: SitePublishError | null): string | null => (e ? sitePublishErrorText(t, e) : null);
  /**
   * Was oben im Kopf steht. Kennt der Server die Adressen, gelten seine —
   * sonst der alte Weg aus dem Antrag, damit hier nie eine leere Zeile steht.
   */
  const zeigeAdressen: HausAdresse[] = (adressen && adressen.length > 0)
    ? adressen
    : (slug ? [{ slug, art: "kuerzel" as const }] : []);
  const [frage, setFrage] = useState<{ def: BausteinDef; einschalten: boolean; payload?: SiteBlockPayload } | null>(null);
  /** Das offene Bearbeiten-Blatt (1435). `wollteEinschalten`: es kam aus dem Schalter. */
  const [blatt, setBlatt] = useState<{ def: BausteinDef; wollteEinschalten: boolean } | null>(null);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [fehler, setFehler] = useState<{ id: string; err: SitePublishError } | null>(null);
  const [laeuftRenew, setLaeuftRenew] = useState(false);
  const [renewFehler, setRenewFehler] = useState<SitePublishError | null>(null);
  const [frageAbgeben, setFrageAbgeben] = useState(false);
  const [abgebenFehler, setAbgebenFehler] = useState<SitePublishError | null>(null);

  // ── Eigene Adressen (1545aq) ─────────────────────────────────────────────
  //
  // Der Stand wird HIER geholt und nicht vom Aufrufer hereingereicht: jede der
  // drei Handlungen gibt die frische Liste selbst zurück, und wer sie von dort
  // nimmt, kann gar nicht auseinanderlaufen. Ein zweiter Weg über den Aufrufer
  // wäre eine zweite Quelle für dieselbe Frage.
  //
  // `null` heißt „noch nicht gefragt" und ist NICHT dasselbe wie die leere
  // Liste: solange nichts da ist, steht auch keine Aussage da (**P16**).
  const [eigene, setEigene] = useState<EigeneAdresse[] | null>(null);
  const [eigeneFehler, setEigeneFehler] = useState<SitePublishError | null>(null);
  const [neueAdresse, setNeueAdresse] = useState("");
  const [neueFehler, setNeueFehler] = useState<SitePublishError | null>(null);
  const [neueLaeuft, setNeueLaeuft] = useState(false);
  /** Welche Adresse gerade arbeitet — je Zeile, damit die anderen bedienbar bleiben. */
  const [adressLaeuft, setAdressLaeuft] = useState<string | null>(null);
  const [adressFehler, setAdressFehler] = useState<{ domain: string; err: SitePublishError } | null>(null);
  const [frageAbnehmen, setFrageAbnehmen] = useState<string | null>(null);

  useEffect(() => {
    let abgebrochen = false;
    void (async () => {
      const a = await fetchEigeneAdressen(spaceId);
      if (abgebrochen) return;
      // Fehlschlag heißt NICHT „keine Adressen". Die Liste bleibt `null`, und
      // der Grund steht da — sonst läse der Gründer eine leere Liste als
      // „nichts eingetragen" und trüge seine Adresse ein zweites Mal ein.
      if (!a.ok) { setEigeneFehler(a); return; }
      setEigeneFehler(null);
      setEigene(a.adressen);
    })();
    return () => { abgebrochen = true; };
  }, [spaceId]);

  const alle = [...BAUSTEINE, ...ANHAENGE];
  const anzahlAn = alle.filter((b) => bausteine[b.id]?.enabled).length;

  // ── Der Hinweis vor dem Ablauf (Aras, 1421u) ────────────────────────────
  //
  // Der Server merkt sich 30 Tage vorher, dass er gewarnt hat, und schickt
  // einen INHALTSFREIEN Weckruf. Gelesen wird die Warnung erst hier: die Karte
  // unten sagt in den letzten 30 Tagen, wie viele Tage bleiben und was am
  // Stichtag passiert, statt weiter neutral ein Datum zu zeigen.
  //
  // **Hier und nirgends sonst.** Aras: „Kein EMail, das soll in der App
  // Informiert werden, da wo es bestellt wird, nicht anderswo." Die Webseite
  // wird in dieser Sektion bestellt — also steht der Hinweis in dieser
  // Sektion. Kein zweiter Ort, keine Benachrichtigung daneben.
  //
  // Ohne das wäre „Wir sagen Bescheid, bevor sie ausläuft" ein Satz, den die
  // App nicht einlöst (**P16**): der Weckruf trägt keinen Text, und die Karte
  // sah am Tag 29 aus wie am Tag 300.
  const restTage = !ruht && laeuftBis ? tageBis(laeuftBis) : null;
  const laeuftAus = restTage !== null && restTage <= SITE_WARN_DAYS;
  /** Warn-Ton: die Karte will etwas vom Gründer — ruhend oder gleich ruhend. */
  const drueckt = ruht || laeuftAus;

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

  // ── Die drei Handlungen an einer eigenen Adresse (1545aq) ────────────────
  //
  // Jede nimmt die frische Liste aus ihrer EIGENEN Antwort. Ein zweiter Abruf
  // danach wäre ein zweiter Stand derselben Frage — und der eine wäre irgendwann
  // der ältere.

  async function trageEin() {
    const wunsch = neueAdresse.trim().toLowerCase();
    if (!wunsch) return;
    setNeueLaeuft(true);
    setNeueFehler(null);
    const a = await claimEigeneAdresse(spaceId, wunsch);
    setNeueLaeuft(false);
    // 0.1.56: die Absage steht am Feld, das sie ausgelöst hat. Das Feld wird
    // dabei NICHT geleert — der Gründer soll seine Adresse verbessern können,
    // statt sie neu zu tippen.
    if (!a.ok) { setNeueFehler(a); return; }
    setEigene(a.adressen);
    setNeueAdresse("");
  }

  async function weiseNach(domain: string) {
    setAdressLaeuft(domain);
    setAdressFehler(null);
    const a = await verifyEigeneAdresse(spaceId, domain);
    setAdressLaeuft(null);
    if (!a.ok) { setAdressFehler({ domain, err: a }); return; }
    setEigene(a.adressen);
  }

  async function nimmAb(domain: string) {
    setAdressLaeuft(domain);
    setAdressFehler(null);
    const a = await dropEigeneAdresse(spaceId, domain);
    setAdressLaeuft(null);
    if (!a.ok) { setAdressFehler({ domain, err: a }); return; }
    setEigene(a.adressen);
    // Stand die Adresse im Netz, ist sie auch aus der Adress-Liste oben weg —
    // die kommt vom Aufrufer und erfährt es nur, wenn wir es sagen. Ohne das
    // stünde dort weiter eine Adresse, die es nicht mehr gibt.
    onGeaendert();
  }

  /** Eine eingetragene eigene Adresse mit ihrem Zustand. */
  function eigenZeile(e: EigeneAdresse) {
    const lage = eigenLage(e, adressen ?? []);
    const arbeitet = adressLaeuft === e.domain;
    return (
      <div key={e.domain} className="border-t border-line first:border-t-0 py-3 space-y-2">
        <div className="flex items-center gap-3">
          <SectionTile icon={Link2} tone={EIGEN_TON[lage]} className="w-8 h-8 rounded-lg shrink-0" />
          <div className="flex-1 min-w-0">
            <p className="text-sm font-semibold break-all">{e.domain}</p>
            {/* Der Zustand steht als SATZ da, nicht nur als Farbe — Farbe allein
                trägt nie die Bedeutung (0.3). */}
            <p className="text-[11px] text-fg-muted leading-snug">
              {lage === "eingetragen" && "Eingetragen — noch nicht nachgewiesen"}
              {lage === "nachgewiesen" && (ruht
                ? "Nachgewiesen. Solange dein Auftritt ruht, steht sie nicht im Netz — hol die Seite oben zurück, dann kommt sie von selbst."
                : "Nachgewiesen. Sie geht in den nächsten Minuten von selbst ins Netz — wir holen dafür noch ihr Sicherheits-Schloss.")}
              {lage === "steht" && "Steht im Netz"}
              {lage === "ruht" && "Steht gerade nicht im Netz. Meistens zeigt die Adresse nicht mehr auf uns — sieh bei deinem Anbieter nach. Sobald es wieder stimmt, kommt sie von selbst zurück."}
            </p>
          </div>
          <Button
            variant="ghost"
            size="icon"
            aria-label={`${e.domain} abnehmen`}
            disabled={arbeitet}
            onClick={() => { setAdressFehler(null); setFrageAbnehmen(e.domain); }}
          >
            <Trash2 size={15} aria-hidden="true" />
          </Button>
        </div>

        {/* Der eine Handgriff, der beim Anbieter des Gründers passiert. Er muss
            abschreibbar sein, nicht erklärt — darum der kanonische Lese-Kasten
            mit Kopier-Knopf (0.1.46) und nicht ein Satz Fließtext. */}
        {lage === "eingetragen" && (
          <div className="space-y-2">
            <p className="text-[11px] text-fg-muted leading-snug">
              Trag das bei deinem Adress-Anbieter ein — dort, wo du diese Adresse verwaltest.
              Danach drück auf „Nachweisen".
            </p>
            <ReadoutField label="Name des Eintrags (Typ TXT)" value={e.recordName} rows={1} />
            <ReadoutField label="Wert des Eintrags" value={e.recordValue} rows={1} />
            <Button size="sm" disabled={arbeitet} onClick={() => void weiseNach(e.domain)}>
              {arbeitet ? "Wird geprüft …" : "Nachweisen"}
            </Button>
          </div>
        )}

        {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
        <InlineError>{adressFehler?.domain === e.domain ? fehlerText(adressFehler.err) : null}</InlineError>
      </div>
    );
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
                aria-label={`${def.name}: oben offen`}
                disabled={laeuft === def.id}
                onClick={() => void schalte(def, true, { ...inhalt, open: !offen })}
                className="text-[11px] px-2.5"
              >
                {offen ? "oben offen" : "zugeklappt"}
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
              title="Eine Seite unter unserer Domain ohne Verantwortlichen gibt es nicht (§ 5 DDG)"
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

  return (
    <div className="space-y-4">
      <p className="text-xs text-fg-muted leading-relaxed">
        Was hier an ist, steht im offenen Internet — lesbar ohne Aregoland-Konto.
      </p>

      <div className="bg-accent-soft border border-accent/30 rounded-xl p-3 flex items-center gap-3">
        <Globe size={18} className="text-accent shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          {/* Alle Adressen untereinander — jede zeigt das Haus direkt, keine
              leitet auf eine andere um (Aras: „keine Weiterleitung, gar nicht").
              Die automatische AL-H-ID-Adresse steht zuletzt: sie ist die, die
              immer da ist, nicht die, die man herzeigt. */}
          {zeigeAdressen.map((a) => (
            <p key={a.slug} className="text-sm font-semibold text-accent break-all">
              {adresseText(a)}
            </p>
          ))}
          <p className="text-[11px] text-fg-muted">
            {anzahlAn === 0
              ? "Noch kein Baustein an — die Seite zeigt nur dein Impressum."
              : `${anzahlAn} von ${alle.length} Bausteinen öffentlich`}
          </p>
        </div>
      </div>

      {/* ── Die Laufzeit, angeschrieben (1421l) ──────────────────────
          Wie bei einer Domain: der Gründer SIEHT, bis wann seine Seite läuft,
          statt es zu erraten. Jedes Benutzen von Aregoland zieht sie ohnehin
          nach — der Knopf ist für den, der sichergehen will. */}
      {/* Auch OHNE Laufzeit sichtbar, wenn die Seite ruht: dort ist ja gerade
          nichts mehr am Laufen, und genau dann braucht der Gründer den Knopf. */}
      {(laeuftBis || ruht) && (
        <div className={`rounded-xl p-3 border ${
          drueckt
            ? "bg-warning-soft border-warning/30"
            : "bg-surface border-line"
        }`}>
          <p className={`text-sm font-semibold ${drueckt ? "text-warning" : "text-fg"}`}>
            {ruht
              ? "Deine Seite ruht gerade"
              : laeuftAus
                ? (restTage! <= 0
                    ? "Deine Webseite ist abgelaufen"
                    : `Deine Webseite läuft in ${restTage} ${restTage === 1 ? "Tag" : "Tagen"} ab`)
                : `Läuft bis ${datum(laeuftBis!)}`}
          </p>
          <p className="text-[11px] text-fg-muted leading-snug mt-0.5">
            {ruht
              ? "Die Adresse ist weiter für dich reserviert. Ein Druck holt die Seite mit allem Inhalt zurück."
              : laeuftAus
                ? (restTage! <= 0
                    ? `Sie ist am ${datum(laeuftBis!)} ausgelaufen und geht demnächst schlafen. Ein Druck verlängert sie jetzt noch um ein Jahr.`
                    : `Am ${datum(laeuftBis!)} geht sie schlafen — sie steht dann nicht mehr im Netz, bleibt aber ein halbes Jahr für dich reserviert. Ein Druck verlängert um ein Jahr.`)
                : "Solange du Aregoland benutzt, verlängert sie sich von selbst. Wir sagen Bescheid, bevor sie ausläuft."}
          </p>
          <Button
            variant={drueckt ? "primary" : "secondary"}
            size="sm"
            className="mt-2"
            disabled={laeuftRenew}
            onClick={async () => {
              setLaeuftRenew(true);
              setRenewFehler(null);
              const a = await renewSite(spaceId);
              setLaeuftRenew(false);
              // 0.1.56: die Absage steht unter dem Knopf und bleibt, bis der
              // nächste Versuch startet. Gelingt es, sagt der geänderte
              // Zustand es — kein Erfolgs-Toast.
              if (!a.ok) { setRenewFehler(a); return; }
              onGeaendert();
            }}
          >
            {ruht ? "Seite zurückholen" : "Um ein Jahr verlängern"}
          </Button>
          {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
          <InlineError className="mt-2">{fehlerText(renewFehler)}</InlineError>
        </div>
      )}

      {/* ── Eine eigene Adresse mitbringen (1545aq, [[6.111]]) ──────────────
          Aras, 1545h: „er kann gerne eine von uns wünschen … und eigene
          mitbringen". Der Server konnte den ganzen Weg seit 1545j, und die App
          rief ihn nirgends auf — gebaut und für keinen Menschen erreichbar
          (**P5**), dieselbe Form wie beim Einschalt-Knopf vor 1545q.

          Steht HIER und nicht beim Antrag darüber: eine eigene Adresse ist eine
          Adresse dieses Auftritts, sie erbt dessen Laufzeit und ruht mit ihm.
          Der Antrag ist der Weg zum WUNSCHNAMEN, eine andere Sache. */}
      <div>
        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest mb-1">
          Eigene Adresse
        </p>
        <div className="bg-surface border border-line rounded-xl px-3">
          <div className="py-3 space-y-2">
            <p className="text-[11px] text-fg-muted leading-snug">
              Du kannst eine Adresse mitbringen, die dir schon gehört — dein Haus steht dann
              direkt darunter, ohne Weiterleitung. Die Adressen oben bleiben daneben stehen.
            </p>
            {/* Der Haken, der nicht bei uns liegt (Aras, 1545i): die Adresse muss
                beim Anbieter des Besitzers auf uns zeigen und dort auch bleiben.
                Das steht VOR dem Eintragen da, nicht erst in einer Absage. */}
            <p className="text-[11px] text-fg-muted leading-snug">
              Dafür stellst du sie einmal bei deinem Anbieter auf uns um. Verstellst du dort
              später etwas oder läuft sie aus, ist deine Seite unter ihr weg.
            </p>
            {/* 3397: Das Zertifikat kommt von Let's Encrypt (ISRG, USA), und jedes
                ausgestellte Zertifikat steht für immer in öffentlichen
                Zertifikats-Protokollen. Das muss der Gründer wissen, BEVOR er
                einträgt — danach ist der Name nicht mehr zurückzuholen. */}
            <p className="text-[11px] text-fg-muted leading-snug">
              Für die verschlüsselte Verbindung holen wir ein Zertifikat bei Let's Encrypt
              (Internet Security Research Group, USA). Die Adresse steht danach dauerhaft in
              öffentlichen Zertifikats-Protokollen — auch wenn du sie später abnimmst.
            </p>
          </div>

          {/* Fehlschlag beim Lesen heißt NICHT „keine Adressen" — dann steht der
              Grund da statt einer leeren Liste, die wie eine Auskunft aussieht.
              Der Bereich steht immer (1745), sonst bleibt die Absage stumm. */}
          <InlineError className="pb-3">{fehlerText(eigeneFehler)}</InlineError>
          {!eigeneFehler && eigene === null && (
            <p className="text-[11px] text-fg-muted pb-3">Wird geladen …</p>
          )}
          {eigene?.map(eigenZeile)}

          <div className="border-t border-line py-3 space-y-2">
            <TextField
              label={eigene && eigene.length > 0 ? "Noch eine Adresse dazunehmen" : "Deine Adresse"}
              value={neueAdresse}
              onChange={(v) => { setNeueAdresse(v); setNeueFehler(null); }}
              placeholder="meinverein.de"
              inputMode="url"
              autoCapitalize="off"
              autoCorrect="off"
              spellCheck={false}
              maxLength={253}
              hint="Ohne https:// und ohne Schrägstrich."
              error={fehlerText(neueFehler) ?? undefined}
              disabled={neueLaeuft}
            />
            <Button size="sm" disabled={neueLaeuft || !neueAdresse.trim()} onClick={() => void trageEin()}>
              {neueLaeuft ? "Wird eingetragen …" : "Eintragen"}
            </Button>
          </div>
        </div>
      </div>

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

      {!ruht && (
        <>
          <ActionRow
            icon={<Trash2 size={16} aria-hidden="true" />}
            iconTone="danger"
            title="Adresse abgeben"
            subtitle="Die Seite geht offline, das Haus bleibt"
            actionLabel="Abgeben"
            actionVariant="soft"
            onAction={() => setFrageAbgeben(true)}
          />
          {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
          <InlineError>{fehlerText(abgebenFehler)}</InlineError>
        </>
      )}

      {/* Aufhören muss so einfach sein wie anfangen. Und der Dialog sagt, was
          wirklich passiert — nicht „gelöscht": die Adresse bleibt ein halbes
          Jahr für den Gründer reserviert, und der Weg zurück ist derselbe eine
          Druck wie bei einer ausgelaufenen Seite. */}
      {/* delete-confirm-ok: die Adresse bleibt ein halbes Jahr reserviert, ein Druck holt sie zurück */}
      <ConfirmDialog
        open={frageAbgeben}
        onOpenChange={(offen: boolean) => { if (!offen) setFrageAbgeben(false); }}
        title="Adresse abgeben?"
        description="Die Seite geht sofort offline. Dein Haus bleibt, mit allem was darin ist — nur der Auftritt im Internet ist weg."
        confirmLabel="Adresse abgeben"
        variant="destructive"
        busy={laeuftRenew}
        onConfirm={async () => {
          setFrageAbgeben(false);
          setLaeuftRenew(true);
          setAbgebenFehler(null);
          const a = await renewSite(spaceId, true);
          setLaeuftRenew(false);
          if (!a.ok) { setAbgebenFehler(a); return; }
          onGeaendert();
        }}
      >
        <div className="mb-5 p-3 bg-surface-2 rounded-xl text-[13px] leading-relaxed text-fg-muted">
          {/* 1545: Ein Haus hat mehrere Adressen, und das Abgeben nimmt ALLE mit —
              sie sind ein Auftritt, nicht mehrere. Hier stand vorher genau eine,
              fest zusammengebaut; wer zwei hatte, las eine Zusage über die eine
              und verlor beide. */}
          <p>
            {zeigeAdressen.length === 1 ? "Diese Adresse geht offline:" : "Diese Adressen gehen offline:"}
          </p>
          <ul className="mt-1 mb-2 space-y-0.5">
            {zeigeAdressen.map((a) => (
              <li key={a.slug} className="font-mono text-fg break-all">{adresseText(a)}</li>
            ))}
          </ul>
          <p>
            {zeigeAdressen.length === 1 ? "Sie bleibt" : "Sie bleiben"} danach
            <b className="text-fg"> ein halbes Jahr für dich reserviert</b>. In dieser Zeit kann sie
            niemand anders bekommen, und du holst sie mit einem Druck zurück — ohne neuen Antrag.
            Erst danach {zeigeAdressen.length === 1 ? "ist sie" : "sind sie"} frei.
          </p>
          <p className="mt-2">
            Dein Text bleibt so lange liegen. Was Suchmaschinen oder Leser schon kopiert haben,
            können wir nicht zurückholen.
          </p>
        </div>
      </ConfirmDialog>

      {/* Abnehmen ist umkehrbar (neu eintragen geht jederzeit), aber nicht
          folgenlos: stand die Adresse im Netz, ist sie sofort weg, und der
          Beleg für den nächsten Anlauf ist ein anderer. Darum eine Frage davor
          — und eine, die sagt, was wirklich passiert. */}
      {/* delete-confirm-ok: Abnehmen ist umkehrbar, neu eintragen geht jederzeit */}
      <ConfirmDialog
        open={!!frageAbnehmen}
        onOpenChange={(offen: boolean) => { if (!offen) setFrageAbnehmen(null); }}
        title="Adresse abnehmen?"
        description="Unter dieser Adresse steht dann nichts mehr von dir. Dein Haus bleibt, und deine anderen Adressen auch."
        confirmLabel="Abnehmen"
        variant="destructive"
        busy={!!frageAbnehmen && adressLaeuft === frageAbnehmen}
        onConfirm={() => {
          const d = frageAbnehmen;
          setFrageAbnehmen(null);
          if (d) void nimmAb(d);
        }}
      >
        {frageAbnehmen && (
          <div className="mb-5 p-3 bg-surface-2 rounded-xl text-[13px] leading-relaxed text-fg-muted">
            <p className="font-mono text-fg break-all">{frageAbnehmen}</p>
            <p className="mt-2">
              Die Adresse gehört danach wieder dir allein — bei uns bleibt nichts von ihr
              liegen. Du kannst sie jederzeit neu eintragen; der Eintrag bei deinem Anbieter
              ist dann ein anderer und muss neu gesetzt werden.
            </p>
          </div>
        )}
      </ConfirmDialog>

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
            ? "Dieser Baustein verlässt die Ende-zu-Ende-Verschlüsselung. Ab dem Einschalten liegt er auf unserem Server und kann von jedem im Internet gelesen werden — ohne Aregoland-Konto, ohne Anmeldung."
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

/**
 * Der Ton je Zustand einer eigenen Adresse. Reine Farbe — der Zustand selbst
 * steht als Satz daneben (0.3: Farbe allein trägt nie die Bedeutung).
 */
const EIGEN_TON: Record<EigenLage, SectionTileTone> = {
  eingetragen: "amber", nachgewiesen: "blue", steht: "green", ruht: "amber",
};

/** Die vier Zustände einer mitgebrachten Adresse (1545aq). */
type EigenLage = "eingetragen" | "nachgewiesen" | "steht" | "ruht";

/**
 * Was mit einer eingetragenen eigenen Adresse gerade IST.
 *
 * **Der Unterschied zwischen den mittleren beiden ist der ganze Punkt:
 * nachgewiesen ist NICHT im Netz.** Der Abgleich auf dem Wirt läuft
 * viertelstündlich, holt erst das Zertifikat und stellt die Adresse dann hin.
 * Fehlt dieser Zwischenzustand, hält der Gründer eine funktionierende Sache für
 * kaputt und trägt sie ein zweites Mal ein.
 *
 * Gelesen aus ZWEI Quellen, weil keine allein die Antwort hat: die eingetragene
 * Zeile weiß vom Nachweis, die Adress-Liste des Hauses davon, dass unter der
 * Adresse wirklich etwas steht. Eine Zeile, die nur das eine kennt, müsste das
 * andere behaupten (**P16**).
 */
function eigenLage(e: EigeneAdresse, adressen: HausAdresse[]): EigenLage {
  const imNetz = adressen.find((a) => a.art === "domain" && a.slug === e.domain);
  if (imNetz) return imNetz.ruhtSeit ? "ruht" : "steht";
  return e.verifiedAt ? "nachgewiesen" : "eingetragen";
}

/** Datum in der Form, die ein Mensch liest. */
/**
 * Wie viele Tage bleiben noch? `null`, wenn das Datum unlesbar ist.
 *
 * Aufgerundet: solange noch ein angefangener Tag übrig ist, steht „in 1 Tag"
 * da und nicht „in 0 Tagen". Ein Wert **≤ 0** heißt nicht „weg", sondern
 * „abgelaufen, der stündliche Takt hat sie nur noch nicht schlafen gelegt" —
 * ein Druck verlängert dann immer noch.
 */
function tageBis(iso: string): number | null {
  const ziel = new Date(iso).getTime();
  if (!Number.isFinite(ziel)) return null;
  return Math.ceil((ziel - Date.now()) / (24 * 60 * 60 * 1000));
}

function datum(iso: string): string {
  try { return new Date(iso).toLocaleDateString(appLocale(), { day: "2-digit", month: "long", year: "numeric" }); }
  catch { return iso.slice(0, 10); }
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
