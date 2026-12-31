/**
 * AddDeviceByQrCard — „Gerät verbinden" (Aufgabe 503e). Sitzt an der
 * Geräte-Liste (CloudDeviceBackupTab), wo ein Gerät dazukommt; 578 hatte die
 * Karte in die Wolke-Einstellung verschoben, 755 hat sie zurückgeholt.
 *
 * **Ein Gerät hat einen Code, und es gibt zwei Richtungen** (1349f). Beide
 * liegen hier nebeneinander, ohne Umweg:
 *
 * - **Scannen** — dieses (bestehende) Gerät liest den `AG1d`-Code eines ANDEREN
 *   Geräts, prüft die Selbst-Zertifizierung und stellt den eigenen Konto-Anker
 *   (eudi_hash + Konto-Geheimnis) Ende-zu-Ende verschlüsselt per Inbox-Relay
 *   zu. Das andere Gerät verknüpft sich damit selbst.
 * - **Zeigen** — dieses Gerät zeigt seinen EIGENEN Code und wartet auf den
 *   Anker ({@link ShowThisDeviceCodePanel}). Bis 1349f lag das ausschließlich
 *   hinter der Karte „Dieses Gerät neu koppeln", die sich über Reparatur
 *   erklärte: kein eingerichtetes Gerät zeigte seinen Code ohne Umweg, egal bei
 *   welcher FSK-Stufe. Das war Aras' Befund „beim Kind-Konto gar kein QR-Bild",
 *   nur traf er jedes Konto gleich.
 *
 * Der Verwalter-Weg („Kind-Gerät ersetzen", {@link ReplaceChildDeviceCard})
 * nutzt denselben Baustein mit abweichendem Zustell-Weg (`deliver`) — dort geht
 * es um das Gerät des KINDES, darum hat er den Zeigen-Zweig nicht.
 */

import { nestCodeFromText, openNestPairWithCode } from "@/app/lib/nest/nest-pair-open";
import { useState, useEffect, useCallback, useRef, type ReactNode } from "react";
import { X, Loader2, QrCode, Camera, Terminal } from "lucide-react";
import { useCodeScanner } from "@/app/hooks/use-code-scanner";
import ScannedElsewhereNotice from "@/app/components/ScannedElsewhereNotice";
import { parseDeviceAddQrPayload, sendAccountAnchorToNewDevice, waitForAccountAnchorAck, type DeviceAddQr } from "@/app/lib/device-pairing";
import { PAIR_ACK_TIMEOUT_MS } from "@/app/lib/pairing-code-gate";
import CodeReadout from "../CodeReadout";
import { ensureChildAccountAnchor } from "@/app/lib/fsk-actions";
import SettingsCard from "../SettingsCard";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import InlineError from "../InlineError";
import LiveRegion from "../LiveRegion";
import DeviceConfirmBanner from "./DeviceConfirmBanner";
import { useDeviceTrust } from "@/app/auth/device-trust";
import { parseAregoCode } from "@/app/lib/arego-code";
import { pairVaultDevice, parseVaultDeviceQr, vaultDeviceBrowser } from "@/app/lib/passwords/vault-pairing";
import { VaultDeviceCallError } from "@/app/lib/passwords/vault-device-api";
import { getVaultFeed, VAULT_DEVICE_READY_EVENT } from "@/app/lib/passwords/vault-feed";
import { isChildAccount, loadFskLevel } from "@/app/lib/child-lock";
import TextField from "../TextField";
import ShowThisDeviceCodePanel from "./ShowThisDeviceCodePanel";
import SentDeviceHoldsList from "./SentDeviceHoldsList";
import DeviceHoldWaitingNotice from "../DeviceHoldWaitingNotice";
import { DeviceHeldError, forgetSentDeviceHold } from "@/app/lib/device-hold";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

