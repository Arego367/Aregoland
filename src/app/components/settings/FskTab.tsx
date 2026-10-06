import { useEffect, useReducer, useState } from "react";
import { FSK_UPDATED_EVENT } from "@/app/lib/fsk-catalog";
import { Shield, ShieldCheck, Check, KeyRound, Info, SlidersHorizontal } from "lucide-react";
import { loadFsk, isGuardianFskLocked } from "@/app/auth/fsk";
import { registerEudiHash, getEudiHash, generateEudiHashCandidate, getVerwalter } from "@/app/auth/identity";
import { ensureAccountSecret } from "@/app/auth/account-secret";
import AppHeader, { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import Button from "../Button";
import TextField from "../TextField";
import StatusCard from "../StatusCard";
import NoticeBox from "../NoticeBox";
import GuardianLockNotice from "../GuardianLockNotice";
import HelpLink from "../HelpLink";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import FskLevelChoice from "../FskLevelChoice";

interface FskTabProps {
  onBack: () => void;
  t: (key: string, opts?: Record<string, unknown>) => string;
  onOpenProfile: () => void;
  onOpenQRCode: () => void;
  onOpenSettings: () => void;
  onOpenHelp?: () => void;
  onOpenSearch: () => void;
}

export default function FskTab({ onBack, t, onOpenProfile, onOpenQRCode, onOpenSettings, onOpenHelp, onOpenSearch }: FskTabProps) {
  // Struktur A: Akkordeon — nur eine Karte gleichzeitig offen (wie Menschen).
  const [openSection, setOpenSection] = useState<"choice" | "overview" | "eudi" | null>(null);
  const toggleSection = (key: "choice" | "overview" | "eudi") =>
    setOpenSection((cur) => (cur === key ? null : key));
  const [generating, setGenerating] = useState(false);
  const [currentEudiHash, setCurrentEudiHash] = useState<string | null>(() => getEudiHash());

  // The card reads level, origin and guardians straight from storage: render
  // again when they change while the page is open (a link, a guardian's level).
  const [, rerender] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    window.addEventListener(FSK_UPDATED_EVENT, rerender);
    window.addEventListener("aregoland-profile-updated", rerender);
    return () => {
      window.removeEventListener(FSK_UPDATED_EVENT, rerender);
      window.removeEventListener("aregoland-profile-updated", rerender);
    };
  }, []);

  const fsk = loadFsk();
  // Die Verwalter-Ausnahme aus P1: wer einen Verwalter hat, wählt nicht — bis
  // Stufe 12. Genau die Linie, die `isGuardianFskLocked` schon zieht.
  const guardianSetsLevel = getVerwalter().length > 0 && !isGuardianFskLocked(fsk);
  // 1714gz — die Herkunft der Stufe, fuer die Status-Karte unten. Die
  // Begruendung steht dort, damit sie neben dem steht, was sie erklaert.
  const fskHerkunft: "eudi" | "parent" | "self" | "account" | "unbekannt" | "keine" =
    fsk?.method === "eudi" ? "eudi"
      : fsk?.method === "parent" ? "parent"
        : fsk?.method === "self" ? "self"
          : fsk?.method === "account" ? "account"
            // Aras (2958ep): under 12 the guardians alone hold the level (0 or
            // 6). A level with no written origin on a supervised child is
            // theirs — the link's start at 0 included, which said „Noch nicht
            // gewählt" to a child that cannot choose. A display rule only: the
            // stored method stays null, because guardian-locks.ts reads a
            // written "parent" as „the guardian set a value".
            : guardianSetsLevel && !fsk?.method ? "parent"
              : (fsk?.level ?? 0) > 0 ? "unbekannt"
                : "keine";
  // Bewusst je Fall ein einzelner Uebersetzungs-Aufruf mit FESTEM Schluessel
  // statt eines gerechneten: `tests/i18n-missing-keys.smoke.mjs` prueft nur feste
  // Schluessel — ein gerechneter faellt aus seiner Menge heraus, und ein
  // Tippfehler stuende dann als Schluesselname auf dem Schirm, ohne dass etwas
  // rot wird.
  //
  // Und der Schluessel-Name gehoert hier auch nicht als Beispiel hinein: die
  // erste Fassung dieses Kommentars schrieb den Aufruf mit drei Punkten als
  // Platzhalter aus — der Waechter las ihn als echten Aufruf und wurde rot, mit
  // dem Platzhalter als fehlendem Schluessel. Ein Kommentar UEBER eine Sache ist
  // selbst ein Treffer fuer die Suche nach ihr.
  //
  // WIE VIELE Faelle es sind, steht hier bewusst NICHT. Bis 1714hh stand "fuenf"
  // da, und die Zahl war richtig — bis derselbe Umbau, der diesen Kommentar
  // stehen liess, den sechsten Fall (`account`) daneben anlegte. Eine Zahl, die
  // eine Menge beschreibt, die direkt daneben waechst, wird von allein falsch;
  // der Grund darueber nicht (Befund des Designers, 1714ia).
  const fskHerkunftText =
    fskHerkunft === "eudi" ? t('settings.fskMethodEudi')
      : fskHerkunft === "parent" ? t('settings.fskMethodParent')
        : fskHerkunft === "self" ? t('settings.fskMethodSelf')
          : fskHerkunft === "account" ? t('settings.fskMethodAccount')
            : fskHerkunft === "unbekannt" ? t('settings.fskMethodUnknown')
              : t('settings.fskMethodNone');
  // 434d: FSK-Stufen-Punkte sind eine inhaltliche Ampel (Alters-Schwere) und
  // ziehen ihre Farbe aus den Funktions-/Palette-Rollen, nicht aus Sonder-Hex.
  const fskLevels = [
    { level: 0 as const, dot: "bg-fg-muted", key: "fskOverview0", descKey: "fskOverview0Desc" },
    { level: 6 as const, dot: "bg-icon-green-solid", key: "fskOverview6", descKey: "fskOverview6Desc" },
    { level: 12 as const, dot: "bg-icon-amber-solid", key: "fskOverview12", descKey: "fskOverview12Desc" },
    { level: 16 as const, dot: "bg-warning", key: "fskOverview16", descKey: "fskOverview16Desc" },
    { level: 18 as const, dot: "bg-danger", key: "fskOverview18", descKey: "fskOverview18Desc" },
  ];

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans">
      <AppHeader
        title={t('settings.fskSection')}
        onBack={onBack}
        onOpenProfile={onOpenProfile}
        onOpenQRCode={onOpenQRCode}
        onOpenSettings={onOpenSettings}
        onOpenHelp={onOpenHelp}
      />
      <div className={`flex-1 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="space-y-4 max-w-lg mx-auto">

          {/* Aktueller Status. Die Karte sagt, WOHER die Stufe kommt — nicht,
              dass sie geprüft wäre.

              1714gz: Hier stand bis dahin „FSK 18 — Verifiziert" mit Haken-Schild
              in Akzentfarbe. Das war eine Unwahrheit auf demselben Schirm, auf dem
              zwei Zeilen tiefer „deine Stufe ist Selbstauskunft, keine
              Alters-Prüfung" steht: `applySelfChosenFsk` setzt `verified: level > 0`
              — wer 18 antippt, ist ab da „verifiziert". Ein Wort, das eine Prüfung
              behauptet, die es nicht gab (Befund des Designers).

              Der Haken auf dem Schild bleibt darum allein `method: "eudi"`
              vorbehalten: ein Haken heißt geprüft, und geprüft wird nur dort.

              WARUM `method` UND NICHT `verified`: `verified` ist gemessen an allen
              sieben Schreibwegen deckungsgleich mit `level > 0` (initFsk,
              applyAccountFsk, applyGuardianFsk, applySelfChosenFsk,
              relockAfterGuardianLoss, applyRecoverState, der whoami-Zweig in
              App.tsx) — es trägt also gar keine eigene Auskunft. `method` trägt
              sie.

              „ACCOUNT" IST KEIN SCHMUCK, sondern der Normalfall jedes zweiten
              Geräts: der whoami-Zweig in `App.tsx` schreibt `verified: serverFsk > 0`
              und seit 1714hh `method: "account"`, wenn lokal keine Herkunft steht.
              Ein frisches Zweitgerät eines Kontos auf FSK 18 sagt damit, WOHER die
              Stufe kam — über den Konto-Abgleich —, statt „Noch nicht gewählt". Das
              wäre eine zweite Unwahrheit an der Stelle, die gerade von der ersten
              befreit wird.

              Und der Server kennt die Herkunft wirklich nicht: `user_auth` führt
              Gerät, Stufe, Lebenszeichen und EUDI-Anker — keine Spalte für die
              Methode. Ein Zweitgerät kann also NIE erfahren, wer die Stufe gesetzt
              hat, egal wie gut der Abgleich wird. Der Fall ist strukturell und
              bleibt (Designer, 1714hh).

              BIS 1714hh WURDE ER ABGELEITET STATT ABGELESEN — die Karte schloss
              die Herkunft aus dem FEHLEN der anderen drei. Das trug nur, solange
              `null`-mit-Stufe genau über diesen einen Weg entsteht: eine Aussage
              über den heutigen Code, nicht über den Satz, und sie wäre still
              gerissen, sobald eine achte Schreibstelle den Fall nicht kennt.

              DER SECHSTE FALL („unbekannt") IST DAMIT DER ECHTE REST: `method: null`
              mit einer Stufe über 0 schreibt heute kein lebender Weg mehr. Übrig
              bleibt ein Satz, den diese App-Fassung nicht geschrieben hat — aus
              einer älteren Sicherung zurückgespielt. Dafür ist der Wortlaut ein
              anderer, und er steht in Card 0.1.65: ein Satz über das eigene Wissen,
              nicht über die Welt.

              Der Ton hängt weiter allein an „steht überhaupt eine Stufe" und ist
              damit unverändert zum Stand davor; geändert hat sich das Wort und der
              Haken. */}
          <StatusCard
            tone={fskHerkunft === "keine" ? "warning" : "accent"}
            icon={fskHerkunft === "eudi" ? <ShieldCheck size={20} aria-hidden="true" /> : <Shield size={20} aria-hidden="true" />}
            title={`FSK ${fsk?.level ?? 0} — ${fskHerkunftText}`}
            description={t('settings.fskCurrentStatus')}
          />

          {/* 989: Steht die Stufe vom Verwalter (method „parent"), sagt das der
              Hinweis samt Namen.

              1714er: Hier stand bis dahin „der Verwalter justiert nur 0↔6" und
              „einen eigenen Weg nach oben gibt es hier nicht mehr" (1056b).
              BEIDE Hälften sind überholt — die Menge ist seit 1714w {0, 6, 12}
              (`GUARDIAN_FSK_LEVELS`), und den Weg nach oben gibt es seit 1714v
              wieder, elf Zeilen tiefer im selben Block beschrieben. Ein
              Kommentar, der das Gegenteil dessen sagt, was zwei Bildschirme
              weiter unten steht, ist teurer als gar keiner: er ist das, was der
              Nächste liest, BEVOR er die Zeile anfasst (Befund des Prüfers).

              Was unverändert gilt: ab FSK 12 hat der Verwalter nichts mehr zu
              sagen (694/987, `isChildSelfDetermined`). Die 12 ist der Ausgang,
              den er ein letztes Mal setzt — kein Einstellwert unter seiner
              Aufsicht. */}
          <GuardianLockNotice kategorie="fsk" />

          <NoticeBox tone="info" icon={<Info size={20} aria-hidden="true" />}>
            <p className="font-semibold">{t('settings.fskWhoSetsTitle')}</p>
            <p className="mt-1">{t('settings.fskWhoSetsText')}</p>
          </NoticeBox>

          {/* 1714: Die eigene Stufe — frei wählbar, solange Entwicklungsphase
              ist. Hier stand seit 1056b nur noch der Satz darüber („die
              Selbstwahl ist weg"); mit 1715 ist sie zurück, hoch wie runter.

              1714w: Für ein betreutes Kind unter 12 verschwindet die Karte
              NICHT mehr — dort wird aus „wählen" ein „bitten". Bis dahin war sie
              ausgeblendet, und das war die falsche Antwort: das Kind sah gar
              keinen Weg zu einer höheren Stufe, obwohl es einen gibt. Was der
              Verwalter erlaubt hat, ist normal wählbar; was darüber liegt, trägt
              ein Schildchen und führt zur Bitte statt ins Leere.

              Der Zweig ist eine Anzeige-Sache, kein Riegel (**S12**):
              entschieden wird am Server, der die Verwalter-Ausnahme selbst prüft
              und mit `guardian_sets_fsk` antwortet. Wer ihn umgeht, bekommt
              dieselbe Absage — nur ohne den Weg zur Bitte daneben. */}
          <CollapsibleSection
            variant="card"
            title={t('settings.fskOwnLevelRow')}
            leading={<SectionTile icon={SlidersHorizontal} tone="teal" />}
            isOpen={openSection === 'choice'}
            onToggle={() => toggleSection('choice')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">
                {guardianSetsLevel ? t('settings.fskOwnLevelRowHintGuardian') : t('settings.fskOwnLevelRowHint')}
              </p>
              <FskLevelChoice
                t={t}
                withHeading={false}
                guardianAsks={guardianSetsLevel}
                continueLabel={t('common.save')}
              />
            </div>
          </CollapsibleSection>

          {/* Stufen-Übersicht — als aufklappbare Karte (Struktur A). */}
          <CollapsibleSection
            variant="card"
            title={t('settings.fskOverviewTitle', { defaultValue: 'FSK-Stufen' })}
            leading={<SectionTile icon={Shield} tone="indigo" />}
            isOpen={openSection === 'overview'}
            onToggle={() => toggleSection('overview')}
          >
            <div className="p-3 space-y-1">
              {fskLevels.map(({ level, dot, key, descKey }) => (
                <div
                  key={level}
                  className={`flex items-start gap-3 p-3 rounded-xl transition-colors ${
                    fsk?.level === level ? 'bg-accent/10 ring-1 ring-accent/30' : ''
                  }`}
                >
                  <span className={`mt-0.5 shrink-0 inline-block w-2.5 h-2.5 rounded-full ${dot}`} aria-hidden="true" />
                  <div>
                    <p className="text-sm font-medium text-fg">{t(`settings.${key}`)}</p>
                    <p className="text-xs text-fg-muted">{t(`settings.${descKey}`)}</p>
                  </div>
                </div>
              ))}
            </div>
          </CollapsibleSection>

          {/* Hier stand „Warum ist eine Verifizierung noetig?" als dauerhafte
              Box. Das ist Erklaerung, kein geltender Zustand — sie steht jetzt
              in der Anleitung, der Hilfe-Verweis unten zeigt darauf (0.1.12). */}

          {/* Konto-Anker — aufklappbare Karte (Struktur A, Aufgabe 510c). */}
          <CollapsibleSection
            variant="card"
            title={t('settings.fskAnchorTitle')}
            leading={<SectionTile icon={ShieldCheck} tone="blue" />}
            isOpen={openSection === 'eudi'}
            onToggle={() => toggleSection('eudi')}
          >
            <div className="p-3 space-y-3">
              <p className="text-xs text-fg-muted">{t('settings.fskAnchorDesc')}</p>

              {currentEudiHash ? (
                <div className="space-y-3">
                  <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
                    <p className="font-medium">{t('settings.fskEudiHashActive')}</p>
                  </NoticeBox>
                  {/* 2941at (Aras 2941as, A): the anchor no longer stands open on
                      the screen — /eudi/recover never needs it typed, so a
                      shoulder or a screenshot has no reason to catch it. The
                      password field with its eye (0.1.37), read-only, masked
                      until tapped. */}
                  <TextField
                    form="password"
                    label={t('settings.fskAnchorTitle')}
                    value={currentEudiHash}
                    onChange={() => {}}
                    readOnly
                    hint={t('settings.fskAnchorMaskedHint')}
                    autoComplete="off"
                    spellCheck={false}
                  />
                </div>
              ) : (
                <div className="space-y-3">
                  <p className="text-xs text-fg-muted">{t('settings.fskAnchorGenerateIntro')}</p>
                  <Button
                    variant="secondary"
                    block
                    disabled={generating}
                    aria-label={t('settings.fskEudiHashGenerateBtn')}
                    onClick={async () => {
                      if (generating) return;
                      setGenerating(true);
                      try {
                        const candidate = generateEudiHashCandidate();
                        // 662: Konto-Anker neu erzeugt → dieses Gerät ist das erste
                        // des Kontos, also auch das Konto-Geheimnis sicherstellen
                        // (client-only Seed für Sync-/Cloud-Schlüssel).
                        ensureAccountSecret();
                        await registerEudiHash(candidate);
                        setCurrentEudiHash(candidate);
                      } finally {
                        setGenerating(false);
                      }
                    }}
                  >
                    <KeyRound size={18} aria-hidden="true" />
                    {generating ? t('common.loading') : t('settings.fskEudiHashGenerateBtn')}
                  </Button>
                  <p className="text-xs text-fg-muted">{t('settings.fskEudiHashOneTimeHint')}</p>
                </div>
              )}

              {/* 1056b: Hier standen die Stufen-Pillen (FSK 6/12/16/18) und der
                  Knopf „Bestätigen", der die gewählte Stufe an
                  `/fsk/eudi-upgrade` meldete. Beides ist weg — ein Konto stuft
                  sich nicht mehr selbst ein (P1), und der Endpunkt existiert
                  nicht mehr. Der Anker darüber bleibt: er ist der Konto-
                  Treffpunkt für Gerätekopplung, Wiederherstellung und
                  Sperrbildschirm, kein Alters-Nachweis. */}

              <p className="text-xs text-fg-muted text-center">
                {t('settings.fskAnchorHint')}
              </p>
            </div>
          </CollapsibleSection>

          {/* 1714hq: Das Kapitel heisst seit dem Umbau "Deine FSK-Stufe" — der alte
              Titel "Alter bestätigen (Alters-Verifizierung / FSK)" nannte einen
              Vorgang, den dieser Schirm zwei Zeilen weiter oben selbst verneint.
              Der Titel steht hier als PROP, nicht in Prosa, und genau darum haelt
              `tests/help-link.smoke.mjs` ihn gegen die echte Ueberschrift.

              WER DAS KAPITEL UMBENENNT, ZIEHT DIESE ZEILE MIT — und das sagt der
              Prueflauf, nicht der Prop. HIER STAND BIS 1714ih "(0.1.62, Weg 1+2)".
              Das trug nicht: Weg 1 heisst, den Namen GAR NICHT auszusprechen, und
              `section` ist gemessen ein gewoehnlicher String mit dem woertlichen
              Kapitel-Titel darin. Ein Prop sieht nur wie eine Kennung aus. Was
              diese Zeile haelt, ist allein die Pruefung — Weg 2 in gebauter Form,
              kein Weg 1 daneben (0.1.62, dort berichtigt vom Designer in 1714ib;
              die letzte Fundstelle vom Pruefer, 1714ih).

              Der Beleg ist der Bruch selbst: als das Kapitel in 1714hq umbenannt
              wurde, zeigte dieses Prop weiter auf den alten Titel, und das
              Deploy-Tor stand fuer alle (260 von 262). Haette Weg 1 hier
              getragen, haette die Umbenennung ihm nichts anhaben koennen. */}
          <HelpLink
            file="2 Mein Konto Bedienung.md"
            section="Deine FSK-Stufe"
            label={t('settings.fskHelpLink')}
            onOpenHelp={onOpenHelp}
          />

        </div>
      </div>
    </div>
  );
}
