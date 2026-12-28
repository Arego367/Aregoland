/**
 * Das Bearbeiten-Blatt der Webseite-Bausteine (Deckblatt 1435, Card 6.107).
 *
 * Bis hierher konnte ein Gründer seine Bausteine nur AN- und AUSSCHALTEN. Der
 * Stift-Knopf an jeder Zeile trug einen Kommentar statt einer Handlung („das
 * Blatt hängt der Aufrufer ein"), einen Prop dafür gab es nie — die Seite aus
 * 1421 war damit nicht benutzbar (**P5**), und in der Tabelle stand kein
 * einziger Baustein.
 *
 * Die vier Sätze, die diese Datei trägt:
 *
 *   * **Ein Blatt für alle Bausteine, kein Sonderweg fürs Impressum.** Was ein
 *     Baustein an Feldern hat, steht unten in EINER Tabelle; das Blatt baut
 *     sich daraus. Ein neuer Baustein bekommt eine Zeile dort und ist damit
 *     bearbeitbar — es gibt keinen zweiten Ort, an dem er nachgetragen werden
 *     müsste.
 *   * **Das Blatt füllt, der Schalter schaltet.** Speichern ändert nie, ob ein
 *     Baustein öffentlich steht. Der Weg nach draußen bleibt der Dialog aus
 *     **S6**, der Feld für Feld nennt, was hinausgeht — ein Speichern-Knopf,
 *     der nebenbei veröffentlicht, wäre genau die stille Zustandsänderung, die
 *     es hier nicht geben darf.
 *   * **Leer geht nichts hinaus** (**P16**). Wer einen laufenden Baustein leer
 *     speichert, schaltet ihn damit aus — das steht vorher da, nicht danach.
 *   * **Die Grenzen kommen aus `SITE_LIMITS`**, derselben Tabelle, die der
 *     Server durchsetzt. Eine zweite Zahl im Formular liefe früher oder später
 *     auseinander, und dann kappte der Server, was das Feld noch erlaubt hat.
 */

import { useEffect, useRef, useState } from "react";
import { saveStopped } from "../refusal-in-view";
import { X, Plus, Trash2 } from "lucide-react";
import Button from "../Button";
import TextField, { type TextFieldElement } from "../TextField";
import FormatToolbar, { type FormatToolId } from "../FormatToolbar";
import { applyFormat, boxAt, setBoxTone, type FormatResult } from "@/app/lib/diary-format";
import { htmlToNotation } from "@/app/lib/paste-notation";
import { telHref } from "@/app/lib/tel-href";
import type { BoxTone } from "@/app/lib/text-format";
import InlineError from "../InlineError";
import NoticeBox from "../NoticeBox";
import { AdaptiveSheet, DialogTitle, DialogClose } from "@/app/components/ui/AppDialog";
import {
  publishSiteBlock, siteBlockBrauchtInhalt, siteBlockHatInhalt, siteLinkUrlGueltig, einladungsLinkNormal,
  SITE_LIMITS, sitePublishErrorText,
  type SiteBlockId, type SiteBlockPayload,
} from "@/app/lib/space-site-publish";
import { useTranslation } from "@/i18n/react";

/** Ein Feld im Formular. Die Höchstlänge steht nicht hier — sie kommt aus `SITE_LIMITS`. */
export interface BausteinFeld {
  key: string;
  /** Language keys (6785): the table holds no words. */
  labelKey: string;
  form?: "text" | "multiline" | "date";
  hintKey?: string;
  /** An example in the app's language … */
  placeholderKey?: string;
  /** … or one that reads the same in every language (an address, a number). */
  placeholder?: string;
  /** Ohne dieses Feld nimmt das Blatt nichts an. Heute nur das Impressum (§ 5 DDG). */
  pflicht?: boolean;
  rows?: number;
  inputMode?: "tel" | "email" | "url";
  /** 3312o: nur eine `https:`-Adresse — die Absage steht unter dem Feld, bevor etwas hinausgeht. */
  httpsAdresse?: boolean;
  /** 3312ab: eine Einladung in ein Aregoland-Haus; gespeichert wird sie in der Form, die der Server nimmt. */
  einladung?: boolean;
  /**
   * 3400da (card 0.1.102 piece 8): ein langer freier Text — er bekommt die
   * Formatier-Leiste (0.1.25) und steht auf der Seite formatiert (0.1.28).
   */
  formatiert?: boolean;
}