export interface AddDeviceByQrCardProps {
  t: TFn;
  onLinked?: () => void;
  /**
   * 876: Abweichender Zustell-Weg. Ohne den Prop stellt die Karte den EIGENEN
   * Konto-Anker zu (Normalfall „mein zweites Gerät"). Der Verwalter-Weg
   * („Kind-Gerät ersetzen") übergibt hier stattdessen den Anker des KIND-Kontos.
   * Der Rest — Scannen, Code einfügen, Warten auf die Empfangs-Bestätigung,
   * Fehler-/Erfolgs-Zustände — bleibt derselbe Baustein.
   */
  /** Liefert den Kurzcode zurück, den der Mensch am neuen Gerät eintippt (1301ab). */
  deliver?: (target: DeviceAddQr) => Promise<string>;
  /**
   * 1348a: Zeigt „Code einfügen statt scannen" an. Standard `true` — das ist der
   * Weg für JEDES Gerätepaar, bei dem auf DIESER Seite keine Kamera steht: ein
   * PC ohne Webcam, ein Nest-Speicher-Gerät auf einem Server (das druckt seinen
   * Koppel-Code als Zeile auf die Konsole, `daemon/nest/nest-config.js`,
   * Print-Code-Only).
   *
   * 1348a stand hier, der Weg tauge nur fürs Nest — „das neue Handy zeigt im
   * Einstieg einen QR, sonst nichts", Aras: „diesen CODE gibts es nirgendwo".
   * Das stimmte, war aber die Beschreibung einer Lücke, nicht ihrer Begründung:
   * es machte den Einfüge-Weg zur Attrappe und ein kameraloses Bestandsgerät
   * konnte ein Konto überhaupt nicht weitergeben (Support #133, **P5**). Seit
   * 2098 gibt der Einstieg denselben Code auch ohne Kamera her — Knopf „Code
   * kopieren" unter dem QR (`OnboardingScreen`, Weg 2), genau wie das Gegenstück
   * {@link ShowThisDeviceCodePanel} es längst tut. Der Einfüge-Weg hat damit
   * überall etwas zum Einfügen, und die Texte am Knopf sagen beide Fälle.
   *
   * `false` steht nur im Verwalter-Weg ({@link ReplaceChildDeviceCard}).
   */
  allowPasteCode?: boolean;
  /**
   * 1349f: Signal von außen, den Zeigen-Zweig aufzuklappen. Jede Erhöhung öffnet
   * ihn (der Wert selbst zählt nicht). Daran hängen die beiden Status-Karten
   * oben auf der Geräte-Seite — „dieses Gerät steht nicht in der Liste" (1131b)
   * und der erwiesene Abgleich-Ausfall (662p): ihr Knopf führte bis hierher auf
   * die eigene Karte „Dieses Gerät neu koppeln", und die gibt es nicht mehr.
   * Der Weg, den sie meinen, ist der Code dieses Geräts.
   */
  showCodeSignal?: number;
  /** Überschreibt Titel/Erklärung/Erfolgstext für den Verwalter-Weg. */
  title?: string;
  hint?: string;
  sentText?: string;
  sendErrorText?: string;
  /**
   * 4225y: without its own card — the Geräte page shows it inside the frame of
   * the device list, under „Gerät verbinden", with only the title line.
   */
  bare?: boolean;
}

