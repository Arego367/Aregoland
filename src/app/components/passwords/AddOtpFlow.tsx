import { useEffect, useMemo, useRef, useState } from "react";
import { Camera, Check, ChevronRight, Info, KeyRound, Keyboard, MoveRight, ScanBarcode, Ticket, Image as ImageIcon, TriangleAlert, Wallet, X, type LucideIcon } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, DialogTitle, FullScreenDialog } from "../ui/AppDialog";
import Button from "../Button";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import TextField from "../TextField";
import ChoicePills from "../ChoicePills";
import CollapsibleSection from "../CollapsibleSection";
import MultiSelect from "../MultiSelect";
import InlineError from "../InlineError";
import SectionTile from "../SectionTile";
import ScannedElsewhereNotice from "../ScannedElsewhereNotice";
import OneTimeCode from "../OneTimeCode";
import { useCodeScanner } from "@/app/hooks/use-code-scanner";
import { showAppToast } from "@/app/lib/app-toast";
import { base32Decode, normalizeBase32 } from "@/app/lib/passwords/base32";
import {
  MigrationCollector,
  parseMigrationUri,
  parseOtpauthUri,
  type OtpAccount,
  type OtpRefusal,
} from "@/app/lib/passwords/otpauth";
import { TOTP_DEFAULTS, type OtpAlgorithm } from "@/app/lib/passwords/totp";
import { entryNameFor, hasOtpSecret, type PasswordEntry } from "@/app/lib/passwords/entries";
import { MAX_PKPASS_BYTES, readWalletFile, type PkpassRefusal, type PkpassResult } from "@/app/lib/passwords/pkpass";
import { normalizeCode, type VaultCode } from "@/app/lib/passwords/cards";
import { readQrFromPicture } from "@/app/lib/qr-picture";

/**
 * The ways a 2FA code comes into the vault (`Tresor-597.html` 5): one add
 * menu, ONE scanner for both `otpauth://` and Google's transfer, typing the key
 * by hand, and the transfer's selection list.
 *
 * Context `list` adds whole entries (and offers „Neues Passwort"); context
 * `form` hands one account back to the open entry form („Übernehmen").
 */

export type AddOtpContext = "list" | "form";

type Step =
  | { kind: "menu" }
  | { kind: "scan"; transfer: boolean }
  | { kind: "type" }
  | { kind: "found"; account: OtpAccount }
  | { kind: "guide" }
  | { kind: "select"; accounts: OtpAccount[]; refused: number }
  | { kind: "done"; count: number };

export interface AddOtpFlowProps {
  context: AddOtpContext;
  /** Present entries — for „schon im Tresor" in the transfer list. */
  entries: PasswordEntry[];
  onClose: () => void;
  /** List context only: „Neues Passwort". */
  onNewPassword?: () => void;
  /** One account with the name the person gave it. Returns false if it did not land (store full). */
  onAccount: (account: OtpAccount, name: string) => boolean;
  /** List context only: a whole transfer. Returns how many landed. */
  onImport?: (accounts: OtpAccount[]) => number;
  /** List context only (597ay): „Kundenkarte · Nummer eintippen". */
  onNewCard?: () => void;
  /** List context only (597bf): „Kundenkarte · Strichcode der Karte scannen". */
  onScanCard?: () => void;
  /** List context only (597ay): „Ticket · QR-Code vom Papier scannen". */
  onScanTicket?: () => void;
  /** List context only (597bh): a picture of a ticket held a QR code — fill the ticket form with it. */
  onTicketPicture?: (code: VaultCode) => void;
  /** List context only (597bg): a wallet file was read — fill the card or ticket form with it. */
  onWallet?: (result: Extract<PkpassResult, { ok: true }>) => void;
}

const WALLET_REFUSAL: Record<PkpassRefusal, string> = {
  not_a_pass: "passwords.walletNotAPass",
  no_code: "passwords.walletNoCode",
  code_not_shown: "passwords.walletCodeNotShown",
  mixed_bundle: "passwords.walletMixed",
};

