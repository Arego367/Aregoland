/**
 * NestSection — what is left of the old Nest section of the Geräte page.
 *
 * 4225y (sheet Nest-Wolke-4225.html, designer 4225ae): „Dein Nest" left the
 * Geräte page. The Nest has its own page in the Wolke (cloud/NestPage.tsx),
 * Fotos / Videos / Dokumente have theirs (cloud/NestAreaPage.tsx), the capture
 * switches stand on this device's page (cloud/NestCapture.tsx). Two cards
 * keep living here, used elsewhere now:
 *   * NestStorageAddCard — the Nest's address („Nest hinzufügen" page),
 *   * NestRecoveryCard — Konto-Rettung (its own page from „Was im Nest liegt").
 */
import { useCallback, useEffect, useRef, useState } from "react";
import { CircleCheck, TriangleAlert, Plus, Loader2, Trash2, LifeBuoy, EyeOff, Download, Printer, RefreshCw, Clock } from "lucide-react";
import { getLocalEudiProof } from "@/app/auth/eudi-recovery";
import { refreshRecoveryDepositIfStale } from "@/app/lib/nest/nest-recovery";
import { ACCOUNT_PROOF_FP_EVENT, adoptRecoveryKey, getAccountProofRecord } from "@/app/auth/account-proof-fp";
import { ACCOUNT_PROOF_PENDING_EVENT, pendingState, withdrawPendingKey, type PendingState } from "@/app/auth/account-proof-pending";
import { formatDate } from "@/app/lib/clock-format";
import RecoveryRenewDialog from "./RecoveryRenewDialog";
import { depositRecoveryCopyIfStale, dropRecoveryCopy, type DepositOutcome } from "@/app/auth/recovery-copy-deposit";
import { newRecoveryKey, recoveryWordsShown, type NewRecoveryKey } from "@/app/lib/crypto/recovery-key";
import { downloadQrTilePng, printQrTile } from "@/app/lib/qr-image";
import QrCodeTile from "../QrCodeTile";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import StatusCard, { type StatusTone } from "../StatusCard";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import Button from "../Button";
import { whenCards } from "@/app/lib/core/app-core";
import ActionRow from "../ActionRow";
import TextField from "../TextField";
import ReadoutField from "../ReadoutField";

type TFn = (key: string, opts?: Record<string, unknown>) => string;

/** Karte zum Hinzufügen einer neuen Nest-Speicher-Adresse. */
export function NestStorageAddCard({ t, onAdd, existing, title }: {
  t: TFn; onAdd: (url: string) => string | null; existing: number;
  /** 4225y: the card's name on the „Nest hinzufügen" page („Adresse des Nests"). */
  title?: string;
}) {
  const [open, setOpen] = useState(existing === 0);
  const [draft, setDraft] = useState("");
  const [error, setError] = useState<string | null>(null);

  const add = () => {
    const err = onAdd(draft);
    if (err) { setError(err); return; }
    setDraft("");
    setError(null);
  };

  return (
    <CollapsibleSection
      variant="card"
      title={title ?? t("settings.nestStorageAddCardTitle")}
      subtitle={existing === 0 ? t("settings.nestStorageNone") : t("settings.nestStorageAddCardSubtitle")}
      leading={<SectionTile icon={Plus} tone="indigo" />}
      isOpen={open}
      onToggle={() => setOpen((o) => !o)}
    >
      <div className="p-3 space-y-3">
        <NoticeBox tone="info">{t("settings.nestStorageHint")}</NoticeBox>
        <div className="space-y-1.5">
          {/* Der Fehler haengt am Feld (0.1.37) statt als Hinweisbox darunter —
              `aria-invalid` und `aria-describedby` setzt der Baustein selbst.
              Die Adress-Tastatur kommt ueber `inputMode`; eine Form `url` gibt
              es bewusst nicht. */}
          <div className="flex items-end gap-2">
            <TextField
              id="nest-storage-url"
              inputMode="url"
              spellCheck={false}
              value={draft}
              onChange={(v) => { setDraft(v); if (error) setError(null); }}
              onKeyDown={(e) => { if (e.key === "Enter") { e.preventDefault(); add(); } }}
              label={t("settings.nestStorageAddLabel")}
              placeholder={t("settings.nestStoragePlaceholder")}
              error={error ?? undefined}
              size="sm"
              className="flex-1 min-w-0"
            />
            <Button
              variant="primary"
              size="sm"
              onClick={add}
              disabled={!draft.trim()}
              aria-label={t("settings.nestStorageAdd")}
              className="shrink-0"
            >
              <Plus size={16} aria-hidden="true" />
              {t("settings.nestStorageAdd")}
            </Button>
          </div>
        </div>
      </div>
    </CollapsibleSection>
  );
}

