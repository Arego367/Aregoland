import { forwardRef, type ButtonHTMLAttributes, type MouseEvent, type ReactNode } from 'react';
import Button from './Button';
import {
  MEDIA_SURFACE,
  MEDIA_SURFACE_HOVER,
  MEDIA_SURFACE_ON,
  MEDIA_SURFACE_ON_HOVER,
} from './MediaOverlay';

/**
 * Der EINE Knopf der Anruf-Leiste — 1:1-Anruf (`CallOverlay`) und Haus-Anruf
 * (`SpaceCallOverlay`) nutzen denselben.
 *
 * Vorher malten beide Overlays ihre sieben runden Knöpfe von Hand
 * (`p-4 rounded-full` + Fläche) und zogen Höhe, Rundung, Fokus-Ring und
 * Tap-Ziel aus eigenen Klassen — beim nächsten Umbau am Baustein wären sie
 * nicht mitgelaufen. Hier ist es ein `Button` (0.1.7) in der Größe `icon-lg`
 * (56 px), der nur die Medien-Fläche bekommt (0.1.27).
 *
 * Die Zustände kommen aus 0.1.27 „Ein Schalter auf Medien":
 *   off    — Medien-Fläche, dunkel durchscheinend, weisses Symbol
 *   on     — umgekehrt: helle Fläche, dunkles Symbol. KEIN Akzent-Blau; Blau
 *            ist die eine Haupt-Aktion, in dieser Leiste das Auflegen
 *   warn    — voll rot. NUR wo der eingeschaltete Zustand wirklich warnt
 *            (Mikro stumm, Kamera aus, Aufnahme läuft) — „dich hört gerade
 *            keiner" ist in jeder Anruf-App rot, das erfinden wir nicht neu
 *   hangup — Auflegen: keine Zustands-Fläche, sondern die Gefahr-Aktion
 *
 * Der Zustand hängt nie allein an der Farbe: das Symbol wechselt mit
 * (`MicOff`, `VideoOff`, `MonitorOff`), die Beschriftung sagt die Sache.
 */
export type CallControlState = 'off' | 'on' | 'warn' | 'hangup';

interface CallControlButtonProps extends Omit<ButtonHTMLAttributes<HTMLButtonElement>, 'onClick' | 'title' | 'disabled'> {
  /** Glyph, `aria-hidden` — die Bedeutung trägt `label`. */
  icon: ReactNode;
  /** Screenreader-Name; benennt die AKTION, nicht den Zustand. */
  label: string;
  onClick: (e: MouseEvent<HTMLButtonElement>) => void;
  state?: CallControlState;
  disabled?: boolean;
  /** Erklärung beim Überfahren (z.B. warum der Knopf gesperrt ist). */
  title?: string;
  /**
   * 4470: der Knopf öffnet ein Menü (0.1.33). Dann steht `label` als
   * versteckter Inhalt statt als `aria-label` — Android verwirft den
   * Attribut-Namen an einem Popup-Knopf (0.3, 3636).
   */
  popup?: boolean;
  /** 6864: 44 px instead of 56, for the one-row bar of a low window. */
  compact?: boolean;
}

// `ghost` bringt seine eigene Hover-Rückmeldung in Theme-Rollen mit
// (`hover:text-fg`, `active:bg-fg/15`) — die gehören nicht auf ein Videobild
// und werden hier vollständig überschrieben, sonst kippt das Symbol im
// Hell-Theme beim Überfahren auf dunkel.
//
// Der gesperrte Knopf bleibt ebenfalls auf der Medien-Fläche und wird nur
// abgeblendet (`disabled:opacity-50` aus dem Baustein) — `ghost` würde ihn
// beim Überfahren durchsichtig machen (`disabled:hover:bg-transparent`), und
// eine Theme-Fläche (`bg-surface`) hat auf einem Videobild nichts zu suchen.
const MEDIA_STATE: Record<'off' | 'on', string> = {
  off: `${MEDIA_SURFACE} ${MEDIA_SURFACE_HOVER} hover:text-white active:bg-black/75 disabled:hover:bg-black/60`,
  on: `${MEDIA_SURFACE_ON} ${MEDIA_SURFACE_ON_HOVER} hover:text-black active:bg-white/85 disabled:hover:bg-white`,
};

// forwardRef: als Auslöser eines Menüs (0.1.33) braucht der Knopf den Anker.
const CallControlButton = forwardRef<HTMLButtonElement, CallControlButtonProps>(function CallControlButton({
  icon,
  label,
  onClick,
  state = 'off',
  disabled,
  title,
  popup,
  compact,
  ...rest
}, ref) {
  const isDanger = state === 'warn' || state === 'hangup';
  return (
    <Button
      {...rest}
      ref={ref}
      // Warn-Zustand und Auflegen sind beide die volle Gefahr-Rolle des
      // Bausteins — nur der Auflegen-Knopf trägt zusätzlich den Schatten, der
      // ihn als die Haupt-Aktion der Leiste heraushebt.
      variant={isDanger ? 'danger' : 'ghost'}
      size={compact ? 'icon' : 'icon-lg'}
      onClick={onClick}
      disabled={disabled}
      aria-label={popup ? undefined : label}
      title={title}
      className={
        state === 'hangup'
          ? 'shadow-lg shadow-danger/30'
          : isDanger
          ? undefined
          : MEDIA_STATE[state]
      }
    >
      {popup && <span className="sr-only">{label}</span>}
      {icon}
    </Button>
  );
});

export default CallControlButton;
