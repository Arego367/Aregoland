import { useEffect, useRef, useState } from "react";
import { motion, AnimatePresence, useReducedMotion } from "@/app/components/ui/motion";
import { Phone, PhoneOff, Video, MessageSquare, Home } from "lucide-react";
import Button from "@/app/components/Button";
import AboveDialogs from "@/app/components/ui/above-dialogs";
import InlineError from "@/app/components/InlineError";
import LiveRegion from "@/app/components/LiveRegion";
import i18n from "@/i18n/i18n";
import { CallTone } from "@/app/lib/call-tone";
import { loadRejectTemplates, type RejectTemplate } from "@/app/lib/reject-templates";
import { showCallerName } from "@/app/lib/notif-content";
import { shownPlaceOf } from "@/app/lib/identities/identity-place";

export interface IncomingCallInfo {
  roomId: string;
  chatId: string;
  /** 3301 (H4e): the call is to this further own identity (a profile's conversation; shown by U4). */
  identityId?: string;
  chatName: string;
  chatAvatar: string;
  callType: 'audio' | 'video';
  /**
   * Ob der Klingelton hoerbar abgespielt werden darf. In Ruhezeiten
   * (Vibrations-/Stumm-Modus) false — dann tragen Pulse + Vibration das Signal.
   */
  soundEnabled?: boolean;
  /**
   * Ob das Banner vibrieren darf. Im Stumm-Modus false — der Anruf wird dann
   * rein visuell (Banner + Pulse) gezeigt, ohne Ton und ohne Vibration.
   */
  vibrationEnabled?: boolean;
  /**
   * Gruppen-Anruf (11.12): gesetzt, wenn das Klingeln aus einem
   * `group_call_ring` stammt. Annehmen joint den Mesh-Call-Raum (virtuelle
   * Space-Id) statt ein 1:1-Offer zu beantworten; „Mit Nachricht ablehnen"
   * ist dann ausgeblendet (es gibt keinen 1:1-Chat-Kontext).
   */
  groupCall?: {
    callSpaceId: string;
    memberDeviceIds: string[];
    contextName: string;
    initiatorDeviceId: string;
    /**
     * 2956 (0.1.93): the ring invites into a running HOUSE call as a guest —
     * `callSpaceId` is the house's id, `contextName` its name. Accepting
     * joins that call only, never the house.
     */
    houseGuest?: true;
    /** 5530du: the door of that house's node, when it holds a seat for this device. */
    houseDoor?: { nodeId: string; url: string };
    /** 5042: the group the call is for — the accepted call tells its members it runs. */
    groupId?: string;
  };
  /**
   * Aufbau-Modus (739): Der Nutzer hat den Anruf bereits an der NATIVEN
   * Benachrichtigung angenommen, das WebRTC-Offer ist aber noch unterwegs
   * (Signaling-Reconnect nach dem Aufwachen). Statt Annehmen/Ablehnen zeigt
   * das Banner „Verbindung wird hergestellt …" + nur den Auflegen-Knopf —
   * ohne Klingelton/Vibration (es klingelt nichts mehr, es verbindet).
   * Sobald das Offer eintrifft, wendet der Auto-Apply die Annahme an und
   * das Banner weicht dem Anruf-Bildschirm.
   */
  connecting?: boolean;
}

