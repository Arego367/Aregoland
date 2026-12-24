import { Bluetooth, Ear, Headphones, Volume2 } from 'lucide-react';
import { useTranslation } from "@/i18n/react";
import AppMenu, { type AppMenuAction } from './AppMenu';
import CallControlButton from './CallControlButton';
import { callAudioControl } from '@/app/lib/call-audio-route';
import type { CallAudioRoute, CallAudioRouteId, CallAudioRoutes } from '@/app/lib/native/bridge';

const ROUTE_ICON: Record<CallAudioRouteId, typeof Volume2> = {
  bluetooth: Bluetooth,
  wired: Headphones,
  earpiece: Ear,
  speaker: Volume2,
};

/**
 * The call's sound output in the call bar (4470) — 1:1 call and house call.
 *
 * ONE button of the bar (`CallControlButton`, 0.1.27); its glyph is the route
 * that plays now (Bluetooth, headphones, ear, loudspeaker), so the state never
 * hangs on colour alone. Light („on“) only while the loudspeaker plays — like
 * the speaker switch before; a headset or the earpiece is the normal call.
 *
 *  - only earpiece and loudspeaker there: one tap switches („Lautsprecher an/aus“)
 *  - a headset there: the menu (0.1.33) lists what is there now, a check mark
 *    on the one that plays; it follows a headset that comes or goes
 *  - fewer than two: no button
 */
export default function CallAudioRouteButton({
  state,
  onSelect,
  compact,
}: {
  state: CallAudioRoutes | null;
  onSelect: (route: CallAudioRouteId) => void;
  /** 6864: the small button of a low window's bar. */
  compact?: boolean;
}) {
  const { t } = useTranslation();
  const control = callAudioControl(state);
  if (control.kind === 'none' || !state) return null;

  const current = state.current ?? state.routes[0].id;
  const CurrentIcon = ROUTE_ICON[current];
  const glyph = <CurrentIcon size={24} aria-hidden="true" />;
  const onState = current === 'speaker' ? 'on' : 'off';

  if (control.kind === 'toggle') {
    return (
      <CallControlButton
        compact={compact}
        icon={glyph}
        onClick={() => onSelect(control.to)}
        state={onState}
        label={current === 'speaker' ? t('call.speakerOff') : t('call.speakerOn')}
      />
    );
  }

  const nameOf = (r: CallAudioRoute) =>
    r.id === 'bluetooth' && r.name
      ? t('call.audioRoute.bluetoothNamed', { name: r.name })
      : t(`call.audioRoute.${r.id}`);
  const currentRoute = state.routes.find((r) => r.id === current) ?? { id: current };
  const actions: AppMenuAction[] = state.routes.map((r) => ({
    id: r.id,
    label: nameOf(r),
    icon: ROUTE_ICON[r.id],
    active: r.id === current,
    onClick: () => onSelect(r.id),
  }));

  return (
    <AppMenu
      label={t('call.audioRoute.heading')}
      side="top"
      align="center"
      // Über dem Anruf-Fenster (z-[100]) — wie das Menü im Fragen-Blatt (556).
      contentClassName="z-[111]"
      trigger={(
        <CallControlButton
          popup
          compact={compact}
          icon={glyph}
          onClick={() => {}}
          state={onState}
          label={t('call.audioRoute.choose', { route: nameOf(currentRoute) })}
        />
      )}
      actions={actions}
    />
  );
}
