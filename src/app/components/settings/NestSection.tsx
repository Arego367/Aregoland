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
import { useCallback, useEffect, useState } from "react";
import { CircleCheck, TriangleAlert, Plus, Loader2, Trash2, RefreshCw, LifeBuoy, Eye, EyeOff } from "lucide-react";
import { ensureLocalEudiProof, formatEudiProofValue } from "@/app/auth/eudi-recovery";
import { checkRecoveryHealth, depositRecoveryVault, dropRecoveryVault, getDepositState, renewRecoveryProof, type RecoveryDepositState, type RecoveryHealth } from "@/app/lib/nest/nest-recovery";
import CollapsibleSection from "../CollapsibleSection";
import SectionTile from "../SectionTile";
import StatusCard, { type StatusTone } from "../StatusCard";
import NoticeBox from "../NoticeBox";
import LiveRegion from "../LiveRegion";
import Button from "../Button";
import { cardsReady, whenCards } from "@/app/lib/core/app-core";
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
 * Konto-Rettung (867, Loch 2) — der Weg zurück, wenn das EINZIGE Gerät weg ist.
 *
 * Der Nest-Zugang hängt am Konto-Geheimnis, und das liegt nur auf den Geräten.
 * Ohne diese Karte endet jeder Geräte-Verlust in einem leeren Neustart: die Daten
 * liegen auf dem Nest, aber niemand kommt mehr an sie heran. Hier hinterlegt der
 * Besitzer Konto-Anker + Konto-Geheimnis VERSCHLOSSEN auf seinem eigenen Nest —
 * der Schlüssel dazu kommt aus seinem EUDI-Nachweis und bleibt bei ihm. Das Nest
 * hält einen Umschlag, den es selbst nicht öffnen kann.
 *
 * Der Nachweis steht bewusst NICHT offen da (Schulter-Mitleser): erst auf Tipp
 * sichtbar. Er ist das einzige Stück, das der Mensch selbst aufheben muss.
 * Struktur A: `CollapsibleSection variant="card"` + `SectionTile`, innen
 * `StatusCard`/`NoticeBox`/`Button`/`ActionRow`.
 */
