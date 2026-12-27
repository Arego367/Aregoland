import { useEffect, useLayoutEffect, useState } from "react";
import { HardDrive } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import StatusCard from "@/app/components/StatusCard";
import Button from "@/app/components/Button";
import LiveRegion from "@/app/components/LiveRegion";
import { localWriteFailure, subscribeLocalWrite, type LocalWriteFailure } from "@/app/lib/local-store";

/**
 * „Hier kommt gerade nichts an" — die Absage des vollen Gerätespeichers, an der
 * Stelle, die sie betrifft (Aufgabe 1445).
 *
 * **Warum eine gemeinsame Stelle und nicht zwoelf Kopien.** Seit 1445 sagt jeder
 * Schreibvorgang ehrlich, ob er geklappt hat (`local-store.ts`) — aber ein
 * ehrlicher Schreibweg, den niemand sieht, ändert für den Menschen nichts
 * (**P14**). Sichtbar war das bis dahin an genau drei Stellen: über dem
 * 1:1-Chat, über dem Haus-Chat und im Momente-Feed, jede mit eigenem Code.
 * Diese Stelle ist derselbe Hinweis als EIN Baustein: der Aufrufer nennt nur
 * die Schlüssel, die ihn angehen.
 *
 * Stand 1445q steht sie an zwoelf Stellen — Speicher-Seite, Familie (beim Kind
 * mit eigenen Schlüsseln), Menschen, Alltag, Haus, Tagebuch, Kreis, Welt,
 * Wolke, Erscheinungsbild und Startseite. Genau darum zaehlt der eine Baustein:
 * faellt eine seiner Zusagen heraus, verschwindet sie ueberall auf einmal, und
 * zwar leise — im Alltag der Entwicklung ist kein Geraet voll.
 *
 * **Kein neuer Baustein, eine Zusammensetzung.** Gerendert wird die kanonische
 * Status-Karte (`0 App Module.md` 0.1.13) mit dem kanonischen Knopf (0.1.7) —
 * genau das, was der Momente-Feed vorher von Hand zusammenbaute. Es entsteht
 * keine neue Form, nur eine Stelle statt vieler.
 *
 * **Ein Zustand, keine Meldung.** Der volle Speicher trifft auch den EMPFANG,
 * wo gerade niemand etwas gedrückt hat — eine Einblendung wäre weg, bevor
 * jemand hinsieht. Die Karte steht da und bleibt, bis wieder etwas durchgeht
 * (0.1.56, „Zustand statt Handlung"). Sie blinkt nicht, sie zählt nichts, sie
 * drängt nicht (**P13**): sie sagt, was gerade nicht passiert, und was hilft.
 *
 * **`full` und `blocked` sind nicht dasselbe** — daran hängt der Ausweg
 * (**P14**): bei `full` schafft der Mensch Platz, bei `blocked` (privates
 * Fenster, gesperrte Seiten-Daten) hilft kein Aufräumen, und der Weg in die
 * Speicher-Einstellung wäre eine Sackgasse. Darum steht der Knopf nur bei
 * `full`.
 */
