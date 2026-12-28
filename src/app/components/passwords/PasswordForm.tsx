import { useMemo, useState } from "react";
import { saveStopped } from "../refusal-in-view";
import { Dices, ShieldCheck, Trash2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { ConfirmDialog, FullScreenDialog } from "../ui/AppDialog";
import Button from "../Button";
import TextField from "../TextField";
import AddEntryButton from "../AddEntryButton";
import ActionRow from "../ActionRow";
import OneTimeCode from "../OneTimeCode";
import GeneratorSheet from "./GeneratorSheet";
import AddOtpFlow from "./AddOtpFlow";
import type { OtpAccount } from "@/app/lib/passwords/otpauth";
import type { PasswordEntry, PasswordEntryInput } from "@/app/lib/passwords/entries";

/**
 * New / edit entry (`Tresor-597.html` 4). Only the name is required; the
 * refusal stands at the field (0.1.56). The 2FA code is added through the same
 * ways as from the list, without „Neues Passwort". Deleting only from here,
 * behind the two-stage delete question.
 */
export default function PasswordForm({
  entry,
  entries,
  onSave,
  onDelete,
  onClose,
}: {
  /** `null` = new entry. */
  entry: PasswordEntry | null;
  entries: PasswordEntry[];
  /** Returns false if the store did not take it — the form then stays open. */
  onSave: (input: PasswordEntryInput) => boolean;
  onDelete?: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const [name, setName] = useState(entry?.name ?? "");
  const [username, setUsername] = useState(entry?.username ?? "");
  const [password, setPassword] = useState(entry?.password ?? "");
  const [url, setUrl] = useState(entry?.url ?? "");
  const [note, setNote] = useState(entry?.note ?? "");
  const [otp, setOtp] = useState<OtpAccount | undefined>(entry?.otp);
  const [nameError, setNameError] = useState<string | undefined>();
  const [generatorOpen, setGeneratorOpen] = useState(false);
  const [addOtpOpen, setAddOtpOpen] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);
  // A new key remounts the password field so a generated value stands visible.
  const [passwordFieldKey, setPasswordFieldKey] = useState(0);
  const otpRef = useMemo(() => () => otp, [otp]);

  const save = () => {
    if (!name.trim()) {
      setNameError(t("passwords.formNameMissing"));
      saveStopped();
      return;
    }
    onSave({ name, username, password, url, note, otp });
  };

  return (
    <FullScreenDialog
      open
      onClose={onClose}
      title={entry ? t("passwords.formEditTitle") : t("passwords.formNewTitle")}
    >
      <div className="space-y-4 max-w-2xl mx-auto pb-4">
        <TextField
          label={t("passwords.formName")}
          value={name}
          onChange={(v) => {
            setName(v);
            if (nameError && v.trim()) setNameError(undefined);
          }}
          placeholder={t("passwords.formNamePlaceholder")}
          error={nameError}
          required
        />
        <TextField label={t("passwords.formUser")} value={username} onChange={setUsername} autoComplete="off" />
        <div className="space-y-2">
          <TextField
            key={passwordFieldKey}
            form="password"
            label={t("passwords.formPassword")}
            value={password}
            onChange={setPassword}
            autoComplete="new-password"
            defaultRevealed={passwordFieldKey > 0}
          />
          <Button variant="soft" size="sm" onClick={() => setGeneratorOpen(true)}>
            <Dices size={15} aria-hidden="true" />
            {t("passwords.generatorTitle")}
          </Button>
        </div>
        <TextField
          label={t("passwords.formUrl")}
          value={url}
          onChange={setUrl}
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
          placeholder={t("passwords.formUrlPlaceholder")}
        />
        <TextField form="multiline" label={t("passwords.formNote")} value={note} onChange={setNote} rows={3} />

        <div className="space-y-2">
          <p className="flex items-center gap-1.5 text-xs font-semibold text-fg-muted">
            <ShieldCheck size={14} aria-hidden="true" />
            {t("passwords.formCodeSection")}
          </p>
          {otp ? (
            <div className="flex items-center gap-2 rounded-xl border border-line bg-surface p-2">
              <div className="flex-1 min-w-0 ps-1">
                <p className="text-sm font-medium text-fg truncate">{otp.account || name || t("passwords.codeFallbackName")}</p>
                <p className="text-xs text-fg-muted">{t("passwords.formCodeRuns", { digits: otp.digits, period: otp.period })}</p>
              </div>
              <OneTimeCode size="row" secretRef={otpRef} label={name || otp.issuer} />
              <Button variant="ghost" size="icon" onClick={() => setOtp(undefined)} aria-label={t("passwords.formCodeRemove")}>
                <Trash2 size={17} aria-hidden="true" />
              </Button>
            </div>
          ) : (
            <AddEntryButton label={t("passwords.formCodeAdd")} block onClick={() => setAddOtpOpen(true)} />
          )}
        </div>

        {entry && onDelete && (
          <ActionRow
            icon={<Trash2 size={18} aria-hidden="true" />}
            iconTone="danger"
            title={t("passwords.deleteTitle")}
            subtitle={t("passwords.deleteHint")}
            actionLabel={t("passwords.delete")}
            actionVariant="danger"
            onAction={() => setConfirmDelete(true)}
          />
        )}

        <div className="flex gap-3 pt-2">
          <Button variant="secondary" className="flex-1" onClick={onClose}>{t("common.cancel")}</Button>
          <Button className="flex-1" onClick={save}>{t("common.save")}</Button>
        </div>
      </div>

      {generatorOpen && (
        <GeneratorSheet
          open
          onClose={() => setGeneratorOpen(false)}
          onTake={(value) => {
            setPassword(value);
            setPasswordFieldKey((k) => k + 1);
            setGeneratorOpen(false);
          }}
        />
      )}
      {addOtpOpen && (
        <AddOtpFlow
          context="form"
          entries={entries}
          onClose={() => setAddOtpOpen(false)}
          onAccount={(account, codeName) => {
            setOtp(account);
            if (!name.trim()) setName(codeName);
            return true;
          }}
        />
      )}
      {entry && onDelete && (
        <ConfirmDialog
          open={confirmDelete}
          onOpenChange={setConfirmDelete}
          title={t("passwords.deleteConfirmTitle", { name: entry.name })}
          description={entry.otp ? `${t("passwords.deleteConfirmBody")} ${t("passwords.deleteConfirmBodyCode")}` : t("passwords.deleteConfirmBody")}
          confirmLabel={t("passwords.delete")}
          variant="delete"
          onConfirm={onDelete}
        />
      )}
    </FullScreenDialog>
  );
}