/** Wie ein Baustein bearbeitet wird — Einzelfelder ODER eine Liste gleichartiger Einträge. */
export interface BausteinFormular {
  /** Ein Satz darüber: was aus dem Eingetragenen auf der Seite wird. */
  introKey: string;
  felder?: BausteinFeld[];
  /** `itemKey`: the entry's name; `…Remove`, `…Add` and `…Max` stand beside it in the language files. */
  liste?: { itemKey: string; felder: BausteinFeld[] };
}

/**
 * Was jeder Baustein an Feldern hat — die EINE Tabelle.
 *
 * `kopf`, `termine` und `dateien` stehen bewusst nicht drin: sie tragen keinen
 * eigenen Inhalt, sondern schalten nur, was im Haus schon freigegeben ist. Ein
 * Stift-Knopf an ihrer Zeile hätte nichts zu öffnen — und ein Bedienelement,
 * das sich ankündigt und dann schweigt, gibt es nicht (**R5**, **P14**).
 */
export const BAUSTEIN_FORMULARE: Partial<Record<SiteBlockId, BausteinFormular>> = {
  impressum: {
    introKey: "spaces.siteIntro_impressum",
    felder: [
      { key: "name", labelKey: "spaces.siteField_responsible", pflicht: true,
        hintKey: "spaces.siteHint_responsible",
        placeholderKey: "spaces.siteExample_responsible" },
      { key: "address", labelKey: "spaces.siteField_address", form: "multiline", rows: 3, pflicht: true,
        hintKey: "spaces.siteHint_address",
        placeholderKey: "spaces.siteExample_address" },
      { key: "contact", labelKey: "spaces.siteField_contact", form: "multiline", rows: 2, pflicht: true,
        hintKey: "spaces.siteHint_contact",
        placeholder: "post@example.org" },
      { key: "vertretung", labelKey: "spaces.siteField_represented",
        hintKey: "spaces.siteHint_represented" },
      { key: "register", labelKey: "spaces.siteField_register",
        hintKey: "spaces.siteHint_register",
        placeholderKey: "spaces.siteExample_register" },
      // Die Überschrift auf der Seite heißt „Umsatzsteuer", nicht „USt-IdNr." —
      // die häufigste wahre Angabe ist bei kleinen Häusern eine VERNEINUNG
      // („Kleinunternehmer nach § 19 UStG"), und unter „USt-IdNr." gelesen
      // stünde sie schief. Das Feld nimmt darum einen Satz, nicht nur eine
      // Nummer, und ist mehrzeilig.
      { key: "ustid", labelKey: "spaces.siteField_vat", form: "multiline", rows: 2,
        hintKey: "spaces.siteHint_vat",
        placeholder: "DE123456789" },
    ],
  },
  willkommen: {
    introKey: "spaces.siteIntro_willkommen",
    felder: [
      { key: "heading", labelKey: "spaces.siteField_heading", placeholderKey: "spaces.siteExample_heading" },
      { key: "text", labelKey: "spaces.siteField_text", form: "multiline", rows: 6, formatiert: true,
        hintKey: "spaces.siteHint_paragraphs" },
    ],
  },
  angebot: {
    introKey: "spaces.siteIntro_angebot",
    // 3312x: die Überschrift des Abschnitts. Leer bleibt es „Was wir machen“.
    felder: [
      { key: "heading", labelKey: "spaces.siteField_heading", placeholderKey: "spaces.siteExample_offerHeading",
        hintKey: "spaces.siteHint_offerHeading" },
    ],
    liste: {
      itemKey: "spaces.siteItemEntry",
      felder: [
        { key: "title", labelKey: "spaces.siteField_title", placeholderKey: "spaces.siteExample_offer" },
        { key: "text", labelKey: "spaces.siteField_text", form: "multiline", rows: 3, formatiert: true },
      ],
    },
  },
  // 3312o (card 0.1.102): die einzige Stelle, an der eine Adresse ein Link
  // wird. Text bleibt überall sonst Text (Aras, 3312k).
  links: {
    introKey: "spaces.siteIntro_links",
    liste: {
      itemKey: "spaces.siteItemLink",
      felder: [
        { key: "title", labelKey: "spaces.siteField_title", placeholderKey: "spaces.siteExample_link" },
        { key: "url", labelKey: "spaces.siteField_url", inputMode: "url", httpsAdresse: true,
          placeholder: "https://…", hintKey: "spaces.siteHint_https" },
      ],
    },
  },
  // 3312ab (card 0.1.102 piece 5): der Weg von außen ins Haus — über seine
  // Einladung. Knopf-Beschriftung und die Zeile darunter stehen fest.
  beitreten: {
    introKey: "spaces.siteIntro_beitreten",
    felder: [
      { key: "heading", labelKey: "spaces.siteField_heading", placeholderKey: "spaces.siteExample_join" },
      { key: "text", labelKey: "spaces.siteField_text", form: "multiline", rows: 6, formatiert: true,
        hintKey: "spaces.siteHint_steps" },
      { key: "invite", labelKey: "spaces.siteField_invite", inputMode: "url", einladung: true,
        placeholder: "https://app.aregoland.eu/?invite=…",
        hintKey: "spaces.siteHint_invite" },
    ],
  },
  kontakt: {
    introKey: "spaces.siteIntro_kontakt",
    felder: [
      { key: "address", labelKey: "spaces.siteField_address", form: "multiline", rows: 3 },
      { key: "phone", labelKey: "spaces.siteField_phone", inputMode: "tel", placeholder: "05661 / 91 44 08" },
      { key: "email", labelKey: "spaces.siteField_email", inputMode: "email", placeholder: "post@example.org" },
      { key: "hours", labelKey: "spaces.siteField_hours", form: "multiline", rows: 3,
        placeholderKey: "spaces.siteExample_hours" },
    ],
  },
  news: {
    introKey: "spaces.siteIntro_news",
    liste: {
      itemKey: "spaces.siteItemPost",
      felder: [
        { key: "date", labelKey: "spaces.siteField_date", form: "date" },
        { key: "title", labelKey: "spaces.siteField_title" },
        { key: "text", labelKey: "spaces.siteField_text", form: "multiline", rows: 4, formatiert: true },
      ],
    },
  },
  "recht:datenschutz": {
    introKey: "spaces.siteIntro_datenschutz",
    felder: [{ key: "text", labelKey: "spaces.siteField_text", form: "multiline", rows: 12, formatiert: true }],
  },
  "recht:agb": {
    introKey: "spaces.siteIntro_agb",
    felder: [{ key: "text", labelKey: "spaces.siteField_text", form: "multiline", rows: 12, formatiert: true }],
  },
  "recht:widerruf": {
    introKey: "spaces.siteIntro_widerruf",
    felder: [{ key: "text", labelKey: "spaces.siteField_text", form: "multiline", rows: 12, formatiert: true }],
  },
};