/**
 * Konto-Rettung — the way back when every device is lost (867; recovery key
 * since 5356t, sheet Nest-Umbau-Fassung3-5148.html, Aras Q1155/Q1369).
 *
 * The rescue is the sealed copy at Aregoland (`recovery-copy-deposit.ts`): the
 * account secret and the Nest addresses, sealed to the account's recovery
 * PUBLIC key; every device of the profile deposits it by itself. The key
 * itself — 7 words, the same as a QR code — is made here and shown ONCE:
 * right after „Rettung hinterlegen" (later „Neuen Schlüssel erzeugen"). After
 * „Verbergen", leaving the page or closing it, it is gone from this device
 * for good; only the line „Dieses Gerät zeigt ihn nicht noch einmal …" stays.
 *
 * States: checking (the server's answer to a deposit), none (no key, or the
 * person removed the rescue — 5356bu: the server takes no copy then), ok,
 * failed (not reachable). „Rettung entfernen" deletes the copy at our server
 * and marks it off; „Rettung hinterlegen" resumes with the same key.
 * „Neuen Schlüssel erzeugen" → „Neu vergeben" (5356cp, Aras 5356ck) opens
 * `RecoveryRenewDialog`: with the old key the new one holds at once; without
 * it, it waits 7 days on every device (5356x). While it waits, the state card
 * says „Neuer Schlüssel gilt ab …" and the device that made it may take it
 * back; after an own device's „Nein" it says „Neuer Schlüssel gestoppt".
 * Struktur A: `CollapsibleSection variant="card"` +
 * `SectionTile`, innen `StatusCard`/`NoticeBox`/`QrCodeTile`/`ReadoutField`/
 * `Button`/`ActionRow`.
 */
