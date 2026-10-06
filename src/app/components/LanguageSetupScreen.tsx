import { useMemo, useState } from "react";
import { Globe, WifiOff } from "lucide-react";

import { LANGUAGES } from "@/app/lib/languages";
import { formatBytes } from "@/app/lib/storage-limit";
import { bootPlayground, bootStrings } from "@/i18n/boot-strings";
import { localeSize, preferredLanguage, rememberPendingLanguage, setLanguage } from "@/i18n/i18n";
import { reloadWithTransition } from "@/app/lib/boot-splash";
import BannerRow from "./BannerRow";
import Button from "./Button";
import PlaygroundBanner from "./PlaygroundBanner";
import LiveRegion from "./LiveRegion";
import NoticeBox from "./NoticeBox";
import ProgressBar from "./ProgressBar";
import RadioCardGroup from "./RadioCardGroup";

/**
 * Sprachwahl beim allerersten Start (Card 0.31).
 *
 * Aras' Vorgabe im Wortlaut: „bei Erstellung ein Nutzer wählt seine Sprache und
 * er sollte informiert werden, dass dies heruntergeladen wird und wie viel Platz
 * es benötigt. Das wars dann mit den Sprachen herunterladen."
 *
 * Darum steht dieser Bildschirm VOR der App und vor jedem Download: die App
 * bündelt keine Sprache mehr vorab (Card 0.30), es ist also noch keine da.
 *
 * **Er spricht die Sprache des Menschen (1056aa).** Beschriftet wird er direkt
 * aus `bootStrings(selected)` — dem Erst-Start-Wortschatz, der in allen 27
 * Sprachen fest im Bündel liegt. NICHT über `useTranslation`: das Nachschlagewerk
 * kennt vor der Wahl nur eine Sprache, und der Bildschirm soll beim Antippen
 * einer anderen SOFORT umschalten, ohne auf den Download zu warten. Aras hatte
 * seinen Browser auf Deutsch, Deutsch war vorausgewählt — und trotzdem stand
 * alles auf Englisch: „Dass einer, der kein Englisch kann, sofort verstehen kann
 * was da steht."
 *
 * **Reihenfolge (Aras bestätigt: „App guckt nach Handy, sonst englisch. Basta"):**
 * Die Sprache des GERÄTS steht ganz oben, sichtbar abgesetzt als eigene Karte;
 * kennen wir sie nicht, steht dort Englisch. Der ganze Rest alphabetisch nach dem
 * angezeigten Eigennamen — nur darin kann man suchen. Bewusst KEINE Rangliste
 * nach Sprecherzahl: die sagt jedem mit einer kleinen Sprache „du bist weiter
 * unten", und das ist nicht die Botschaft einer EU-souveränen App.
 *
 * Die Gerätesprache kommt aus dem Browser bzw. der Hülle selbst: kein Server,
 * keine Ortung, nichts über die Leitung.
 *
 * Die Größe je Eintrag ist die ECHTE (beim Bauen gemessen, `locales.generated.ts`)
 * — keine eingetippte Zahl, die beim nächsten Übersetzungs-Nachschub falsch ist.
 * Der frühere Hinweis darunter („wird einmal geladen, danach offline, später
 * änderbar") ist mit 1056aa ersatzlos weg: „Keiner denkt sofort, omg wenn ich
 * jetzt falsch auswähle, dann kann ich nie wieder es ändern."
 */
interface Props {
  /** Läuft, sobald die Sprache geladen und gemerkt ist. */
  onDone: () => void;
}

