/**
 * GuardianCertBanner — „dein Kind erkennt deine anderen Geräte noch nicht"
 * (Aufgabe 834o/834n, app-weit seit 1562).
 *
 * Ein Fingerabdruck-Konto (Passkey; der Android-Keystore signiert seit 3712 still) kann seinen touch-freien
 * Konto-Schlüssel nicht im Hintergrund beglaubigen. Ohne diese Beglaubigung
 * trägt die geteilte Geräte-Liste des Verwalters keinen Beweis — beim Kind
 * gilt dann nur noch sein ERSTgerät als Verwalter (Kanal-Gleichheit), sein
 * Zweitgerät nicht. Bei einem gesperrten Kind (FSK 6) gibt es dafür kein
 * „Annehmen": das Gate verwirft still (`gateIncomingShare` → `dropped`).
 * Der Verwalter schreibt vom PC, und beim Kind kommt nichts an — auf beiden
 * Seiten ohne ein Wort.
 *
 * WARUM APP-WEIT UND NICHT IN DEN EINSTELLUNGEN. Bis 1562 stand dieser Hinweis
 * an genau einer Stelle: in der Familien-Sicht. Wer sie nie öffnet, erfährt nie,
 * dass sein PC sein Kind nicht erreicht — und genau das verbietet **P14**: der
 * Grund steht dort, wo es nicht ging, bleibt stehen, bis er behoben ist, und
 * sagt, wer ihn auflösen kann. Hier kann ihn der Mensch auflösen, mit einem
 * Tipp. Derselbe Grund wie beim [[DeviceUnlistedBanner]] und beim
 * [[ProofMissingBanner]], und dieselbe Form.
 *
 * Ruhig (**P13**): steht still da, blinkt nicht, blockiert nichts, hat keinen
 * Schließen-Knopf. Kein Wegklicken und keine Frist, weil er ein ZUSTAND ist — er
 * endet von selbst, sobald die Beglaubigung vorliegt. Sperrt nichts; die App
 * läuft normal weiter, die Notfall-Hilfe bleibt erreichbar (**R3**).
 *
 * ZWEI FÄLLE, EIN HINWEIS. Seit 1561 hängen auch die SENDE-ZIELE am Beweis-Modus
 * — ein unbewiesenes Gerät fällt damit nicht nur aus dem Verwalter-Bypass,
 * sondern aus dem Kreis, an den überhaupt zugestellt wird. Betroffen ist also
 * nicht mehr nur, wer Kinder hat:
 *
 *  * mit verknüpften Kindern → der Text oben (still verworfen beim gesperrten
 *    Kind — der schwerere Ausfall, darum hat er Vorrang),
 *  * sonst, mit Kontakten → es klingelt nur dort, wo die Gegenseite einen kennt.
 *    Gemessen in 1561e (H5) und 1561s: dafür gibt es beim normalen Kontakt KEIN
 *    Netz, anders als beim Verwalter (726).
 *  * sonst, in einer gemeinsamen Gruppe → was von hier aus getan wird, wenden
 *    die anderen nicht an (1606j).
 *
 * ⚠️ DER DRITTE FALL IST NEU, UND DIE ZEILE DARÜBER IST DESHALB KÜRZER. Bis
 * 1606j stand dort, eine gemeinsame Gruppe sei ein Netz (der Gruppen-Beleg
 * 1477). Seit 1606f ist sie keines mehr: der Beleg verlangt die eigene
 * Beglaubigung des handelnden Geräts — also genau das, was hier fehlt. Ein
 * Konto mit Gruppe, aber ohne Kinder und ohne Kontakte, bekam davon gar nichts
 * zu sehen (gemessen: Beleg faellt aus, Hinweis „none"). Das ist der Ausfall
 * ohne Wort, den **P14** verbietet.
 *
 * Welcher Fall greift, rechnet {@link deviceCertHintCase} aus — dort steht auch,
 * warum es zwei Sätze sind und nicht einer. **Eine** Geste behebt beide; zwei
 * Hinweise nebeneinander wären zweimal dieselbe Bitte (**P13**).
 *
 * WAS BEWUSST NICHT DRINSTEHT: dass Nachrichten auch ohne Beglaubigung ankommen.
 * Sie tun es nach heutigem Stand (der Empfänger spiegelt sie über
 * `chat-mirror-sync` an seine eigenen Geräte, `readOwnClusterDevices` statt
 * behaupteter Liste) — aber das ist am Code gelesen, nicht end-to-end gefahren
 * (1561s). Ein beruhigender Satz auf einer Lesung ist genau die Richtung, in der
 * ein Irrtum am meisten kostet (**S7**, **P16**). Er kommt dazu, wenn jemand ihn
 * gefahren hat.
 *
 * ⚠️ UND SEIT 1657 STEHT ER AUCH BEI EINEM KIND — in den Fällen `"contacts"`
 * und `"groups"`, nicht im Verwalter-Fall. Das Kind auf Android ist ein
 * Fingerabdruck-Konto (834), sein Zweitgerät fiel damit aus den Kreis-Zielen,
 * und es heilt dort NICHTS ohne die eine Geste (gemessen 1657; ein
 * Software-Konto legt touch-frei nach und schweigt weiter zu Recht). Die zwei
 * Wortlaute sind altersneutral und tragen unverändert — sie sagen, dass die
 * eigenen Geräte für andere nicht zusammengehören, und das ist keine Aussage
 * über einen Verwalter. Der Verwalter-Text bleibt dem Kind erspart, weil ein
 * Kind kein Verwalter ist; die Begründung samt Tabelle steht in
 * {@link deviceCertHintCase}.
 *
 * WANN ER ÜBERHAUPT STEHT, steht nicht hier, sondern in
 * {@link deviceCertHintCase} — drei Vorbedingungen (Touch-Konto · mindestens ein
 * weiteres eigenes Gerät · keine gültige Beglaubigung) und dann der Fall.
 * Bewusst dort und nicht hier: die Bedingung
 * ist die Aussage, die schiefgehen kann, und sie soll ohne React prüfbar sein
 * (der Smoke dazu fiel im Schnitt 2870a69d). Trifft nichts zu, bleibt nur
 * ein LEERER `role="status"`-Bereich stehen (kein `null`, siehe unten am
 * Render) — sichtbar ist dann nichts, und die Komponente kann darum gefahrlos
 * app-weit stehen.
 *
 * Und der Tipp muss halten, was er sagt (**P16**): `ensureAccountKeyCert` zieht
 * seit 1562 den eigenen Listen-Eintrag im selben Zug nach und teilt die Liste
 * neu — vorher verschwand dieser Hinweis nach dem Tipp, während die Liste
 * weiter ohne Beweis hinausging (gemessen, 1562d).
 *
 * HINTER EINER SPERRE DARF ER NICHT STEHEN (**S16**) — und dieser Riegel sitzt
 * NICHT hier, sondern an der Render-Stelle in `App.tsx`
 * (`lockOverlayCoversScreen`). Dort, weil nur dort alle vier Vollbild-Sperren
 * als Zustand vorliegen; ein Riegel in dieser Datei müsste sie sich aus einem
 * gespiegelten Wert holen, und genau der deckte gemessen nur eine von vieren
 * (1562ak). Wer diese Komponente an einer ZWEITEN Stelle rendert, bringt die
 * Bedingung mit — sonst steht sie dort wieder im Vorlese-Baum, obwohl der
 * Schirm gesperrt ist.
 *
 * SEIT 1605 LIEGT DARUNTER EIN ZWEITER BODEN: die Sperre legt den ganzen Baum
 * still (`inert` + `aria-hidden`, `LockShield`). Dieser Riegel bleibt trotzdem
 * — nicht gegen einen Bedingungs-Fehler (er liest dieselbe Zeile, faellt die
 * eine, fallen beide), sondern gegen einen MECHANISMUS-Fehler: traegt `inert`
 * in einem Browser nicht so wie in Chromium, haelt er weiter, weil er gar nicht
 * erst zeichnet. Gemessen ist nur Chromium (1605h). Er kostet eine Zeile, und
 * er hat kein Verfallsdatum.
 *
 * EAA: `role="status"`/`aria-live="polite"` (ein stehender Zustand, keine
 * Meldung über etwas gerade Geschehenes), Icons dekorativ, Knopf per
 * Enter/Space, Touch-Ziel ≥ 44 px über `Button`. Gebaut nur aus kanonischen
 * Bausteinen (StatusCard, NoticeBox, Button) aus „0 App Module.md" — Schwester
 * des [[SpaceDeviceCertBanner]], das dasselbe für die Häuser tut.
 */
