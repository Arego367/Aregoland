/**
 * 5961: saving a change of a house's role matrix (create, edit or delete a
 * custom role; the founder's admin switches) without losing anything.
 *
 * THE FAULT. The role settings signed the matrix first and then wrote the
 * house they had built BEFORE the signing (`{ ...selectedSpace, … }`) over the
 * stored one. Signing is an await (core call, an account-key touch on
 * fingerprint accounts), and whatever was stored meanwhile was lost:
 *   - a second matrix change in flight (two role edits, a role edit and the
 *     admin switch) — the slower one wrote its old role list back, and a new
 *     custom role vanished from the founder's device and so from every other
 *     one (6:P198 run of 5921, „Sperrer“ never offered as a report target);
 *   - a house sync the inbox listener stored meanwhile (members, posts);
 *   - and until the signing ended the new role was not stored at all.
 *
 * NOW. The change is applied to the house as it is stored NOW and written at
 * once, locally (it shows on this device straight away). The matrix is then
 * signed against the stored house, and the grant is put onto the house as it
 * is stored AFTER the signing — only when it still fits that house's matrix
 * and nobody attached another grant meanwhile; otherwise it signs again
 * against the newer state. Only then does the change go out (gossip), signed
 * or, when this device may not or cannot sign, unsigned as before (the
 * founder's device signs it later, `maintainRoleMatrix`).
 *
 * Pure orchestration: the store, the signing and the fit check are handed in,
 * so the order of writes is testable without a device
 * (`tests/role-matrix-save.smoke.mjs`).
 */

/** The grant fields this file reads. */
export interface RoleMatrixGrantLike {
  updated_at?: number;
}

export interface RoleMatrixHouse {
  id: string;
  roleMatrix?: RoleMatrixGrantLike;
}

export interface RoleMatrixSaveDeps<S extends RoleMatrixHouse, G extends RoleMatrixGrantLike> {
  /** The house as it is stored now, or null when it is no longer stored. */
  load: (spaceId: string) => S | null;
  /**
   * Store the house. `gossip` = count it as a house change and tell the
   * others (version + probe); without it the write is local only.
   * Returns false when nothing was written.
   */
  write: (space: S, gossip: boolean) => boolean;
  /** Sign the matrix of this house; null when this device may not or cannot. */
  sign: (space: S) => Promise<G | null>;
  /** Does this grant fit this house's matrix (`roleMatrixIsCurrent`)? */
  fits: (space: S & { roleMatrix: G }) => boolean;
}

/** How a matrix save ended. */
export type RoleMatrixSaveResult =
  /** The grant is on the stored house and the change went out. */
  | "signed"
  /** Stored and sent without a fitting grant (not allowed, not able, or the
   *  matrix kept changing under the signing). */
  | "unsigned"
  /** The house is no longer stored; nothing written. */
  | "gone";

/** How often to sign again when the matrix changed during the signing. */
export const ROLE_MATRIX_SIGN_ATTEMPTS = 3;

const grantAt = (s: RoleMatrixHouse | null | undefined): number | null =>
  typeof s?.roleMatrix?.updated_at === "number" ? s.roleMatrix.updated_at : null;

/**
 * Apply `edit` to the stored house and write it locally at once. Returns the
 * written house (to hand to {@link shareSignedRoleMatrix}), or null when the
 * house is gone or `edit` declined.
 */
export function writeRoleMatrixEdit<S extends RoleMatrixHouse, G extends RoleMatrixGrantLike>(
  spaceId: string,
  edit: (fresh: S) => S | null,
  deps: RoleMatrixSaveDeps<S, G>,
): S | null {
  const fresh = deps.load(spaceId);
  if (!fresh) return null;
  const next = edit(fresh);
  if (!next) return null;
  return deps.write(next, false) ? next : null;
}

/**
 * Sign the stored matrix of `spaceId` and share it. `edited` = this device
 * changed the matrix locally (the change goes out even unsigned); without it
 * (the admin switches: the change IS the grant) nothing is written unsigned.
 */
export async function shareSignedRoleMatrix<S extends RoleMatrixHouse, G extends RoleMatrixGrantLike>(
  spaceId: string,
  deps: RoleMatrixSaveDeps<S, G>,
  opts: { edited: boolean },
): Promise<RoleMatrixSaveResult> {
  let target = deps.load(spaceId);
  if (!target) return "gone";
  for (let i = 0; i < ROLE_MATRIX_SIGN_ATTEMPTS; i++) {
    let grant: G | null = null;
    try { grant = await deps.sign(target); } catch { grant = null; }
    if (!grant) break;
    const after = deps.load(spaceId);
    if (!after) return "gone";
    const withGrant = { ...after, roleMatrix: grant } as S & { roleMatrix: G };
    // The grant counts only for the matrix it was signed over: the stored one
    // must still be that matrix, and no other grant may have been attached
    // meanwhile (a newer admin switch or role edit would be undone).
    if (grantAt(after) === grantAt(target) && deps.fits(withGrant)) {
      return deps.write(withGrant, true) ? "signed" : "gone";
    }
    target = after;
  }
  if (!opts.edited) return "unsigned";
  const after = deps.load(spaceId);
  if (!after) return "gone";
  return deps.write(after, true) ? "unsigned" : "gone";
}
