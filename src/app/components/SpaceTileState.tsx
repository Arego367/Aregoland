/**
 * The state of a house on its tile in the house list (0 App Module.md 0.1.27,
 * "Ein ZUSTAND auf einer Fläche, die der Nutzer färbt").
 *
 * The tile is a solid palette tone the house picks. Our role tones
 * (`text-danger`, `text-warning`) sit on the same lightness track as the eight
 * `-solid` tones and measured 1.19–2.58 : 1 there — no red or amber can carry
 * a state on that surface (R5). So urgency is carried by FORM, not by colour:
 *
 *   - `line` — the tile's own ink colour. For a state that holds but asks
 *     nothing of anyone: not yet (a deadline runs) or not any more (decided).
 *     The symbol stays next to the name.
 *   - `chip` — its own surface (`MediaLabel`, MEDIA_SURFACE), symbol inside.
 *     For a state that is broken now and needs someone. The symbol is NOT
 *     repeated next to the name (0.1.59).
 *
 * The table below is complete by type: a new state without a form, a symbol
 * or a text does not compile.
 */
import { CloudDownload, CloudOff, Euro, Hourglass, Lock, type LucideIcon } from "lucide-react";

import { useTranslation } from "@/i18n/react";
import type { TFunction } from "@/i18n/lookup";
import { MediaLabel } from "./MediaOverlay";

/** Order is precedence: the first one that applies is the one shown. */
export type SpaceTileStateKind =
  | "dead"
  | "refused"
  | "founderGone"
  | "awaitingFounder"
  | "anchorForeign"
  | "anchorPending"
  | "suspended"
  | "grace";

interface SpaceTileStateView {
  form: "line" | "chip";
  icon: LucideIcon;
  /** Calls t with the literal key rather than holding a key string — so the missing-text guard reads it. */
  text: (t: TFunction) => string;
}

export const SPACE_TILE_STATES: Record<SpaceTileStateKind, SpaceTileStateView> = {
  dead: { form: "line", icon: Lock, text: t => t("spaces.deadListLabel") },
  // 5530ip: the house's own server refuses this person (`house-refused.ts`).
  refused: { form: "line", icon: Lock, text: t => t("spaces.refusedListLabel") },
  founderGone: { form: "line", icon: Hourglass, text: t => t("spaces.founderGoneListLabel") },
  // 1291k: the house arrived as a stub and is waiting for its founder. CHIP,
  // not line: what stands there is broken NOW and needs somebody — the tile
  // otherwise shows a house with one member and no channels and says nothing
  // about why (**P14**). It clears itself with the first house state.
  awaitingFounder: { form: "chip", icon: CloudDownload, text: t => t("spaces.awaitingFounderListLabel") },
  anchorForeign: { form: "chip", icon: CloudOff, text: t => t("spaces.anchorListForeign") },
  anchorPending: { form: "line", icon: CloudOff, text: t => t("spaces.anchorListPending") },
  suspended: { form: "chip", icon: Lock, text: t => t("spaces.roomSubListSuspended") },
  grace: { form: "line", icon: Euro, text: t => t("spaces.roomSubListGrace") },
};

/** Symbol next to the house name — only for the line form; a chip carries its own. */
export function SpaceTileStateIcon({ kind, inkMutedClass }: { kind: SpaceTileStateKind | null; inkMutedClass: string }) {
  if (!kind) return null;
  const view = SPACE_TILE_STATES[kind];
  if (view.form !== "line") return null;
  const Icon = view.icon;
  return <Icon size={12} className={`shrink-0 ${inkMutedClass}`} aria-hidden="true" />;
}

/** The state below name and description: a line in the tile's ink, or a chip on its own surface. */
export function SpaceTileStateLabel({ kind, inkMutedClass }: { kind: SpaceTileStateKind | null; inkMutedClass: string }) {
  const { t } = useTranslation();
  if (!kind) return null;
  const view = SPACE_TILE_STATES[kind];
  if (view.form === "line") {
    return <p className={`text-[10px] mt-0.5 ${inkMutedClass}`}>{view.text(t)}</p>;
  }
  const Icon = view.icon;
  return (
    <MediaLabel className="mt-1 self-start max-w-full text-[10px] font-semibold">
      <Icon size={11} className="shrink-0" aria-hidden="true" />
      <span className="truncate">{view.text(t)}</span>
    </MediaLabel>
  );
}