const REFUSAL_KEY: Record<OtpRefusal, string> = {
  not_otp: "passwords.refusedNotOtp",
  no_secret: "passwords.refusedNoSecret",
  bad_secret: "passwords.refusedBadSecret",
  counter_based: "passwords.refusedCounter",
  unsupported: "passwords.refusedUnsupported",
};

function SheetHead({ title, onClose }: { title: string; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <div className="flex items-center justify-between">
      <DialogTitle className="text-lg font-bold">{title}</DialogTitle>
      <Button variant="ghost" size="icon" onClick={onClose} aria-label={t("common.close")}>
        <X size={20} aria-hidden="true" />
      </Button>
    </div>
  );
}

function MenuRow({ icon, title, hint, onClick }: { icon: LucideIcon; title: string; hint: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full min-h-[44px] flex items-center gap-3 rounded-xl p-2 text-start hover:bg-surface-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <SectionTile icon={icon} tone="blue" />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-medium text-fg">{title}</span>
        <span className="block text-xs text-fg-muted">{hint}</span>
      </span>
      <ChevronRight size={18} className="text-fg-muted shrink-0" aria-hidden="true" />
    </button>
  );
}

function GuideStep({ n, title, hint }: { n: number; title: string; hint: string }) {
  return (
    <div className="flex gap-3">
      <span className="w-7 h-7 rounded-full bg-accent-soft text-accent text-sm font-semibold flex items-center justify-center shrink-0" aria-hidden="true">
        {n}
      </span>
      <div>
        <p className="text-sm font-medium text-fg">{title}</p>
        <p className="text-xs text-fg-muted">{hint}</p>
      </div>
    </div>
  );
}

