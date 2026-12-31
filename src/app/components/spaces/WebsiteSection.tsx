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
  publishSiteBlock, siteBlockBrauchtInhalt, siteBlockHatInhalt, siteBlockOffen, siteOffenBausteine,
  SITE_LIMITS, sitePublishErrorText, imprintComplete, mergedImprint,
  type SiteBlockId, type SiteBlockPayload, type SitePublishError,
} from "@/app/lib/space-site-publish";
import { pageNodeState, type PageNodeState } from "@/app/lib/space-site-node";
import type { TFunction } from "@/i18n/lookup";
import { useTranslation } from "@/i18n/react";

/** Ein Baustein, wie ihn der Gründer sieht. */
interface BausteinDef {
  id: SiteBlockId;
  /** Language key of its name (6785: no words in the table). */
  nameKey: string;
  ton: SectionTileTone;
  icon: typeof Globe;
  /** Das Impressum trägt ein Schloss statt eines Schalters — Pflicht (§ 5 DDG). */
  pflicht?: boolean;
  /** Was hinausgeht — Feld für Feld, für den Dialog vor dem Einschalten (S6); Sprachschlüssel. */
  raus: string[];
}

/**
 * Die feste Liste. Sie ist nicht erweiterbar, und das ist der Unterschied
 * zwischen festen Bausteinen und einem Baukasten. Die Reihenfolge hier ist die
 * Reihenfolge auf der Seite.
 */
const BAUSTEINE: BausteinDef[] = [
  {
    id: "impressum", nameKey: "spaces.siteName_impressum", ton: "green", icon: FileText, pflicht: true,
    // „Umsatzsteuer", nicht „USt-IdNr." — gleiche Wortwahl wie das Feld im
    // Bearbeiten-Blatt und die Überschrift auf der Seite (1435). Eine
    // Aufzählung, die eine NUMMER ankündigt, passt nicht zu der Angabe, die
    // die meisten kleinen Häuser wirklich machen: einer Verneinung.
    raus: ["spaces.siteOut_impressum1", "spaces.siteOut_impressum2", "spaces.siteOut_impressum3", "spaces.siteOut_impressum4"],
  },
  {
    // 3312o (card 0.1.102): nur der Schalter. Text und Ziel des Knopfs stehen
    // fest — kein Haus kann ihn woandershin zeigen lassen.
    id: "app", nameKey: "spaces.siteName_app", ton: "indigo", icon: Smartphone,
    raus: ["spaces.siteOut_app1"],
  },
  {
    id: "willkommen", nameKey: "spaces.siteName_willkommen", ton: "teal", icon: Home,
    raus: ["spaces.siteOut_heading", "spaces.siteOut_text"],
  },
  {
    id: "links", nameKey: "spaces.siteName_links", ton: "blue", icon: Link2,
    raus: ["spaces.siteOut_links1"],
  },
  {
    id: "angebot", nameKey: "spaces.siteName_angebot", ton: "amber", icon: Star,
    raus: ["spaces.siteOut_angebot1"],
  },
  {
    // 3312ab: der Weg von außen ins Haus — über die Einladung des Hauses.
    id: "beitreten", nameKey: "spaces.siteName_beitreten", ton: "violet", icon: UserPlus,
    raus: ["spaces.siteOut_heading", "spaces.siteOut_text", "spaces.siteOut_beitreten3"],
  },
  {
    id: "kontakt", nameKey: "spaces.siteName_kontakt", ton: "blue", icon: MapPin,
    raus: ["spaces.siteOut_kontakt1", "spaces.siteOut_kontakt2", "spaces.siteOut_kontakt3", "spaces.siteOut_kontakt4"],
  },
  {
    id: "news", nameKey: "spaces.siteName_news", ton: "violet", icon: Newspaper,
    raus: ["spaces.siteOut_news1", "spaces.siteOut_news2"],
  },
  {
    id: "recht:datenschutz", nameKey: "spaces.siteName_datenschutz", ton: "cyan", icon: FileText,
    raus: ["spaces.siteOut_datenschutz1"],
  },
  {
    id: "recht:agb", nameKey: "spaces.siteName_agb", ton: "indigo", icon: FileText,
    raus: ["spaces.siteOut_agb1"],
  },
  {
    id: "recht:widerruf", nameKey: "spaces.siteName_widerruf", ton: "pink", icon: FileText,
    raus: ["spaces.siteOut_widerruf1"],
  },
];