interface Props {
  incomingCall: IncomingCallInfo | null;
  onAccept: () => void;
  onReject: () => void;
  /** 448t: Ablehnen UND eine kurze Chat-Nachricht an den Anrufer senden. */
  onRejectWithMessage: (text: string) => void;
  /**
   * Warum das Annehmen nicht ging. Steht unter den Knöpfen des Banners und
   * hält es offen (`0 App Module.md` 0.1.56) — vorher verschwand das Banner und
   * ein Toast trug den Grund davon, während der Mensch noch auf „Annehmen"
   * starrte.
   */
  acceptError?: string | null;
  /**
   * Deckt gerade eine Vollbild-Sperre den Schirm (1605)? Dann ist dieses Banner
   * das, was ein Fremder mit dem Gerät in der Hand sieht — und es richtet sich
   * nach „Anruf: wer anruft" (Einstellungen → Benachrichtigungen), genau wie die
   * Meldung des Betriebssystems. Steht der Schalter aus, steht hier kein Name.
   *
   * Aras, 1605g: „Wir haben dafür die Einstellung gemacht, das der Nutzer selber
   * entscheidet was und wo er sehen will." Das Banner war die eine Stelle, an der
   * diese Einstellung nicht ankam: es liegt mit `z-[200]` ÜBER jeder Sperre und
   * zeigte den Namen unabhängig davon. Der Anruf selbst bleibt unangetastet —
   * er klingelt, und angenommen wird er auch weiterhin am gesperrten Gerät.
   *
   * DIE VORGABE DES SCHALTERS IST AUS (seit 1605q). Sie war AN, und dann änderte
   * dieser Riegel für den, der nie etwas eingestellt hat — also für fast jeden —
   * gar nichts; er gab nur dem, der sich entschieden hatte, seine Entscheidung
   * auch hier. Aras hat die Vorgabe umgedreht: „Als Standard soll es bewusst
   * immer aus sein. Damit bewusst ein Nutzer es einschaltet." Seitdem greift der
   * Riegel im Normalfall, und wer den Namen will, schaltet ihn ein.
   *
   * `locked` hält AUSSERDEM die Ablehn-Vorlagen zu, und zwar unabhängig vom
   * Schalter — das ist ein eigener Riegel mit eigenem Grund. Die Vorlagen sind
   * Sätze, die der BESITZER geschrieben hat („Bin beim Arzt, melde mich
   * nachher"); hinter der Sperre standen sie offen da, und ein Tipp schickte
   * sie in seinem Namen los (gemessen, 1605l). Der Schalter deckt das nicht ab:
   * er handelt vom Anrufer, nicht vom Besitzer. Ablehnen und Annehmen bleiben —
   * es geht nichts verloren, was nach dem Entsperren nicht wieder da wäre.
   */
  locked?: boolean;
}

// Vibrations-Muster (Hör-Alternative, EAA) — wiederholt, solange das Banner steht.
const VIBRATION_PATTERN = [400, 200, 400];
const VIBRATION_INTERVAL_MS = 1600;

