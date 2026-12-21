/**
 * 5527f — A HOUSE IS FOUNDED ON ITS SERVER (plan 4724p/x piece 5, designer
 * order 5527p points 2–4, Aras Q1785/Q1786).
 *
 * After the house form („Weiter“) three pages in the page pattern (0.1.124):
 *
 * 1. „Server verbinden“ — the install command to copy and the field for
 *    Code S (12 characters, the same check as the add-node dialog).
 * 2. „Server prüfen“ — what wants to connect (kind, server, system, time),
 *    the node's outside check (NodeReachNotice, 5527d), the optional name.
 *    The main button reads „Trotzdem verbinden“ when the check warns — one
 *    tap, no question, never disabled for the reach (Q1785).
 * 3. „Server bestätigen“ — Code A to type at the server and the wait for its
 *    confirm; „Später weitermachen“ leaves the house waiting in the list.
 *
 * „Verbinden“ first writes the founder anchor (our server connects a server
 * only to a house whose founder it knows — `anchor`), then proposes the house
 * to the node (`claimSpaceNode`) and sends Code A sealed to the node's key —
 * the add-node dialog's way. Only once the node stands in the house's list
 * (`waitForPairedNode`) does `onFounded` found the house; until then it is
 * the unfinished house of `pending-houses.ts`.
 */
import { useEffect, useRef, useState, type ReactNode } from "react";
import { Loader2 } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import TextField from "../TextField";
import ReadoutField from "../ReadoutField";
import CodeReadout from "../CodeReadout";
import HelpLink from "../HelpLink";
import InlineError from "../InlineError";
import NoticeBox from "../NoticeBox";
import { FormGroup, FormPart } from "../FormGroup";
import { PageBar, PageBarRow } from "../PageBar";
import { SCREEN_BODY_TOP, SCREEN_EDGE } from "../AppHeader";
import NodeReachNotice, { nodeReachWarning } from "./NodeReachNotice";
import { redeemNodePairCode, sendNodePairAnchor, waitForPairedNode, type NodePairInfo } from "@/app/lib/node-pairing";
import { claimSpaceNode, readSpaceNodes, type SpaceNode } from "@/app/lib/space-nodes";
import { generateCodeA } from "@/app/lib/nest-pairing";
import { markPendingAnchored, type PendingHouse } from "@/app/lib/pending-houses";
import type { UserIdentity } from "@/app/auth/identity";
import { isDemoRun } from "@/app/lib/demo-run";

/** The one command that sets up a node (card 6.73 „The installer“). */
export const NODE_INSTALL_COMMAND = "curl -fsSL https://aregoland.eu/knoten/install | sudo bash";

type Stage = "connect" | "check" | "confirm";
type SigningKey = Parameters<typeof claimSpaceNode>[0]["signingKey"];

export interface HouseServerFlowProps {
  pending: PendingHouse;
  identity: UserIdentity;
  signingKey: SigningKey | null;
  /** The page header (AppHeader) with this back action. */
  header: (back: () => void) => ReactNode;
  /** Leaves the pages; the house stays waiting (5527q). */
  onLeave: () => void;
  /** Writes the founder anchor at our server; true once it stands. */
  anchor: (spaceId: string, name: string) => Promise<boolean>;
  /** The server confirmed: found the house on it. */
  onFounded: (node: SpaceNode) => void;
  onOpenHelp?: () => void;
}

