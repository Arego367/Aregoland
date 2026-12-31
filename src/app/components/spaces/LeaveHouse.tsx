import { useState } from "react";
import { LogOut } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import type { HouseRefusal } from "@/app/lib/house-refused";
import { startSpaceLeave } from "@/app/lib/space-leave-sync";
import { purgeSpaceData } from "@/app/lib/space-purge";
import Button from "../Button";
import { ConfirmDialog } from "../ui/AppDialog";

/**
 * The member leaves (3386): the signed leave request goes to the founder and the
 * admins (`space-leave-sync.ts`, it waits until one of them is reachable), and
 * the house is cleared on this device at once — exactly as on a received
 * removal (card 6.99: house data, keys, channels, calendar; the Haus binding
 * goes, a profile card says it left). The founder sees the reason instead of
 * the button: a Haus does not lose its founder by leaving.
 *
 * `refused` (5530ip): out of a house whose server refuses this person. The
 * words do not promise that the founder is told, and somebody the house's own
 * list no longer names gets it off the device all the same.
 */
export default function LeaveHouse({ space, founder = false, refused = null }: {
  space: { id: string; name: string };
  founder?: boolean;
  refused?: HouseRefusal["why"] | null;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (founder) {
    return <p className="text-xs text-fg-muted leading-relaxed">{t('hausSettings.leaveFounder')}</p>;
  }

  const leave = async () => {
    setBusy(true);
    setError(null);
    try {
      const result = await startSpaceLeave(space.id);
      if (result !== "parked" && !(refused && result === "not-member")) {
        setError(t(result === "not-member" ? 'hausSettings.leaveNotMember' : 'hausSettings.leaveFailed'));
        return;
      }
      // The request is parked and on its way; the house goes here at once.
      await purgeSpaceData(space.id);
      setOpen(false);
    } catch {
      setError(t('hausSettings.leaveFailed'));
    } finally {
      setBusy(false);
    }
  };

  const description = !refused ? t('hausSettings.leaveDesc')
    : refused === "banned" ? t('hausSettings.leaveRefusedDesc')
      : `${t('hausSettings.leaveRefusedDesc')} ${t('hausSettings.leaveRefusedBack')}`;

  return (
    <>
      <Button variant="soft" tone="danger" block onClick={() => { setError(null); setOpen(true); }}>
        <LogOut size={16} aria-hidden="true" />
        {t('hausSettings.leave')}
      </Button>
      <ConfirmDialog
        open={open}
        onOpenChange={(o) => { if (!busy) setOpen(o); }}
        size="md"
        title={t('hausSettings.leaveTitle', { name: space.name })}
        description={description}
        confirmLabel={t('hausSettings.leave')}
        cancelLabel={t('common.cancel')}
        variant="delete"
        finalDescription={t('hausSettings.leaveFinal', { name: space.name })}
        busy={busy}
        closeOnConfirm={false}
        error={error}
        onConfirm={() => { void leave(); }}
      />
    </>
  );
}