export default function IncomingCallBanner({ incomingCall, onAccept, onReject, onRejectWithMessage, acceptError = null, locked = false }: Props) {
  const reduceMotion = useReducedMotion();
  // Hinter einer Sperre entscheidet der Schalter des Nutzers, nicht wir.
  // Gelesen beim Zeichnen: der Schalter liegt hinter der Sperre, er kann
  // sich also nicht ändern, solange dieses Banner steht.
  const nameZeigen = !locked || showCallerName();
  const roomId = incomingCall?.roomId;
  const connecting = incomingCall?.connecting === true;
  // Aufbau-Modus: es klingelt nichts mehr — nie Ton, nie Vibration.
  const soundEnabled = !connecting && (incomingCall?.soundEnabled ?? true);
  const vibrationEnabled = !connecting && (incomingCall?.vibrationEnabled ?? true);

  // 448t: Auswahl der Ablehn-Vorlagen (Default + selbst angelegte).
  const [showTemplates, setShowTemplates] = useState(false);
  const [templates, setTemplates] = useState<RejectTemplate[]>([]);
  useEffect(() => {
    if (showTemplates) setTemplates(loadRejectTemplates());
  }, [showTemplates]);
  // Banner wechselt den Anruf → Vorlagen-Auswahl wieder einklappen.
  useEffect(() => { setShowTemplates(false); }, [roomId]);

  // ── Hör-Variante: schleifender Klingelton (nur wenn erlaubt) ───────────────
  const toneRef = useRef<CallTone | null>(null);
  useEffect(() => {
    if (!roomId || !soundEnabled) return;
    const tone = new CallTone();
    toneRef.current = tone;
    tone.start('incoming');
    return () => {
      tone.stop();
      toneRef.current = null;
    };
  }, [roomId, soundEnabled]);

  // ── Haptik-Variante: schleifende Vibration, solange das Banner sichtbar ist.
  // Im Stumm-Modus (vibrationEnabled=false) bleibt der Anruf rein visuell. ──
  useEffect(() => {
    if (!roomId || !vibrationEnabled) return;
    if (typeof navigator === 'undefined' || !('vibrate' in navigator)) return;
    navigator.vibrate(VIBRATION_PATTERN);
    const id = setInterval(() => navigator.vibrate(VIBRATION_PATTERN), VIBRATION_INTERVAL_MS);
    return () => {
      clearInterval(id);
      navigator.vibrate(0);
    };
  }, [roomId, vibrationEnabled]);

  return (
    // 7134: above every open dialog and menu, and usable there.
    <AboveDialogs>
    {/* Ansage-Bereich steht immer da (0.1.64): der Banner kommt samt Text herein und
        blieb mit `role="alert"` am Banner selbst stumm. Angesagt wird nur, WER und WAS
        anruft — nicht der ganze Banner mit Knöpfen und aufklappender Vorlagen-Liste. */}
    <LiveRegion tone="assertive" className="sr-only">
      {incomingCall && nameZeigen && <p>{incomingCall.chatName}</p>}
      {incomingCall && (
        <p>
          {connecting
            ? i18n.t('call.connecting', { defaultValue: 'Verbindung wird hergestellt …' })
            : incomingCall.callType === 'video'
              ? i18n.t('call.incomingVideo')
              : i18n.t('call.incomingAudio')}
        </p>
      )}
    </LiveRegion>
    <AnimatePresence>
      {incomingCall && (
        // 1966af: Der Streifen beginnt unter dem Hinweis „Nachrichten kommen
        // gerade nicht an" (`--banner-row-bottom`), der die Statusleiste dann
        // schon freihält — ohne Hinweis ist beides 0 wie vorher.
        <motion.div
          initial={{ y: -100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -100, opacity: 0 }}
          className="fixed top-[var(--visible-top,0px)] inset-x-0 z-[200] px-4 pb-4 pt-[calc(1rem_+_max(0px,env(safe-area-inset-top)_-_var(--visible-top,0px)))] bg-background backdrop-blur-xl border-b border-line shadow-2xl"
        >
          <div className="max-w-lg mx-auto">
            <div className="flex items-center gap-4">
              {/* Icon mit visuellem Puls (Seh-/Hör-Alternative) — bei reduzierter Bewegung statisch. */}
              <div className="relative p-3 rounded-full bg-accent-soft text-accent">
                {!reduceMotion && (
                  <motion.span
                    aria-hidden="true"
                    className="absolute inset-0 rounded-full bg-accent-soft"
                    initial={{ opacity: 0.6, scale: 1 }}
                    animate={{ opacity: 0, scale: 1.9 }}
                    transition={{ duration: 1.4, repeat: Infinity, ease: 'easeOut' }}
                  />
                )}
                <span className="relative">
                  {incomingCall.callType === 'video' ? <Video size={24} aria-hidden="true" /> : <Phone size={24} aria-hidden="true" />}
                </span>
              </div>
              <div className="flex-1 min-w-0">
                {/* Ohne Namen rückt die Art des Anrufs auf die erste Zeile — sonst
                    stünde dort eine leere fette Zeile. KEIN NEUER SCHLÜSSEL: die
                    zwei Zeilen standen vorher als deutscher Festtext hier drin und
                    kommen jetzt aus denselben Schlüsseln, die `CallOverlay` schon
                    benutzt (in allen 27 Sprachen vorhanden). Der sichtbare Text
                    ändert sich dabei sehr wohl: übersetzt statt deutsch (A14), und
                    die drei Punkte am Ende fallen weg — die standen im Festtext,
                    nicht im Schlüssel (1605m).
                    Ohne `defaultValue`, anders als beim Nachbarn `call.connecting`
                    eine Zeile tiefer: beide Schlüssel gibt es in allen 27 Sprachen
                    (nachgezählt), ein Rückfalltext würde ein fehlendes Wort also
                    nur verdecken statt es sichtbar zu machen. `CallOverlay` ruft
                    dieselben zwei ebenfalls ohne. */}
                {nameZeigen && <p className="text-fg font-bold truncate">{incomingCall.chatName}</p>}
                {/* 3301 (U4): the call comes to a Haus profile — the same line as in
                    the chat head. Only with the caller's name shown (it names the
                    profile), never for a hidden profile (CEO 3301bq). */}
                {nameZeigen && (() => {
                  const place = shownPlaceOf(incomingCall.identityId);
                  return place ? (
                    <p className="text-fg-muted text-xs truncate flex items-center gap-1">
                      <Home size={12} aria-hidden="true" className="shrink-0" />
                      <span className="truncate">{i18n.t('ownProfiles.placeLine', { nick: place.nickname, haus: place.spaceName })}</span>
                    </p>
                  ) : null;
                })()}
                <p className={nameZeigen ? "text-fg-muted text-sm" : "text-fg font-bold"}>
                  {connecting
                    ? i18n.t('call.connecting', { defaultValue: 'Verbindung wird hergestellt …' })
                    : incomingCall.callType === 'video'
                      ? i18n.t('call.incomingVideo')
                      : i18n.t('call.incomingAudio')}
                </p>
              </div>
              <div className="flex gap-3">
                {/* 448t: Mit Nachricht ablehnen — öffnet die Vorlagen-Auswahl.
                    Beim Gruppen-Anruf ausgeblendet (kein 1:1-Chat-Kontext);
                    im 739-Aufbau-Modus ebenfalls (schon angenommen — nur noch
                    Auflegen möglich). */}
                {!incomingCall.groupCall && !connecting && !locked && (
                  <Button
                    variant="secondary"
                    size="icon"
                    onClick={() => setShowTemplates((v) => !v)}
                    aria-label={i18n.t('call.rejectWithMessage')}
                    aria-expanded={showTemplates}
                    className="shadow-lg"
                  >
                    <MessageSquare size={20} aria-hidden="true" />
                  </Button>
                )}
                <Button
                  variant="danger"
                  size="icon"
                  onClick={onReject}
                  aria-label={
                    connecting
                      ? i18n.t('call.hangup', { defaultValue: 'Auflegen' })
                      : i18n.t('common.reject', { defaultValue: 'Ablehnen' })
                  }
                  className="shadow-lg"
                >
                  <PhoneOff size={20} aria-hidden="true" />
                </Button>
                {!connecting && (
                  <Button
                    size="icon"
                    onClick={onAccept}
                    aria-describedby={acceptError ? "anruf-annehmen-absage" : undefined}
                    aria-label={
                      incomingCall.callType === 'video'
                        ? i18n.t('call.acceptVideo', { defaultValue: 'Videoanruf annehmen' })
                        : i18n.t('common.accept', { defaultValue: 'Annehmen' })
                    }
                    className="bg-accent hover:bg-accent active:bg-accent focus-visible:ring-accent shadow-lg"
                  >
                    {incomingCall.callType === 'video'
                      ? <Video size={20} aria-hidden="true" />
                      : <Phone size={20} aria-hidden="true" />}
                  </Button>
                )}
              </div>
            </div>

            {/* Immer gerendert, nur der Satz ist bedingt (0.1.64). */}
            <InlineError id="anruf-annehmen-absage">{acceptError}</InlineError>

            {/* 448t: Vorlagen-Auswahl — Tippen lehnt ab UND sendet die Nachricht.
                `!locked` steht hier ein ZWEITES Mal, obwohl der Knopf darüber
                schon fehlt: die Sperre kann zugehen, WÄHREND die Liste offen
                ist (`useAutoLock`), und dann verschwindet nur der Knopf, nicht
                die aufgeklappte Liste. Genau der Fall, für den der Riegel da
                ist — ein zugeklappter Knopf ist keine geschlossene Tür. */}
            <AnimatePresence>
              {showTemplates && !locked && (
                <motion.div
                  initial={{ height: 0, opacity: 0 }}
                  animate={{ height: 'auto', opacity: 1 }}
                  exit={{ height: 0, opacity: 0 }}
                  className="overflow-hidden"
                >
                  <div role="group" aria-label={i18n.t('call.rejectWithMessage')} className="mt-3 space-y-2">
                    {templates.map((tpl) => (
                      <button
                        key={tpl.id}
                        onClick={() => { setShowTemplates(false); onRejectWithMessage(tpl.text); }}
                        className="w-full min-h-[44px] flex items-center gap-2 px-4 py-2.5 rounded-xl text-left text-sm font-medium text-fg bg-surface hover:bg-surface-2 active:bg-surface-2 border border-line focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
                      >
                        <MessageSquare size={16} aria-hidden="true" className="shrink-0 text-fg-muted" />
                        <span className="truncate">{tpl.text}</span>
                      </button>
                    ))}
                  </div>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
    </AboveDialogs>
  );
}
