/**
 * The guest's side of a Nest invitation in the Wolke (5739; designer order
 * 5594b, sheet Designer/In-Bau/Nest-Gast-einladen-Fassung2-5592.html
 * #bauvorlage; card 10 Cloud 10.77).
 *
 * At the top of the Wolke root:
 *  - one card per open offer — „Platz auf einem Nest" / „{Name} hat dich
 *    eingeladen." with „Ansehen" (the look of the Kreis group-invite row);
 *  - „Ansehen" opens a CenteredAlertDialog: Nest von · Platz für dich ·
 *    {Name} sieht …, with „Annehmen" (acceptNestInvite, 5738) and „Ablehnen"
 *    (answerNestInvite → the decline goes to the owner, 5737);
 *  - after „Annehmen": an accent notice „Du bist jetzt Gast …" (this view only);
 *  - a child does not confirm: its device takes the place by itself
 *    (retryHeldNestClaims, 5738) and the Wolke shows an info notice with
 *    „Ausblenden" (hidden on every own device, hideChildNestNotice).
 * A child's offer never shows the card — it is taken by itself.
 */
import { useCallback, useEffect, useState } from "react";
import { Check, Server } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "@/app/components/Button";
import NoticeBox from "@/app/components/NoticeBox";
import LiveRegion from "@/app/components/LiveRegion";
import InlineError from "@/app/components/InlineError";
import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from "@/app/components/ui/AppDialog";
import { formatBytes } from "@/app/lib/storage-limit";
import {
  acceptNestInvite, answerNestInvite, childNestNotices, hideChildNestNotice, openNestInvites,
  NEST_INVITES_EVENT, type HeldNestInvite, type NestAcceptResult,
} from "@/app/lib/nest/nest-invite";

interface View {
  offers: HeldNestInvite[];
  childNotices: HeldNestInvite[];
}

function read(): View {
  try {
    return { offers: openNestInvites().filter((h) => !h.child), childNotices: childNestNotices() };
  } catch {
    // The cards module is not up yet — nothing to show until the next change.
    return { offers: [], childNotices: [] };
  }
}

/** The text key for an accept that did not take the place; null: nothing to say (still running). */
function acceptFailureKey(r: NestAcceptResult): string | null {
  switch (r) {
    case "taken":
    case "busy":
      return null;
    case "held":
      return "cloud.nestInvite.failHeld";
    case "unreachable":
      return "cloud.nestInvite.failUnreachable";
    case "gone":
    case "no_invite":
      return "cloud.nestInvite.failGone";
    default:
      return "cloud.nestInvite.failOther";
  }
}

