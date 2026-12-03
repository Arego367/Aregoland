import { useState, useRef, useCallback, useEffect, useId } from "react";
// 5689: content-free lines on the iPhone shell's console for the pairing check.
import { nativeDeviceLog } from "@/app/lib/native/bridge";
import { restoreIdentitiesFromVault } from "@/app/lib/identities/identity-recovery";
import DeviceHoldWaitingNotice from "./DeviceHoldWaitingNotice";
import { useTranslation } from "@/i18n/react";
import { ArrowLeft, Plus, ChevronRight, Smartphone, Loader2, ScrollText, Check, LifeBuoy, Info } from "lucide-react";
import QrCodeTile from "./QrCodeTile";
import {
  loadIdentity,
  getEudiHash,
  recoverByEudiHash,
  addThisDeviceToEudi,
  defaultDeviceName,
  registerEudiHash,
} from "@/app/auth/identity";
import { setAccountSecret } from "@/app/auth/account-secret";
import { takeIncomingAccountProof } from "@/app/auth/account-proof-fp";
import { createOwnAccount } from "@/app/lib/fsk-actions";
import { markOnboardingDone } from "@/app/auth/fsk";
import FskLevelChoice from "./FskLevelChoice";
import {
  buildDeviceAddQrPayload,
  decodeReceivedAccountAnchorWithProof,
  sendAccountAnchorAck,
  DEVICE_ADD_ANCHOR_EVENT,
} from "@/app/lib/device-pairing";
import { markDeviceNeedsInitialSnapshot } from "@/app/lib/device-sync";
import { addGuardianAnchor } from "@/app/lib/guardian-anchors";
// Konto zurückholen per Nest-Tresor (867) — kein eigener Weg mehr auf dem
// Einstiegs-Bild, sondern der Notausgang INNERHALB von Weg 2 (1348a).
import {
  isSelfEudiProofValue, normalizeEudiProofValue, setLocalEudiProof, type EudiProof,
} from "@/app/auth/eudi-recovery";
import { recoverAccountFromNest, recordRecoveredDeposit } from "@/app/lib/nest/nest-recovery";
import { getNestByteTransport, normalizeNestEndpointUrl } from "@/app/lib/nest/nest-byte-transport";
import Button from "./Button";
import TextField from "./TextField";
import ReadoutField from "./ReadoutField";
import NoticeBox from "./NoticeBox";
import LiveRegion from "./LiveRegion";
import { AnchorInbox, PAIR_CODE_LENGTH, PAIR_CODE_CHARSET_RE, type ReceivedAnchor } from "@/app/lib/pairing-code-gate";
import ProofMissingBanner from "./ProofMissingBanner";
import PrivacyPolicy from "./PrivacyPolicy";
import TermsOfService from "./TermsOfService";
import { hasPrivacyConsent, recordPrivacyConsent } from "@/app/lib/privacy-consent";

/**
 * Türen-Onboarding (Aufgabe 441h, schlank gemacht mit 1056m).
 *
 * Erster Eindruck der App. **Er ist keine Schranke mehr — und kein Text-Berg.**
 * 1056x: Auf dem Bildschirm stehen nur die Überschrift und die Karten-Titel.
 * Aras: „Das sind tonnen weiß Text was erklärt es genau, brauchen wir nicht.
 * Reicht nur diesen Überschrift, Nutzer sind keine Idioten das es solche
 * Erklärungen brauchen würde." Wer doch eine Erklärung sucht, findet die Wege
 * ausführlich in der Bedienung; und was wirklich zu tun ist, sagt ohnehin erst
 * der Schritt NACH dem Tippen. Für Screenreader trägt der Titel den Namen der
 * Karte allein — an den Beschreibungen hing kein `aria-label`/`aria-describedby`
 * (geprüft, R5).
 *
 * 1056m davor: Aras hat den Weg durchgespielt und gekürzt — „Ich wollte auch gar
 * keine Sperre von Anfang an haben, ein Nutzer darf reingehen aber eben mit FSK 0
 * Konto, so wie mit funktionierendem EUDI wäre das." Übrig sind zwei Griffe: der
 * Datenschutz-Haken (den schreibt die DSGVO vor, nicht wir) und ein Tipp auf
 * einen der beiden Wege.
 *
 * **ZWEI Wege, nicht vier (1348a).** Aras ist beim Zweitgerät seines Kindes genau
 * hier steckengeblieben: „Also Mann hat da 4 Optionen die einige verwirren sind.
 * DAS mit Kind Einfügen brauchen wir dort nicht. Reicht nur zwei Optionen eines
 * das ist für ein neues Konto und andere bereits vorhandenen Konto hinzufügen."
 *
 *  - Weg 1 „Neues Konto anlegen" → EIN Tipp. Legt still den Konto-Anker und das
 *    Konto-Geheimnis an, dann ist der Mensch drin — auf FSK 0. Kein Name (den
 *    pflegt er in „Mein Konto" nach, wenn er mag), keine Alters-Auswahl (die gibt
 *    es seit 1056b nicht mehr, P1), kein Warte-Bildschirm.
 *  - Weg 2 „Vorhandenes Konto hinzufügen" → Geräte-Kopplung: dieses Gerät zeigt
 *    seinen Code, ein Bestandsgerät des Kontos scannt ihn. Name und Stufe kommen
 *    mit dem Konto mit, darum fragt dieser Weg nichts davon ab.
 *
 * **Was raus ist und wo es geblieben ist.**
 *  - Das Verwalter-Anbinden („Dieses Gerät gehört einem Kind") war die Falle: es
 *    legt ein NEUES Kind-Konto an, während man ein VORHANDENES aufs zweite Gerät
 *    holen will. Es ist nicht verschwunden, nur nicht mehr am Eingang — der Weg
 *    läuft nach dem Anlegen über Kreis → Verwalter anbinden (`FamilyTab`) und
 *    über den allgemeinen Scanner (`QRCodeScreen`), beide über dieselbe
 *    Kernaktion `requestGuardianLink` (1353d: der Scan BITTET nur noch um die
 *    Verknüpfung, wirksam wird sie mit der Bestätigung des Verwalters).
 *  - „Konto zurückholen" (867) ist kein eigener Weg mehr, sondern der Notausgang
 *    INNERHALB von Weg 2 („Kein anderes Gerät mehr?"). Inhaltlich ist es dasselbe
 *    — ein vorhandenes Konto auf dieses Gerät holen —, nur ohne Bestandsgerät
 *    zum Scannen: Nachweis + Nest-Adresse öffnen den Tresor mit Konto-Anker und
 *    Konto-Geheimnis. Wegfallen darf er nicht, sonst endet jeder Geräte-Verlust
 *    in einer Sackgasse (P5/P14).
 *  - Der Siegel-Schritt „Mit EUDI bestätigen" nach der Kopplung ist weg (Aras:
 *    „Verwirrend ist auch noch das mit EUDI bestätigung. Hier sollte dieses
 *    Hinweis erstmal gar nicht geben, denn wir haben es noch nicht richtig. Wenn
 *    wir Sandbox einbauen, dann kann dieser Hinweis wieder kommen."). Er hat
 *    **nichts durchgesetzt**: die Sperre kritischer Aktionen ist der Server-Flag
 *    `eudi_verified` und steht unverändert; das Angebot zum Bestätigen lebt
 *    weiter im `DeviceConfirmBanner` — dort, wo eine gesperrte Aktion es braucht
 *    (P14). Ohne den Schritt verhält sich die Kopplung wie früher „Später
 *    bestätigen": neu starten, Rest wie gehabt.
 *
 * **Die FSK-0-Mauer bleibt** — sie steht unverändert in `isAccountUnverified()`
 * und gated die sozialen AKTIONEN (Kontakt hinzufügen, Haus beitreten, scannen).
 * Nur den Eintritt blockt sie nicht mehr. Das ist genau P1: jedes Konto beginnt
 * im sichersten Zustand, mehr gibt es nur gegen Nachweis.
 *
 * **Warum der Name raus ist (1056m).** Er stand hier seit 896, wegen Ticket #89
 * („Eingeladene Mitglieder werden nach Geräte ID angezeigt"). Der Befund gilt
 * weiter — aber als Angebot, nicht als Schranke: Aras' Wort war „sein Profil kann
 * ein Nutzer einfach irgendwann selber nachpflegen. Also weg damit." Ein Konto
 * ohne Namen ist seit 961 sauber (leer statt Geräte-Kennung, Card 2.4.20).
 *
 * Wird in App.tsx VOR der App gerendert, solange das Onboarding noch nicht durch
 * ist. `markOnboardingDone()` (auth/fsk.ts) ist der Anker dafür — NICHT mehr
 * `fsk.verified`, denn ein FSK-0-Konto ist jetzt ein gültiger Endzustand.
 *
 * Datenschutz-Zustimmung (Aufgabe 535h, DSGVO-Befund 2): Bevor ein Weg gewählt
 * werden kann, muss der Nutzer (bzw. beim Kind das koppelnde Elternteil) die
 * Datenschutzerklärung lesen können und aktiv zustimmen. Die Zustimmung wird rein
 * lokal festgehalten (`privacy-consent.ts`), nie zum Server geschickt. Ist sie
 * schon erteilt, wird das Tor übersprungen. 1056m hat sie auf das Nötige
 * eingedampft: Link, Haken, Weiter — keine Überschrift, kein Vorspann.
 */
interface Props {
  onComplete: () => void;
}

/**
 * „recover" ist KEIN Eintrag auf dem Wahl-Bild (1348a), sondern ein Unter-Zustand
 * von „device": derselbe Zweck (vorhandenes Konto auf dieses Gerät), nur ohne
 * Bestandsgerät. Zurück aus „recover" führt darum nach „device", nicht nach
 * „choice".
 */