export default function HouseServerFlow({ pending, identity, signingKey, header, onLeave, anchor, onFounded, onOpenHelp }: HouseServerFlowProps) {
  const { t, i18n } = useTranslation();
  const space = pending.space;
  const [stage, setStage] = useState<Stage>("connect");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [mismatch, setMismatch] = useState(false);
  const [target, setTarget] = useState<NodePairInfo | null>(null);
  const [label, setLabel] = useState("");
  const [codeA, setCodeA] = useState("");
  const run = useRef(0);
  // Leaving the pages ends a running wait.
  useEffect(() => () => { run.current += 1; }, []);

  const formatTs = (iso?: string): string | null => {
    if (!iso) return null;
    try { return new Date(iso).toLocaleString(i18n.language); } catch { return iso; }
  };

  const submitCode = async () => {
    if (code.length !== 12 || busy) return;
    setBusy(true);
    setError(null);
    setMismatch(false);
    const res = await redeemNodePairCode(code).catch(() => ({ kind: "invalid" as const }));
    setBusy(false);
    if (res.kind === "mismatch") { setMismatch(true); return; }
    if (res.kind !== "ok") { setError(t("spaces.nodesCodeInvalid")); return; }
    setTarget(res.info);
    setLabel(res.info.name ?? "");
    setStage("check");
  };

  const connect = async () => {
    if (!target || busy) return;
    if (!signingKey) { setError(t("spaces.nodesErrorInvalid")); return; }
    const mine = ++run.current;
    setBusy(true);
    setError(null);
    // The founder anchor first: without it our server refuses the proposal.
    if (!(await anchor(space.id, space.name).catch(() => false))) {
      if (run.current !== mine) return;
      setBusy(false);
      setError(t("spaces.nodesErrorNetwork"));
      return;
    }
    markPendingAnchored(space.id);
    const result = await claimSpaceNode({
      token: target.token,
      space_id: space.id,
      claimed_by: identity.deviceId,
      signingKey,
      scoped_rooms: [],
      label: label.trim() || undefined,
    });
    if (run.current !== mine) return;
    if (!result.ok) {
      setBusy(false);
      const messages: Record<string, string> = {
        token_not_found: t("spaces.nodesCodeExpired"),
        token_already_claimed: t("spaces.nodesAlreadyPaired"),
        token_expired: t("spaces.nodesCodeExpired"),
        not_space_admin: t("spaces.nodesErrorNotAdmin"),
        invalid: t("spaces.nodesErrorInvalid"),
        network: t("spaces.nodesErrorNetwork"),
      };
      setError(messages[result.error ?? "invalid"] ?? t("spaces.nodesErrorInvalid"));
      return;
    }
    const a = generateCodeA();
    try {
      await sendNodePairAnchor(target, a, space.id);
    } catch {
      setBusy(false);
      setError(t("spaces.nodesErrorNetwork"));
      return;
    }
    setCodeA(a);
    setStage("confirm");
    setBusy(false);
    const node = await waitForPairedNode(
      () => readSpaceNodes(space.id, identity.deviceId, signingKey, identity.publicKeyJwk),
      target.publicKeyJwk,
      { cancelled: () => run.current !== mine },
    );
    if (run.current !== mine) return;
    if (!node) { setError(t("spaces.nodesCodeATimeout")); return; }
    run.current += 1;
    onFounded(node);
  };

  const back = () => {
    if (stage === "check" && !busy) { setStage("connect"); setError(null); return; }
    run.current += 1;
    onLeave();
  };

  const warns = target ? nodeReachWarning(target) : false;

  return (
    <div className="flex flex-col h-full w-full bg-background text-fg font-sans" data-house-server-flow={stage}>
      {header(back)}
      <div className={`flex-1 min-h-0 overflow-y-auto ${SCREEN_EDGE} pb-4 ${SCREEN_BODY_TOP}`}>
        <div className="max-w-lg mx-auto space-y-4">
          {stage === "connect" && (
            <FormGroup title={t("spaces.houseServerTitle")}>
              <FormPart first>
                {/* 5527cd: the demo has no server, so no house comes of this way. */}
                {isDemoRun() && <NoticeBox tone="info">{t("spaces.houseServerDemoNotice")}</NoticeBox>}
                <p className="text-sm text-fg">{t("spaces.houseServerIntro")}</p>
                <ReadoutField label={t("spaces.houseServerRunAs")} value={NODE_INSTALL_COMMAND} copy rows={2} />
              </FormPart>
              <FormPart>
                <TextField
                  id="house-server-code"
                  form="code"
                  length={12}
                  groupSize={6}
                  charset={/[A-Z2-9]/}
                  value={code}
                  onChange={v => { setCode(v.toUpperCase()); setMismatch(false); setError(null); }}
                  onKeyDown={e => { if (e.key === "Enter") void submitCode(); }}
                  label={t("spaces.nodesCodeLabel")}
                  hint={t("spaces.houseServerCodeHint")}
                  error={mismatch ? t("spaces.nodesCodeMismatch") : undefined}
                />
              </FormPart>
            </FormGroup>
          )}

          {stage === "check" && target && (
            <FormGroup title={t("spaces.houseServerCheckTitle")}>
              <FormPart first>
                <p className="text-xs text-fg-muted leading-relaxed">{t("spaces.nodesFoundIntro")}</p>
                <dl className="text-sm bg-surface-2 rounded-xl border border-line divide-y divide-line">
                  <div className="flex justify-between gap-3 px-4 py-2.5">
                    <dt className="text-fg-muted shrink-0">{t("spaces.nodesFoundKind")}</dt>
                    <dd className="text-fg font-medium text-end">{target.nodeKind === "traffic" ? t("spaces.nodesKindTraffic") : t("spaces.nodesKindMain")}</dd>
                  </div>
                  {target.host && (
                    <div className="flex justify-between gap-3 px-4 py-2.5">
                      <dt className="text-fg-muted shrink-0">{t("spaces.nodesFoundHost")}</dt>
                      <dd className="text-fg font-medium text-end break-all">{target.host}</dd>
                    </div>
                  )}
                  {target.os && (
                    <div className="flex justify-between gap-3 px-4 py-2.5">
                      <dt className="text-fg-muted shrink-0">{t("spaces.nodesFoundOs")}</dt>
                      <dd className="text-fg font-medium text-end break-all">{target.os}</dd>
                    </div>
                  )}
                  {formatTs(target.ts) && (
                    <div className="flex justify-between gap-3 px-4 py-2.5">
                      <dt className="text-fg-muted shrink-0">{t("spaces.nodesFoundTime")}</dt>
                      <dd className="text-fg font-medium text-end">{formatTs(target.ts)}</dd>
                    </div>
                  )}
                </dl>
                <NodeReachNotice info={target} />
              </FormPart>
              <FormPart>
                <TextField
                  id="house-server-label"
                  value={label}
                  onChange={setLabel}
                  label={t("spaces.nodesLabelLabel")}
                  placeholder={t("spaces.nodesLabelPlaceholder")}
                  maxLength={120}
                  size="sm"
                />
              </FormPart>
            </FormGroup>
          )}

          {stage === "confirm" && (
            <FormGroup title={t("spaces.houseServerConfirmTitle")}>
              <FormPart first>
                <CodeReadout
                  value={codeA}
                  label={t("spaces.nodesCodeATitle")}
                  hint={t("spaces.nodesCodeAHint", { house: space.name })}
                />
                {!error && (
                  <div className="flex items-center justify-center gap-2 py-1 text-fg-muted" role="status">
                    <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                    <span className="text-sm">{t("spaces.nodesCodeAWaiting")}</span>
                  </div>
                )}
              </FormPart>
            </FormGroup>
          )}

          {stage === "connect" && (
            <HelpLink file="6 Haus Bedienung.md" section="Ein neues Haus gründen" label={t("spaces.houseServerHelp")} onOpenHelp={onOpenHelp} />
          )}
        </div>
      </div>
      <PageBar>
        {stage === "connect" && (
          <Button variant="primary" block className="font-bold" disabled={code.length !== 12 || busy} onClick={() => void submitCode()}>
            {busy ? t("spaces.nodesCodeChecking") : t("common.next")}
          </Button>
        )}
        {stage === "check" && (
          <Button variant="primary" block className="font-bold" disabled={busy || !signingKey} onClick={() => void connect()}>
            {busy ? t("spaces.nodesAdding") : warns ? t("spaces.houseServerConnectAnyway") : t("spaces.houseServerConnect")}
          </Button>
        )}
        {stage === "confirm" && (
          <PageBarRow>
            <Button variant="secondary" block onClick={back}>{t("spaces.houseServerLater")}</Button>
          </PageBarRow>
        )}
        <InlineError>{error}</InlineError>
      </PageBar>
    </div>
  );
}