/** Was das Blatt zurückgibt, wenn wirklich gespeichert wurde. */
export interface BausteinGespeichert {
  payload: SiteBlockPayload;
  enabled: boolean;
  /** Der Gründer wollte den Baustein einschalten — jetzt darf der S6-Dialog fragen. */
  wollteEinschalten: boolean;
}

export interface WebsiteBlockSheetProps {
  spaceId: string;
  blockId: SiteBlockId;
  /** Der Name, wie ihn der Gründer in der Zeile gelesen hat. */
  name: string;
  formular: BausteinFormular;
  /** Was heute drinsteht. */
  payload: SiteBlockPayload;
  /** Steht der Baustein gerade öffentlich? */
  enabled: boolean;
  /** Das Blatt kam aus einem Druck auf den SCHALTER — nach dem Speichern fragt der S6-Dialog. */
  wollteEinschalten?: boolean;
  onClose: () => void;
  onGespeichert: (ergebnis: BausteinGespeichert) => void;
}

type Werte = Record<string, string>;

function ausPayload(felder: BausteinFeld[], payload: Record<string, unknown> | undefined): Werte {
  const werte: Werte = {};
  for (const f of felder) werte[f.key] = String(payload?.[f.key] ?? "");
  return werte;
}

/** Trägt dieser Eintrag/dieses Formular irgendetwas? */
function irgendwasDrin(werte: Werte): boolean {
  return Object.values(werte).some((v) => v.trim() !== "");
}