/** The camera, as a page of its own. One scanner reads both kinds of code. */
function ScanPage({
  transfer,
  onAccount,
  onTransfer,
  onType,
  onClose,
}: {
  transfer: boolean;
  onAccount: (account: OtpAccount) => void;
  onTransfer: (collector: MigrationCollector) => void;
  onType: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const collector = useRef(new MigrationCollector());
  const [progress, setProgress] = useState<{ read: number; total: number } | null>(null);
  const [refusal, setRefusal] = useState<string | null>(null);
  const restartRef = useRef<() => void>(() => {});

  const { scanning, cameraError, other, start, stop, restart } = useCodeScanner({
    regionId: "passwords-scan-region",
    expect: "otp",
    noCameraText: t("passwords.scanNoCamera"),
    onMatch: (result) => {
      if (result.type !== "otp") return;
      const part = parseMigrationUri(result.raw);
      if (part) {
        setRefusal(null);
        collector.current.add(part);
        if (collector.current.complete) {
          onTransfer(collector.current);
          return;
        }
        setProgress({ read: collector.current.read, total: collector.current.total });
        restartRef.current();
        return;
      }
      const single = parseOtpauthUri(result.raw);
      if (single.ok) {
        onAccount(single.account);
        return;
      }
      setRefusal(t(REFUSAL_KEY[single.reason]));
      restartRef.current();
    },
  });
  restartRef.current = restart;

  useEffect(() => {
    start();
    return () => stop();
    // Once per opening — `start`/`stop` are stable.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const message = progress
    ? t("passwords.scanTransferProgress", { read: progress.read, total: progress.total })
    : transfer
      ? t("passwords.scanTransferHint")
      : t("passwords.scanHint");

  return (
    <FullScreenDialog open onClose={onClose} title={t("passwords.scanTitle")}>
      <div className="space-y-4 max-w-lg mx-auto">
        {/* bg-black bleibt: das ist die Fläche, auf der das Kamerabild läuft — Inhalt, keine Theme-Fläche (0.1.27). */}
        <div id="passwords-scan-region" className="w-full aspect-square rounded-2xl overflow-hidden bg-black" />
        <p className={progress ? "text-sm font-semibold text-fg" : "text-sm text-fg-muted"}>{message}</p>
        <LiveRegion tone="assertive">
          {cameraError && <NoticeBox tone="warning">{cameraError}</NoticeBox>}
        </LiveRegion>
        <InlineError>{refusal}</InlineError>
        <ScannedElsewhereNotice result={other} onRetry={restart} />
        {!scanning && !cameraError && !other && <p className="sr-only">{t("passwords.scanStarting")}</p>}
        <Button variant="secondary" block onClick={onType}>
          <Keyboard size={16} aria-hidden="true" />
          {t("passwords.scanTypeInstead")}
        </Button>
      </div>
    </FullScreenDialog>
  );
}

const ALGORITHMS: { value: OtpAlgorithm; label: string }[] = [
  { value: "SHA1", label: "SHA-1" },
  { value: "SHA256", label: "SHA-256" },
  { value: "SHA512", label: "SHA-512" },
];

/** „Schlüssel eintippen": base32 with spaces ignored; the rest folded away. */
function TypeKeySheet({
  context,
  onSave,
  onClose,
}: {
  context: AddOtpContext;
  onSave: (account: OtpAccount, name: string) => boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState("");
  const [account, setAccount] = useState("");
  const [key, setKey] = useState("");
  const [digits, setDigits] = useState<"6" | "8">("6");
  const [period, setPeriod] = useState<"30" | "60">("30");
  const [algorithm, setAlgorithm] = useState<OtpAlgorithm>(TOTP_DEFAULTS.algorithm);
  const [more, setMore] = useState(false);
  const [nameError, setNameError] = useState<string | undefined>();
  const [keyError, setKeyError] = useState<string | undefined>();

  const save = () => {
    const secret = normalizeBase32(key);
    const nameOk = name.trim().length > 0;
    const keyOk = !!secret && (base32Decode(secret)?.length ?? 0) >= 10;
    setNameError(nameOk ? undefined : t("passwords.typeNameMissing"));
    setKeyError(keyOk ? undefined : key.trim() ? t("passwords.typeKeyBad") : t("passwords.typeKeyMissing"));
    if (!nameOk || !keyOk || !secret) return;
    onSave(
      {
        secret,
        account: account.trim(),
        issuer: name.trim(),
        algorithm,
        digits: digits === "8" ? 8 : 6,
        period: period === "60" ? 60 : 30,
      },
      name.trim(),
    );
  };

  const summary = t("passwords.typeMoreSummary", {
    digits,
    period,
    algorithm: ALGORITHMS.find((a) => a.value === algorithm)?.label ?? algorithm,
  });

  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-6 pt-2 space-y-4">
        <SheetHead title={t("passwords.typeTitle")} onClose={onClose} />
        <TextField label={t("passwords.typeService")} value={name} onChange={setName} placeholder={t("passwords.typeServicePlaceholder")} error={nameError} />
        <TextField label={t("passwords.typeAccount")} value={account} onChange={setAccount} placeholder={t("passwords.typeAccountPlaceholder")} />
        <TextField
          label={t("passwords.typeKey")}
          value={key}
          onChange={setKey}
          charwise
          placeholder="JBSW Y3DP EHPK 3PXP"
          autoCapitalize="characters"
          autoCorrect="off"
          spellCheck={false}
          autoComplete="off"
          hint={keyError ? undefined : t("passwords.typeKeyHint")}
          error={keyError}
        />
        <CollapsibleSection variant="inline" title={t("passwords.typeMore")} summary={summary} isOpen={more} onToggle={() => setMore((v) => !v)}>
          <div className="space-y-3 pt-2">
            <p className="text-xs text-fg-muted">{t("passwords.typeMoreHint")}</p>
            <div>
              <p className="text-xs font-medium text-fg-muted mb-1.5">{t("passwords.typeDigits")}</p>
              <ChoicePills
                ariaLabel={t("passwords.typeDigits")}
                options={[{ value: "6", label: "6" }, { value: "8", label: "8" }]}
                value={digits}
                onChange={setDigits}
              />
            </div>
            <div>
              <p className="text-xs font-medium text-fg-muted mb-1.5">{t("passwords.typePeriod")}</p>
              <ChoicePills
                ariaLabel={t("passwords.typePeriod")}
                options={[{ value: "30", label: "30 s" }, { value: "60", label: "60 s" }]}
                value={period}
                onChange={setPeriod}
              />
            </div>
            <div>
              <p className="text-xs font-medium text-fg-muted mb-1.5">{t("passwords.typeAlgorithm")}</p>
              <ChoicePills ariaLabel={t("passwords.typeAlgorithm")} options={ALGORITHMS} value={algorithm} onChange={setAlgorithm} />
            </div>
          </div>
        </CollapsibleSection>
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
          <Button className="flex-1" onClick={save}>{context === "form" ? t("passwords.take") : t("common.save")}</Button>
        </div>
      </div>
    </BottomSheet>
  );
}

/** „2FA-Code speichern" after a scan: name it, see the code it makes now. */
function FoundSheet({
  context,
  account,
  onSave,
  onClose,
}: {
  context: AddOtpContext;
  account: OtpAccount;
  onSave: (account: OtpAccount, name: string) => boolean;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(() => entryNameFor(account, ""));
  const [nameError, setNameError] = useState<string | undefined>();
  const secretRef = useMemo(() => () => account, [account]);
  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-6 pt-2 space-y-4">
        <SheetHead title={t("passwords.foundTitle")} onClose={onClose} />
        <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>{t("passwords.foundRecognised")}</NoticeBox>
        <TextField label={t("passwords.formName")} value={name} onChange={setName} error={nameError} />
        {account.account && <p className="text-xs text-fg-muted">{t("passwords.foundAccount", { account: account.account })}</p>}
        <div>
          <p className="text-xs font-medium text-fg-muted mb-1.5">{t("passwords.foundPreview")}</p>
          <OneTimeCode size="large" secretRef={secretRef} label={name || account.account} />
        </div>
        <div className="flex gap-3">
          <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
          <Button
            className="flex-1"
            onClick={() => {
              if (!name.trim()) {
                setNameError(t("passwords.typeNameMissing"));
                return;
              }
              onSave(account, name.trim());
            }}
          >
            {context === "form" ? t("passwords.take") : t("common.save")}
          </Button>
        </div>
      </div>
    </BottomSheet>
  );
}

/** „Welche sollen mit?" — what is already in the vault stands unticked. */
function SelectSheet({
  accounts,
  refused,
  entries,
  onImport,
  onClose,
}: {
  accounts: OtpAccount[];
  refused: number;
  entries: PasswordEntry[];
  onImport: (accounts: OtpAccount[]) => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [chosen, setChosen] = useState<number[]>(() =>
    accounts.map((a, i) => (hasOtpSecret(entries, a.secret) ? -1 : i)).filter((i) => i >= 0),
  );
  const options = accounts.map((a, i) => ({
    value: i,
    label: [
      entryNameFor(a, t("passwords.codeFallbackName")),
      a.account && a.account !== a.issuer ? a.account : "",
      hasOtpSecret(entries, a.secret) ? t("passwords.selectAlreadyThere") : "",
    ]
      .filter(Boolean)
      .join(" · "),
  }));
  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-6 pt-2 space-y-4">
        <SheetHead title={t("passwords.selectTitle")} onClose={onClose} />
        <p className="text-xs text-fg-muted">{t("passwords.selectFound", { count: accounts.length })}</p>
        {refused > 0 && (
          <NoticeBox tone="warning" icon={<TriangleAlert size={16} aria-hidden="true" />}>
            {t("passwords.selectRefused", { count: refused })}
          </NoticeBox>
        )}
        <MultiSelect form="list" ariaLabel={t("passwords.selectTitle")} options={options} value={chosen} onChange={setChosen} selectAll />
        <Button block disabled={!chosen.length} onClick={() => onImport(chosen.map((i) => accounts[i]))}>
          {t("passwords.selectTake", { count: chosen.length })}
        </Button>
      </div>
    </BottomSheet>
  );
}

export default function AddOtpFlow({ context, entries, onClose, onNewPassword, onAccount, onImport, onNewCard, onScanCard, onScanTicket, onTicketPicture, onWallet }: AddOtpFlowProps) {
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>({ kind: "menu" });
  const walletInput = useRef<HTMLInputElement>(null);
  const [walletRefusal, setWalletRefusal] = useState<string | null>(null);
  const pictureInput = useRef<HTMLInputElement>(null);
  const [pictureRefusal, setPictureRefusal] = useState<string | null>(null);

  const pickPicture = async (file: File | undefined) => {
    if (!file || !onTicketPicture) return;
    setPictureRefusal(null);
    const text = await readQrFromPicture(file);
    const code = text ? normalizeCode(text, "qr") : null;
    if (code) onTicketPicture(code);
    else setPictureRefusal(t("passwords.ticketPictureNoCode"));
  };

  const pickWallet = async (file: File | undefined) => {
    if (!file || !onWallet) return;
    setWalletRefusal(null);
    // Too big is no pass — not even read into memory.
    const result = file.size > MAX_PKPASS_BYTES ? ({ ok: false, reason: "not_a_pass" } as const) : await readWalletFile(new Uint8Array(await file.arrayBuffer()));
    if (result.ok) onWallet(result);
    else setWalletRefusal(t(WALLET_REFUSAL[result.reason]));
  };

  // Not stored (device store full): the sheet stays open with what was typed,
  // the toast says why and the storage card on the vault page stays (0.1.13).
  const refuseStore = () => showAppToast({ type: "danger", text: t("passwords.storeFailed") });

  const saveOne = (account: OtpAccount, name: string): boolean => {
    const ok = onAccount(account, name);
    if (ok) onClose();
    else refuseStore();
    return ok;
  };

  if (step.kind === "scan") {
    return (
      <ScanPage
        transfer={step.transfer}
        onClose={onClose}
        onType={() => setStep({ kind: "type" })}
        onAccount={(account) => setStep({ kind: "found", account })}
        onTransfer={(c) => {
          // In an entry's form only ONE code fits: a transfer lands in the list.
          if (context === "form" || !onImport) {
            const first = c.accounts[0];
            if (first) setStep({ kind: "found", account: first });
            return;
          }
          setStep({ kind: "select", accounts: c.accounts, refused: c.refused.length });
        }}
      />
    );
  }
  if (step.kind === "type") return <TypeKeySheet context={context} onSave={saveOne} onClose={onClose} />;
  if (step.kind === "found") {
    return <FoundSheet context={context} account={step.account} onSave={saveOne} onClose={onClose} />;
  }
  if (step.kind === "select" && onImport) {
    return (
      <SelectSheet
        accounts={step.accounts}
        refused={step.refused}
        entries={entries}
        onClose={onClose}
        onImport={(chosen) => {
          const count = onImport(chosen);
          if (count > 0) setStep({ kind: "done", count });
          else refuseStore();
        }}
      />
    );
  }
  if (step.kind === "done") {
    return (
      <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
        <div className="p-6 pt-2 space-y-4">
          <SheetHead title={t("passwords.doneTitle")} onClose={onClose} />
          <NoticeBox tone="accent" icon={<Check size={16} aria-hidden="true" />}>
            {t("passwords.doneBody", { count: step.count })}
          </NoticeBox>
          <NoticeBox tone="warning" icon={<TriangleAlert size={16} aria-hidden="true" />}>{t("passwords.doneCheck")}</NoticeBox>
          <Button block onClick={onClose}>{t("common.done")}</Button>
        </div>
      </BottomSheet>
    );
  }
  if (step.kind === "guide") {
    return (
      <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
        <div className="p-6 pt-2 space-y-4">
          <SheetHead title={t("passwords.guideTitle")} onClose={onClose} />
          <GuideStep n={1} title={t("passwords.guide1")} hint={t("passwords.guide1Hint")} />
          <GuideStep n={2} title={t("passwords.guide2")} hint={t("passwords.guide2Hint")} />
          <GuideStep n={3} title={t("passwords.guide3")} hint={t("passwords.guide3Hint")} />
          <Button block onClick={() => setStep({ kind: "scan", transfer: true })}>
            <Camera size={16} aria-hidden="true" />
            {t("passwords.addScan")}
          </Button>
        </div>
      </BottomSheet>
    );
  }

  // The menu.
  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-6 pt-2 space-y-3">
        <SheetHead title={t("passwords.addTitle")} onClose={onClose} />
        {context === "list" && onNewPassword && (
          <>
            <p className="text-xs font-semibold text-fg-muted">{t("passwords.addSectionPassword")}</p>
            <MenuRow icon={KeyRound} title={t("passwords.addNewPassword")} hint={t("passwords.addNewPasswordHint")} onClick={onNewPassword} />
          </>
        )}
        <p className="text-xs font-semibold text-fg-muted">{t("passwords.addSectionCode")}</p>
        <MenuRow icon={Camera} title={t("passwords.addScan")} hint={t("passwords.addScanHint")} onClick={() => setStep({ kind: "scan", transfer: false })} />
        <MenuRow icon={Keyboard} title={t("passwords.addType")} hint={t("passwords.addTypeHint")} onClick={() => setStep({ kind: "type" })} />
        {context === "list" && (
          <MenuRow icon={MoveRight} title={t("passwords.addTransfer")} hint={t("passwords.addTransferHint")} onClick={() => setStep({ kind: "guide" })} />
        )}
        {context === "list" && onNewCard && (
          <>
            <p className="text-xs font-semibold text-fg-muted">{t("passwords.addSectionCard")}</p>
            {onScanCard && <MenuRow icon={ScanBarcode} title={t("passwords.addCardScan")} hint={t("passwords.addCardScanHint")} onClick={onScanCard} />}
            <MenuRow icon={Keyboard} title={t("passwords.addCardType")} hint={t("passwords.addCardTypeHint")} onClick={onNewCard} />
          </>
        )}
        {context === "list" && onScanTicket && (
          <>
            <p className="text-xs font-semibold text-fg-muted">{t("passwords.addSectionTicket")}</p>
            <MenuRow icon={Ticket} title={t("passwords.addTicketScan")} hint={t("passwords.addTicketScanHint")} onClick={onScanTicket} />
            {onTicketPicture && (
              <>
                <MenuRow icon={ImageIcon} title={t("passwords.addTicketPicture")} hint={t("passwords.addTicketPictureHint")} onClick={() => pictureInput.current?.click()} />
                {/* verstecktes Datei-Feld, ausgelöst über die Zeile */}
                <input
                  ref={pictureInput}
                  type="file"
                  accept="image/*"
                  className="hidden"
                  data-testid="ticket-picture"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    void pickPicture(file);
                  }}
                />
                <InlineError>{pictureRefusal}</InlineError>
              </>
            )}
            {onWallet && (
              <>
                <MenuRow icon={Wallet} title={t("passwords.addTicketWallet")} hint={t("passwords.addTicketWalletHint")} onClick={() => walletInput.current?.click()} />
                {/* verstecktes Datei-Feld, ausgelöst über die Zeile */}
                <input
                  ref={walletInput}
                  type="file"
                  accept=".pkpass,.pkpasses,application/vnd.apple.pkpass,application/vnd.apple.pkpasses"
                  className="hidden"
                  data-testid="wallet-file"
                  onChange={(e) => {
                    const file = e.target.files?.[0];
                    e.target.value = "";
                    void pickWallet(file);
                  }}
                />
                <InlineError>{walletRefusal}</InlineError>
              </>
            )}
          </>
        )}
        <NoticeBox tone="info" icon={<Info size={16} aria-hidden="true" />}>{t("passwords.addMicrosoft")}</NoticeBox>
      </div>
    </BottomSheet>
  );
}