type Mode = "choice" | "device" | "recover" | "level";

/**
 * WELCHE der beiden Angaben der Rückholung noch fehlt — als Sprachschlüssel,
 * `null` wenn beide stehen (Support #133, **P14**).
 *
 * Der Knopf „Konto zurückholen" war `disabled`, solange eines der beiden Felder
 * leer war, und sagte nicht, welches. Aras stand genau davor: „Ich tipe EUDI
 * Hash da rein und ich kann es nicht bestätigen." Er hatte den Nachweis, die
 * Nest-Adresse hatte er nicht — und der Schirm schwieg dazu. Ein „geht nicht"
 * ohne Grund ist keine Antwort.
 *
 * Die Antwort steht an EINER Stelle und wird zweimal gelesen: der Grund, der
 * unter dem Knopf stehenbleibt, solange er ungelöst ist, und die Absage beim
 * Tippen auf den Knopf. Der Knopf bleibt darum bedienbar (nur „läuft" sperrt
 * ihn): ein gesperrter Knopf nimmt weder Tastatur-Fokus noch Tipp an, also
 * hätte die Sprachausgabe ihn übersprungen und nie erfahren, warum.
 */
function recoverMissingKey(proof: string, url: string): string | null {
  const noProof = !proof.trim();
  const noUrl = !url.trim();
  if (noProof && noUrl) return "onboarding.recoverMissingBoth";
  if (noProof) return "onboarding.recoverMissingProof";
  if (noUrl) return "onboarding.recoverMissingUrl";
  return null;
}

/**
 * Das Aregoland-Atom, frei auf der Flaeche (0.1.66 Logo und Marke, 1702h).
 *
 * Hier stand bis 1702h ein Stern-Symbol in einer `bg-accent-soft`-Kachel — ein
 * Platzhalter fuer die Marke. Das Logo ist die Marke.
 *
 * MIT Kachel, eine Fassung in beiden Modi — 0.1.66: „Die Kachel gehoert zum
 * Logo. Immer, ueberall, ohne Ausnahme." Sie ist kein Rahmen um die Marke,
 * sondern ein Teil von ihr: das Atom ist aus hellen Werten gezeichnet (Bahnen
 * `#a5b4fc` bei 0,3–0,5 Deckung, Trabanten `#e0e7ff` bei 0,4–0,8) und setzt
 * eine dunkle Flaeche voraus — die Kachel IST diese Flaeche. Beide
 * Vektor-Quellen tragen den `rect`; ein kachelloses Atom kommt in keinem der
 * Pakete vor.
 *
 * Hier stand zwischendurch das Atom OHNE Kachel, und danach kurz eine
 * Fallunterscheidung (ohne im Dunkeln, mit im Hellen). Beides ist weg, und
 * zwar gemessen: im Bahnen-Bereich erreicht das kachellose Atom im hellen
 * Modus 1,37 : 1 und KEINEN einzigen von 768 Punkten ueber 3 : 1 (dunkel
 * 7,91 : 1 / 5 Punkte). Mit Kachel sind es 6,06 : 1 und 764 von 768 — und das
 * gilt fuer beide Modi, weil die Kachel den ganzen `viewBox` deckt: jeder
 * gemessene Punkt liegt auf ihr, nicht auf der App-Flaeche. Damit gibt es
 * nichts mehr zu unterscheiden. Nach A20 steht hier darum keine feinere
 * Bedingung, sondern gar keine.
 *
 * NICHT UMFAERBEN. Die Werte sind Marken-Farben, keine Rollen aus 0.1.2 — das
 * Logo liegt 25 Grad neben `--accent` (Marke 277, Akzent 252) und ist bunter.
 * Ein Logo ist ein BILD, keine Flaeche: es traegt seine eigene Farbe, weil es
 * ausserhalb der App bestehen muss, wo unsere Rollen nicht gelten. Wer die
 * Bildmarke in `--accent` einfaerbt, bekommt eine andere Farbe als dasselbe
 * Logo auf Social Media.
 *
 * NICHT NACHGEZEICHNET. Quelle ist `icon/06_Splashscreens.zip` →
 * `08_Quellen-Vektor/aregoland-icon-ohne-text.svg`; nach Wegfall der Kachel
 * (`rect rx=120`) sind 17 von 17 Formen deckungsgleich (gemessen 1702j). Weg
 * ist nur der Export-Muell — jede Form trug ein `style` mit
 * `font-family:"Anthropic Sans"` und Textausrichtung, an Kreisen und Ellipsen,
 * wo nichts davon wirkt (7.859 → 2.235 Bytes bei identischem Bild).
 *
 * Die Verlaeufe haengen an `useId()` und die `<defs>` liegen IM svg, nicht
 * daneben: eine feste `id` waere doppelt im DOM, sobald je zwei Instanzen
 * gleichzeitig stehen — dann zieht der zweite Verlauf still den ersten
 * (1702j). Und es sind ZWEI Verlaeufe mit je eigener Kennung, nicht einer:
 * teilten sich Kachel und Schein eine, griffe bei zwei Logos auf einem Schirm
 * fuer beide der des ersten.
 *
 * Kleinste sinnvolle Groesse waeren 32 px; hier sind es 76 aus dem Entwurf.
 * Fuer Screenreader traegt schon die Ueberschrift daneben den Namen, das Bild
 * ist also `aria-hidden` statt doppelt vorgelesen (R5).
 */
function AregolandLogo() {
  // Die Doppelpunkte muessen raus: `useId()` liefert `:r0:`, und ein
  // Doppelpunkt im Fragment einer `url(#…)`-Verweisung ist die Sorte
  // Fehler, die nichts rot macht — der Verlauf loest dann einfach nicht
  // auf und der Schein hinter dem Kern fehlt still. Ohne sie bleibt der
  // Zaehler (`r0`, `r1`) und damit die Eindeutigkeit.
  const eigen = `aregoland-logo-${useId().replace(/:/g, "")}`;
  const bg = `${eigen}-bg`;
  const glow = `${eigen}-glow`;
  return (
    <svg
      width={76}
      height={76}
      viewBox="0 0 680 680"
      className="mx-auto block"
      role="presentation"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <radialGradient id={bg} cx="50%" cy="40%" r="60%">
          <stop offset="0%" stopColor="#6366f1" />
          <stop offset="50%" stopColor="#4f46e5" />
          <stop offset="100%" stopColor="#1e1b4b" />
        </radialGradient>
        <radialGradient id={glow} cx="50%" cy="50%" r="50%">
          <stop offset="0%" stopColor="#a5b4fc" stopOpacity="0.4" />
          <stop offset="100%" stopColor="#4f46e5" stopOpacity="0" />
        </radialGradient>
      </defs>
      <rect width="680" height="680" rx="120" fill={`url(#${bg})`} />
      <circle cx="340" cy="340" r="200" fill={`url(#${glow})`} />
      <circle cx="340" cy="340" r="140" fill="none" stroke="#a5b4fc" strokeWidth="1.5" strokeOpacity="0.3" />
      <circle cx="340" cy="340" r="100" fill="none" stroke="#a5b4fc" strokeWidth="1" strokeOpacity="0.2" />
      <ellipse cx="340" cy="340" rx="140" ry="55" fill="none" stroke="#c7d2fe" strokeWidth="2" strokeOpacity="0.5" />
      <ellipse cx="340" cy="340" rx="140" ry="55" fill="none" stroke="#c7d2fe" strokeWidth="1.5" strokeOpacity="0.3" transform="rotate(60 340 340)" />
      <ellipse cx="340" cy="340" rx="140" ry="55" fill="none" stroke="#c7d2fe" strokeWidth="1.5" strokeOpacity="0.3" transform="rotate(120 340 340)" />
      <circle cx="340" cy="340" r="38" fill="#6366f1" stroke="#a5b4fc" strokeWidth="2.5" />
      <circle cx="340" cy="340" r="28" fill="#4f46e5" />
      <circle cx="340" cy="340" r="16" fill="#a5b4fc" fillOpacity="0.9" />
      <circle cx="480" cy="340" r="8" fill="#c7d2fe" fillOpacity="0.8" />
      <circle cx="200" cy="340" r="8" fill="#c7d2fe" fillOpacity="0.8" />
      <circle cx="390" cy="205" r="6" fill="#c7d2fe" fillOpacity="0.6" />
      <circle cx="290" cy="475" r="6" fill="#c7d2fe" fillOpacity="0.6" />
      <circle cx="420" cy="240" r="4" fill="#e0e7ff" fillOpacity="0.5" />
      <circle cx="260" cy="440" r="4" fill="#e0e7ff" fillOpacity="0.5" />
      <circle cx="450" cy="430" r="3" fill="#e0e7ff" fillOpacity="0.4" />
      <circle cx="230" cy="250" r="3" fill="#e0e7ff" fillOpacity="0.4" />
    </svg>
  );
}