export default function WebsiteBlockSheet({
  spaceId, blockId, name, formular, payload, enabled, wollteEinschalten = false,
  onClose, onGespeichert,
}: WebsiteBlockSheetProps) {
  const { t } = useTranslation();
  const grenzen = SITE_LIMITS[blockId];
  const listenFelder = formular.liste?.felder ?? [];

  const [werte, setWerte] = useState<Werte>(() =>
    ausPayload(formular.felder ?? [], payload as Record<string, unknown>));
  const [eintraege, setEintraege] = useState<Werte[]>(() =>
    (payload.items ?? []).map((e) => ausPayload(listenFelder, e as Record<string, unknown>)));
  const [laeuft, setLaeuft] = useState(false);
  const [fehler, setFehler] = useState<string | null>(null);
  const [feldFehler, setFeldFehler] = useState<Record<string, string>>({});

  const maxEintraege = grenzen?.maxEintraege ?? 0;
  const istListe = !!formular.liste;

  /** Was beim Speichern hinausginge — genau das, was auch geprüft wird. */
  function baueNutzlast(w: Werte = werte): SiteBlockPayload {
    // 3312az: „oben offen" ist kein Feld des Blatts — es bleibt, wie es war.
    const offen = typeof payload.open === "boolean" ? { open: payload.open } : {};
    if (istListe) {
      return {
        ...offen,
        // 3312x: Felder neben der Liste (die Überschrift von „Angebot“) gehen mit.
        ...Object.fromEntries((formular.felder ?? []).map((f) => [f.key, w[f.key] ?? ""])),
        items: eintraege
          .filter(irgendwasDrin)
          .map((e) => Object.fromEntries(listenFelder.map((f) => [f.key, e[f.key] ?? ""]))),
      } as SiteBlockPayload;
    }
    return {
      ...offen,
      ...Object.fromEntries((formular.felder ?? []).map((f) => [f.key, w[f.key] ?? ""])),
    } as SiteBlockPayload;
  }

  const nutzlast = baueNutzlast();
  const hatInhalt = siteBlockHatInhalt(blockId, nutzlast);
  const brauchtInhalt = siteBlockBrauchtInhalt(blockId);
  /** Leer speichern, während er läuft → er geht aus. Das steht VORHER da. */
  const schaltetAus = enabled && brauchtInhalt && !hatInhalt;

  async function speichere() {
    setFehler(null);
    setFeldFehler({});

    // Pflichtfelder: die Absage steht unter GENAU dem Feld, das fehlt — nicht
    // „Angaben unvollständig" (0.1.56).
    const fehlend: Record<string, string> = {};
    for (const f of formular.felder ?? []) {
      if (f.pflicht && !(werte[f.key] ?? "").trim()) fehlend[f.key] = t("spaces.siteErrMandatory");
    }
    // 3312o: ein Link braucht Titel UND eine `https:`-Adresse. Der Server weist
    // ihn sonst ab; hier steht die Absage schon unter dem Feld des Eintrags.
    eintraege.forEach((e, i) => {
      if (!irgendwasDrin(e)) return;
      for (const f of listenFelder) {
        const wert = (e[f.key] ?? "").trim();
        if (f.httpsAdresse && !siteLinkUrlGueltig(wert)) {
          fehlend[`${i}:${f.key}`] = t("spaces.siteErrHttps");
        } else if (blockId === "links" && f.key === "title" && !wert) {
          fehlend[`${i}:${f.key}`] = t("spaces.siteErrLinkTitle");
        }
      }
    });
    // 6190: a phone field the public page could not link (telHref null —
    // fewer than three digits) is no number; refused here instead of standing
    // as dead text on the page. Empty stays allowed.
    if (blockId === "kontakt") {
      const tel = (werte.phone ?? "").trim();
      if (tel && telHref(tel) === null) {
        fehlend.phone = t("spaces.siteErrPhone");
      }
    }
    // 3312ab: eine Einladung wird in die Form gebracht, die der Server nimmt —
    // die App teilt sie als `app.aregoland.eu/?invite=…` (3337). Was keine Einladung eines
    // Aregoland-Hauses ist, wird hier schon abgewiesen.
    const bereinigt: Werte = { ...werte };
    for (const f of formular.felder ?? []) {
      const wert = (werte[f.key] ?? "").trim();
      if (!f.einladung || !wert) continue;
      const normal = einladungsLinkNormal(wert);
      if (normal) bereinigt[f.key] = normal;
      else fehlend[f.key] = t("spaces.siteErrInvite");
    }
    // „Haus beitreten“ steht öffentlich nur mit allen drei Angaben — die Absage
    // steht unter dem Feld, das fehlt, statt erst vom Server zu kommen.
    const sollAnSein = blockId === "beitreten" && (wollteEinschalten || enabled);
    if (sollAnSein && irgendwasDrin(bereinigt)) {
      for (const f of formular.felder ?? []) {
        if (!(bereinigt[f.key] ?? "").trim() && !fehlend[f.key]) fehlend[f.key] = t("spaces.siteErrJoinNeeds");
      }
    }
    if (Object.keys(fehlend).length) { setFeldFehler(fehlend); saveStopped(); return; }
    setWerte(bereinigt);
    const zuSenden = baueNutzlast(bereinigt);

    // Aus dem Schalter gekommen und immer noch leer: dann gibt es nichts
    // einzuschalten. Der Grund steht unter dem Knopf, der nicht ging (**P14**).
    if (wollteEinschalten && brauchtInhalt && !hatInhalt) {
      setFehler(t("spaces.siteErrEmpty"));
      return;
    }

    // Der Schalter bleibt, wo er ist. Einzige Ausnahme: leer kann er nicht
    // öffentlich stehen, dann geht er aus (**P16** — im Zweifel der sichere
    // Zustand). Das Impressum ist immer an, der Server nimmt es anders gar
    // nicht erst an (§ 5 DDG).
    const neuesEnabled = blockId === "impressum" ? true : schaltetAus ? false : enabled;

    setLaeuft(true);
    const antwort = await publishSiteBlock(spaceId, blockId, neuesEnabled, zuSenden);
    setLaeuft(false);
    if (!antwort.ok) { setFehler(sitePublishErrorText(t, antwort)); return; }
    onGespeichert({ payload: zuSenden, enabled: neuesEnabled, wollteEinschalten });
  }

  function feld(f: BausteinFeld, wert: string, setze: (v: string) => void, listenEintrag?: number) {
    const fehlerKey = listenEintrag === undefined ? f.key : `${listenEintrag}:${f.key}`;
    // Ein Feld NEBEN der Liste hat seine Grenze in `kopf` (3312x).
    const max = istListe && listenEintrag === undefined ? grenzen?.kopf?.[f.key] : grenzen?.felder?.[f.key];
    const hint = f.hintKey && t(f.hintKey);
    if (f.formatiert) {
      return (
        <FormatierFeld
          key={f.key}
          feld={f}
          wert={wert}
          setze={setze}
          max={max}
          hint={feldFehler[fehlerKey] ? undefined : hint}
          error={feldFehler[fehlerKey]}
        />
      );
    }
    return (
      <TextField
        key={f.key}
        value={wert}
        onChange={setze}
        label={t(f.labelKey)}
        form={f.form ?? "text"}
        rows={f.rows}
        size="sm"
        placeholder={f.placeholderKey ? t(f.placeholderKey) : f.placeholder}
        inputMode={f.inputMode}
        maxLength={max}
        hint={feldFehler[fehlerKey] ? undefined : hint}
        error={feldFehler[fehlerKey]}
      />
    );
  }

  return (
    <AdaptiveSheet
      open
      onClose={onClose}
      dismissable={!laeuft}
      layer="stacked"
      size="md"
      className="space-y-4"
    >
      <div className="flex items-center justify-between gap-2">
        <DialogTitle className="text-lg font-bold text-fg">{t("spaces.siteEditNamed", { name })}</DialogTitle>
        <DialogClose asChild>
          <Button variant="ghost" size="icon" disabled={laeuft} aria-label={t("common.close")} className="text-fg-muted hover:text-fg">
            <X size={20} aria-hidden="true" />
          </Button>
        </DialogClose>
      </div>

      <p className="text-xs text-fg-muted leading-relaxed">{t(formular.introKey)}</p>

      {/* Was gerade gilt — der Gründer soll beim Tippen wissen, ob er an einem
          öffentlichen oder an einem stillen Baustein schreibt (**S6**). */}
      <p className="text-[11px] text-fg-muted">
        {t(enabled ? "spaces.siteBlockPublic" : "spaces.siteBlockHidden")}
      </p>

      <div className="space-y-3">
        {(formular.felder ?? []).map((f) =>
          feld(f, werte[f.key] ?? "", (v) => setWerte((w) => ({ ...w, [f.key]: v }))))}
      </div>

      {istListe && (
        <div className="space-y-3">
          {eintraege.map((eintrag, i) => (
            <div key={i} className="bg-surface-2 rounded-xl p-3 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold text-fg-muted uppercase tracking-wider">
                  {t(formular.liste!.itemKey, { n: i + 1 })}
                </p>
                <Button
                  variant="ghost"
                  size="icon"
                  aria-label={t(`${formular.liste!.itemKey}Remove`, { n: i + 1 })}
                  className="text-danger hover:text-danger hover:bg-danger-soft focus-visible:ring-danger"
                  onClick={() => {
                    // Die Absagen hängen an der Nummer des Eintrags — nach dem
                    // Entfernen stünden sie sonst unter dem falschen.
                    setFeldFehler({});
                    setEintraege((liste) => liste.filter((_, j) => j !== i));
                  }}
                >
                  <Trash2 size={15} aria-hidden="true" />
                </Button>
              </div>
              {listenFelder.map((f) =>
                feld(f, eintrag[f.key] ?? "", (v) =>
                  setEintraege((liste) => liste.map((e, j) => (j === i ? { ...e, [f.key]: v } : e))), i))}
            </div>
          ))}

          {/* Die Grenze steht dabei, statt den Knopf wortlos zu sperren (P14). */}
          <Button
            variant="secondary"
            size="sm"
            block
            disabled={eintraege.length >= maxEintraege}
            onClick={() => setEintraege((liste) => [...liste, ausPayload(listenFelder, {})])}
          >
            <Plus size={14} aria-hidden="true" />
            {t(`${formular.liste!.itemKey}Add`)}
          </Button>
          <p className="text-[11px] text-fg-muted">
            {eintraege.length >= maxEintraege
              ? t(`${formular.liste!.itemKey}Max`, { max: maxEintraege })
              : t("spaces.siteItemCount", { n: eintraege.length, max: maxEintraege })}
          </p>
        </div>
      )}

      {schaltetAus && (
        <NoticeBox tone="warning">
          {t("spaces.siteEmptied")}
        </NoticeBox>
      )}

      <div className="flex gap-2 pt-1">
        <Button variant="secondary" onClick={onClose} disabled={laeuft} className="flex-1">
          {t("common.cancel")}
        </Button>
        <Button onClick={() => void speichere()} disabled={laeuft} className="flex-1">
          {laeuft ? t("spaces.siteSaving") : t("common.save")}
        </Button>
      </div>

      {/* Die Absage steht unter dem Knopf, der sie ausgelöst hat, und bleibt
          dort stehen (0.1.56) — kein Toast, der weg ist, bevor er gelesen ist.
          Der Bereich steht immer (1745), sonst bleibt sie stumm. */}
      <InlineError>{fehler}</InlineError>
    </AdaptiveSheet>
  );
}