export default function LanguageSetupScreen({ onDone }: Props) {
  const [selected, setSelected] = useState<string>(() => preferredLanguage());
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);

  // Die Beschriftung folgt der ANGETIPPTEN Sprache, nicht der geladenen — der
  // Bildschirm schaltet damit sofort um (1056aa).
  const boot = bootStrings(selected);
  const text = (key: keyof typeof boot, vars?: Record<string, string>) => {
    const raw = boot[key];
    return vars
      ? raw.replace(/\{\{(\w+)\}\}/g, (_, name: string) => vars[name] ?? "")
      : raw;
  };

  // Die Sprache des Geräts steht oben, alle übrigen alphabetisch darunter.
  // `Intl.Collator` sortiert nach dem angezeigten Eigennamen (Dansk unter D,
  // Ελληνικά bei den griechischen) — eine eingetippte Reihenfolge liefe beim
  // nächsten Sprach-Nachschub auseinander.
  const { top, rest } = useMemo(() => {
    const device = preferredLanguage();
    const oben = LANGUAGES.find((l) => l.code === device)
      ?? LANGUAGES.find((l) => l.code === "en")
      ?? LANGUAGES[0];
    const collator = new Intl.Collator(undefined, { sensitivity: "base" });
    const uebrige = LANGUAGES.filter((l) => l.code !== oben.code)
      .slice()
      .sort((a, b) => collator.compare(a.name, b.name));
    return { top: oben, rest: uebrige };
  }, []);

  const toOption = (lang: (typeof LANGUAGES)[number]) => {
    const size = localeSize(lang.code);
    return {
      value: lang.code,
      label: lang.name,
      // Der Download ist das, was der Nutzer wirklich zahlt (übertragene
      // Größe, nicht die entpackte) — und die Zahl steht an JEDEM Eintrag,
      // nicht nur am gewählten: sonst müsste man durchklicken, um zu
      // vergleichen.
      description: size ? text("size", { size: formatBytes(size.gzipBytes) }) : undefined,
      // 1056aa: feste Kantenlänge für ALLE, Inhalt mittig. Vorher stand das
      // Kürzel als blanker Text im Icon-Platz, und der Platz wuchs mit seinem
      // Inhalt — „SA", „BG", „DK" fielen dadurch verschieden breit aus (Aras'
      // Befund). Das Zeichen ist mal eine Flagge, mal zwei Buchstaben: auf
      // Windows fehlt die Flaggen-Schrift, dann rendert dasselbe Zeichen als
      // Länderkürzel. Genau darum entscheidet hier die Hülle über die Größe,
      // nicht der Inhalt.
      icon: (
        <span className="flex size-6 items-center justify-center text-base leading-none">
          {lang.flag}
        </span>
      ),
    };
  };

  // Bewusst OHNE useMemo: `toOption` hängt an der angetippten Sprache (Größe und
  // Beschriftung wechseln mit). Ein Merker müsste `selected` in seiner
  // Abhängigkeitsliste führen und wäre damit ohnehin bei jedem Tipp neu — 27
  // kleine Objekte zu bauen kostet nichts, ein übersehener Eintrag in der Liste
  // dagegen eine stehengebliebene Beschriftung.
  const topOption = [toOption(top)];
  const restOptions = rest.map(toOption);

  const confirm = async () => {
    // Nach einem Fehlversuch geht derselbe Weg in dieser Sitzung nicht mehr
    // (der Browser hält den gescheiterten Ladeversuch fest) — dann ist der
    // Knopf ein frischer Start, der die Wahl mitnimmt.
    if (failed) {
      rememberPendingLanguage(selected);
      reloadWithTransition();
      return;
    }
    setBusy(true);
    try {
      await setLanguage(selected);
      onDone();
    } catch {
      // Der bewusst in Kauf genommene Fall (Aras' Entscheidung): ohne Netz gibt
      // es diese Sprache nicht. Sichtbar sagen — nicht still scheitern und
      // schon gar nicht heimlich auf eine andere Sprache springen.
      setFailed(true);
      setBusy(false);
    }
  };

  return (
    <>
    {/* 0.1.79, band 0: on dev the playground notice stands from the very first
        screen, and this is it. The same row and the same notice as in the app,
        only with its texts from the boot table (no language file yet); the
        screen below starts at the row's lower edge (`inset-visible`). On any
        other host the notice does not exist and the row is 0 px. */}
    <BannerRow>
      <PlaygroundBanner texts={bootPlayground(selected)} />
    </BannerRow>
    <div className="inset-visible z-50 bg-background text-fg font-sans overflow-y-auto">
      <div className="min-h-full flex flex-col items-center justify-center p-4">
        <div className="w-full max-w-lg space-y-4">
          <div className="flex items-center gap-3">
            <span className="flex size-11 items-center justify-center rounded-2xl bg-accent-soft text-accent" aria-hidden="true">
              <Globe size={22} />
            </span>
            <h1 className="text-xl font-semibold">{text("chooseLanguage")}</h1>
          </div>

          {/* Die Sprache des Geräts — eigene Karte, damit sie sichtbar vom Rest
              abgesetzt ist (Aras). Kennen wir sie nicht, steht hier Englisch. */}
          <RadioCardGroup
            ariaLabel={text("chooseLanguage")}
            value={selected}
            onChange={setSelected}
            options={topOption}
            disabled={busy}
          />

          <div className="max-h-[50vh] overflow-y-auto">
            <RadioCardGroup
              ariaLabel={text("allLanguages")}
              value={selected}
              onChange={setSelected}
              options={restOptions}
              disabled={busy}
            />
          </div>

          {/* Ansage-Bereich steht vorher schon da (1745): die Absage kommt erst nach
              dem Laden auf „Weiter" und bliebe beim Erscheinen sonst stumm. */}
          <LiveRegion tone="assertive">
            {failed && (
              <NoticeBox tone="warning" icon={<WifiOff size={14} aria-hidden="true" />}>
                {text("needsInternet")}
              </NoticeBox>
            )}
          </LiveRegion>

          {busy ? (
            <ProgressBar form="indeterminate" label={text("loading")} />
          ) : (
            <Button variant="primary" block onClick={confirm}>
              {failed ? text("retry") : text("continue")}
            </Button>
          )}
        </div>
      </div>
    </div>
    </>
  );
}