export default function OnboardingScreen({ onComplete }: Props) {
  /**
   * Support #133 (2098ak): Liegt auf diesem Gerät schon ein KONTO?
   *
   * Die Wurzel dieses ganzen Deckblatts. Verschwindet der Merker
   * `aregoland_onboarding_done`, steht dieser Einstieg wieder da — auf einem
   * Gerät, das das Konto die ganze Zeit trägt. Wer den Einstieg sieht,
   * schließt daraus, sein Konto sei weg: Aras hat danach den EUDI-Hash
   * gesucht, die Windows-App geholt und stand einen Tipp vor dem Löschen
   * eines Geräts, auf dem alles noch lag. Gemessen (2098aj): Identität, Anker
   * und Konto-Geheimnis lagen unangetastet da, und `createOwnAccount()` hätte
   * jedes davon wiederverwendet — verloren war NICHTS.
   *
   * Der Anker ist der ehrliche Unterschied, und zwar der einzige, der hier
   * trägt: `loadIdentity()` taugt NICHT, weil `App.tsx` beim Start still eine
   * Identität anlegt, wenn keine da ist (`createIdentity("")`) — an dieser
   * Stelle ist also IMMER eine da, auch auf einem fabrikneuen Gerät. Der
   * Konto-Anker dagegen entsteht ausschließlich dort, wo ein Konto entsteht
   * oder ankommt: `registerEudiHash` (Weg 1, Einstellungen, Kind-Anker) und
   * `applyRecoverState` (Kopplung, Rückholung). Kein Boot-Pfad schreibt ihn.
   *
   * EINMAL beim Betreten gelesen und nicht wieder: die Tür-Auswahl ist eine
   * Entscheidung über den Zustand, in dem der Mensch ANKOMMT. Legt Weg 1 einen
   * Anker an, ist der Mensch längst eine Stufe weiter — eine Karte, die
   * darunter nachwächst, wäre nur verwirrend.
   */
  const [accountAlreadyHere] = useState(() => !!getEudiHash());
  const { t } = useTranslation();
  const [mode, setMode] = useState<Mode>("choice");

  // ── Datenschutz-Tor (535h) ───────────────────────────────────────────────────
  // Vor der Tür-Wahl: Datenschutzerklärung lesbar + aktive Zustimmung. Liegt sie
  // lokal schon vor, ist das Tor offen. Die Zustimmung verlässt das Gerät nie.
  const [consentGiven, setConsentGiven] = useState(() => hasPrivacyConsent());
  const [consentChecked, setConsentChecked] = useState(false);
  // Welcher Rechtstext gerade als Vollbild offen ist. Die Nutzungsbedingungen
  // (1718) haben KEINEN eigenen Haken: sie müssen dastehen, nicht abgenickt
  // werden (DSA Art. 14) — sie teilen sich nur die Überlagerung.
  const [openDoc, setOpenDoc] = useState<"privacy" | "terms" | null>(null);

  const acceptConsent = useCallback(() => {
    if (!consentChecked) return;
    recordPrivacyConsent();
    setConsentGiven(true);
  }, [consentChecked]);

  // Rechtstext-Overlay per Esc schließbar (Tastatur-Bedienung, EAA).
  useEffect(() => {
    if (!openDoc) return;
    const onKey = (e: KeyboardEvent) => { if (e.key === "Escape") setOpenDoc(null); };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [openDoc]);

  // ── Tür A: eigenes Konto ───────────────────────────────────────────────────
  const [verifying, setVerifying] = useState(false);

  /**
   * Tür A — eigenes Konto. 1056m: EIN Griff, sonst nichts.
   *
   * Hier stand einmal ein eigener Bildschirm: Name eintippen (Pflicht), Alter aus
   * vier Pillen wählen, bestätigen, warten. Aras hat den Weg durchgespielt und
   * gestrichen — „ein Nutzer darf reingehen aber eben mit FSK 0 Konto, so wie mit
   * funktionierendem EUDI wäre das". Der Name ist keine Schranke mehr (er wird in
   * „Mein Konto" nachgepflegt), die Stufe wählt ohnehin niemand mehr selbst (P1),
   * und der Warte-Zustand war eine Sackgasse ohne Gegenstelle.
   *
   * Was bleibt, läuft still: der Konto-Anker (Treffpunkt für Gerätekopplung,
   * Wiederherstellung und Sperrbildschirm) und das Konto-Geheimnis. Danach ist
   * der Mensch drin — auf FSK 0. Die Mauer vor den sozialen Funktionen
   * (`isAccountUnverified`) steht unverändert; sie gated Aktionen, nicht den
   * Eintritt.
   */
  const createAccount = useCallback(async () => {
    if (verifying) return;
    setVerifying(true);
    try {
      await createOwnAccount();
      // 1714: Der Merker wird HIER gesetzt, nicht erst nach der Stufen-Wahl.
      // Sonst käme nach einem Neuladen mitten in der Wahl die Tür-Auswahl zurück
      // und legte ein ZWEITES Konto an (1056m). Wer die Wahl abbricht, bleibt
      // damit auf FSK 0 und setzt sie in den Einstellungen — im Zweifel steht
      // der sichere Zustand, nicht der freiere (**P16**).
      markOnboardingDone();
      setMode("level");
    } finally {
      setVerifying(false);
    }
  }, [verifying]);

  // ── Weg 2: Vorhandenes Konto hinzufügen (503e) ───────────────────────────────
  // Dieses (neue) Gerät zeigt einen QR mit NUR seiner öffentlichen Identität und
  // wartet, bis ein bestehendes Gerät den verschlüsselten Account-Anker zustellt.
  const [deviceQr, setDeviceQr] = useState<string | null>(null);
  // 1301ab: „code" — mindestens ein Anker ist da, beigetreten wird erst mit dem
  // Kurzcode, den der Mensch vom anderen Gerät abtippt (pairing-code-gate.ts).
  const [deviceState, setDeviceState] = useState<"waiting" | "code" | "joining" | "error">("waiting");
  const [deviceError, setDeviceError] = useState<string | null>(null);
  const [deviceCode, setDeviceCode] = useState("");
  const [deviceCodeError, setDeviceCodeError] = useState<string | null>(null);
  // 1301ab: Feld und Alt-Hinweis stehen unabhängig — ein Anker mit Code kann von
  // einem Fremden sein, dann braucht der Mensch mit altem Koppler trotzdem den Hinweis.
  const [deviceLegacySeen, setDeviceLegacySeen] = useState(false);
  const [deviceCodedSeen, setDeviceCodedSeen] = useState(false);
  const deviceProcessed = useRef(false);
  // Die Anker SAMMELN statt den ersten zu nehmen: ein zuerst eingetroffener
  // fremder Anker verdrängt den echten sonst — genau das Rennen aus 1301y.
  const deviceInbox = useRef(new AnchorInbox());

  // QR erzeugen, sobald die Tür betreten wird.
  useEffect(() => {
    if (mode !== "device") { setDeviceQr(null); return; }
    const identity = loadIdentity();
    if (!identity) return;
    deviceProcessed.current = false;
    deviceInbox.current.clear();
    setDeviceState("waiting");
    setDeviceError(null);
    setDeviceCode("");
    setDeviceCodeError(null);
    setDeviceLegacySeen(false);
    setDeviceCodedSeen(false);
    // 876y: async, weil ein Gerät mit Hardware-Identität dabei seinen
    // Siegel-Schlüssel anlegt (einmalig) und ihn in den Code aufnimmt.
    let cancelled = false;
    void buildDeviceAddQrPayload(identity).then((code) => {
      if (!cancelled) { setDeviceQr(code); nativeDeviceLog("pairing: code shown, waiting for the anchor"); }
    }).catch(() => {
      if (!cancelled) setDeviceError(t("onboarding.deviceAddError"));
    });
    return () => { cancelled = true; };
  }, [mode, t]);

  // Auf den verschlüsselten Account-Anker lauschen (vom Inbox-Listener gefeuert).
  useEffect(() => {
    if (mode !== "device") return;
    const handler = (e: Event) => {
      if (deviceProcessed.current) return;
      const detail = (e as CustomEvent).detail as { sealed?: string; from?: string | null } | undefined;
      const sealed = detail?.sealed;
      const from = detail?.from;
      if (typeof sealed !== "string" || !sealed) return;
      // 1301ab: entschlüsseln und ablegen — beigetreten wird hier NICHT. Ein
      // Anker, der sich nicht öffnen lässt, war nicht für dieses Gerät und
      // bleibt draußen.
      void decodeReceivedAccountAnchorWithProof(sealed).then((decoded) => {
        if (deviceProcessed.current) return;
        deviceInbox.current.add({ ...decoded, from: typeof from === "string" && from ? from : null });
        setDeviceLegacySeen(deviceInbox.current.hasLegacy);
        setDeviceCodedSeen(deviceInbox.current.hasCoded);
        setDeviceState((cur) => (cur === "waiting" || cur === "error" ? "code" : cur));
        nativeDeviceLog(`pairing: anchor opened code=${decoded.pairCode ? 1 : 0}`);
      }).catch((err) => {
        /* fremder oder kaputter Anker — weiter warten */
        // 5689: content-free — the error's name/code only (e.g. device_pairing_bad_anchor, OperationError).
        const why = err instanceof Error ? (err.message.startsWith("device_pairing_") ? err.message : err.name) : "unknown";
        nativeDeviceLog(`pairing: anchor not opened ${why}`);
      });
    };
    window.addEventListener(DEVICE_ADD_ANCHOR_EVENT, handler);
    return () => window.removeEventListener(DEVICE_ADD_ANCHOR_EVENT, handler);
  }, [mode, t]);

  // 1301ab: Beitreten mit dem getippten Kurzcode. Nur der Anker, dessen Code
  // passt, wird genommen; ohne passenden Anker bleibt alles, wie es ist.
  const joinWithDeviceCode = useCallback(() => {
    // 5689r: content-free — which way the tap took (on the phone console).
    if (deviceProcessed.current) { nativeDeviceLog("pairing: join tapped, already running"); return; }
    const wahl = deviceInbox.current.pick(deviceCode);
    nativeDeviceLog(`pairing: join tapped pick=${wahl.kind} typed=${deviceCode.length}`);
    if (wahl.kind === "empty") return;
    if (wahl.kind === "only-legacy") { setDeviceLegacySeen(true); return; }
    if (wahl.kind === "no-match") { setDeviceCodeError(t("onboarding.deviceCodeWrong")); return; }
    const anchor: ReceivedAnchor = wahl.anchor;
    const from = anchor.from;
    deviceProcessed.current = true;
    setDeviceCodeError(null);
      void (async () => {
        setDeviceState("joining");
        setDeviceError(null);
        try {
          // 601: Die ID, auf die das scannende Gerät wartet, ist die ID aus dem
          // gezeigten QR — also unsere AKTUELLE (Onboarding-)Identität. Sie VOR
          // dem Koppeln festhalten: addThisDeviceToEudi vergibt diesem Gerät gleich
          // eine neue Identität (neue Geräte-ID), und die Bestätigung muss trotzdem
          // die alte ID tragen, sonst erkennt das scannende Gerät sie nicht.
          const ackDeviceId = loadIdentity()?.deviceId;
          const { eudiHash, accountSecret, guardianIds, ackNonce, proofFp, linkProof } = anchor;
          const recovered = await recoverByEudiHash(eudiHash);
          if (!recovered.found) throw new Error("device_pairing_account_not_found");
          // 876: Ersatzgerät eines Kindes — der Verwalter hat die Verwalter-IDs im
          // E2E-Umschlag mitgeschickt, und zwar nur die, die SEIN Gerät selbst bezeugt
          // (`guardian-witness.ts`, 1752 — nicht die rohe Server-Liste; der Kurzcode
          // belegt, dass der Umschlag von ihm kommt). Sie hier als OUT-OF-BAND
          // bezeugt eintragen (834), BEVOR das
          // erste `auth_ok` kommt: das Gerät übernimmt eine server-gemeldete
          // Verwalter-ID nur aus dem bezeugten Anker-Satz, und mangels Geschwister-
          // Gerät kann es ihn nicht per Geräte-Abgleich lernen. Ohne das bliebe das
          // wiederhergestellte Handy server-seitig ein Kind, lokal aber ohne Verwalter
          // — der Kinderschutz griffe nicht. Bezeugt heißt nicht „gilt": wirksam wird
          // eine ID erst, wenn der Server sie AUCH als Verwalter meldet (Schnittmenge).
          for (const gid of guardianIds) addGuardianAnchor(gid);
          // 662: Das Konto-Geheimnis (Seed für Sync-/Cloud-Schlüssel) kommt NUR
          // über diesen E2E-Kopplungs-Umschlag — VOR dem Reload persistieren,
          // sonst würde die Boot-Kette ein eigenes (falsches) erzeugen und dieses
          // Gerät könnte den Geräte-Abgleich nicht entschlüsseln.
          // 2942c: und VOR dem Verknüpfen, wie im Rückhol-Weg unten (`runRecover`):
          // bricht es zwischen Verknüpfen und Geheimnis ab (Tab zu, Absturz), wäre
          // das Gerät server-seitig drin, mit einem frisch gewürfelten, falschen
          // Geheimnis. Andersherum liegt nur ein Geheimnis da, zu dem noch keine
          // Verknüpfung gehört, und der nächste Versuch nimmt dasselbe.
          if (accountSecret) setAccountSecret(accountSecret);
          // 2941cq: the account's proof fingerprint, from the same envelope — this
          // device then refuses a suspension that carries another one.
          await takeIncomingAccountProof(proofFp);
          await addThisDeviceToEudi(eudiHash, recovered.existing, defaultDeviceName(), { linkProof: linkProof ?? null });
          // 607g (Befund 2): Dieses Gerät ist frisch verknüpft und hat noch keine
          // Daten. Marker setzen (überlebt den Reload), damit der Geräte-Sync nach
          // dem Boot so lange einen Erst-Schnappschuss anfordert, bis er ankommt —
          // nicht nur EIN Versuch direkt nach dem Reload.
          markDeviceNeedsInitialSnapshot();
          nativeDeviceLog(`pairing: linked, confirming to the other device ack=${typeof from === "string" && from ? 1 : 0}`);
          // 602: Dieses Gerät trägt jetzt eine NEUE Identität UND den Konto-Anker
          // (eudi_hash). Die beim App-Start einmalig hochgefahrene Boot-Kette lief
          // aber noch mit dem leeren Einzelkonto (ohne eudi_hash) — der P2P-Geräte-
          // Sync wurde dabei gar nicht gestartet (device-sync.ts bricht ohne
          // eudi_hash sofort ab) und wird danach nie nachgeholt. Ohne Neustart
          // bliebe das Gerät darum inhaltlich ein frisches Konto: keine Kontakte,
          // kein Profil, leere Geräte-Liste — genau Aras' Befund. Wie ALLE anderen
          // Identitäts-Wechsel in App.tsx per Reload neu booten, damit der jetzt
          // vorhandene eudi_hash aufgegriffen und der Konto-Abgleich angeworfen wird.
          // 1056m: Der Merker MUSS vor dem Reload stehen. Ein frisch gekoppeltes
          // Gerät kann auf FSK 0 landen (das ist jetzt ein gültiger Zustand) —
          // ohne Merker stünde nach dem Neustart wieder die Tür-Auswahl da.
          markOnboardingDone();
          const reloadOnce = (() => {
            let done = false;
            return () => { if (!done) { done = true; window.location.reload(); } };
          })();
          // 582i: dem scannenden Gerät bestätigen, dass der Anker ankam und die
          // Kopplung hier vollzogen ist — erst dann zeigt es echten Erfolg. 601:
          // mit der ursprünglichen QR-ID, nicht der frisch vergebenen.
          //
          // 1348a: Hier steht wieder EXAKT die 602-Fassung. Zwischen Kopplung und
          // Neustart lag seit 717 der Siegel-Schritt; er hat das Zeitfenster für den
          // Ack nebenbei mitgeliefert. Mit ihm fällt es weg — und ein sofortiger
          // Reload würgt den eben geöffneten Relay ab, worauf das scannende Gerät
          // fälschlich „Noch nicht bestätigt" zeigt, obwohl hier alles geklappt hat.
          // Genau dagegen war 602 gebaut, darum nichts Neues erfunden:
          //   • Der Rückruf hängt an `ws.onopen` (`relayToInbox` → `onFirstSend`),
          //     nicht an einer geratenen Frist.
          //   • Die 1,5 s Nachlauf decken die erste Wiederholung der Sende-Treppe
          //     ab (`relayToInbox` sendet bei 0/1500/4000/9000 ms).
          //   • Der 8-s-Fallback greift, wenn die WS nie öffnet (Gegenseite offline).
          // `reloadOnce` ist idempotent, doppeltes Feuern schadet nicht.
          if (typeof from === "string" && from) {
            sendAccountAnchorAck(from, ackDeviceId, () => setTimeout(reloadOnce, 1500), ackNonce);
            setTimeout(reloadOnce, 8000);
          } else {
            // Ohne `from` öffnet `sendAccountAnchorAck` gar keine WS — es gibt
            // nichts abzuwürgen. Die 1,5 s bleiben trotzdem stehen wie in 602:
            // sie geben den Schreibvorgängen der Kopplung Zeit, fertig zu werden.
            setTimeout(reloadOnce, 1500);
          }
        } catch (err) {
          console.error("Gerät-Pairing fehlgeschlagen:", err);
          nativeDeviceLog(`pairing: join failed ${err instanceof Error ? (/^[a-z_]+$/.test(err.message) ? err.message : err.name) : "unknown"}`);
          deviceProcessed.current = false;
          setDeviceState("error");
          // 1951b: Der Server hält das Gerät für den Verwalter an — der Grund steht darüber.
          setDeviceError((err as Error)?.message === "device_held_for_guardian"
            ? t("deviceHold.joinHeld")
            : t("onboarding.deviceAddError"));
        }
      })();
  }, [deviceCode, t]);

  // ── Notausgang in Weg 2: Konto zurückholen (867) ────────────────────────────
  // Der Weg für „einziges Gerät weg". Zwei Angaben genügen: der Nachweis
  // (öffnet den Tresor) und die Adresse des eigenen Nests (dort liegt er). Die
  // Adresse kann NICHT vom Server kommen — er speichert nichts und soll auch
  // nicht wissen, wo die Nester stehen; es ist dieselbe, die der Mensch beim
  // Einrichten seines Nests eingetippt hat.
  const [recoverUrl, setRecoverUrl] = useState("");
  const [recoverProof, setRecoverProof] = useState("");
  const [recoverState, setRecoverState] = useState<"form" | "busy">("form");
  const [recoverError, setRecoverError] = useState<string | null>(null);
  /**
   * 2941at (Aras 2941as, A): the vault opened, but its account was deleted —
   * the server still holds the anchor's trace (`previously_existed`). The step
   * then says so and offers ONE way on: a new account under the same anchor.
   * Kept here are the anchor and the proof that opened the vault, so the new
   * account needs no second check; nothing of the old vault is used.
   */
  const [reviveFrom, setReviveFrom] = useState<{ eudiHash: string; proof: EudiProof } | null>(null);
  const [reviveBusy, setReviveBusy] = useState(false);
  /** Support #133: welche der beiden Angaben noch fehlt — siehe `recoverMissingKey`. */
  const recoverMissing = recoverMissingKey(recoverProof, recoverUrl);

  const runRecover = useCallback(async () => {
    if (recoverState === "busy") return;
    const url = recoverUrl.trim();
    // Support #133 (**P14**): Fehlt eine der beiden Angaben, sagt die Absage
    // WELCHE — vorher war der Knopf nur grau und schwieg. Getrennt von der
    // Form-Prüfung darunter, denn „nichts eingetippt" und „falsch eingetippt"
    // sind zwei verschiedene Auskünfte: der eine Satz erklärte den anderen nicht.
    const missing = recoverMissingKey(recoverProof, url);
    if (missing) {
      setRecoverError(t(missing));
      return;
    }
    const proofValue = normalizeEudiProofValue(recoverProof, "self");
    // Erst die Form prüfen, dann rechnen: ein Vertipper („---") würde sonst
    // 200.000 PBKDF2-Runden kosten und am Ende gar nichts sagen — der Knopf sähe
    // aus, als täte er nichts.
    if (!isSelfEudiProofValue(proofValue)) {
      setRecoverError(t("onboarding.recoverErrProofForm"));
      return;
    }
    setRecoverState("busy");
    setRecoverError(null);
    try {
      // Testphase: der Nachweis ist Selbstauskunft. Ab ~2027 kommt an genau
      // dieser Stelle die Wallet — Protokoll und Tresor bleiben gleich.
      const proof: EudiProof = { source: "self", value: proofValue };
      const res = await recoverAccountFromNest(url, proof);
      if (res.status !== "ok" || !res.vault || !res.recoveryId) {
        setRecoverError(t(
          res.status === "unreachable" ? "onboarding.recoverErrUnreachable"
            : res.status === "no_vault" ? "onboarding.recoverErrNoVault"
              : "onboarding.recoverErrDenied",
        ));
        setRecoverState("form");
        return;
      }
      const vault = res.vault;
      // Der Tresor sagt, WELCHES Konto — der Server sagt, ob es (noch) da ist.
      const recovered = await recoverByEudiHash(vault.eudi_hash);
      if (!recovered.found) {
        if (recovered.previouslyExisted) {
          setReviveFrom({ eudiHash: vault.eudi_hash, proof });
          setRecoverState("form");
          return;
        }
        setRecoverError(t("onboarding.recoverErrAccountGone"));
        setRecoverState("form");
        return;
      }
      // 662: Das Konto-Geheimnis VOR dem Verknüpfen festschreiben — nicht danach.
      // Bricht es zwischen Verknüpfen und Geheimnis ab (Absturz, Tab zu, voller
      // Speicher), wäre das Gerät server-seitig drin, `fsk.verified` gesetzt und
      // damit das Onboarding samt dieser Tür für immer weg — während die
      // Boot-Kette ein frisches, FALSCHES Geheimnis würfelt. Es gäbe keinen Weg
      // zurück außer lokal alles zu löschen. Andersherum ist der Abbruch
      // harmlos: dann liegt nur ein Geheimnis da, zu dem (noch) keine Identität
      // gehört, und die Tür steht beim nächsten Start wieder offen.
      setAccountSecret(vault.account_secret);
      // Den Nachweis lokal behalten: dieses Gerät kann die Rettung später selbst
      // wieder auffrischen (nach einer Geheimnis-Rotation nötig, 685).
      setLocalEudiProof(proof);
      // 876: Verwalter-IDs eines Kind-Kontos als OUT-OF-BAND bezeugt eintragen.
      // Ohne sie bliebe ein wiederhergestelltes Kind-Handy server-seitig ein Kind,
      // lokal aber ohne Verwalter — der Kinderschutz griffe nicht, und ohne
      // Geschwister-Gerät kann es die IDs auch nicht per Geräte-Abgleich lernen.
      //
      // 1628 — VOR dem Verknüpfen, nicht danach. Bis dahin stand die Schleife
      // hinter `addThisDeviceToEudi`, mit dem Grund „scheitert das, sollen auch
      // keine Anker liegen bleiben". Der trägt nicht mehr: `applyRecoverState`
      // legt die Verwalter-Liste INNERHALB dieses Aufrufs an und nimmt seitdem
      // nur bezeugte IDs — ein danach gesetzter Anker käme also zu spät und das
      // Kind stünde bis zum nächsten `auth_ok` ohne Verwalter da. Der alte Grund
      // beschreibt zudem keinen Schaden: ein Anker erlaubt für sich genommen
      // nichts (er ist eine Schnittmenge mit dem, was der Server meldet), und
      // der Kopplungs-Weg daneben verankert seit 876 ebenfalls vorher.
      for (const gid of vault.guardian_ids) addGuardianAnchor(gid);
      // 5713: the vault's account recovery key vouches for this device.
      await addThisDeviceToEudi(vault.eudi_hash, recovered.existing, defaultDeviceName(), { recoveryKey: vault.account_recovery_jwk ?? null });
      // 3301 (F4): the person's own profiles come back with the account — each
      // signed into its cluster with its recovery key from the vault. One that
      // the server refuses stays out; the account is back either way.
      if (vault.identities?.length) {
        try { await restoreIdentitiesFromVault(vault.identities, vault.eudi_hash); } catch { /* the account stands */ }
      }
      // Adresse des Nests übernehmen — von dort zieht das Gerät gleich seine
      // Daten (Abgleich-Speicher + Byte-Rückholweg).
      const transport = getNestByteTransport();
      const known = transport.getEndpoints();
      // Dieselbe Schreibweise wie beim Eintragen in den Einstellungen — sonst
      // stünde dieselbe Adresse später zweimal in der Liste.
      const normalizedUrl = normalizeNestEndpointUrl(url) ?? url.replace(/\/+$/, "");
      if (!known.some((e) => e.url === normalizedUrl)) {
        transport.setEndpoints([...known, { url: normalizedUrl }]);
      }
      // Dort LIEGT die Rettung ja — sonst stünde auf dem frisch geretteten Gerät
      // „Kein Weg zurück hinterlegt", obwohl genau der es gerade gerettet hat.
      await recordRecoveredDeposit(vault, proof, normalizedUrl, res.recoveryId);
      // 607g: frisch verknüpft, noch keine Daten → so lange einen
      // Erst-Schnappschuss anfordern, bis er ankommt.
      markDeviceNeedsInitialSnapshot();
      markOnboardingDone(); // 1056m: vor dem Reload, sonst kommt die Weg-Auswahl zurück.
      // 1348a: Direkt neu starten. Hier stand seit 717 der Siegel-Schritt („Mit
      // EUDI bestätigen"); der ist raus, und anders als bei der Geräte-Kopplung
      // hängt an dieser Stelle keine Empfangs-Bestätigung, auf die zu warten
      // wäre. Der Neustart bootet den Konto-Abgleich (siehe Weg 2).
      window.location.reload();
    } catch (err) {
      console.error("Konto-Rückholung fehlgeschlagen:", err);
      setRecoverError((err as Error)?.message === "device_held_for_guardian"
        ? t("deviceHold.joinHeld")
        : t("onboarding.recoverErrGeneric"));
      setRecoverState("form");
    }
  }, [recoverState, recoverUrl, recoverProof, t]);

  /**
   * 2941at — „Mit neuer ID neu beginnen": Weg 1 under the anchor the vault
   * named. `registerEudiHash` writes it locally and on the server (where the
   * register removes the trace, card 2.6.9); `createOwnAccount` then reuses
   * it and rolls a NEW account secret — the vault's secret belongs to the
   * deleted account and is not taken over. This device's identity is new, so
   * the account gets a new AL-ID; nothing is restored. The proof stays on the
   * device, so a new rescue can be deposited without typing it again.
   */
  const startOverWithNewId = useCallback(async () => {
    if (!reviveFrom || reviveBusy) return;
    setReviveBusy(true);
    try {
      await registerEudiHash(reviveFrom.eudiHash);
      await createOwnAccount();
      setLocalEudiProof(reviveFrom.proof);
      markOnboardingDone();
      setReviveFrom(null);
      setMode("level");
    } catch (err) {
      console.error("Neustart unter dem Anker fehlgeschlagen:", err);
      setRecoverError(t("onboarding.recoverErrGeneric"));
    } finally {
      setReviveBusy(false);
    }
  }, [reviveFrom, reviveBusy, t]);

  const goBackToChoice = () => { setMode("choice"); setDeviceError(null); setRecoverError(null); };
  /** Aus dem Notausgang zurück in Weg 2 — nicht bis auf das Wahl-Bild (1348a). */
  const goBackToDevice = () => { setMode("device"); setRecoverError(null); setReviveFrom(null); };

  return (
    // 1043a: `inset-visible` statt `fixed inset-0` — auf dieser Fläche werden
    // Name, Wiederherstellungs-Schlüssel und Geräte-Code eingetippt. Sie liegt
    // außerhalb der App-Schale, bezieht sich also auf die Layout-Fläche, die
    // eine Bildschirm-Tastatur nicht verkleinert. Die Rollfläche wird dadurch
    // kürzer, statt hinter der Tastatur zu verschwinden.
    <div className="inset-visible z-50 bg-background text-fg overflow-y-auto safe-edges">
      <div className="min-h-full flex flex-col items-center px-5 py-8">
        <div className="w-full max-w-md mx-auto space-y-6">

          {/* ── Begrüßung: Logo, Überschrift und die Ansage ──
              EINE Bedingung fuer den ganzen Block, nicht drei Regeln zum
              Auseinanderhalten (0.1.66, Designer 1702r). Der Eingang hat vier
              Zustaende, und nur `choice` BEGRUESST; die anderen drei sind
              Arbeitsseiten und tragen jede ihre eigene Ueberschrift —
              `doorDeviceTitle`, `doorRecoverTitle`, `fskChoiceTitle`. Der
              Block stand bis hierher unbedingt, also sagte JEDER der vier
              Schirme „Willkommen bei Aregoland", der Stufen-Schirm eben
              zusaetzlich zu seiner Frage: zwei Ueberschriften uebereinander.
              Das war seit langem so und fiel erst mit dem 76-px-Logo auf.

              Der halbe Schritt waere, nur das Logo zu bedingen — dann bliebe
              „Willkommen bei Aregoland" ueber „Was willst du ausprobieren?"
              stehen, also genau der Fehler. Nebenbei kommen rund 160 px
              zurueck, und zwar auf dem Stufen-Schirm, um dessen Laenge auf
              kleinen Handys sich Aras gesorgt hat (1702n).

              `mode === "choice"` positiv gefragt und nicht `!== "device"`:
              `Mode` hat VIER Werte, und der vierte ist die Stufen-Wahl nach
              dem Anlegen (`level`, 1714). Positiv sind beide Schritte des
              Eingangs abgedeckt — der Datenschutz-Schirm ist ein Zweig
              INNERHALB von `choice` —, ein Ausschluss haette `level` still
              mitgenommen. */}
          {mode === "choice" && (
          <div className="text-center space-y-3 pt-4">
            <AregolandLogo />
            <h1 className="text-2xl font-bold text-fg">{t("onboarding.welcomeTitle")}</h1>

            {/* 1702e/1702k: Die Ansage der Entwicklungsphase — Aras' Satz, und
                der Grund, warum jemand ueberhaupt hereinschaut. Er steht als
                ZEILE, nicht als Kasten, und das ist keine Geschmacksfrage:
                unter dieser Ueberschrift steht auf Schritt 1 schon eine
                `NoticeBox` (die Daten-Ansage aus 1714x). Zwei info-Kaesten
                untereinander, die beide mit „Aregoland wird gebaut" anfangen,
                sind die Warntafel, die 0.1.59 ausschliesst — sie tragen
                zusammen weniger als jeder einzelne fuer sich. Zusammenlegen
                geht auch nicht: drei Themen in einer Box sind nach 0.1.12 ein
                Erklaer-Text.

                Die Pruefrage aus 0.1.59 entscheidet, WELCHER von beiden der
                Kasten bleibt: an welcher Handlung aendert die Ansage etwas?
                Die Daten-Ansage hat eine — den Moment, in dem jemand seine
                Daten hergibt. Dieser Satz hat keine einzelne; er aendert, mit
                welcher ERWARTUNG jemand hereinkommt, und ist damit die Stimme
                der Seite statt ein Zustand daneben (Designer, 1702k). Aras hat
                den Kasten gegen einen LEEREN Schirm gewaehlt, einen Tag bevor
                die Daten-Ansage gebaut wurde — er ist unterrichtet und kann es
                zurueckdrehen (1702l).

                Die Reichweite steht am Block darueber: derselbe Satz auf
                vier Schirmen waere Tapete (0.1.59), und die Ansage teilt sie
                sich mit Logo und Ueberschrift. */}
            <p className="text-sm text-fg-muted leading-relaxed">
              {t("onboarding.devPhaseWelcomeHint")}
            </p>
          </div>
          )}

          {/* ── Datenschutz-Tor: erst lesen + zustimmen, dann die Türen ── */}
          {!consentGiven && (
            <div className="space-y-4">
              {/* 1714x: Der Daten-Hinweis der Entwicklungsphase. Er steht HIER und
                  nicht gesammelt mit den anderen Phasen-Ansagen, weil eine Ansage
                  dorthin gehört, wo sie eine Folge hat (0.1.59) — das ist der
                  Moment, in dem jemand seine Daten hergibt.

                  Er verspricht bewusst NICHTS: der gefährliche Satz wäre die
                  Gegenrichtung ("deine Daten sind sicher"), die wir nicht halten
                  könnten. Und in jedem Satz sind WIR der Handelnde, nicht der
                  Nutzer — verlorene Daten sind unser Versagen, kein Risiko, das
                  er hinnimmt (**S15**). Darum kein "du musst damit rechnen".

                  KEIN Klickpfad in diesem Satz, obwohl der Ausweg einer ist: wer
                  gerade sein Konto anlegt, hat noch nichts zu exportieren. Der
                  Weg steht auf der Wolke-Seite neben der Tür, die er öffnet
                  (`settings.devPhaseCloudHint`).

                  Der letzte Halbsatz ist eine ZUSAGE, und sie stand bis 1726 auf
                  etwas Ungemessenem: der Export ließ Tagebuch, Aufgaben, Momente,
                  Taschengeld und den Wolke-Index still weg (gemessen 1714m).
                  Darum durfte dieser Satz vorher nicht raus — wer beides befolgt
                  hätte, hielte ein Archiv ohne sein Tagebuch in der Hand und
                  erführe es erst, wenn das Original weg ist (**P16**). Wer den
                  Export wieder verengt, nimmt diesen Satz mit. */}
              <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
                <p>
                  <span className="font-semibold">{t("onboarding.devPhaseTitle")}</span>{" "}
                  {t("onboarding.devPhaseDataHint")}
                </p>
              </NoticeBox>

              {/* 1056m: Hier standen eine eigene Überschrift samt Unterzeile und
                  ein Hinweis-Kasten fürs Kind-Gerät — beides Text vor dem Haken.
                  Aras: „ich hasse so viel Text das ich durchlesen oder
                  durchklicken muss und das am Anfang an." Geblieben ist, was die
                  DSGVO verlangt: der Link zum vollen Wortlaut, der Satz am Haken,
                  der Weiter-Knopf. */}
              <button
                type="button"
                onClick={() => setOpenDoc("privacy")}
                className="w-full text-start flex items-center gap-3 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ScrollText size={20} className="shrink-0 text-accent" aria-hidden="true" />
                <span className="flex-1 font-medium text-fg">{t("onboarding.consentReadLink")}</span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              {/* 1718n: Die Nutzungsbedingungen, in derselben Form wie der
                  Verweis darüber. DSA Art. 14 Abs. 3 will sie für Kinder
                  verständlich — das nützt nur, wenn sie ein Kind auch sieht,
                  und der erste Start ist der Augenblick, in dem jeder hinsieht.
                  Nur ein Verweis: kein zweiter Haken, und der Weiter-Knopf
                  hängt nicht daran (**P13**). */}
              <button
                type="button"
                onClick={() => setOpenDoc("terms")}
                className="w-full text-start flex items-center gap-3 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <ScrollText size={20} className="shrink-0 text-accent" aria-hidden="true" />
                <span className="flex-1 font-medium text-fg">{t("onboarding.termsReadLink")}</span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <button
                type="button"
                role="checkbox"
                aria-checked={consentChecked}
                onClick={() => setConsentChecked((v) => !v)}
                className="w-full text-start flex items-start gap-3 p-4 rounded-2xl bg-surface border border-line min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span
                  className={`shrink-0 mt-0.5 w-6 h-6 rounded-md border-2 flex items-center justify-center transition-colors ${
                    consentChecked ? "bg-accent border-accent text-accent-fg" : "border-line bg-surface-2"
                  }`}
                >
                  {consentChecked && <Check size={16} aria-hidden="true" />}
                </span>
                <span className="flex-1 text-sm text-fg leading-relaxed">{t("onboarding.consentCheckbox")}</span>
              </button>

              <Button block onClick={acceptConsent} disabled={!consentChecked}>
                {t("onboarding.consentContinue")}
              </Button>
            </div>
          )}

          {/* ── Wahl der ZWEI Wege (1348a) ──
              Vorher standen hier vier Karten. Aras blieb genau hier stehen, als
              er dem Handy seines Kindes ein zweites Gerät geben wollte: „Also
              Mann hat da 4 Optionen die einige verwirren sind." Zwei Karten
              tragen die Sache vollständig — anlegen oder dazunehmen —, und was
              wegfiel, ist nicht verschwunden, sondern steht dort, wo es hingehört
              (siehe Kopf-Kommentar). */}
          {consentGiven && mode === "choice" && (
            <div className="space-y-3" data-testid="onboarding-ways">
              {/* 1951b: Wartet dieses Gerät auf einen Verwalter, steht das auch nach einem Neustart hier. */}
              <DeviceHoldWaitingNotice t={t} />

              {/* ── Support #133 (2098ak): Das Konto ist schon hier ──
                  Steht OBEN, weil es für dieses Gerät der richtige Weg ist und
                  die beiden darunter es nicht sind: „Neues Konto anlegen" liest
                  sich wie ein Neuanfang (es ist zwar keiner — `createOwnAccount`
                  verwendet Anker und Geheimnis wieder —, aber das sieht man dem
                  Titel nicht an), und „Vorhandenes Konto hinzufügen" schickt
                  jemanden ein Bestandsgerät suchen, das er nicht braucht.

                  KEIN stilles Überspringen (**P14**). Der Einstieg könnte sich
                  hier selbst wegräumen — der Merker ließe sich setzen und
                  niemand sähe je etwas. Genau das nicht: wenn der Merker weg
                  ist, ist etwas passiert, und wer das nie erfährt, fragt sich
                  später, ob das Konto wirklich seines ist. Also ein Weg, den der
                  Mensch tippt, mit einem Satz, der sagt, woran er ist.

                  Und KEIN Umgehungsweg: die Karte hängt am Konto-Anker, nicht an
                  der Identität (siehe `accountAlreadyHere`). Ein Gerät ohne
                  Konto sieht sie nie. Sie legt auch nichts an und hebt nichts —
                  sie setzt den Merker und lässt den Menschen herein, mit genau
                  der Stufe, die auf dem Gerät steht. Nach oben kann sie damit
                  nichts öffnen: eine Stufe setzt in dieser App nur der Server
                  (**S17**), und der ist hier gar nicht gefragt. */}
              {accountAlreadyHere && (
                <button
                  type="button"
                  onClick={onComplete}
                  className="w-full text-start flex items-center gap-4 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                >
                  <span className="shrink-0 w-12 h-12 rounded-xl bg-icon-green-solid text-white flex items-center justify-center">
                    <Check size={24} aria-hidden="true" />
                  </span>
                  {/* Die beiden anderen Karten tragen nur ihren Titel (1056x,
                      Aras: „tonnen weiß Text ... brauchen wir nicht"). Diese
                      eine trägt eine Zeile, weil die Zeile IHR Inhalt ist: die
                      Auskunft, dass nichts verloren ist, ist der ganze Zweck
                      des Wegs. Ohne sie wäre es ein Knopf ohne Aussage. */}
                  <span className="flex-1">
                    <span className="block font-semibold text-fg">{t("onboarding.doorExistingTitle")}</span>
                    <span className="block text-sm text-fg-muted leading-relaxed mt-0.5">
                      {t("onboarding.doorExistingHint")}
                    </span>
                  </span>
                  <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
                </button>
              )}

              <button
                type="button"
                onClick={createAccount}
                disabled={verifying}
                className="w-full text-start flex items-center gap-4 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] disabled:opacity-60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                {/* 1702h: `Plus` statt des Stern-Symbols. Das Sternchen war
                    der Platzhalter fuer die Marke; seit dem echten Logo im
                    Kopf stuende es als zweites direkt darunter — Wiederholung
                    statt Zeichen. Das Plus sagt ausserdem, was der Weg tut. */}
                <span className="shrink-0 w-12 h-12 rounded-xl bg-accent text-accent-fg flex items-center justify-center">
                  <Plus size={24} aria-hidden="true" />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold text-fg">{t("onboarding.doorEudiTitle")}</span>
                </span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>

              <button
                type="button"
                onClick={() => setMode("device")}
                className="w-full text-start flex items-center gap-4 p-4 rounded-2xl bg-surface border border-line hover:brightness-105 transition min-h-[44px] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
              >
                <span className="shrink-0 w-12 h-12 rounded-xl bg-icon-teal-solid text-white flex items-center justify-center">
                  <Smartphone size={24} aria-hidden="true" />
                </span>
                <span className="flex-1">
                  <span className="block font-semibold text-fg">{t("onboarding.doorDeviceTitle")}</span>
                </span>
                <ChevronRight size={20} className="shrink-0 text-fg-muted rtl-mirror" aria-hidden="true" />
              </button>
            </div>
          )}

          {/* ── Schritt 3: die eigene Stufe wählen (1714) ──
              Nur nach „Neues Konto anlegen". Der zweite Weg zeigt sie nicht: dort
              hat das Konto seine Stufe schon, und ein Zweitgerät erbt den
              Verwalter mit (`propagateGuardianToNewDevice`).

              Kein Zurück-Knopf und kein Überspringen: das Konto steht bereits, es
              gibt nichts mehr rückgängig zu machen — und wer nicht wählt, bleibt
              auf FSK 0, dem Zustand, in dem er ohnehin schon ist. Ein „später"
              wäre ein Knopf, der nichts tut.

              Einen Verwalter-Zweig braucht es hier nicht: ein frisch angelegtes
              Konto hat nie einen. Der kommt ausschließlich über `POST /child-link`,
              beidseitig unterschrieben und mit Einmal-Code — eine Handlung
              zwischen zwei Menschen, die im Moment des Anlegens nicht passiert
              (gemessen vom Tester, 1714h). */}
          {mode === "level" && (
            <FskLevelChoice t={t} onDone={onComplete} allowContinueOnError />
          )}

          {/* ── Weg 2: Vorhandenes Konto hinzufügen ── */}
          {mode === "device" && (
            <div className="space-y-4">
              <Button variant="ghost" size="sm" onClick={goBackToChoice} aria-label={t("common.back")} data-device-back>
                <ArrowLeft size={18} className="rtl-mirror" aria-hidden="true" />
                {t("onboarding.backToChoice")}
              </Button>

              <div className="flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-icon-teal-solid text-white flex items-center justify-center">
                  <Smartphone size={22} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold text-fg">{t("onboarding.doorDeviceTitle")}</h2>
                  <p className="text-sm text-fg-muted">{t("onboarding.deviceShowHint")}</p>
                </div>
              </div>

              {/* Ansage-Bereich steht vorher schon da (0.1.64): der Fehler kommt nach dem
                  Aufbau bzw. Beitritt — sonst bliebe er beim Erscheinen stumm. */}
              <LiveRegion tone="assertive">
                {deviceError && (
                  <NoticeBox tone="danger">
                    <p>{deviceError}</p>
                  </NoticeBox>
                )}
              </LiveRegion>

              {/* 1315 (P14): Der Anker des anderen Geräts kommt über den Raum
                  `inbox:<dieses Gerät>`, und dort stellt der Server nur an eine
                  nachgewiesene Verbindung zu. Scheitert das Signieren (Antippen
                  abgebrochen), käme er nie an. Der app-weite Hinweis dafür sitzt
                  in der App-Schale — und die liegt UNTER dieser Fläche, er wäre
                  hier also verdeckt. Darum steht er hier noch einmal, genau wo
                  gewartet wird. Er rendert nichts, solange der Nachweis steht. */}
              <ProofMissingBanner />
              <DeviceHoldWaitingNotice t={t} />

              {/* Ansage-Bereich steht vorher schon da (0.1.64): „tritt bei" kommt nach dem
                  Code bzw. Scan — sonst bliebe es beim Erscheinen stumm. */}
              <LiveRegion tone="polite">
                {deviceState === "joining" && (
                  <div className="flex flex-col items-center gap-3 py-8 text-fg-muted">
                    <Loader2 size={28} className="animate-spin text-accent" aria-hidden="true" />
                    <p className="text-sm">{t("onboarding.deviceJoining")}</p>
                  </div>
                )}
              </LiveRegion>
              {deviceState !== "joining" && (
                <div className="space-y-4">
                  {/* 1301ab: Sobald ein Anker da ist, verlangt das Gerät den
                      Kurzcode vom anderen Gerät. Der QR bleibt DARUNTER stehen:
                      kam zuerst ein fremder Anker, scannt der Mensch trotzdem mit
                      seinem eigenen Gerät und tippt DESSEN Code — der echte Anker
                      wird dann gewählt, der fremde bleibt liegen. */}
                  {/* Ansage-Bereich steht vorher schon da (0.1.64): der Hinweis kommt mit dem
                      Anker des anderen Geräts — sonst bliebe er beim Erscheinen stumm. */}
                  <LiveRegion tone="polite">
                    {deviceState === "code" && deviceLegacySeen && (
                      <NoticeBox tone="warning">
                        <p>{t("onboarding.deviceCodeOldDevice")}</p>
                      </NoticeBox>
                    )}
                  </LiveRegion>
                  {deviceState === "code" && deviceCodedSeen && (
                    <div className="space-y-3">
                      <TextField
                        form="code"
                        length={PAIR_CODE_LENGTH}
                        charset={PAIR_CODE_CHARSET_RE}
                        value={deviceCode}
                        onChange={(v) => { setDeviceCode(v); setDeviceCodeError(null); }}
                        label={t("onboarding.deviceCodeLabel")}
                        hint={t("onboarding.deviceCodeHint")}
                        error={deviceCodeError ?? undefined}
                      />
                      <Button block onClick={joinWithDeviceCode} disabled={deviceCode.length !== PAIR_CODE_LENGTH}>
                        {t("onboarding.deviceCodeButton")}
                      </Button>
                    </div>
                  )}
                  <div className="flex justify-center">
                    {/* 582c: gemeinsamer Baustein; deviceQr trägt schon das
                        Geräte-Kennzeichen (AG1d, buildDeviceAddQrPayload). */}
                    {deviceQr ? (
                      <QrCodeTile
                        value={deviceQr}
                        ariaLabel={t("onboarding.deviceQrAlt")}
                        maxWidthClass="max-w-[260px]"
                      />
                    ) : (
                      // Warte-Kachel, solange der Code noch nicht steht. Fläche
                      // bewusst fest weiss wie QrCodeTile (0.1.19) — sonst
                      // spränge sie beim Erscheinen des Codes um.
                      <div /* rollen-umbau: nicht anfassen — QR braucht weissen Grund (0.1.19) */ className="bg-white p-6 rounded-3xl shadow-xl w-full max-w-[260px] aspect-square flex items-center justify-center">
                        <Loader2 size={24} className="animate-spin text-fg-muted" aria-hidden="true" />
                      </div>
                    )}
                  </div>
                  <NoticeBox tone="info">
                    <p>{t("onboarding.deviceWaiting")}</p>
                  </NoticeBox>

                  {/* Support #133 (**P5**): Derselbe Code, als Text.
                      Bis hierher gab es dieses Kennzeichen NUR als QR-Bild — wer
                      am Bestandsgerät keine Linse hat (ein PC ohne Webcam, ein
                      Nest), kam damit nirgendwo hin: nichts zu scannen, und für
                      „Code einfügen statt scannen" drüben gab es nichts zum
                      Einfügen. Der Weg war zu, ohne dass irgendwo stand, warum.

                      Kein zweiter Kanal und kein zweites Geheimnis: es ist
                      derselbe `deviceQr`, und der trägt ausschließlich die
                      ÖFFENTLICHE Identität dieses Geräts — der Anker reist
                      weiterhin allein durch den verschlüsselten Umschlag zurück.

                      Der Kasten steht SICHTBAR da, nicht erst wenn das Kopieren
                      scheitert, und der Kopier-Knopf gehört dem Baustein (0.1.46,
                      Entscheidung des Designers zu 2098s). Hier stand
                      dazwischen ein selbstgebauter Knopf mit verstecktem Kasten;
                      der brauchte eine eigene Fehlermeldung fürs gescheiterte
                      Kopieren, und genau die ist der Beweis, dass die Bauform
                      falsch war: der Baustein hat das Loch längst zu, weil der
                      Text sichtbar dasteht und von Hand markiert werden kann.
                      Ein Wert, der nur in der Zwischenablage lebt, ist außerdem
                      eine Behauptung, die niemand prüfen kann — und dieses
                      Deckblatt fing bei „diesen CODE gibts es nirgendwo" an.

                      Keine Wand: `whitespace-pre` lässt die ~120 Zeichen EINE
                      Zeile bleiben, die seitlich scrollt — 44 px hoch, `rows`
                      hier ohne Wirkung. Genau das ist der Unterschied zum
                      Kurzcode-Kasten (0.1.70), der dafür gemessene 426 px
                      braucht und für etwas anderes gemacht ist: einen Code, den
                      ein Mensch abliest und drüben eintippt. */}
                  {deviceQr && (
                    <div className="space-y-1">
                      <ReadoutField
                        value={deviceQr}
                        label={t("onboarding.deviceCodeTextLabel")}
                      />
                      <p className="text-xs text-fg-muted leading-relaxed">{t("onboarding.deviceCodeTextHint")}</p>
                    </div>
                  )}

                  {/* Notausgang (1348a): Wer hier steht, WILL ein vorhandenes
                      Konto auf dieses Gerät holen — hat aber vielleicht kein
                      Bestandsgerät mehr, das den Code scannen könnte. Genau dafür
                      ist die Rückholung (867) da. Sie war bis 1348a eine eigene
                      vierte Karte auf dem Wahl-Bild; als eigener Weg gelesen
                      verwirrt sie (dasselbe Ziel, zweimal angeboten), als stiller
                      Ausweg an genau dieser Stelle steht sie da, wo sie gebraucht
                      wird. Leise gehalten (P13): der Normalfall ist das Scannen. */}
                  <Button variant="ghost" size="sm" block onClick={() => setMode("recover")}>
                    {t("onboarding.deviceNoOtherDevice")}
                  </Button>
                </div>
              )}
            </div>
          )}

          {/* ── Notausgang in Weg 2: Konto zurückholen (867) ── */}
          {mode === "recover" && (
            <div className="space-y-4">
              {/* Zurück gibt es NUR im Formular — und führt nach Weg 2 zurück,
                  nicht aufs Wahl-Bild (1348a). Läuft die Rückholung oder ist sie
                  durch, würde ein Tipp auf Zurück den Neustart umgehen: das Gerät
                  wäre bereits mit dem Konto verknüpft und trüge dessen Geheimnis,
                  stünde aber wieder in der Auswahl — wer dann „neues Konto
                  anlegen" wählt, legt ein zweites Konto über das eben
                  zurückgeholte. Darum weg damit, sobald es losgeht. */}
              {recoverState === "form" && (
                <Button variant="ghost" size="sm" onClick={goBackToDevice} aria-label={t("common.back")} data-device-back>
                  <ArrowLeft size={18} className="rtl-mirror" aria-hidden="true" />
                  {t("common.back")}
                </Button>
              )}

              <div className="flex items-center gap-3">
                <span className="shrink-0 w-11 h-11 rounded-xl bg-icon-amber-solid text-white flex items-center justify-center">
                  <LifeBuoy size={22} aria-hidden="true" />
                </span>
                <div>
                  <h2 className="font-semibold text-fg">{t("onboarding.doorRecoverTitle")}</h2>
                  <p className="text-sm text-fg-muted">{t("onboarding.recoverSubtitle")}</p>
                </div>
              </div>

              {/* 2941at (Aras 2941as, A): the deleted account is a state of
                  this step, not an event from outside — NoticeBox info plus
                  the one way on, no dialog (0.1.12, 0.1.7). The form goes:
                  its job is done, the vault has opened. */}
              {reviveFrom ? (
              <div className="space-y-4">
                <NoticeBox tone="info" icon={<Info size={14} aria-hidden="true" />}>
                  <p>{t("onboarding.reviveDeletedNotice")}</p>
                </NoticeBox>
                <LiveRegion tone="assertive">
                  {recoverError && (
                    <NoticeBox tone="danger">
                      <p>{recoverError}</p>
                    </NoticeBox>
                  )}
                </LiveRegion>
                <Button block onClick={() => void startOverWithNewId()} disabled={reviveBusy}>
                  {reviveBusy && <Loader2 size={18} className="animate-spin" aria-hidden="true" />}
                  {t("onboarding.reviveStartNew")}
                </Button>
              </div>
              ) : (
              <div className="space-y-4">
                <NoticeBox tone="info">
                  <p>{t("onboarding.recoverHint")}</p>
                </NoticeBox>
                <DeviceHoldWaitingNotice t={t} />

                {/* Eingabefeld (0.1.37). Die Tastatur-Angaben reisen mit: der
                    Schlüssel wird abgetippt, ohne `characters` käme er klein an
                    und ohne `autoCorrect="off"` verbessert die Tastatur ihn kaputt. */}
                <TextField
                  id="onboarding-recover-proof"
                  label={t("onboarding.recoverProofLabel")}
                  value={recoverProof}
                  onChange={(v) => { setRecoverProof(v); if (recoverError) setRecoverError(null); }}
                  placeholder={t("onboarding.recoverProofPlaceholder")}
                  hint={t("onboarding.recoverProofHint")}
                  charwise
                  inputMode="text"
                  autoCapitalize="characters"
                  autoCorrect="off"
                  spellCheck={false}
                />

                {/* `type="url"` ist keine eigene Form des Bausteins — es ändert nur
                    die Bildschirm-Tastatur, nicht Aussehen und nicht Bedienung.
                    Darum die Form `text` mit `inputMode="url"` (0.1.37). */}
                <TextField
                  id="onboarding-recover-url"
                  label={t("onboarding.recoverUrlLabel")}
                  value={recoverUrl}
                  onChange={(v) => { setRecoverUrl(v); if (recoverError) setRecoverError(null); }}
                  onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); void runRecover(); } }}
                  placeholder={t("onboarding.recoverUrlPlaceholder")}
                  hint={t("onboarding.recoverUrlHint")}
                  inputMode="url"
                  autoCapitalize="none"
                  autoCorrect="off"
                  spellCheck={false}
                />

                {/* Ansage-Bereiche stehen vorher schon da (0.1.64): Absage und „läuft" kommen
                    nach dem Tippen auf Start — sonst blieben sie beim Erscheinen stumm. Der
                    unsichtbare steht VOR dem Knopf, damit er am Ende von `space-y-4` keinen
                    Abstand erzeugt. */}
                <LiveRegion tone="assertive">
                  {recoverError && (
                    <NoticeBox tone="danger">
                      <p>{recoverError}</p>
                    </NoticeBox>
                  )}
                </LiveRegion>
                <LiveRegion tone="polite" className="sr-only">
                  {recoverState === "busy" && t("onboarding.recoverBusy")}
                </LiveRegion>

                <Button
                  block
                  onClick={() => void runRecover()}
                  disabled={recoverState === "busy"}
                >
                  {recoverState === "busy"
                    ? <Loader2 size={18} className="animate-spin" aria-hidden="true" />
                    : <LifeBuoy size={18} aria-hidden="true" />}
                  {recoverState === "busy" ? t("onboarding.recoverBusy") : t("onboarding.recoverStart")}
                </Button>

                {/* Support #133 (**P14**): Der Grund steht DA, wo es nicht
                    weitergeht, und bleibt stehen, bis er behoben ist — nicht erst
                    nach einem Tipp. Er weicht der Absage darüber, sobald eine da
                    ist: sonst stünde derselbe Satz zweimal auf dem Schirm.
                    Derselbe Sprachschlüssel wie in `runRecover` (A22). */}
                {!recoverError && recoverState === "form" && recoverMissing && (
                  <p className="text-xs text-fg-muted leading-relaxed">{t(recoverMissing)}</p>
                )}
              </div>
              )}
            </div>
          )}

        </div>
      </div>

      {/* ── Rechtstext als Vollbild-Overlay (dunkel wie im Info-Bereich) ── */}
      {openDoc && (
        <div
          className="inset-visible z-[60] bg-background text-fg overflow-y-auto safe-edges"
          role="dialog"
          aria-modal="true"
          aria-label={openDoc === "privacy" ? t("onboarding.policyTitle") : t("help.terms")}
        >
          <div className="sticky top-0 z-10 bg-background backdrop-blur border-b border-line flex items-center gap-3 px-4 py-3">
            <button
              type="button"
              onClick={() => setOpenDoc(null)}
              aria-label={t("common.back")}
              data-device-back
              className="p-2 rounded-full bg-fg/20 text-fg min-w-[44px] min-h-[44px] flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
            >
              <ArrowLeft size={20} className="rtl-mirror" aria-hidden="true" />
            </button>
            <h2 className="font-bold text-base">
              {openDoc === "privacy" ? t("onboarding.policyTitle") : t("help.terms")}
            </h2>
          </div>
          <div className="mx-auto max-w-md px-4 py-4">
            {openDoc === "privacy" ? <PrivacyPolicy /> : <TermsOfService />}
          </div>
        </div>
      )}
    </div>
  );
}