import { useEffect, useState } from "react";
import { ShieldCheck, ShieldAlert, Loader2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import NoticeBox from "./NoticeBox";
import { BannerEntry } from "./BannerRow";
import Button from "./Button";
import { ACCOUNT_DEVICES_UPDATED_EVENT } from "@/app/lib/account-devices";
import { ensureAccountKeyCert } from "@/app/lib/account-key-cert";
import { deviceCertHintCase } from "@/app/lib/device-cert-hint";

/**
 * Was den Zustand ändern kann. Die ersten drei gab es schon; das vierte kam mit
 * 1657 dazu und schließt eine Lücke, die seit 1606j offenstand: der Fall
 * `"groups"` hing an einer Gruppen-Mitgliedschaft, aber an KEINEM Ereignis. Wer
 * mitten in der Sitzung in einen Kreis kam, sah den Hinweis darum erst beim
 * nächsten Geräte- oder Kontakt-Ereignis — oder bis dahin gar nicht. Der Name
 * steht wörtlich da wie bei den beiden Nachbarn und wie in `KreisScreen.tsx`
 * (`menschen-group-members.ts` exportiert ihn nicht).
 */
const HINT_EVENTS = [
  ACCOUNT_DEVICES_UPDATED_EVENT,        // Beglaubigung da/weg, Gerät dazu/weg
  "aregoland-linked-children-updated",  // Kind verknüpft/gelöst
  "aregoland-contacts-changed",         // erster Kontakt (der Fall aus 1561)
  "aregoland-group-members-changed",    // erster Kreis (der Fall aus 1606j/1657)
] as const;

export default function GuardianCertBanner() {
  const { t } = useTranslation();
  const [hint, setHint] = useState(deviceCertHintCase);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(false);

  // Der Zustand ändert sich, während die App läuft: ein Kind kommt dazu, ein
  // erster Kontakt, ein Kreis, ein Zweitgerät wird verknüpft, die Beglaubigung
  // entsteht (oder verfällt bei einer Konto-Schlüssel-Konvergenz). Alle vier
  // Ereignisse gibt es schon; hier wird nur zugehört, damit der Hinweis von
  // selbst kommt und geht — er hat keinen Schließen-Knopf, weil er ein ZUSTAND
  // ist.
  useEffect(() => {
    const handler = () => setHint(deviceCertHintCase());
    for (const ev of HINT_EVENTS) window.addEventListener(ev, handler);
    return () => { for (const ev of HINT_EVENTS) window.removeEventListener(ev, handler); };
  }, []);

  // Der Melde-Bereich steht IMMER, auch ohne Fall — er ist darum leer statt weg.
  // Eine Sprachausgabe liest eine Live-Region nur vor, wenn sich deren INHALT
  // ändert, während sie schon im Baum steht; kommt sie zusammen mit ihrem Text
  // herein, sagt NVDA/JAWS/VoiceOver in aller Regel nichts (**R5**). Genau das
  // ist hier seit 1657 der Regelfall und nicht mehr die Ausnahme: der Hinweis
  // erscheint mitten in der Sitzung, sobald jemand in einen Kreis kommt
  // (`aregoland-group-members-changed`).
  //
  // ⚠️ DER GRIFF HÄNGT AN EINER ZWEITEN BEDINGUNG, UND DIE IST DIE LEISERE:
  // `role`/`aria-live` müssen in BEIDEN Zweigen am OBERSTEN Element stehen.
  // React gleicht nach Typ und Position ab — beide Zweige geben ein `div` an
  // derselben Stelle, also wird DERSELBE DOM-Knoten weiterverwendet. Trägt der
  // gefüllte Zweig die Rolle erst am Kind, verliert der wiederverwendete Knoten
  // sie, und die Region mit dem Text ist ein NEUER Knoten, der mit seinem Text
  // hereinkommt: also genau die Lage, gegen die dieser Griff gebaut ist.
  // Gemessen im Browser (Prüfer, 1657g): der markierte Knoten trug nachher
  // `role=null`, `aria-live=null` und den ganzen Hinweis-Text. Die Karte stand,
  // der Griff sah richtig aus, und er tat nichts.
  //
  // Übernommen von [[SpaceAnchorFailureNotice]] (**A13**) — dort steht die Rolle
  // in beiden Zweigen oben, und dort trägt sie auch (Gegenprobe des Prüfers am
  // Vorbild: derselbe Knoten). Beim ersten Übernehmen kam nur der leere Zweig
  // mit; **das Vorbild trägt seine Zusage in der FORM, nicht im Kommentar**, und
  // die Form ist mir durchgerutscht. Wer hier die Schachtelung ändert, prüft
  // beide Zweige zusammen, nie einen allein.
  //
  // **S16 bleibt unberührt:** der leere Bereich trägt keinen Text, verrät also
  // keine Beziehung — und hinter einer Sperre rendert `App.tsx` diese Komponente
  // ohnehin gar nicht (`lockOverlayCoversScreen`). Was `tests/cert-hint-locked.spec.ts`
  // misst, ist der TEXT im Vorlese-Baum, und der ist hier keiner.
  if (hint === "none") return <div role="status" aria-live="polite" className="sr-only" />;

  // Ein Hinweis, zwei Wortlaute — welcher, sagt der Fall. Der Knopf ist in
  // beiden derselbe, weil die Geste dieselbe ist.
  const titleKey = hint === "guardian" ? "guardianCert.bannerTitle"
    : hint === "groups" ? "guardianCert.groupsTitle"
    : "guardianCert.contactsTitle";
  const bodyKey = hint === "guardian" ? "guardianCert.bannerBody"
    : hint === "groups" ? "guardianCert.groupsBody"
    : "guardianCert.contactsBody";

  const handleConfirm = async () => {
    setBusy(true);
    setError(false);
    const sig = await ensureAccountKeyCert({ allowTouch: true });
    setBusy(false);
    if (!sig) setError(true); // Touch abgebrochen → Hinweis bleibt, erneut möglich
    setHint(deviceCertHintCase());
  };

  // `role`/`aria-live` sitzen am OBERSTEN Element — dieselbe Stelle wie im
  // leeren Zweig oben, damit der wiederverwendete Knoten sie behält. Nicht
  // verschieben, ohne den leeren Zweig mitzunehmen (siehe dort).
  return (
    <div role="status" aria-live="polite">
      {/* 1966ay: Ein Eintrag der Banner-Zeile (0.1.79) — die Zeile trägt
          Polsterung, Breite und Rand, und in ihr gibt es keine volle Stufe:
          der Knopf ist `secondary` statt `warn` (0.1.7). */}
      <BannerEntry
        id="guardian-cert"
        tone="warning"
        icon={<ShieldAlert size={20} aria-hidden="true" />}
        title={t(titleKey)}
        description={
          <>
            {t(bodyKey)}
            {error && (
              <NoticeBox tone="danger" className="mt-2">
                <p role="alert">{t("guardianCert.error")}</p>
              </NoticeBox>
            )}
          </>
        }
        actions={
          <Button size="sm" variant="secondary" onClick={handleConfirm} disabled={busy}>
            {busy
              ? <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              : <ShieldCheck size={16} aria-hidden="true" />}
            {t("guardianCert.confirmBtn")}
          </Button>
        }
      />
    </div>
  );
}