export default function AddDeviceByQrCard({
  t, onLinked, deliver, allowPasteCode = true, showCodeSignal = 0, title, hint, sentText, sendErrorText, bare = false,
}: AddDeviceByQrCardProps) {
  // 593a: Weitere Geräte hinzufügen ist eine kritische Aktion — ein unbestätigtes
  // Gerät darf seinen Konto-Anker nicht an ein neues Gerät weitergeben.
  const trusted = useDeviceTrust();
  // 755 (Aras, Support #84): Ein Kind ohne EUDI (FSK 0/6, vom Verwalter gesetzt)
  // kann die Geräte-Bestätigung nicht selbst leisten — es hat keinen echten
  // Ausweis, sein Konto ist server-seitig nie eudi_verified und darum hier immer
  // `!trusted`. Für so ein Kind koppelt der Elternteil das Gerät direkt (er
  // bedient physisch das Kind-Handy); die EUDI-Sperre entfällt gezielt NUR für
  // dieses Konto. Endgültige, an die FSK-Stufe gekoppelte Regel (kein
  // Testphasen-Hack): ab FSK 12 ist EUDI ohnehin Pflicht (siehe auth/fsk.ts), da
  // greift die normale „Gerät bestätigen"-Bestätigung wie beim Erwachsenen-Konto.
  const childBelowEudiAge = isChildAccount() && loadFskLevel() < 12;
  /**
   * Darf dieses Gerät einen Konto-Anker WEITERGEBEN — also scannen oder einen
   * eingefügten Code annehmen? Genau die Bedingung, die hier bis 1349f am
   * gemeinsamen Knopf-Block hing; sie steht jetzt benannt da, weil der
   * Zeigen-Zweig sie ausdrücklich NICHT teilt.
   */
  const canDeliverAnchor = trusted || childBelowEudiAge;
  // 1349f: Der Zeigen-Zweig gehört zu DIESEM Gerät. Der Verwalter-Weg (`deliver`)
  // handelt vom Gerät des Kindes — dort wäre der eigene Code das falsche Angebot.
  const canShowOwnCode = !deliver;
  const [state, setState] = useState<'idle' | 'sending' | 'code' | 'sent' | 'unconfirmed' | 'error'>('idle');
  // 1301ab: der Kurzcode, den das neue Gerät verlangt — erst mit ihm tritt es bei.
  const [shownCode, setShownCode] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // Manueller Pfad für Geräte ohne Bildschirm (Nest-Speicher-Gerät auf einem
  // Server, Aufgabe 577c): den im Terminal gedruckten Code einfügen statt scannen.
  const [pasteActive, setPasteActive] = useState(false);
  const [pasteCode, setPasteCode] = useState('');
  // Zeigen-Zweig: dieses Gerät hält seinen eigenen Code hin (ShowThisDeviceCodePanel).
  const [showCodeActive, setShowCodeActive] = useState(false);
  const cardRef = useRef<HTMLDivElement | null>(null);

  // 582i: Anker zustellen UND auf die Empfangs-Bestätigung des neuen Geräts warten,
  // bevor wir Erfolg melden. Der Relay selbst ist best-effort (kein Zustell-Beleg) —
  // ohne Bestätigung würde „verbunden" auch erscheinen, wenn das neue Gerät offline
  // war. Listener VOR dem Senden registrieren (kein Race).
  const deliverAnchor = useCallback(async (target: DeviceAddQr) => {
    setState('sending');
    try {
      // Support #88: fürs Kind-Konto den Anker ggf. erst erzeugen (755), bevor
      // er ans neue Gerät geht. Die Server-Nachmeldung des Ankers (falls die
      // damalige Registrierung fehlschlug) macht sendAccountAnchorToNewDevice
      // selbst — zentral für alle Sende-Pfade. Beim Verwalter-Weg (876) entfällt
      // beides: dort geht der Anker eines FREMDEN (Kind-)Kontos raus, den der
      // Aufrufer schon beim Server geholt hat.
      if (!deliver) await ensureChildAccountAnchor();
      const ackPromise = waitForAccountAnchorAck(target, PAIR_ACK_TIMEOUT_MS);
      const code = deliver ? await deliver(target) : await sendAccountAnchorToNewDevice(target);
      setShownCode(code);
      setState('code');
      const confirmed = await ackPromise;
      setState(confirmed ? 'sent' : 'unconfirmed');
      if (confirmed) { forgetSentDeviceHold(target.deviceId); onLinked?.(); }
      return confirmed;
    } catch (err) {
      // 1951b: Nichts ging hinaus — das neue Gerät wartet auf den Verwalter.
      // Der Eintrag darüber sagt worauf und auf wen, und bleibt stehen (P14).
      if (err instanceof DeviceHeldError) { setState('idle'); return false; }
      console.error('Geräte-Anker senden fehlgeschlagen:', err);
      setState('error');
      setError(sendErrorText ?? t('settings.deviceAddSendError'));
      return false;
    }
  }, [t, onLinked, deliver, sendErrorText]);

  /**
   * 597am: a browser extension's code (`AG1v`) — a vault device. It gets NO
   * account anchor: only its registration, the vault channel and the short
   * code (`lib/passwords/vault-pairing.ts`). Confirmed when it asks the vault
   * feed for the first time.
   */
  const pairVault = useCallback(async (raw: string) => {
    setError(null);
    const target = await parseVaultDeviceQr(raw);
    if (!target) { setState('error'); setError(t('settings.deviceAddPasteInvalid')); return; }
    setState('sending');
    try {
      const browser = vaultDeviceBrowser(target.label);
      const name = browser ? t('passwords.vaultDeviceName', { browser }) : t('passwords.vaultDeviceNameGeneric');
      const ready = new Promise<boolean>((resolve) => {
        const timer = setTimeout(() => { window.removeEventListener(VAULT_DEVICE_READY_EVENT, on); resolve(false); }, PAIR_ACK_TIMEOUT_MS);
        function on(ev: Event) {
          if ((ev as CustomEvent<{ deviceId?: string }>).detail?.deviceId !== target!.deviceId) return;
          clearTimeout(timer);
          window.removeEventListener(VAULT_DEVICE_READY_EVENT, on);
          resolve(true);
        }
        window.addEventListener(VAULT_DEVICE_READY_EVENT, on);
      });
      const code = await pairVaultDevice(target, name);
      // The feed connects to the new extension right away instead of at its next round.
      void getVaultFeed().start().then(() => getVaultFeed().reseed());
      setShownCode(code);
      setState('code');
      const confirmed = await ready;
      setState(confirmed ? 'sent' : 'unconfirmed');
      if (confirmed) onLinked?.();
    } catch (err) {
      setState('error');
      setError(err instanceof VaultDeviceCallError && err.message === 'device_not_verified'
        ? t('passwords.vaultPairNotVerified')
        : t('settings.deviceAddSendError'));
    }
  }, [t, onLinked]);

  const submitPastedCode = useCallback(async () => {
    setError(null);
    if (!deliver && parseAregoCode(pasteCode.trim())?.type === 'vault') {
      setPasteActive(false);
      const raw = pasteCode.trim();
      setPasteCode('');
      await pairVault(raw);
      return;
    }
    // 5927m: a Nest's code (12 characters from its terminal) belongs to „Nest
    // hinzufügen“ — the page opens with it and connects there (designer 5927j:
    // a page, no dialog on top). Not on the guardian's way (`deliver`): a child's
    // Nest is not paired from there.
    const nestCode = !deliver ? nestCodeFromText(pasteCode) : null;
    if (nestCode) {
      setPasteActive(false);
      setPasteCode('');
      openNestPairWithCode(nestCode);
      return;
    }
    const target = await parseDeviceAddQrPayload(pasteCode.trim());
    if (!target) { setError(t('settings.deviceAddPasteInvalid')); return; }
    setPasteActive(false);
    setPasteCode('');
    await deliverAnchor(target);
  }, [pasteCode, t, deliverAnchor, deliver, pairVault]);

  // 1349g: Kamera-Leben und Erkennung kommen aus dem gemeinsamen Scanner. Diese
  // Stelle erwartet einen GERÄTE-Code — alles andere wird jetzt trotzdem erkannt
  // und benannt. Vorher stand hier `if (!target) return;`: ein Haus- oder
  // Kontakt-Code verschwand lautlos, die Kamera lief weiter, und der Mensch hielt
  // sein Handy hin und wartete auf etwas, das nie kam (**P14**).
  //
  // Der Tipp-Weg daneben (`submitPastedCode`) meldete denselben Fehlgriff sehr
  // wohl — derselbe Code, zwei Antworten. Jetzt antworten beide.
  const {
    scanning: scanActive, cameraError, other: scannedOther,
    start: startScanner, stop: stopScanner, restart: rescan,
  } = useCodeScanner({
    regionId: 'device-add-scan-region',
    expect: 'device',
    onMatch: (r) => { if (r.type === 'device') void deliverAnchor(r.target); },
    noCameraText: t('settings.fskParentNoCamera'),
  });

  // 597am: an extension's code arrives as „another kind" — on the own device
  // page it IS ours to handle (never on the guardian's way, `deliver`).
  const vaultScan = !deliver && scannedOther?.type === 'vault-device' ? scannedOther.raw : null;
  useEffect(() => {
    if (vaultScan) void pairVault(vaultScan);
  }, [vaultScan, pairVault]);

  // Sprung von den Status-Karten oben auf der Seite direkt an den Code (1349f).
  // Nur auf ECHTE Erhöhungen reagieren, sonst risse der erste Render das Panel
  // von selbst auf. `block: "start"` ohne `behavior` — ruhig, kein Smooth-Scroll
  // (P13, und damit auch nichts, was `prefers-reduced-motion` verletzt).
  const lastShowSignal = useRef(showCodeSignal);
  useEffect(() => {
    if (showCodeSignal === lastShowSignal.current) return;
    lastShowSignal.current = showCodeSignal;
    if (!canShowOwnCode) return;
    stopScanner();
    setPasteActive(false);
    setPasteCode('');
    setError(null);
    setState('idle');
    setShowCodeActive(true);
    cardRef.current?.scrollIntoView({ block: 'start' });
  }, [showCodeSignal, canShowOwnCode, stopScanner]);

  const Shell = bare ? BareBlock : SettingsCard;
  return (
    // Der Wrapper trägt nur das Ref für den Sprung von oben (1349f) — der
    // Baustein `SettingsCard` bleibt unangetastet (P3), ein reines `div` ohne
    // Klassen ändert am Layout nichts.
    <div ref={cardRef}>
    <Shell className="space-y-3">
      {bare ? (
        <p className="text-sm font-medium text-fg">{title ?? t('settings.deviceAddTitle')}</p>
      ) : (
      <div className="flex items-start gap-3">
        <div className="p-2 rounded-lg shrink-0 bg-accent-soft text-accent">
          <QrCode size={20} aria-hidden="true" />
        </div>
        <div className="flex-1 min-w-0">
          <p className="text-sm font-medium text-fg">{title ?? t('settings.deviceAddTitle')}</p>
          <p className="text-xs text-fg-muted leading-relaxed mt-0.5">{hint ?? t('settings.deviceAddHint')}</p>
        </div>
      </div>
      )}

      {/* Ansage-Bereich steht vorher schon da (0.1.64): sonst bleibt die Absage beim Erscheinen stumm. */}
      <InlineError>{pasteActive ? null : error || cameraError || null}</InlineError>

      {/* 1951b: Geräte, deren Code hier gelesen wurde und die auf den Verwalter warten.
          live-region-ok: `deliver` ist eine feste Eigenschaft dieser Karte — der
          Ansage-Bereich der Liste steht ab dem Öffnen, neue Anfragen kommen darin. */}
      {!deliver && <SentDeviceHoldsList t={t} busy={state === 'sending' || state === 'code'} onConnect={(target) => void deliverAnchor(target)} />}
      {/* 1951b: Und umgekehrt: wartet DIESES Gerät (es hat seinen Code gezeigt) auf einen Verwalter. */}
      {canShowOwnCode && <DeviceHoldWaitingNotice t={t} />}

      {/* 1349g: Ein erkannter Code, der hier nicht hingehört. Vorher wurde er
          lautlos verworfen und die Kamera lief weiter — der Mensch hielt sein
          Handy hin und wartete auf etwas, das nie kam (**P14**). */}
      <ScannedElsewhereNotice result={vaultScan ? null : scannedOther ?? null} onRetry={rescan} />

      {/* 1301ab: Der Code steht hier und NUR hier — wer den QR des neuen Geräts
          gesehen hat, kennt ihn nicht. Baustein 0.1.70. Er steht VOR dem
          Ansage-Bereich und nicht darin: `CodeReadout` trägt selbst eine
          Live-Region („Kopiert"), und die darf nicht in einer zweiten sitzen. */}
      {state === 'code' && shownCode && (
        <CodeReadout
          value={shownCode}
          label={t('settings.deviceAddCodeTitle')}
          hint={t('settings.deviceAddCodeHint')}
        />
      )}

      {/* Ansage-Bereich steht vorher schon da (0.1.64): Gesendet, Unbestätigt,
          Warten und Senden springen um, während der Mensch schon hier ist —
          als eigene Zweige im Ternary kamen sie samt Rolle herein und blieben stumm. */}
      <LiveRegion tone="polite">
        {state === 'sent' && (
          <NoticeBox tone="safe">
            <p>{sentText ?? t('settings.deviceAddSent')}</p>
          </NoticeBox>
        )}
        {state === 'unconfirmed' && (
          // 582i: Anker abgeschickt, aber das neue Gerät hat sich nicht gemeldet —
          // vermutlich offline. KEIN falscher Erfolg, Hinweis statt Häkchen.
          <NoticeBox tone="warning" className="space-y-3">
            <p>{t('settings.deviceAddUnconfirmed')}</p>
            <Button variant="secondary" block onClick={() => { setState('idle'); setError(null); }}>
              {t('settings.deviceAddRetry')}
            </Button>
          </NoticeBox>
        )}
        {state === 'code' && !!shownCode && (
          <div className="flex items-center justify-center gap-2 py-1 text-fg-muted">
            <Loader2 size={16} className="animate-spin" aria-hidden="true" />
            <span className="text-sm">{t('settings.deviceAddCodeWaiting')}</span>
          </div>
        )}
        {state === 'sending' && !scanActive && !pasteActive && (
          <div className="flex items-center justify-center gap-2 py-4 text-fg-muted">
            <Loader2 size={18} className="animate-spin" aria-hidden="true" />
            <span className="text-sm">{t('settings.deviceAddSending')}</span>
          </div>
        )}
      </LiveRegion>

      {state === 'sent' || state === 'unconfirmed' || (state === 'code' && shownCode) ? null : scanActive ? (
        <div className="space-y-3">
          {/* bg-black bleibt: das ist die Flaeche, auf der das Kamerabild laeuft —
              Inhalt, keine Theme-Flaeche (0.1.27). */}
          <div id="device-add-scan-region" className="w-full aspect-square rounded-2xl overflow-hidden bg-black" />
          <Button variant="secondary" block onClick={stopScanner}>
            <X size={18} aria-hidden="true" /> {t('common.cancel')}
          </Button>
        </div>
      ) : pasteActive ? (
        <div className="space-y-3">
          {/* Der Hinweis haengt jetzt als `hint` am Feld — so liest ihn die
              Sprachausgabe mit dem Feld zusammen vor (0.1.37), statt als loser
              Absatz darueber. */}
          <TextField
            form="multiline"
            value={pasteCode}
            onChange={setPasteCode}
            ariaLabel={t('settings.deviceAddPastePlaceholder')}
            placeholder={t('settings.deviceAddPastePlaceholder')}
            hint={t('settings.deviceAddPasteHint')}
            rows={4}
            size="sm"
          />
          <div className="flex gap-2">
            <Button variant="secondary" className="flex-1" onClick={() => { setPasteActive(false); setPasteCode(''); setError(null); }}>
              {t('settings.deviceAddPasteCancel')}
            </Button>
            <Button className="flex-1" onClick={submitPastedCode} disabled={!pasteCode.trim()}>
              {t('settings.deviceAddPasteConnect')}
            </Button>
          </div>
          {/* 4476fo: directly under the buttons (Vision Regel 180) — above the field it stood away from the tap. */}
          <InlineError>{error}</InlineError>
        </div>
      ) : state === 'sending' ? null : showCodeActive ? (
        <ShowThisDeviceCodePanel t={t} isOpen onClose={() => setShowCodeActive(false)} />
      ) : (
        <div className="space-y-2">
          {/* Kind unter 12: der Verwalter-Weg steht VORN, der QR-Weg bleibt
              darunter erreichbar (former catalogue text, removed in 2608bz — „Zweitgerät koppeln
              trägt bewusst keine Stufe … Unter 12 führt der Verwalter-Weg — er
              sperrt aber nicht"). Ein Riegel wäre hier falsch: er schlösse die
              Konto-Rückholung nach Geräteverlust zu (P4), und die trifft gerade
              Kinder unter 12. Also Weg-Unterschied statt Sperre —
              was zuerst dasteht, ist der gemeinte Weg. Der Klickpfad ist am Code
              nachgesehen (FamilyTab → „Geräte" → „Neues Gerät verbinden", nur
              unter FSK 12 gerendert), nicht geraten (A4). */}
          {canShowOwnCode && childBelowEudiAge && (
            <NoticeBox tone="info">
              <p>{t('settings.deviceAddChildGuardianWay')}</p>
            </NoticeBox>
          )}

          {canDeliverAnchor ? (
            <Button block onClick={startScanner}>
              <Camera size={18} aria-hidden="true" /> {t('settings.deviceAddScanBtn')}
            </Button>
          ) : (
            // 593a: Den Anker WEITERGEBEN ist die kritische Aktion — die bleibt
            // dem unbestätigten Gerät verwehrt. Seinen eigenen Code ZEIGEN ist
            // das Gegenteil (dieses Gerät empfängt) und bleibt darum offen; sonst
            // hätte der Umbau den Weg zurück ins Konto zugemacht (P5).
            <DeviceConfirmBanner />
          )}

          {canShowOwnCode && (
            <Button variant="secondary" block onClick={() => { setShowCodeActive(true); setError(null); setState('idle'); }}>
              <QrCode size={18} aria-hidden="true" /> {t('settings.deviceAddShowBtn')}
            </Button>
          )}

          {allowPasteCode && canDeliverAnchor && (
            <div className="pt-1 space-y-1">
              <Button variant="secondary" block onClick={() => { setPasteActive(true); setError(null); setState('idle'); }}>
                <Terminal size={18} aria-hidden="true" /> {t('settings.deviceAddPasteBtn')}
              </Button>
              {/* Der Knopf sagt, wofür er da ist. Er hieß „Stattdessen Code
                  einfügen" und meinte einen Text-Code, den ein Handy nirgends
                  zeigte (Aras: „diesen CODE gibts es nirgendwo"); danach hieß er
                  „Gerät ohne Bildschirm verbinden" und benannte damit nur den
                  Nest-Fall. Beides ging am Kern vorbei: es ist der Weg für ein
                  Gerät ohne KAMERA auf DIESER Seite — genau der Fall, in dem
                  Support #133 steckenblieb (ein PC ohne Webcam). Seit der
                  Einstieg denselben Code auch ohne Kamera hergibt, trägt der
                  Text unter dem Knopf beide Fälle. */}
              <p className="text-xs text-fg-muted leading-relaxed">{t('settings.deviceAddPasteWhy')}</p>
            </div>
          )}
        </div>
      )}
    </Shell>
    </div>
  );
}

/** 4225y: the card, or a plain block when `bare` (inside another frame). */
function BareBlock({ className, children }: { className?: string; children: ReactNode }) {
  return <div className={className}>{children}</div>;
}
