/**
 * NestGuestsCard — „Gäste" on the Nest page (5354a, sheet
 * Designer/In-Bau/Nest-Umbau-Fassung3-5148.html; the invitation 5354g, sheet
 * Designer/In-Bau/Nest-Gast-einladen-Fassung2-5592.html; card 10 10.83).
 *
 * Collapsed card after „Ordner auf diesem Gerät": the guest places of this
 * Nest (name, space, online — nothing of their content, 5148p §E), „Höchstens
 * so viele Gäste" 0..ceiling (the ceiling is the Nest version's, 5) and „Gast
 * einladen". The button opens the form inside the card: „Wen lädst du ein?"
 * (own contacts and own children not yet guests here) and „Platz für {Name}"
 * (starts at the Nest's default share: an equal part of the limit). Picking an
 * own child makes the place a child's place by itself, with the sentence that
 * says so — no switch. „Einladen" opens the place on THIS Nest and hands the
 * offer to the carrier (nest-invite.ts `inviteToNest`, 5737).
 *
 * Only the owner's door answers the list (`GET /nest/guests`); on a guest
 * place, an older Nest or one out of reach the card is not shown.
 */
import { useCallback, useEffect, useMemo, useState } from "react";
import { ChevronRight, User, Users } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import i18n from "@/i18n/i18n";
import { getNestByteTransport, type NestGuestRow, type NestGuestsView } from "@/app/lib/nest/nest-byte-transport";
import { NEST_INVITES_SENT_EVENT, inviteToNest, sentNestInvites } from "@/app/lib/nest/nest-invite";
import { contactPersonRows } from "@/app/lib/person-picker";
import { loadLinkedChildPersons } from "@/app/lib/guardian-children";
import { ownShareableName, resolveKnownMemberName } from "@/app/lib/app-helpers";
import { loadIdentity } from "@/app/auth/identity";
import AddEntryButton from "../AddEntryButton";
import Button from "../Button";
import CollapsibleSection from "../CollapsibleSection";
import InlineError from "../InlineError";
import LiveRegion from "../LiveRegion";
import NoticeBox from "../NoticeBox";
import SectionTile from "../SectionTile";
import SelectField from "../SelectField";
import { CapacityInput, bytesToCapacity, capacityToBytes, type CapacityUnit } from "./CredProviderFields";
import { guestCandidates, guestInviteSlot, guestLine, guestRoomFree, guestSeats, inviteRefusalKey, leavingDate, type GuestCandidate } from "./nest-state";