export function NestRecoveryCard({ t, isOpen, onToggle, endpointKey, asPage = false }: {
  t: TFn; isOpen: boolean; onToggle: () => void;
  /** 4225y (designer 4225ae): its own page — the content open, nothing to fold. */
  asPage?: boolean;
  /** All entered Nest addresses as one string — the copy carries them, so a change asks again. */
  endpointKey: string;
}) {
  /** The key just made — only in memory, only until „Verbergen" or the page goes. */
  const [shown, setShown] = useState<NewRecoveryKey | null>(null);
  const [asWords, setAsWords] = useState(false);
  const [hasKey, setHasKey] = useState(false);
  const [status, setStatus] = useState<CopyStatus>("checking");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pending, setPending] = useState<PendingState>({ state: "none" });
  const [renewOpen, setRenewOpen] = useState(false);
  const qrRef = useRef<HTMLDivElement | null>(null);

  const ask = useCallback(async (opts: { resume?: boolean } = {}) => {
    await whenCards();
    const key = getAccountProofRecord()?.v === 2;
    setHasKey(key);
    if (!key) { setStatus("none"); return; }
    setPending(await pendingState().catch((): PendingState => ({ state: "none" })));
    setStatus("checking");
    setStatus(statusOf(await depositRecoveryCopyIfStale({ force: true, ...opts })));
  }, []);

  useEffect(() => {
    if (!isOpen) {
      // Closing forgets the key for good and drops old messages.
      setShown(null);
      setAsWords(false);
      setError(null);
      return;
    }
    let alive = true;
    void (async () => {
      await whenCards();
      if (!alive) return;
      await ask();
    })();
    return () => { alive = false; };
    // `endpointKey`: other Nest addresses → the copy is sealed again.
  }, [isOpen, endpointKey, ask]);

  // A pending key stopped, withdrawn or in force on another device, or the
  // record replaced: the state card follows while the page stands.
  useEffect(() => {
    if (!isOpen) return;
    const again = () => { void pendingState().then(setPending, () => {}); setHasKey(getAccountProofRecord()?.v === 2); };
    window.addEventListener(ACCOUNT_PROOF_PENDING_EVENT, again);
    window.addEventListener(ACCOUNT_PROOF_FP_EVENT, again);
    return () => {
      window.removeEventListener(ACCOUNT_PROOF_PENDING_EVENT, again);
      window.removeEventListener(ACCOUNT_PROOF_FP_EVENT, again);
    };
  }, [isOpen]);

  /** The new key from „Neu vergeben": shown once, like after „Rettung hinterlegen". */
  const renewed = async (key: NewRecoveryKey, waiting: boolean) => {
    setRenewOpen(false);
    setShown(key);
    setAsWords(false);
    setError(null);
    // With the old key the record changed: the copy is sealed to the new key.
    // A waiting key changes nothing at Aregoland until it holds.
    if (!waiting) await ask();
    else setPending(await pendingState().catch((): PendingState => ({ state: "none" })));
  };

  /** „Neuen Schlüssel zurücknehmen": only the device that made it; the old key holds on. */
  const withdraw = async () => {
    setBusy(true);
    setError(null);
    try {
      if (await withdrawPendingKey()) {
        setShown(null);
        setPending(await pendingState().catch((): PendingState => ({ state: "none" })));
      } else {
        setError(t("settings.nestRecoveryCopyFailed"));
      }
    } catch {
      setError(t("settings.nestRecoveryCopyFailed"));
    } finally {
      setBusy(false);
    }
  };

  /** „Rettung hinterlegen": a new key where none stands, else the same key again after „Entfernen". */
  const store = async () => {
    setBusy(true);
    setError(null);
    try {
      await whenCards();
      const rec = getAccountProofRecord();
      if (rec?.v === 2) {
        await ask({ resume: true });
        return;
      }
      const key = await newRecoveryKey();
      // An account still on the written-down proof (v:1): this device's proof
      // opens its commit, so the key takes its place (5356o).
      const taken = adoptRecoveryKey(key, null, rec?.v === 1 ? getLocalEudiProof() : null);
      if (taken === "kept") {
        setError(t("settings.nestRecoveryKeyKept"));
        await ask();
        return;
      }
      setShown(key);
      setAsWords(false);
      // 5356bx: with a key the vault on the Nest goes.
      void refreshRecoveryDepositIfStale();
      await ask({ resume: true });
    } catch {
      setError(t("settings.nestRecoveryCopyFailed"));
    } finally {
      setBusy(false);
    }
  };

  const refresh = async () => {
    setBusy(true);
    setError(null);
    try {
      await ask();
    } catch {
      setError(t("settings.nestRecoveryCopyFailed"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      if (await dropRecoveryCopy()) {
        setShown(null);
        setStatus("none");
      } else {
        setError(t("settings.nestRecoveryRemoveFailed"));
      }
    } catch {
      setError(t("settings.nestRecoveryRemoveFailed"));
    } finally {
      setBusy(false);
    }
  };

  const STATUS_TEXT: Record<CopyStatus, { tone: StatusTone; ok: boolean; title: string; hint: string }> = {
    checking: { tone: "neutral", ok: false, title: "nestRecoveryStateChecking", hint: "nestRecoveryCopyCheckingHint" },
    none:     { tone: "warning", ok: false, title: "nestRecoveryStateNone", hint: "nestRecoveryStateNoneHint" },
    failed:   { tone: "neutral", ok: false, title: "nestRecoveryStateUnknown", hint: "nestRecoveryCopyUnreachableHint" },
    ok:       { tone: "accent",  ok: true,  title: "nestRecoveryStateOk", hint: "nestRecoveryCopyOkHint" },
  };
  const view = STATUS_TEXT[status];
  const SUBTITLE: Record<CopyStatus, string> = {
    checking: "nestRecoverySubtitleChecking", none: "nestRecoverySubtitleNone", failed: "nestRecoveryStateUnknown", ok: "nestRecoverySubtitleOk",
  };
  const subtitle = t(`settings.${SUBTITLE[status]}`);
  const words = shown ? recoveryWordsShown(shown.words) : "";

  const body = (
      <div className="p-3 space-y-3">
        <NoticeBox tone="info">{t("settings.nestRecoveryKeyHint")}</NoticeBox>

        {/* Live: the change „wird geprüft" → „steht"/„fehlt" is the only answer after a tap. */}
        <div role="status" aria-live="polite" aria-busy={status === "checking" || busy}>
          {pending.state === "waiting" ? (
            <StatusCard
              tone="accent"
              icon={<Clock size={20} aria-hidden="true" />}
              title={t("settings.nestRecoveryWaitTitle", { date: formatDate(pending.until, { day: "numeric", month: "long" }) })}
              description={t("settings.nestRecoveryWaitHint")}
            />
          ) : pending.state === "stopped" ? (
            <StatusCard
              tone="warning"
              icon={<TriangleAlert size={20} aria-hidden="true" />}
              title={t("settings.nestRecoveryStoppedTitle")}
              description={t("settings.nestRecoveryStoppedHint")}
            />
          ) : (
          <StatusCard
            tone={view.tone}
            icon={status === "checking"
              ? <Loader2 size={20} className="animate-spin" aria-hidden="true" />
              : view.ok
                ? <CircleCheck size={20} aria-hidden="true" />
                : <TriangleAlert size={20} aria-hidden="true" />}
            title={t(`settings.${view.title}`)}
            description={t(`settings.${view.hint}`)}
          />
          )}
        </div>

        {pending.state === "waiting" && pending.mine && (
          <Button variant="secondary" size="sm" block disabled={busy} onClick={() => void withdraw()}>
            {t("settings.nestRecoveryWithdraw")}
          </Button>
        )}

        {/* The key — shown once, right after it was made. */}
        {shown ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg-muted px-1">{t("settings.nestRecoveryKeyLabel")}</p>
            {asWords ? (
              <ReadoutField id="nest-recovery-words" value={words} label={t("settings.nestRecoveryKeyWords")} rows={2} />
            ) : (
              <>
                <QrCodeTile
                  ref={qrRef}
                  value={shown.qr}
                  ariaLabel={t("settings.nestRecoveryKeyQrAria")}
                  maxWidthClass="max-w-[200px]"
                  className="mx-auto"
                />
                <div className="flex gap-2">
                  <Button variant="secondary" size="sm" className="flex-1" onClick={() => downloadQrTilePng(qrRef.current, "Aregoland-Wiederherstellungs-Schluessel.png")}>
                    <Download size={16} aria-hidden="true" />
                    {t("qrScreen.saveAsImage")}
                  </Button>
                  <Button variant="secondary" size="sm" className="flex-1" onClick={() => printQrTile(qrRef.current, t("settings.nestRecoveryKeyLabel"))}>
                    <Printer size={16} aria-hidden="true" />
                    {t("common.print")}
                  </Button>
                </div>
              </>
            )}
            <div className="flex items-center gap-2 pt-1">
              <Button variant="secondary" size="sm" aria-expanded className="shrink-0" onClick={() => { setShown(null); setAsWords(false); }}>
                <EyeOff size={16} aria-hidden="true" />
                {t("settings.nestRecoveryHide")}
              </Button>
              <Button variant="secondary" size="sm" className="shrink-0 ms-auto" onClick={() => setAsWords((w) => !w)}>
                {asWords ? t("settings.nestRecoveryAsQr") : t("settings.nestRecoveryAsWords")}
              </Button>
            </div>
            <p className="text-xs text-fg-muted px-1 pt-1">
              {asWords ? t("settings.nestRecoveryKeyWordsHint") : t("settings.nestRecoveryKeyQrHint")} {t("settings.nestRecoveryKeyOnce")}
            </p>
          </div>
        ) : hasKey ? (
          <div className="space-y-2">
            <p className="text-xs font-medium text-fg-muted px-1">{t("settings.nestRecoveryKeyLabel")}</p>
            <p className="text-xs text-fg-muted px-1">{t("settings.nestRecoveryKeyGone")}</p>
          </div>
        ) : null}

        {/* Present from the start (0.1.64): errors come only after a tap. */}
        <LiveRegion tone="assertive" className="space-y-3">
          {error && <NoticeBox tone="warning"><p>{error}</p></NoticeBox>}
        </LiveRegion>

        <Button variant="primary" size="sm" block onClick={() => void (status === "none" ? store() : refresh())} disabled={busy || status === "checking"}>
          {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <LifeBuoy size={16} aria-hidden="true" />}
          {status === "none" ? t("settings.nestRecoveryStore") : t("settings.nestRecoveryRefresh")}
        </Button>

        {hasKey && (
          <>
            <SettingsCardDivider />
            <ActionRow
              icon={<RefreshCw size={16} aria-hidden="true" />}
              iconTone="accent"
              title={t("settings.nestRecoveryRenewTitle")}
              subtitle={t("settings.nestRecoveryRenewSubtitle")}
              actionLabel={t("settings.nestRecoveryRenew")}
              disabled={busy}
              onAction={() => { setError(null); setRenewOpen(true); }}
            />
          </>
        )}

        {hasKey && status !== "none" && (
          <>
            <ActionRow
              icon={<Trash2 size={16} aria-hidden="true" />}
              iconTone="danger"
              title={t("settings.nestRecoveryRemoveTitle")}
              subtitle={t("settings.nestRecoveryRemoveSubtitle")}
              actionLabel={t("settings.nestRecoveryRemove")}
              actionVariant="danger"
              disabled={busy}
              onAction={() => void remove()}
            />
          </>
        )}

        <RecoveryRenewDialog open={renewOpen} pending={pending} onClose={() => setRenewOpen(false)} onRenewed={(key, waiting) => void renewed(key, waiting)} />
      </div>
  );
  if (asPage) return <div className="bg-surface rounded-2xl border border-line">{body}</div>;
  return (
    <CollapsibleSection
      variant="card"
      title={t("settings.nestRecoveryTitle")}
      subtitle={subtitle}
      leading={<SectionTile icon={LifeBuoy} tone="amber" />}
      isOpen={isOpen}
      onToggle={onToggle}
    >
      {body}
    </CollapsibleSection>
  );
}

type CopyStatus = "checking" | "none" | "failed" | "ok";

function statusOf(out: DepositOutcome): CopyStatus {
  if (out === "deposited" || out === "current") return "ok";
  if (out === "off" || out === "nothing") return "none";
  return "failed";
}


/** Schmale Trennlinie zwischen Einstellungen und einer Aktion darunter. */
function SettingsCardDivider() {
  return <div className="border-t border-line -mx-3" />;
}