export default function StorageFailureNotice({
  keys,
  title,
  fullBody,
  hideAction,
  className,
  keepRoomBelow,
}: {
  /**
   * Schlüssel oder Schlüssel-Anfänge, die diese Stelle angehen. Ein Anfang
   * deckt eine ganze Familie ab (`aregoland_pinboard_pending_` für alle Räume).
   */
  keys: string[];
  /** „… kommen gerade nicht an" — was an DIESER Stelle gerade nicht ankommt. */
  title: string;
  /**
   * Der Satz für den vollen Speicher: was nicht passiert UND was hilft. Für
   * `blocked` steht der Satz zentral (dort ist die Ursache überall dieselbe:
   * der Browser speichert grundsätzlich nichts).
   */
  fullBody: string;
  /**
   * Den Weg in die Speicher-Einstellung weglassen — für die Speicher-Seite
   * selbst: ein Knopf, der dorthin führt, wo man schon steht, ist kein Ausweg.
   */
  hideAction?: boolean;
  className?: string;
  /**
   * 4477afu: the bar the card pushes down. Where the whole card would leave
   * less than half of the window below it, only the title and the way out
   * stand here and the sentence falls away. `null` until it is laid out; without it the card is always whole.
   */
  keepRoomBelow?: HTMLElement | null;
}) {
  const { t } = useTranslation();
  const [failure, setFailure] = useState<LocalWriteFailure | null>(() => localWriteFailure(...keys));

  // Die Schlüssel als EIN Wert. Der Aufrufer darf sie inline schreiben
  // (`keys={[A, B]}`) — dann wäre das Array bei jedem Rendern eine neue
  // Referenz und das Abo würde jedes Mal neu aufgebaut. Verglichen wird darum
  // der Inhalt, nicht die Referenz.
  const watched = keys.join("\n");

  // Der Merker ist ein Zustand im Arbeitsspeicher; er ändert sich ohne
  // Render-Anlass (ein Empfang im Hintergrund). `LOCAL_WRITE_EVENT` ist der
  // einzige Weg, davon zu erfahren.
  useEffect(() => {
    const list = watched.split("\n").filter(Boolean);
    const read = () => setFailure(localWriteFailure(...list));
    read();
    return subscribeLocalWrite(read);
  }, [watched]);

  // As state, not as refs: both come and go with the failure.
  const [shown, setShown] = useState<HTMLDivElement | null>(null);
  const [whole, setWhole] = useState<HTMLDivElement | null>(null);
  const { short, oneLine } = useShortForm(failure === "full" ? keepRoomBelow ?? null : null, shown, whole);

  // `polite` (→ `role="status"`), NICHT `assertive`: Die Karte taucht mitten in
  // der Sitzung auf, weil im Hintergrund etwas scheiterte — eine Sprachausgabe
  // soll das erfahren, aber nicht mitten im Wort unterbrochen werden (**R5** und
  // **P13**: es informiert, es drängt nicht). Sehende sehen sie an derselben
  // Stelle stehen.
  //
  // Der Ansage-Bereich (0.1.64) steht IMMER, auch ohne Fehlschlag — leer statt
  // weg. Bis 1745c gab dieser Baustein `null` zurück: dann kam die Region
  // mitsamt ihrem Text herein, und eine Sprachausgabe sagt dabei in aller Regel
  // nichts — an allen zwölf Aufrufstellen auf einmal (gemessen, 1745f). Darum
  // entscheidet der Baustein INNEN, und die Aufrufstellen hängen ihn unbedingt
  // ein. Wer hier wieder `return null` schreibt, macht alle zwölf stumm.
  const card = (short: boolean) => (
    <StatusCard
      tone="danger"
      icon={<HardDrive size={18} aria-hidden="true" />}
      title={title}
      description={short ? undefined : failure === "blocked" ? t("storage.writeBlockedBody") : fullBody}
      action={failure === "full" && !hideAction ? (
        <Button
          size="sm"
          variant="secondary"
          onClick={() => window.dispatchEvent(new Event("aregoland-open-storage"))}
        >
          {t("storage.writeFullAction")}
        </Button>
      ) : undefined}
      className={`${className ?? ""}${short ? " py-2" : ""}`}
      middle={short && oneLine}
    />
  );
  if (keepRoomBelow === undefined) return <LiveRegion tone="polite">{failure && card(false)}</LiveRegion>;
  return (
    <div className="relative shrink-0">
      <LiveRegion tone="polite">{failure && <div ref={setShown} className="flow-root">{card(short)}</div>}</LiveRegion>
      {/* The print of the whole card, only to measure: its form must not depend on the form shown. */}
      {failure === "full" && (
        <div aria-hidden="true" className="absolute inset-x-0 top-0 h-0 overflow-hidden invisible pointer-events-none">
          <div ref={setWhole} className="flow-root">{card(false)}</div>
        </div>
      )}
    </div>
  );
}

/** Whether the whole card would leave less than half of the window below `bar`; asked with the whole card's height, so it never swings. */
function useShortForm(
  bar: HTMLElement | null,
  shown: HTMLElement | null,
  whole: HTMLElement | null,
): { short: boolean; oneLine: boolean } {
  const [short, setShort] = useState(false);
  const [oneLine, setOneLine] = useState(false);
  useLayoutEffect(() => {
    // The page the bar stands in: its next ancestor with a box of its own.
    let screen = bar?.parentElement;
    while (screen && getComputedStyle(screen).display === "contents") screen = screen.parentElement;
    if (!bar || !screen || !shown || !whole) return;
    const page = screen;
    const measure = () => {
      const left = page.getBoundingClientRect().bottom - bar.getBoundingClientRect().bottom;
      const more = whole.getBoundingClientRect().height - shown.getBoundingClientRect().height;
      setShort((left - more) * 2 < window.innerHeight);
      const title = shown.querySelector("[data-status-title]");
      if (title) setOneLine(title.getBoundingClientRect().height < parseFloat(getComputedStyle(title).lineHeight) * 1.5);
    };
    measure();
    const observer = new ResizeObserver(measure);
    for (const el of [page, bar, shown, whole]) observer.observe(el);
    return () => observer.disconnect();
  }, [bar, shown, whole, short]);
  return { short, oneLine };
}