export default function NestGuestsCard({ nestUrl, formatStorage }: { nestUrl: string; formatStorage: (bytes: number) => string }) {
  const { t } = useTranslation();
  const transport = useMemo(() => getNestByteTransport(), []);
  const [view, setView] = useState<NestGuestsView | null>(null);
  const [open, setOpen] = useState(false);
  const [maxBusy, setMaxBusy] = useState(false);
  const [maxFailed, setMaxFailed] = useState(false);

  const read = useCallback(() => {
    void transport.fetchNestGuests(nestUrl).then((v) => { if (v) setView(v); });
  }, [transport, nestUrl]);
  useEffect(() => {
    read();
    window.addEventListener(NEST_INVITES_SENT_EVENT, read);
    return () => window.removeEventListener(NEST_INVITES_SENT_EVENT, read);
  }, [read]);
  // Opened: read again, and while an invitation waits, every 15 s (a child's place comes by itself).
  const waiting = !!view?.guests.some((g) => g.state === "invited");
  useEffect(() => {
    if (!open) return;
    read();
    if (!waiting) return;
    const id = window.setInterval(read, 15_000);
    return () => window.clearInterval(id);
  }, [open, waiting, read]);

  // ── The form (5354g) ──
  const [formOpen, setFormOpen] = useState(false);
  const [pick, setPick] = useState<string | null>(null);
  const [share, setShare] = useState<{ value: string; unit: CapacityUnit }>({ value: "", unit: "GB" });
  const [sending, setSending] = useState(false);
  /** 5354p: the reason line's key when the Nest refused the invitation. */
  const [sendFailed, setSendFailed] = useState<string | null>(null);
  // ── Ending a place (5354p, Aras Q1344) ──
  const [ending, setEnding] = useState<NestGuestRow | null>(null);
  const [endBusy, setEndBusy] = useState(false);
  const [endFailed, setEndFailed] = useState(false);

  const myId = loadIdentity()?.deviceId ?? "";
  const people = useMemo((): { list: GuestCandidate[]; samePerson: (a: string, b: string) => boolean } => {
    if (!formOpen) return { list: [], samePerson: () => false };
    const rows = contactPersonRows();
    const children = loadLinkedChildPersons();
    const childOf = (id: string) => children.some((c) => c.deviceIds.some((d) => rows.samePerson(d, id)));
    const list: GuestCandidate[] = rows.rows.map((c) => ({
      deviceId: c.deviceId,
      name: resolveKnownMemberName(c.deviceId, myId) ?? c.displayName ?? t("menschen.unknownLabel"),
      child: childOf(c.deviceId),
    }));
    // An own child that is no contact row still may get a place.
    for (const c of children) {
      const id = c.deviceIds[0];
      if (id && !list.some((p) => c.deviceIds.some((d) => rows.samePerson(d, p.deviceId)))) {
        list.push({ deviceId: id, name: resolveKnownMemberName(id, myId) ?? c.displayName ?? t("menschen.unknownLabel"), child: true });
      }
    }
    return { list, samePerson: rows.samePerson };
  }, [formOpen, myId, t]);
  const candidates = useMemo(() => {
    if (!view) return [];
    const base = nestUrl.replace(/\/+$/, "");
    const offered = sentNestInvites().filter((s) => s.nest.replace(/\/+$/, "") === base).map((s) => s.contactDeviceId);
    return guestCandidates(people.list, view, offered, people.samePerson)
      .sort((a, b) => a.name.localeCompare(b.name, i18n.language));
  }, [view, people, nestUrl]);
  const chosen = candidates.find((c) => c.deviceId === pick) ?? null;

  if (!view) return null;

  const seats = guestSeats(view);
  const slot = guestInviteSlot(view);
  const free = guestRoomFree(view);
  const startShare = () => {
    const d = view.defaultShare ?? (free != null ? Math.floor(free / 2) : null);
    setShare(d != null && d > 0 ? bytesToCapacity(d) : { value: "", unit: "GB" });
  };
  const openForm = () => { setEnding(null); setFormOpen(true); setPick(null); setSendFailed(null); startShare(); };
  const openEnd = (g: NestGuestRow) => { closeForm(); setEndFailed(false); setEnding(g); };
  const endPlace = async () => {
    if (!ending) return;
    setEndBusy(true);
    setEndFailed(false);
    const ok = await transport.removeNestPlace(nestUrl, ending.id);
    setEndBusy(false);
    if (!ok) { setEndFailed(true); return; }
    setEnding(null);
    read();
  };
  const closeForm = () => { setFormOpen(false); setPick(null); setSendFailed(null); };

  const shareBytes = capacityToBytes(share.value, share.unit);
  const shareError = shareBytes != null && free != null && shareBytes > free
    ? t("cloud.nestPage.inviteShareTooBig", { size: formatStorage(free) })
    : null;
  const canSend = !!chosen && shareBytes != null && shareBytes > 0 && !shareError && !sending;

  const send = async () => {
    if (!chosen || shareBytes == null) return;
    setSending(true);
    setSendFailed(null);
    const r = await inviteToNest({
      contactDeviceId: chosen.deviceId, name: chosen.name, child: chosen.child, share: Math.floor(shareBytes),
      ownerName: ownShareableName(), ownerDeviceId: myId, nest: nestUrl,
    }).catch(() => ({ ok: false as const, reason: "failed" as const }));
    setSending(false);
    if (!r.ok) { setSendFailed(inviteRefusalKey(r.reason)); read(); return; }
    closeForm();
    read();
  };

  const setMax = async (n: number) => {
    setMaxBusy(true);
    setMaxFailed(false);
    const v = await transport.pushNestGuestsMax(nestUrl, n);
    setMaxBusy(false);
    if (v) setView(v); else setMaxFailed(true);
  };

  const day = (ms: number) => leavingDate(ms, i18n.language);

  return (
    <CollapsibleSection
      variant="card"
      title={t("cloud.nestPage.guestsTitle")}
      subtitle={t("cloud.nestPage.guestsSubtitle", { n: seats, max: view.guestsMax })}
      leading={<SectionTile icon={Users} tone="teal" />}
      isOpen={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="p-3 space-y-3" data-testid="nest-guests-card">
        <p className="text-xs text-fg-muted px-1">{t("cloud.nestPage.guestsIntro")}</p>
        {view.guests.length > 0 && (
          <ul className="divide-y divide-line">
            {view.guests.map((g) => {
              const inner = (
                <>
                  <div className="w-9 h-9 rounded-full flex items-center justify-center shrink-0 bg-icon-teal-soft text-icon-teal">
                    <User size={16} aria-hidden="true" />
                  </div>
                  <div className="min-w-0 flex-1 text-start">
                    <div className="text-sm font-medium text-fg truncate">{g.name}</div>
                    <div className="text-xs text-fg-muted truncate">{guestLine(g, t, formatStorage, day)}</div>
                  </div>
                </>
              );
              // 5354p: a place not yet ended is a button — a tap opens the box to end it.
              return (
                <li key={g.id} className="flex items-center gap-3 py-2 min-h-[44px]">
                  {g.leavingUntil == null ? (
                    <button type="button" onClick={() => openEnd(g)} aria-expanded={ending?.id === g.id}
                      className="flex items-center gap-3 w-full min-h-[44px] rounded focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent">
                      {inner}
                      <ChevronRight size={18} className="text-fg-muted shrink-0 rtl-mirror" aria-hidden="true" />
                    </button>
                  ) : inner}
                </li>
              );
            })}
          </ul>
        )}
        {ending ? (
          <div className="space-y-3 rounded-2xl bg-surface-2 border border-line p-3" data-testid="nest-guest-end">
            <p className="text-sm text-fg">
              {ending.state === "invited"
                ? t("cloud.nestPage.guestEndInvited", { name: ending.name })
                : t("cloud.nestPage.guestEndActive", { name: ending.name })}
            </p>
            <LiveRegion tone="assertive">
              {endFailed && <InlineError>{t("cloud.nestPage.relaySaveFailed")}</InlineError>}
            </LiveRegion>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={() => setEnding(null)} disabled={endBusy}>{t("common.cancel")}</Button>
              <Button variant="danger" className="flex-1" onClick={endPlace} disabled={endBusy} aria-busy={endBusy}>
                {ending.state === "invited" ? t("cloud.nestPage.guestWithdraw") : t("cloud.nestPage.guestEnd")}
              </Button>
            </div>
          </div>
        ) : formOpen ? (
          <div className="space-y-3 rounded-2xl bg-surface-2 border border-line p-3" data-testid="nest-guest-invite-form">
            <SelectField<string>
              label={t("cloud.nestPage.inviteWho")}
              value={pick}
              onChange={(id) => { setPick(id); setSendFailed(null); }}
              options={candidates.map((c) => ({ value: c.deviceId, label: c.name }))}
              placeholder={t("cloud.nestPage.invitePick")}
              disabled={sending}
            />
            {chosen && (
              <>
                <CapacityInput
                  value={share.value}
                  unit={share.unit}
                  onValue={(value) => setShare((cur) => ({ ...cur, value }))}
                  onUnit={(unit) => setShare((cur) => ({ ...cur, unit }))}
                  label={t("cloud.nestPage.inviteShare", { name: chosen.name })}
                  placeholder={t("cloud.nestPage.limitPlaceholder")}
                  help={`${free != null ? `${t("cloud.nestPage.inviteFree", { size: formatStorage(free) })} ` : ""}${t("cloud.nestPage.inviteShareHint", { name: chosen.name })}`}
                  error={shareError}
                />
                {chosen.child && <NoticeBox tone="info">{t("cloud.nestPage.inviteChild", { name: chosen.name })}</NoticeBox>}
              </>
            )}
            <LiveRegion tone="assertive">
              {sendFailed && <InlineError>{t(sendFailed)}</InlineError>}
            </LiveRegion>
            <div className="flex gap-2">
              <Button variant="secondary" className="flex-1" onClick={closeForm} disabled={sending}>{t("common.cancel")}</Button>
              <Button className="flex-1" onClick={send} disabled={!canSend} aria-busy={sending}>{t("cloud.nestPage.inviteSend")}</Button>
            </div>
          </div>
        ) : (
          <>
            <div className="space-y-1">
              <SelectField<string>
                label={t("cloud.nestPage.guestsMaxLabel")}
                value={String(view.guestsMax)}
                onChange={(v) => void setMax(Number(v))}
                options={Array.from({ length: view.ceiling + 1 }, (_, i) => ({ value: String(i), label: String(i) }))}
                disabled={maxBusy}
                size="sm"
              />
              <p className="text-xs text-fg-muted px-1">{t("cloud.nestPage.guestsMaxHint", { max: view.ceiling })}</p>
            </div>
            <LiveRegion tone="assertive">
              {maxFailed && <InlineError>{t("cloud.nestPage.relaySaveFailed")}</InlineError>}
            </LiveRegion>
            {/* 5354p (Aras Q1342/Q1345): no seat free → a clear notice where the button stood, nobody has to go. */}
            {slot === "button" && <AddEntryButton label={t("cloud.nestPage.guestInvite")} onClick={openForm} />}
            {slot === "full" && <NoticeBox tone="accent">{t("cloud.nestPage.guestsFull", { max: view.guestsMax })}</NoticeBox>}
            {slot === "over" && <NoticeBox tone="accent">{t("cloud.nestPage.guestsOver", { count: seats, max: view.guestsMax })}</NoticeBox>}
            {slot === "none" && <NoticeBox tone="accent">{t("cloud.nestPage.guestsNone")}</NoticeBox>}
            {slot === "noneWith" && <NoticeBox tone="accent">{t("cloud.nestPage.guestsNoneWith", { count: seats })}</NoticeBox>}
          </>
        )}
      </div>
    </CollapsibleSection>
  );
}
