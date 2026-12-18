/**
 * 5527g — THE PAGE „HAUS-SPEICHER“ OF A MAIN NODE (designer order 5527p
 * point 6, Aras Q1787: the button at the node row).
 *
 * Page pattern (0.1.124): one AppHeader (back → the house settings), one
 * FormGroup „Speicher von „{{label}}““ with the five fields, HelpLink, PageBar
 * „Speichern“ with the refusal line under it (0.1.56). The values come from
 * the node and go to it over the house line only (`node-storage.ts`, never
 * through our server). The secret key is never shown: when one is set the
 * field stays empty with „Gespeichert – leer lassen, um ihn zu behalten“.
 * Changing a storage that was set moves the house's data (the node does it at
 * its restart). 5527ae (Regel 182): the info box stands only WHILE that move
 * runs — from the node's yes until its line is back and it says the move
 * went (→ back to the settings) or failed (→ the refusal line).
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import TextField from "../TextField";
import HelpLink from "../HelpLink";
import InlineError from "../InlineError";
import NoticeBox from "../NoticeBox";
import { FormGroup, FormPart } from "../FormGroup";
import { PageBar } from "../PageBar";
import { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import { readNodeStorage, saveNodeStorage, waitForNodeMove, type NodeStorage, type NodeStorageError } from "@/app/lib/node-storage";

export interface NodeStoragePageProps {
  spaceId: string;
  nodeId: string;
  /** The node's name as its row shows it. */
  label: string;
  /** The page header (AppHeader) with this back action. */
  header: (back: () => void) => ReactNode;
  onBack: () => void;
  onOpenHelp?: () => void;
}

export default function NodeStoragePage({ spaceId, nodeId, label, header, onBack, onOpenHelp }: NodeStoragePageProps) {
  const { t } = useTranslation();
  const [held, setHeld] = useState<NodeStorage | null>(null);
  const [loading, setLoading] = useState(true);
  const [endpoint, setEndpoint] = useState("");
  const [bucket, setBucket] = useState("");
  const [accessKey, setAccessKey] = useState("");
  const [secretKey, setSecretKey] = useState("");
  const [region, setRegion] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<NodeStorageError | "move_failed" | null>(null);
  const [moving, setMoving] = useState(false);
  const left = useRef(false);
  useEffect(() => () => { left.current = true; }, []);

  useEffect(() => {
    let gone = false;
    readNodeStorage(spaceId, nodeId).then((s) => {
      if (gone) return;
      setHeld(s);
      setEndpoint(s.endpoint); setBucket(s.bucket); setAccessKey(s.accessKey); setRegion(s.region);
      if (s.moveFailed) setError("move_failed");
    }).catch((e: NodeStorageError) => {
      if (!gone) setError(e);
    }).finally(() => { if (!gone) setLoading(false); });
    return () => { gone = true; };
  }, [spaceId, nodeId]);

  const messages: Record<NodeStorageError | "move_failed", string> = {
    no_line: t("spaces.nodeStorageNoLine"),
    no_answer: t("spaces.nodeStorageNoLine"),
    busy: t("spaces.nodeStorageNoLine"),
    wrong_node: t("spaces.nodeStorageWrongNode"),
    not_allowed: t("spaces.nodeStorageNotAllowed"),
    unreachable: t("spaces.nodeStorageUnreachable"),
    invalid: t("spaces.nodeStorageUnreachable"),
    not_saved: t("spaces.nodeStorageNoLine"),
    move_failed: t("spaces.nodeStorageMoveFailed"),
  };

  const ready = !!endpoint.trim() && !!bucket.trim() && !!accessKey.trim() && (!!secretKey || !!held?.secretSet);

  const save = async () => {
    if (!ready || busy) return;
    setBusy(true);
    setError(null);
    try {
      const r = await saveNodeStorage(spaceId, nodeId, { endpoint, bucket, accessKey, secretKey, region });
      if (!r.moving) { onBack(); return; }
      setMoving(true);
      const moved = await waitForNodeMove(spaceId, nodeId, () => left.current);
      if (moved === null) return;
      setMoving(false);
      if (moved) { onBack(); return; }
      setError("move_failed");
    } catch (e) {
      setError((e as NodeStorageError) ?? "not_saved");
    } finally {
      if (!left.current) setBusy(false);
    }
  };

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans" data-node-storage={nodeId}>
      {header(onBack)}
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          {loading ? (
            <div className="flex items-center justify-center gap-2 py-6 text-fg-muted" role="status">
              <Loader2 size={16} className="animate-spin" aria-hidden="true" />
              <span className="text-sm">{t("common.loading")}</span>
            </div>
          ) : (
            <FormGroup title={t("spaces.nodeStorageCard", { label })}>
              {moving && (
                <FormPart first>
                  <NoticeBox tone="info">{t("spaces.nodeStorageMoving")}</NoticeBox>
                </FormPart>
              )}
              <FormPart first={!moving}>
                <TextField label={t("spaces.nodeStorageEndpoint")} value={endpoint} onChange={setEndpoint} placeholder="https://" inputMode="url" autoComplete="off" spellCheck={false} required />
                <TextField label={t("spaces.nodeStorageBucket")} value={bucket} onChange={setBucket} autoComplete="off" spellCheck={false} required />
                <TextField label={t("spaces.nodeStorageAccessKey")} value={accessKey} onChange={setAccessKey} autoComplete="off" spellCheck={false} required />
                <TextField
                  form="password"
                  label={t("spaces.nodeStorageSecretKey")}
                  value={secretKey}
                  onChange={setSecretKey}
                  placeholder={held?.secretSet ? t("spaces.nodeStorageSecretKept") : undefined}
                  autoComplete="new-password"
                  required={!held?.secretSet}
                />
                <TextField label={t("spaces.nodeStorageRegion")} value={region} onChange={setRegion} placeholder="eu-central" autoComplete="off" spellCheck={false} />
              </FormPart>
            </FormGroup>
          )}
          <HelpLink file="6 Haus Bedienung.md" section="Haus-Speicher" label={t("spaces.nodeStorageHelp")} onOpenHelp={onOpenHelp} />
        </div>
      </div>
      <PageBar>
        <Button variant="primary" block className="font-bold" disabled={!ready || busy || loading} onClick={() => void save()}>
          {busy ? t("spaces.nodeStorageSaving") : t("common.save")}
        </Button>
        <InlineError>{error ? messages[error] : null}</InlineError>
      </PageBar>
    </div>
  );
}