export function NestRecoveryCard({ t, isOpen, onToggle, endpointKey, asPage = false }: {
  t: TFn; isOpen: boolean; onToggle: () => void;
  /** 4225y (designer 4225ae): its own page — the content open, nothing to fold. */
  asPage?: boolean;
  /** Alle eingetragenen Nest-Adressen als ein String — ändert sie sich, wird der
   *  Stand neu geprüft (sonst behauptete die Karte „trägt", obwohl auf einem neu
   *  eingetragenen Nest nichts liegt). */
  endpointKey: string;
}) {
  const [proof, setProof] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [health, setHealth] = useState<RecoveryHealth | null>(null);
  // 3835l: the memo is the core's (cards module, after the first paint).
  const [deposit, setDeposit] = useState<RecoveryDepositState | null>(() => (cardsReady() ? getDepositState() : null));
  const [error, setError] = useState<string | null>(null);
  const [conflict, setConflict] = useState(false);

  // Der Nachweis wird erst beim Aufklappen erzeugt — wer die Karte nie öffnet,
  // bekommt auch keinen ungefragt angelegt.
  useEffect(() => {
    if (!isOpen) {
      // Beim Zuklappen alles zurücksetzen. Der Nachweis darf beim nächsten
      // Aufklappen nicht schon offen dastehen (Schulter-Mitleser), und eine alte
      // Fehler-/Konflikt-Meldung wäre dann schlicht falsch.
      setRevealed(false);
      setError(null);
      setConflict(false);
      setHealth(null);
      return;
    }
    const p = ensureLocalEudiProof();
    setProof(formatEudiProofValue(p.value, p.source));
    let alive = true;
    void whenCards().then(() => { if (alive) setDeposit(getDepositState()); });
    checkRecoveryHealth()
      .then((h) => { if (alive) setHealth(h.health); })
      // Bricht die Prüfung ab, bleibt der Zustand „unbekannt" — NIE „alles gut".
      .catch(() => { if (alive) setHealth("unknown"); });
    return () => { alive = false; };
    // `endpointKey`: kommt eine Nest-Adresse dazu, während die Karte offen ist,
    // muss der Stand neu geprüft werden — sonst behauptet sie weiter „trägt",
    // obwohl auf dem neuen Nest nichts liegt.
  }, [isOpen, endpointKey]);

  /** Stand neu erfragen — nach jeder Aktion, die etwas verändert hat. */
  const reloadHealth = useCallback(async () => {
    setDeposit(getDepositState());
    try {
      setHealth((await checkRecoveryHealth()).health);
    } catch {
      setHealth("unknown");
    }
  }, []);

  const store = async (replace = false) => {
    setBusy(true);
    setError(null);
    setConflict(false);
    try {
      const res = await depositRecoveryVault({ replace });
      // Auf dem Nest liegt schon eine Rettung mit einem ANDEREN Nachweis (z.B.
      // von einem zweiten Gerät). Nicht überschreiben — fragen. Sonst wäre der
      // anderswo aufgeschriebene Nachweis still wertlos.
      if (res.conflicts.length) setConflict(true);
      else if (!res.ok) setError(t("settings.nestRecoveryFailed"));
      // Teil-Erfolg ist kein Erfolg: ein nicht erreichtes Nest hält weiter einen
      // alten Stand. Das muss stehen, sonst hält der Mensch alles für erledigt.
      else if (res.failed.length) setError(t("settings.nestRecoveryPartial", { count: res.failed.length }));
      await reloadHealth();
    } catch {
      setError(t("settings.nestRecoveryFailed"));
    } finally {
      setBusy(false);
    }
  };

  /** Frischen Nachweis vergeben — der alte gilt danach nicht mehr. */
  const renew = async () => {
    setBusy(true);
    setError(null);
    setConflict(false);
    try {
      const res = await renewRecoveryProof();
      if (!res.ok || !res.proof) {
        setError(t("settings.nestRecoveryFailed"));
      } else {
        // Den zurückgegebenen Nachweis anzeigen, NICHT den aus dem Speicher —
        // schlug das Schreiben still fehl (voller Speicher), stünde dort noch
        // der alte, und der Mensch schriebe den falschen ab.
        setProof(formatEudiProofValue(res.proof.value, res.proof.source));
        setRevealed(true); // Der neue Nachweis MUSS aufgeschrieben werden.
        // Auf einem nicht erreichten Nest liegt weiter die ALTE Rettung — der
        // alte Nachweis öffnet sie dort also noch. Genau das darf nicht
        // untergehen, sonst hält der Mensch den alten für tot.
        if (res.failed.length) setError(t("settings.nestRecoveryRenewPartial", { count: res.failed.length }));
        await reloadHealth();
      }
    } catch {
      setError(t("settings.nestRecoveryFailed"));
    } finally {
      setBusy(false);
    }
  };

  const remove = async () => {
    setBusy(true);
    setError(null);
    try {
      const res = await dropRecoveryVault();
      if (res.ok) {
        setDeposit(null);
        setHealth("none");
      } else {
        // Nicht als „gelöscht" darstellen: auf einem nicht erreichten Nest liegt
        // der Tresor mit dem Konto-Geheimnis weiter.
        setError(t("settings.nestRecoveryRemovePartial", { count: res.failed.length }));
        await reloadHealth();
      }
    } catch {
      setError(t("settings.nestRecoveryFailed"));
    } finally {
      setBusy(false);
    }
  };


  // Der angezeigte Zustand kommt aus der ECHTEN Nachfrage beim Nest, nicht aus
  // dem eigenen Merker. Solange die Antwort aussteht (`null`), gilt bewusst
  // „wird geprüft" — nie vorschnell grün: eine falsche Entwarnung fällt erst auf,
  // wenn der Weg zurück gebraucht wird, und dann ist es zu spät.
  const status: RecoveryHealth | "checking" =
    health ?? (deposit == null ? "none" : "checking");
  const STATUS_TEXT: Record<RecoveryHealth | "checking", { tone: StatusTone; ok: boolean; key: string }> = {
    checking: { tone: "neutral", ok: false, key: "Checking" },
    none:     { tone: "warning", ok: false, key: "None" },
    stale:    { tone: "warning", ok: false, key: "Stale" },
    missing:  { tone: "danger",  ok: false, key: "Missing" },
    partial:  { tone: "warning", ok: false, key: "Partial" },
    unknown:  { tone: "neutral", ok: false, key: "Unknown" },
    ok:       { tone: "accent",  ok: true,  key: "Ok" },
  };
  const view = STATUS_TEXT[status];
  const subtitle = t(`settings.nestRecoverySubtitle${view.key}`);

  const body = (
      <div className="p-3 space-y-3">
        <NoticeBox tone="info">{t("settings.nestRecoveryHint")}</NoticeBox>

        {/* Live-Bereich: Ein Screenreader bekommt den Wechsel „wird geprüft" →
            „steht"/„fehlt" sonst gar nicht mit — die Karte ist die einzige
            Rückmeldung nach dem Hinterlegen. */}
        <div role="status" aria-live="polite" aria-busy={status === "checking" || busy}>
          <StatusCard
            tone={view.tone}
            icon={status === "checking"
              ? <Loader2 size={20} className="animate-spin" aria-hidden="true" />
              : view.ok
                ? <CircleCheck size={20} aria-hidden="true" />
                : <TriangleAlert size={20} aria-hidden="true" />}
            title={t(`settings.nestRecoveryState${view.key}`)}
            description={t(`settings.nestRecoveryState${view.key}Hint`, { count: deposit?.urls.length ?? 0 })}
          />
        </div>

        {/* Der Nachweis — das einzige Stück, das der Mensch selbst aufheben muss. */}
        <div className="space-y-1.5">
          {!(revealed && proof) && (
            <p className="text-xs font-medium text-fg-muted px-1">{t("settings.nestRecoveryProofLabel")}</p>
          )}
          {revealed && proof ? (
            <>
              {/* Ablesefeld (0.1.46) statt eines gesperrten Textfeldes: hier wird
                  nichts getippt. Der Nachweis ist in Gruppen geschrieben — die
                  feste Schrittweite haelt sie beim Abschreiben lesbar, und der
                  Kopier-Knopf gehoert dem Baustein (die Seite hatte ihn samt
                  eigenem `copied`-Zustand nachgebaut). */}
              <ReadoutField
                id="nest-recovery-proof"
                value={proof}
                label={t("settings.nestRecoveryProofLabel")}
              />
              <div className="flex items-center gap-2 pt-1">
                <Button
                  variant="ghost"
                  size="sm"
                  aria-expanded
                  aria-controls="nest-recovery-proof"
                  onClick={() => setRevealed(false)}
                  className="shrink-0"
                >
                  <EyeOff size={16} aria-hidden="true" />
                  {t("settings.nestRecoveryHide")}
                </Button>
              </div>
            </>
          ) : (
            <Button
              variant="secondary"
              size="sm"
              aria-expanded={false}
              aria-controls="nest-recovery-proof"
              onClick={() => setRevealed(true)}
            >
              <Eye size={16} aria-hidden="true" />
              {t("settings.nestRecoveryReveal")}
            </Button>
          )}
          <p className="text-xs text-fg-muted px-1 pt-1">{t("settings.nestRecoveryProofHint")}</p>
        </div>

        {/* Ansage-Bereich steht vorher schon da (0.1.64): Fehler und Konflikt kommen
            erst nach dem Hinterlegen. Der Konflikt-Satz steht hier, seine Knöpfe unten. */}
        <LiveRegion tone="assertive" className="space-y-3">
          {error && <NoticeBox tone="warning"><p>{error}</p></NoticeBox>}
          {conflict && (
            <NoticeBox tone="warning">
              <p>{t("settings.nestRecoveryConflict")}</p>
            </NoticeBox>
          )}
        </LiveRegion>

        {conflict ? (
          <div className="space-y-2">
            <Button variant="danger" size="sm" block onClick={() => void store(true)} disabled={busy}>
              {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <LifeBuoy size={16} aria-hidden="true" />}
              {t("settings.nestRecoveryConflictReplace")}
            </Button>
            <Button variant="ghost" size="sm" block onClick={() => setConflict(false)} disabled={busy}>
              {t("common.cancel")}
            </Button>
          </div>
        ) : (
          <Button variant="primary" size="sm" block onClick={() => void store()} disabled={busy}>
            {busy ? <Loader2 size={16} className="animate-spin" aria-hidden="true" /> : <LifeBuoy size={16} aria-hidden="true" />}
            {status === "none" ? t("settings.nestRecoveryStore") : t("settings.nestRecoveryRefresh")}
          </Button>
        )}

        {deposit && (
          <>
            <SettingsCardDivider />
            {/* Nach dem Entfernen eines Geräts wechselt der Konto-Schlüssel (685),
                die Rettung wird aber unter dem BISHERIGEN Nachweis aufgefrischt.
                Wer den kennt, käme also weiter heran. Ein frischer Nachweis
                schneidet das ab — kostet aber neues Aufschreiben, darum nie
                automatisch. */}
            <ActionRow
              icon={<RefreshCw size={16} aria-hidden="true" />}
              iconTone="accent"
              title={t("settings.nestRecoveryRenewTitle")}
              subtitle={t("settings.nestRecoveryRenewSubtitle")}
              actionLabel={t("settings.nestRecoveryRenew")}
              disabled={busy}
              onAction={() => void renew()}
            />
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


/** Schmale Trennlinie zwischen Einstellungen und einer Aktion darunter. */
function SettingsCardDivider() {
  return <div className="border-t border-line -mx-3" />;
}
