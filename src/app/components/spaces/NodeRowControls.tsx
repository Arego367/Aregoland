/**
 * The two things a founder does with a node of his house beyond adding and
 * removing it (2702x, Aras 2702ap: „als Gründer will ich selber mein Knoten
 * bearbeiten bzw. den Namen vergeben“; card 6.73 „Knoten“):
 *
 *  - „Umbenennen“ — the founder and his admins (the server decides, 3510s;
 *    as for removing). A node that moderates the Wünsche gets the new name in the
 *    founder's grant too, so the house reads it as „Knoten: <Name>“.
 *  - „Wünsche moderieren“ — the founder's switch, only for a house-wide node and
 *    only while the house has Wünsche on. The sentence under it says plainly
 *    what he releases: the node reads the Wünsche (Aras 2702aa — a node is
 *    technology, it is named as such, never as a person).
 */
import { useState } from "react";
import { Pencil } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import Button from "../Button";
import InlineError from "../InlineError";
import TextField from "../TextField";
import Toggle from "../Toggle";
import { AdaptiveSheet, DialogTitle } from "../ui/AppDialog";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { relabelSpaceNode, type SpaceNode } from "@/app/lib/space-nodes";
import { setWishNode } from "@/app/lib/space-wishes";
import { useWishNodeGrant } from "@/app/hooks/use-space-wishes";
import type { Space } from "@/app/lib/spaces-domain";

interface NodeRowControlsProps {
  space: Space;
  node: SpaceNode;
  identity: UserIdentity | null;
  isFounder: boolean;
  /** The server took the new name — the list shows it at once. */
  onRenamed: (nodeId: string, label: string) => void;
}

function nodeKeyOf(node: SpaceNode): JsonWebKey | null {
  try {
    const k = JSON.parse(node.public_key) as JsonWebKey;
    return k && k.kty === "EC" && k.crv === "P-256" && k.x && k.y ? k : null;
  } catch {
    return null;
  }
}

export function NodeRenameButton({ space, node, identity, onRenamed }: Omit<NodeRowControlsProps, "isFounder">) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const grant = useWishNodeGrant(space.id, node.id);
  const labelText = node.label || t("spaces.nodesUnnamed");

  const save = async () => {
    if (!identity || !name.trim()) return;
    setBusy(true);
    const r = await relabelSpaceNode(node.id, name, identity.deviceId, getSigningKey(identity));
    if (r.ok) {
      // The grant carries the name the house reads; it follows the server's.
      if (grant) await setWishNode(space.id, { nodeId: node.id, nodeKeyJwk: grant.nodeKeyJwk, label: r.label, moderates: grant.moderates });
      onRenamed(node.id, r.label);
      setBusy(false);
      setOpen(false);
      return;
    }
    setBusy(false);
    setError(r.error === "not_space_admin" ? t("spaces.nodesRenameNotAdmin")
      : r.error === "network" ? t("spaces.nodesErrorNetwork") : t("spaces.nodesRenameFailed"));
  };

  return (
    <>
      <Button
        type="button"
        onClick={() => { setName(node.label); setError(null); setOpen(true); }}
        aria-label={t("spaces.nodesRenameAria", { label: labelText })}
        variant="soft"
        size="icon"
        className="shrink-0"
      >
        <Pencil size={16} aria-hidden="true" />
      </Button>
      {open && (
        <AdaptiveSheet open onClose={() => setOpen(false)} dismissable={!busy} size="md" className="space-y-4">
          <DialogTitle className="text-lg font-bold text-fg">{t("spaces.nodesRenameTitle")}</DialogTitle>
          <TextField
            id={`node-rename-${node.id}`}
            value={name}
            onChange={(v) => { setName(v); setError(null); }}
            label={t("spaces.nodesRenameLabel")}
            placeholder={t("spaces.nodesLabelPlaceholder")}
            size="sm"
          />
          <div className="flex gap-2 pt-2 border-t border-line">
            <Button variant="secondary" disabled={busy} onClick={() => setOpen(false)} className="flex-1 text-fg-muted">
              {t("common.cancel")}
            </Button>
            <Button
              variant="primary"
              disabled={busy || !identity || !name.trim()}
              onClick={() => { void save(); }}
              className="flex-1"
              aria-describedby={error ? `node-rename-error-${node.id}` : undefined}
            >
              {t("common.save")}
            </Button>
          </div>
          <InlineError id={`node-rename-error-${node.id}`}>{error}</InlineError>
        </AdaptiveSheet>
      )}
    </>
  );
}

/** The founder's switch „Wünsche moderieren“ with its sentence — under the node's name in the list. */
export function NodeWishesSwitch({ space, node, isFounder }: Pick<NodeRowControlsProps, "space" | "node" | "isFounder">) {
  const { t } = useTranslation();
  const grant = useWishNodeGrant(space.id, node.id);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const houseWide = node.scoped_rooms.length === 0;
  const key = nodeKeyOf(node);
  // 3510aj: a traffic node holds nothing of the house — no Wünsche either.
  if (!isFounder || !houseWide || !key || node.status !== "active" || node.kind === "traffic" || space.features?.wishes !== true) return null;
  const on = !!grant?.moderates;
  const labelText = node.label || t("spaces.nodesUnnamed");
  const switchId = `node-wishes-${node.id}`;

  const flip = async (next: boolean) => {
    setBusy(true);
    setError(null);
    const r = await setWishNode(space.id, { nodeId: node.id, nodeKeyJwk: key, label: labelText, moderates: next });
    setBusy(false);
    if (!r.ok) setError(t("spaces.nodesModerateWishesFailed"));
  };

  return (
    <div className="pt-2 mt-1 border-t border-line space-y-1">
      <label htmlFor={switchId} className="flex min-h-[44px] items-center justify-between gap-3 text-sm text-fg">
        <span>{t("spaces.nodesModerateWishes")}</span>
        <Toggle id={switchId} checked={on} disabled={busy} onChange={(v) => { void flip(v); }}
          aria-describedby={`${switchId}-hint`} />
      </label>
      <p id={`${switchId}-hint`} className="text-[11px] text-fg-muted leading-relaxed">
        {t("spaces.nodesModerateWishesHint", { label: labelText })}
      </p>
      <InlineError id={`${switchId}-error`}>{error}</InlineError>
    </div>
  );
}