/** Termine und Dateien haben ihre eigenen Wege — hier nur der Schalter. */
const ANHAENGE: BausteinDef[] = [
  { id: "termine", nameKey: "spaces.siteName_termine", ton: "pink", icon: Calendar,
    raus: ["spaces.siteOut_termine1", "spaces.siteOut_termine2"] },
  { id: "dateien", nameKey: "spaces.siteName_dateien", ton: "indigo", icon: Package,
    // 3312ae: Bilder und Videos stehen als Bild bzw. Film auf der Seite — das
    // muss der Gründer VOR dem Einschalten lesen (**S6**): jeder im Netz sieht sie.
    raus: ["spaces.siteOut_dateien1", "spaces.siteOut_dateien2", "spaces.siteOut_dateien3"] },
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
  /** The node state given instead of read — the test run draws every state with it (6785). */
  knotenStand?: PageNodeState;
}

export default function WebsiteSection({
  spaceId, bausteine, onGeaendert, onZuKnoten, impressumSchnappschuss, knotenStand,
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
  const [knoten, setKnoten] = useState<PageNodeState | null | undefined>(knotenStand);
  /** „Noch einmal" nach einem Lesefehler (3400dh): liest neu, die Box bleibt bis zur Antwort. */
  const [leseRunde, setLeseRunde] = useState(0);
  const [liestNeu, setLiestNeu] = useState(false);
  useEffect(() => {
    if (knotenStand) return;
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
  }, [spaceId, leseRunde, knotenStand]);

  const alle = [...BAUSTEINE, ...ANHAENGE];
  const anzahlAn = alle.filter((b) => bausteine[b.id]?.enabled).length;

  /**
   * Was in einem Baustein steht — beim Impressum ergänzt um den Schnappschuss
   * aus dem Adress-Antrag. Feld für Feld, genau wie der Server es beim Rendern
   * auflöst: der eigene Wert schlägt den Schnappschuss, ein leerer nicht.
   */
  function standVon(def: BausteinDef): SiteBlockPayload {
    const eigen = bausteine[def.id]?.payload ?? {};
    return def.id === "impressum" ? mergedImprint(eigen, impressumSchnappschuss) : eigen;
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
    const name = t(def.nameKey);
    const stand = standText(t, def, inhalt, an);
    // Ein Baustein ohne eigene Felder (Kopfzeile, Termine, Dateien) hat nichts
    // zu bearbeiten — dort steht darum KEIN Stift. Lieber kein Knopf als einer,
    // der sich der Sprachausgabe ankündigt und dann schweigt (**R5**/**P14**).
    const formular = BAUSTEIN_FORMULARE[def.id];
    return (
      <div key={def.id} className="border-t border-line first:border-t-0">
        {/* 7108: where the controls do not fit beside the name they move together
            onto the line below, over the whole row's width. The name's own width
            decides (at least 7rem for the words); the state line wraps and asks
            for no width (`w-0 min-w-full`). */}
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 py-2.5">
          <div className="grow min-w-0 flex items-center gap-3">
            <SectionTile icon={def.icon} tone={def.ton} className="w-8 h-8 rounded-lg shrink-0" />
            <div className="grow min-w-28">
              <p className="text-sm font-semibold break-words">{name}</p>
              <p className="w-0 min-w-full text-[11px] text-fg-muted leading-snug wrap-anywhere">
                {def.pflicht && <span className="text-warning font-semibold">{t("spaces.siteMandatory")} · </span>}
                {stand}
              </p>
            </div>
          </div>
          <div className="ms-auto flex flex-wrap items-center justify-end gap-x-2 gap-y-1">
            {/* 3312az (card 0.1.102 piece 7): steht der Baustein oben offen oder
                als Kachel? Nur an eingeschalteten Bausteinen, die oben stehen
                können. Ändert nicht, WAS hinausgeht — darum ohne Rückfrage. */}
            {an && siteOffenBausteine().includes(def.id) && (() => {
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
                  <span className="sr-only">{t("spaces.siteOpenTopNamed", { name })}</span>
                  <span aria-hidden="true">{t(offen ? "spaces.siteOpenTop" : "spaces.siteFolded")}</span>
                </Button>
              );
            })()}
            {formular && (
              <Button
                variant="ghost"
                size="icon"
                aria-label={t("spaces.siteEditNamed", { name })}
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
                title={t("spaces.siteMandatoryTitle")}
              >
                <Lock size={16} aria-hidden="true" />
                <span className="sr-only">{t("spaces.siteAlwaysThere")}</span>
              </span>
            ) : (
              // The switch takes 10 px above and below out of the layout; given back
              // here, or its tap area lies over the line above.
              <span className="flex py-[10px]">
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
                  aria-label={t("spaces.siteShowNamed", { name })}
                />
              </span>
            )}
          </div>
        </div>
        {/* Absage-Bereich steht immer (1745): bedingt eingehängt bliebe sie stumm. */}
        <InlineError className="pb-2">{fehler?.id === def.id ? fehlerText(fehler.err) : null}</InlineError>
      </div>
    );
  }

  /** Der Weg zum Abschnitt „Knoten" — in den beiden Zuständen ohne Seite. */
  const zuKnoten = (
    <button type="button" onClick={onZuKnoten} className="inline-flex items-center min-h-11 text-[11px] font-medium text-warning underline">
      {t("spaces.siteToNodes")}
    </button>
  );
  const kopf = (
    <p className="text-xs text-fg-muted leading-relaxed">
      {t("spaces.siteOnlineIntro")}
    </p>
  );

  if (knoten === undefined) {
    return <div className="space-y-4">{kopf}<p className="text-[11px] text-fg-muted">{t("spaces.siteLoading")}</p></div>;
  }
  if (knoten === null) {
    return (
      <div className="space-y-4">
        {kopf}
        {/* P14: der Weg weiter steht neben der Absage — wie beim Haus, wenn der Server nicht antwortet. */}
        <NoticeBox tone="warning">
          <p>{t("spaces.siteReadFailed")}</p>
          <Button
            variant="secondary"
            size="sm"
            className="mt-2"
            disabled={liestNeu}
            onClick={() => { setLiestNeu(true); setLeseRunde((n) => n + 1); }}
          >
            {t("spaces.siteReadAgain")}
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
        <NoticeBox tone="accent">
          <span>
            {knoten.kind === "none"
              ? t("spaces.siteNoNode")
              : t("spaces.siteNoDomain", { name: knoten.name })}
          </span>
          {zuKnoten}
        </NoticeBox>
      </div>
    );
  }

  const impressum = BAUSTEINE.find((b) => b.id === "impressum")!;
  const impressumDa = imprintComplete(standVon(impressum));

  return (
    <div className="space-y-4">
      {kopf}

      {/* ② Knoten mit Adresse: die Adresse, die der Knoten meldet — nur zum Lesen. */}
      <div className="bg-accent-soft border border-accent/30 rounded-xl p-3 flex items-center gap-3">
        <Globe size={18} className="text-accent shrink-0" aria-hidden="true" />
        <div className="min-w-0">
          <p className="text-sm font-semibold text-accent break-all">{adresseVon(knoten.url)}</p>
          <p className="text-[11px] text-fg-muted leading-snug">
            {t("spaces.siteOnNode", { name: knoten.name })}
          </p>
          <p className="text-[11px] text-fg-muted">
            {!impressumDa
              ? t("spaces.siteNothingPublic")
              : anzahlAn === 0
              ? t("spaces.siteNonePublic")
              : t("spaces.sitePublicCount", { n: anzahlAn, total: alle.length })}
          </p>
        </div>
      </div>
      {/* 7027c: ohne vollständiges Impressum nimmt der Knoten keine Seite — dann ist nichts erreichbar. */}
      {!impressumDa && (
        <NoticeBox tone="accent">
          <p>{t("spaces.siteImprintMissing")}</p>
          <Button variant="secondary" size="sm" className="mt-2" onClick={() => setBlatt({ def: impressum, wollteEinschalten: false })}>
            {t("spaces.siteImprintFill")}
          </Button>
        </NoticeBox>
      )}
      {knoten.online ? impressumDa && (
        <p className="flex items-center gap-2 text-[11px] text-fg-muted">
          <span className="w-2 h-2 rounded-full bg-accent shrink-0" aria-hidden="true" />
          {t("spaces.siteNodeOnline")}
        </p>
      ) : (
        <NoticeBox tone="warning">
          <b>{t("spaces.siteNodeOffline")}</b> {t(impressumDa ? "spaces.siteNodeOfflineText" : "spaces.siteNodeOfflineNoPage")}
        </NoticeBox>
      )}

      <div>
        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest mb-1">{t("spaces.siteBlocks")}</p>
        <div className="bg-surface border border-line rounded-xl px-3">
          {BAUSTEINE.map(zeile)}
        </div>
      </div>

      <div>
        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest mb-1">
          {t("spaces.siteFromHouse")}
        </p>
        <div className="bg-surface border border-line rounded-xl px-3">
          {ANHAENGE.map(zeile)}
        </div>
        <p className="text-[11px] text-fg-muted mt-1.5 leading-snug">
          {t("spaces.siteFromHouseHint")}
        </p>
      </div>

      <div>
        <p className="text-[10px] font-bold text-fg-muted uppercase tracking-widest mb-1">
          {t("spaces.siteHeaderShows")}
        </p>
        <div className="bg-surface border border-line rounded-xl px-3">
          {zeile({
            id: "kopf", nameKey: "spaces.siteName_kopf", ton: "green", icon: Users,
            raus: ["spaces.siteOut_kopf1"],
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
          t(frage?.einschalten ? "spaces.siteAskShow" : "spaces.siteAskHide", { name: frage ? t(frage.def.nameKey) : "" })
        }
        description={
          t(frage?.einschalten ? "spaces.siteAskShowText" : "spaces.siteAskHideText")
        }
        confirmLabel={t(frage?.einschalten ? "spaces.siteMakePublic" : "spaces.siteHide")}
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
            <p className="font-semibold mb-1">{t("spaces.siteGoesOut")}</p>
            <ul className="list-disc ps-5 space-y-0.5 text-fg-muted">
              {frage.def.raus.map((r) => <li key={r}>{t(r)}</li>)}
            </ul>
            <p className="font-semibold mt-2 mb-1">{t("spaces.siteStaysIn")}</p>
            <p className="text-fg-muted">{t("spaces.siteStaysInText")}</p>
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
          name={t(blatt.def.nameKey)}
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
function standText(t: TFunction, def: BausteinDef, payload: SiteBlockPayload | undefined, an: boolean): string {
  if (def.id === "kopf") return t("spaces.siteStandKopf");
  if (def.id === "app") return t(an ? "spaces.siteStandAppOn" : "spaces.siteStandAppOff");
  if (def.id === "termine") return t("spaces.siteStandEvents");
  if (def.id === "dateien") return t("spaces.siteStandFiles");
  if (!siteBlockHatInhalt(def.id, payload)) return t("spaces.siteStandEmpty");
  const inhalt = (payload ?? {}) as Record<string, unknown>;

  const grenzen = SITE_LIMITS[def.id];
  if (grenzen?.maxEintraege) {
    const n = payload?.items?.length ?? 0;
    const anzahl = t("spaces.siteEntries", { count: n });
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
  const zeichen = t("spaces.siteChars", { n: text.length.toLocaleString(appLocale()) });
  if (kopf && text.trim()) return `${einzeilig(kopf)} · ${zeichen}`;
  if (kopf) return einzeilig(kopf);
  if (text.trim()) return zeichen;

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