export default function NestInviteGuestView() {
  const { t } = useTranslation();
  const [view, setView] = useState<View>(read);
  const [open, setOpen] = useState<HeldNestInvite | null>(null);
  const [busy, setBusy] = useState(false);
  const [fail, setFail] = useState<string | null>(null);
  /** The owner's name of the place accepted in this view — the accent notice. */
  const [accepted, setAccepted] = useState<string | null>(null);

  useEffect(() => {
    const refresh = () => setView(read());
    refresh();
    window.addEventListener(NEST_INVITES_EVENT, refresh);
    return () => window.removeEventListener(NEST_INVITES_EVENT, refresh);
  }, []);

  const nameOf = (h: HeldNestInvite): string => String(h.ownerName || "") || t("cloud.nestInvite.someone");

  const close = useCallback(() => {
    if (busy) return;
    setOpen(null);
    setFail(null);
  }, [busy]);

  const accept = async () => {
    if (!open || busy) return;
    setBusy(true);
    setFail(null);
    let r: NestAcceptResult;
    try {
      r = await acceptNestInvite(open.id);
    } catch {
      r = "unreachable";
    }
    setBusy(false);
    if (r === "taken") {
      setAccepted(nameOf(open));
      setOpen(null);
      setView(read());
      return;
    }
    const key = acceptFailureKey(r);
    if (key) setFail(t(key, { name: nameOf(open) }));
    if (r === "gone" || r === "no_invite") setView(read());
  };

  const decline = () => {
    if (!open || busy) return;
    answerNestInvite(open.id, "declined");
    setOpen(null);
    setFail(null);
    setView(read());
  };

  // 5969: ONE root in every state (0.1.64, Bauform B). An early return of a
  // bare LiveRegion beside this <div> swapped the node when the first offer
  // came, and the „accepted" region inside was mounted anew. Empty, the root
  // only drops its spacing; the region below stands from the first render.
  const empty = !view.offers.length && !view.childNotices.length && !accepted;
  const name = open ? nameOf(open) : "";

  return (
    <div className={empty ? undefined : "mb-4 space-y-3"} data-nest-invite-guest="">
      {view.childNotices.map((h) => (
        <NoticeBox key={`child-${h.id}`} tone="info" className="space-y-2">
          <p>{t("cloud.nestInvite.childNotice", { name: nameOf(h) })}</p>
          <div className="flex justify-end">
            <Button variant="secondary" size="sm" onClick={() => { hideChildNestNotice(h.id); setView(read()); }}>
              {t("cloud.nestPage.attentionHide")}
            </Button>
          </div>
        </NoticeBox>
      ))}
      {view.offers.map((h) => (
        <div key={h.id} className="rounded-2xl bg-surface-2 border border-line px-4 py-3 space-y-2" data-nest-invite={h.id}>
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <p className="text-sm font-medium text-fg truncate">{t("cloud.nestInvite.title")}</p>
              <p className="text-xs text-fg-muted mt-0.5">{t("cloud.nestInvite.from", { name: nameOf(h) })}</p>
            </div>
            <Button
              size="sm"
              className="shrink-0"
              aria-label={t("cloud.nestInvite.viewAria", { name: nameOf(h) })}
              onClick={() => { setFail(null); setOpen(h); }}
            >
              {t("cloud.nestInvite.view")}
            </Button>
          </div>
        </div>
      ))}
      <LiveRegion tone="polite">
        {accepted && (
          <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
            <p>{t("cloud.nestInvite.accepted", { name: accepted })}</p>
          </NoticeBox>
        )}
      </LiveRegion>

      <CenteredAlertDialog open={open !== null} onOpenChange={(o) => { if (!o) close(); }} size="sm">
        {open && (
          <div>
            <div className="flex justify-center mb-4">
              <div className="bg-accent-soft p-4 rounded-2xl">
                <Server size={32} className="text-accent" aria-hidden="true" />
              </div>
            </div>
            <AlertDialogTitle className="text-lg font-bold text-fg text-center mb-2">{t("cloud.nestInvite.title")}</AlertDialogTitle>
            <AlertDialogDescription className="text-sm text-fg-muted text-center leading-relaxed mb-4">
              {t("cloud.nestInvite.dialogBody", { name })}
            </AlertDialogDescription>
            <dl className="text-sm bg-surface-2 rounded-xl border border-line divide-y divide-line mb-6">
              <div className="flex justify-between gap-3 px-4 py-2.5">
                <dt className="text-fg-muted shrink-0">{t("cloud.nestInvite.nestOf")}</dt>
                <dd className="text-fg font-medium text-end">{name}</dd>
              </div>
              {/* Always shown (designer 5739e): the Nest resolves its default share
                  when it opens the place (places.js `add`, Nest 1.48+), so a real
                  offer always carries the size the guest gets. */}
              <div className="flex justify-between gap-3 px-4 py-2.5">
                <dt className="text-fg-muted shrink-0">{t("cloud.nestInvite.share")}</dt>
                <dd className="text-fg font-medium text-end">{typeof open.share === "number" && open.share > 0 ? formatBytes(open.share) : "–"}</dd>
              </div>
              <div className="flex justify-between gap-3 px-4 py-2.5">
                <dt className="text-fg-muted shrink-0">{t("cloud.nestInvite.sees", { name })}</dt>
                <dd className="text-fg font-medium text-end">{t("cloud.nestInvite.seesWhat")}</dd>
              </div>
            </dl>
            <InlineError id="nest-invite-fail" className="mb-3">{fail}</InlineError>
            <div className="flex flex-col gap-2">
              <Button block onClick={() => { void accept(); }} disabled={busy} aria-describedby={fail ? "nest-invite-fail" : undefined}>
                {t("common.accept")}
              </Button>
              <Button variant="secondary" block onClick={decline} disabled={busy}>
                {t("common.reject")}
              </Button>
            </div>
          </div>
        )}
      </CenteredAlertDialog>
    </div>
  );
}