/** The tools of a long page text (card 0.1.102 piece 8): no quote, table or link — text stays text. */
const SEITEN_WERKZEUGE: FormatToolId[] = ["bold", "italic", "heading", "list", "orderedList", "callout"];

/**
 * Ein langer freier Text mit der Formatier-Leiste (3400da). Die Leiste ist
 * versteckt, bis der Gründer sie holt (0.1.25); ihr Schalter steht am Ende der
 * Zeile mit dem Namen des Felds, die Leiste direkt über dem Feld. Steht der
 * Cursor in einem Hinweis-Kasten, zeigt sie dessen Farben. Eingefügtes aus
 * einer Webseite oder aus Word behält Überschriften, Listen, fett, kursiv und
 * Zitate als Schreibweise (`paste-notation.ts`).
 */
function FormatierFeld({ feld, wert, setze, max, hint, error }: {
  feld: BausteinFeld;
  wert: string;
  setze: (v: string) => void;
  max?: number;
  hint?: string;
  error?: string;
}) {
  const { t } = useTranslation();
  const ref = useRef<TextFieldElement | null>(null);
  const [offen, setOffen] = useState(false);
  const [kastenTon, setKastenTon] = useState<BoxTone | null>(null);
  // Die Ereignisse am Feld hängen einmal; sie lesen den jüngsten Stand hier.
  const stand = useRef({ wert, setze, max });
  stand.current = { wert, setze, max };

  const merkeKasten = () => {
    const el = ref.current;
    if (!el) return;
    setKastenTon(boxAt(stand.current.wert, el.selectionStart ?? 0)?.tone ?? null);
  };

  /** Schreibt das Ergebnis und setzt Cursor/Auswahl dorthin, wo weitergeschrieben wird. */
  const uebernimm = (r: FormatResult) => {
    const { setze: s, max: m } = stand.current;
    const text = m ? r.text.slice(0, m) : r.text;
    s(text);
    requestAnimationFrame(() => {
      const el = ref.current;
      if (!el) return;
      el.focus();
      el.setSelectionRange(Math.min(r.start, text.length), Math.min(r.end, text.length));
      setKastenTon(boxAt(text, Math.min(r.start, text.length))?.tone ?? null);
    });
  };

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const beimEinfuegen = (e: Event) => {
      const html = (e as ClipboardEvent).clipboardData?.getData("text/html");
      if (!html) return;
      const notation = htmlToNotation(html);
      if (notation === null) return;
      e.preventDefault();
      const { wert: w } = stand.current;
      const a = el.selectionStart ?? w.length;
      const b = el.selectionEnd ?? a;
      const cursor = a + notation.length;
      uebernimm({ text: w.slice(0, a) + notation + w.slice(b), start: cursor, end: cursor });
    };
    const ereignisse = ["keyup", "click", "select"];
    el.addEventListener("paste", beimEinfuegen);
    for (const n of ereignisse) el.addEventListener(n, merkeKasten);
    return () => {
      el.removeEventListener("paste", beimEinfuegen);
      for (const n of ereignisse) el.removeEventListener(n, merkeKasten);
    };
    // Hangs once; the handlers read the latest state through `stand`.
  }, []);

  return (
    <div>
      <FormatToolbar
        leading={<span className="text-sm font-medium text-fg">{t(feld.labelKey)}</span>}
        open={offen}
        onToggle={setOffen}
        tools={SEITEN_WERKZEUGE}
        onApply={(tool) => {
          const el = ref.current;
          const w = stand.current.wert;
          uebernimm(applyFormat(w, el?.selectionStart ?? w.length, el?.selectionEnd ?? w.length, tool));
        }}
        boxTone={kastenTon}
        onBoxTone={(ton) => {
          const r = setBoxTone(stand.current.wert, ref.current?.selectionStart ?? 0, ton);
          if (r) uebernimm(r);
        }}
        hint={t("spaces.siteFormatHint")}
      />
      <TextField
        ref={ref}
        value={wert}
        onChange={setze}
        ariaLabel={t(feld.labelKey)}
        form="multiline"
        rows={feld.rows}
        size="sm"
        placeholder={feld.placeholderKey ? t(feld.placeholderKey) : feld.placeholder}
        maxLength={max}
        hint={hint}
        error={error}
        className="mt-1.5"
      />
    </div>
  );
}
