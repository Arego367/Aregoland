/**
 * The house's own steps without the house screen (3511b): founding, issuing an
 * invite code, redeeming one, sending the join request, closing the house.
 *
 * Until 3511 these lived inline in `SpacesScreen.tsx`, so only a tap could run
 * them. The house screen calls them here and keeps what is its own — state,
 * error lines, the view it switches to; the test mode's house scenario
 * (`testmode/catalog.ts`, `house.family`) and its partner half run exactly the
 * same steps, not a copy of them.
 */

import { signData } from "@/app/auth/crypto";
import { getSigningKey, type UserIdentity } from "@/app/auth/identity";
import { getSessionToken, waitForSessionToken } from "@/app/auth/session-token";
import { makeInitialSpacePayState } from "@/app/auth/space-subscription";
import { ownShareableNameAs } from "@/app/lib/app-helpers";
import type { ShareableName } from "@/app/lib/shareable-name";
import { ownNameToNewContacts } from "@/app/lib/own-name-gate";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { getLearnedIdentityKey, learnPresenceKeyAndSealCert } from "@/app/lib/learned-identity-keys";
import { decryptStringWithCode, encryptStringWithCode } from "@/app/lib/short-code-crypto";
import type { SpaceBanNotice } from "@/app/lib/space-bans";
import { createSpaceDeath, isSpaceDead, recordSpaceDeath, rememberClosedSpace, setPurgePending, type SpaceDeath } from "@/app/lib/space-death";
import { broadcastSpaceDeath, flushSpacePurges } from "@/app/lib/space-death-sync";
import { createSpaceId, createSpaceItemId } from "@/app/lib/space-id";
import { purgeSpaceData } from "@/app/lib/space-purge";
import { wakeSpaceMembers } from "@/app/lib/space-wake";
import {
  learnFounderKeyFromInvite, sendJoinRequest, serverRules, unregisterPublicSpace, type JoinRequestResult, type PendingJoinRequest, type SpaceFeatures,
} from "@/app/lib/spaces-api";
import { houseServer, houseServerSync, houseText } from "@/app/lib/core/house-core";
import { apiUrl } from "@/app/lib/server-base";
import {
  loadSpaces, templateCustomRoles,
  type JoinIdentityRequirement, type Space, type SpaceRole, type SpaceTemplate,
} from "@/app/lib/spaces-domain";

/** 2945: Owner proof for the spaces API, or null when the identity cannot sign. */
export function tryOwnerAuth(identity: Parameters<typeof getSigningKey>[0] | null | undefined): { signingKey: ReturnType<typeof getSigningKey>; publicKeyJwk: JsonWebKey } | null {
  if (!identity) return null;
  try {
    return { signingKey: getSigningKey(identity), publicKeyJwk: identity.publicKeyJwk };
  } catch (err) {
    console.warn("[spaces] identity cannot sign", err instanceof Error ? err.message : err);
    return null;
  }
}

// ── Founding ─────────────────────────────────────────────────────────────────

/**
 * A new house with its founder as the only member. Nothing is stored and the
 * server knows nothing yet — the caller saves it and anchors it
 * (`initSpaceSubscription`), which is what tells the server whose it is.
 */
export async function newHouseRecord(o: {
  founderId: string;
  name: string;
  description: string;
  template: SpaceTemplate;
  color: string;
  tags: string[];
  features: SpaceFeatures;
}): Promise<Space> {
  // 4009z: the record is the core's (`core/src/cards/house/server/founding.rs`):
  // the id carries its founder (`space-id.ts`, 1267 — the web draws the
  // randomness), the 7-day trial (1168 Sub c, the server's anchor follows),
  // FSK 18 (1258d), the global channel (1171a), the founder's own shared name
  // (3301), a fresh heartbeat stamp, the house that stays when its founder is
  // gone (`DEFAULT_FOUNDER_GONE_ACTION`).
  // 4680b: the roles its template promises (`templateCustomRoles`).
  const withRoles = { ...o, customRoles: templateCustomRoles(o.template, () => createSpaceItemId("role")) };
  return houseServer<Space>("newHouseRecord", { at: houseText(Date.now()), o: houseText(withRoles) }, {
    createSpaceId: (founderId: string) => createSpaceId(founderId),
    makeInitialSpacePayState: () => makeInitialSpacePayState(),
    ownShareableNameAs: (founderId: string) => ownShareableNameAs(founderId),
  });
}

/** `crypto.getRandomValues` of `n` bytes as hex — the core's codes are drawn from it (4009v). */
function randomHex(n: number): string {
  return Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => b.toString(16).padStart(2, '0')).join('');
}

/** What the core reads of a house to issue a code (4009v) — no posts, rooms or keys beyond the founder's public one. */
function inviteSpaceView(space: Space): Record<string, unknown> {
  return {
    id: space.id, name: space.name, founderId: space.founderId, fsk: space.fsk, fskLevels: space.fskLevels,
    joinIdentityRequirement: space.joinIdentityRequirement,
    members: (space.members ?? []).map((m) => ({
      deviceId: m.deviceId, role: m.role, ...(m.signalBundle?.publicKeyJwk ? { signalBundle: { publicKeyJwk: m.signalBundle.publicKeyJwk } } : {}),
    })),
  };
}

/** `GET /invite/:code` through `apiUrl`, as before: in an app shell the server is not the page's origin. */
async function inviteFetch(text: string): Promise<{ status: number; text: string } | null> {
  const req = JSON.parse(text) as { path: string; headers: [string, string][] };
  try {
    const res = await fetch(apiUrl(req.path), req.headers.length ? { headers: Object.fromEntries(req.headers) } : undefined);
    const body = typeof res.text === 'function' ? await res.text() : JSON.stringify(await res.json());
    return { status: res.status, text: body };
  } catch {
    return null;
  }
}

// ── Invite codes ─────────────────────────────────────────────────────────────

// 366u: Zeichenvorrat des 6-Zeichen-Einladungscodes — identisch zum CHARSET des
// Servers (ohne verwechselbare Zeichen I/O/0/1). Der Client erzeugt den Code
// selbst, damit er Haus-/Gründer-Name VOR dem Registrieren mit dem aus dem
// Code abgeleiteten Schlüssel sealen kann. 4009v: the charset and the drawing
// are the core's (`invite_actions.rs`); the web gives the random bytes.

export function generateInviteCode(): string {
  return houseServerSync<string>('generateInviteCode', {}, { random: randomHex });
}

/**
 * 1133i — der Vor-Ort-QR eines Kinder-Hauses.
 *
 * In ein Haus, dessen oberste Stufe unter FSK 16 liegt, kommt man nur über einen
 * QR, den Gründer oder Admin in Person zeigt. Sechs Zeichen kann man vorlesen,
 * abtippen und in einen Link legen — genau das darf bei einem Haus voller Kinder
 * unter 16 nicht sein. An seine Stelle tritt ein langes Zufallswort: dasselbe
 * Alphabet (der Server hebt beim Nachschlagen auf Großschreibung an, und der
 * Code bleibt der Schlüssel zum Entsiegeln der Namen), aber 26 Zeichen aus 32
 * ≈ 130 Bit. Abtippen wird niemand.
 *
 * Der Riegel selbst steht im Server (`spaceNeedsQrInvite`), nicht hier — diese
 * Seite entscheidet nur, was sie anbietet.
 */
export function generateQrInviteToken(): string {
  return houseServerSync<string>('generateQrInviteToken', {}, { random: randomHex });
}

/**
 * 1133i — Braucht dieses Haus den Vor-Ort-QR statt des Kurzcodes?
 *
 * Maßgeblich ist die OBERSTE Stufe der Menge: ein Haus `{0,6,12}` ist ein reines
 * Kinder-Haus, in das seit 1133h ohnehin kein Erwachsener hineinkommt. Steht 16
 * oder 18 in der Menge, hat das Haus erwachsene Mitglieder und bleibt beim
 * Kurzcode.
 *
 * Das ist nur die Vorab-Vermutung fürs Anzeigen. Kennt dieses Gerät die Menge
 * noch nicht, steht in `spaceFskLevels` die nach oben offene Ersatzmenge und die
 * Vermutung fällt auf „normales Haus" — dann korrigiert der Server mit
 * `qr_only`, und `issueHouseInvite` stellt den QR trotzdem aus.
 */
export function spaceNeedsQrInvite(space: Pick<Space, "fsk" | "fskLevels">): boolean {
  return houseServerSync<boolean>('spaceNeedsQrInvite', { space: houseText({ fsk: space.fsk, fskLevels: space.fskLevels }) });
}

/**
 * What issuing a code ended in. `sign`: the owner's signature was not given
 * (a cancelled fingerprint is not a dead network, 1173); `offline`: the
 * request never arrived; `denied`: the server said no (signature, level,
 * missing fields); `retry`: something beside the call went wrong, or five
 * colliding codes in a row.
 */
export type IssueInviteResult =
  | { ok: true; code: string; qrOnly: boolean }
  | { ok: false; error: "sign" | "offline" | "denied" | "retry" };

/**
 * Registers a new invite code for `space` as `identity` (its founder or an
 * admin's device). `expiresAt` null = no end.
 */
export async function issueHouseInvite(identity: UserIdentity, space: Space, role: SpaceRole, expiresAt: string | null): Promise<IssueInviteResult> {
  // 4009v: the core runs the loop (`invite_actions.rs`); asked here what only this device knows.
  try {
    return await houseServer<IssueInviteResult>('issueHouseInvite', {
      at: houseText(Date.now()),
      identity: houseText({ deviceId: identity.deviceId, publicKeyJwk: identity.publicKeyJwk }),
      space: houseText(inviteSpaceView(space)), role: houseText(role), expiresAt: houseText(expiresAt),
    }, {
      ...serverRules(),
      random: randomHex,
      founderDevice: () => isFounderDevice(space, identity),
      learnedKey: (id: string) => { const key = getLearnedIdentityKey(id); return key ? JSON.stringify(key) : null; },
      ownName: () => ownNameToNewContacts(ownShareableNameAs(identity.deviceId), identity.deviceId),
      canSign: () => !!tryOwnerAuth(identity),
      sign: async (canonical: string) => {
        const auth = tryOwnerAuth(identity);
        try {
          return auth ? await signData(auth.signingKey, canonical) : null;
        } catch {
          return null;
        }
      },
      sealWithCode: async (code: string, text: string) => {
        try {
          return await encryptStringWithCode(code, text);
        } catch {
          return null;
        }
      },
    });
  } catch {
    // 1173: whatever goes wrong beside the signature and the call.
    return { ok: false, error: "retry" };
  }
}

// ── Redeeming a code ─────────────────────────────────────────────────────────

/** 2957dk: how long an invite lookup waits for this run's session token (the handshake). */
const INVITE_TOKEN_WAIT_MS = 15_000;

/** What a code opens: the house, who to ask, and what the house asks of the joiner. */
export interface HouseInvite {
  spaceId: string;
  /** Unsealed with the code; absent for a blob this code does not open. */
  spaceName?: string;
  founderName?: ShareableName;
  founderId?: string;
  joinIdentity?: JoinIdentityRequirement;
  /** 2945ak: above the own level — the request goes to the guardian. */
  needsGuardian: boolean;
  /** The code as the request names it (upper case). */
  inviteCode: string;
}

/**
 * `malformed`: no code shape at all; `unknown`: the server has no such code
 * for this caller (also a too-young caller without guardian, 2945t);
 * `banned`: the house banned this person (3299); `failed`: anything else.
 */
export type LookupInviteResult =
  | { ok: true; invite: HouseInvite }
  | { ok: false; reason: "malformed" | "unknown" | "failed" }
  | { ok: false; reason: "banned"; notice: SpaceBanNotice };

/** Looks a short code (or a children's house on-site token) up at the server and unseals its names. */
export async function lookupHouseInvite(code: string): Promise<LookupInviteResult> {
  try {
    return await houseServer<LookupInviteResult>('lookupHouseInvite', { at: houseText(Date.now()), code: houseText(code) }, {
      ...serverRules(),
      fetch: inviteFetch,
      // 2957dk: right after a start the handshake may not be through yet — asked only for a code of the right shape.
      sessionToken: async () => getSessionToken() ?? await waitForSessionToken(INVITE_TOKEN_WAIT_MS),
      openWithCode: async (clean: string, sealed: string) => {
        try {
          return await decryptStringWithCode(clean, sealed);
        } catch {
          return null;
        }
      },
      learnKey: (id: unknown, key: unknown) => learnFounderKeyFromInvite(id, key),
    });
  } catch {
    return { ok: false, reason: "failed" };
  }
}

// ── What the house asks now ──────────────────────────────────────────────────

/** 5925: how long the fresh read before a join waits — a dead line must not hold the button. */
const JOIN_IDENTITY_READ_MS = 8_000;

/**
 * 5925: the house's CURRENT „Beitritts-Angaben", read at the server right
 * before a join request is sealed (`GET /spaces/join-identity/:id`). A join
 * dialog snapshots the requirement when it opens; the founder may switch it
 * while the dialog stands open, and the request would then hand over a name
 * the house no longer asks for. `null` = the server knows none, or no answer
 * — the caller keeps what the dialog showed (an unanswered read is no change).
 */
export async function readHouseJoinIdentity(spaceId: string): Promise<JoinIdentityRequirement | null> {
  const token = getSessionToken();
  if (!token || !spaceId) return null;
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), JOIN_IDENTITY_READ_MS);
  try {
    const res = await fetch(apiUrl(`/spaces/join-identity/${encodeURIComponent(spaceId)}`), {
      headers: { "x-session-token": token },
      signal: stop.signal,
    });
    if (!res.ok) return null;
    const body = await res.json() as { joinIdentity?: unknown; founderId?: unknown; founderKey?: unknown; founderSealCert?: unknown };
    await learnListedFounderKey(body);
    return pickJoinIdentity(body?.joinIdentity);
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 6007 (card 6.15): the founder key the fresh read hands for a LISTED house.
 * A joiner who found the house in „Häuser entdecken" never met the founder
 * live, so `sealFor` had no key and the request went out without its sealed
 * name and AL-ID — the founder saw „Unbekannt". Learned only when the key's
 * fingerprint is the named id (`learnPresenceKeyAndSealCert`, the presence
 * door), so a server cannot slip in another key; the seal cert counts only
 * after that check. Never throws: without a key the join runs as before.
 */
export async function learnListedFounderKey(body: { founderId?: unknown; founderKey?: unknown; founderSealCert?: unknown } | null | undefined): Promise<boolean> {
  const id = typeof body?.founderId === "string" ? body.founderId : "";
  const key = body?.founderKey;
  if (!id || !key || typeof key !== "object" || Array.isArray(key)) return false;
  try {
    return await learnPresenceKeyAndSealCert(id, key as JsonWebKey, body?.founderSealCert ? { [id]: body.founderSealCert } : null);
  } catch {
    return false;
  }
}

/** 5925: only the three known requirements count; anything else is „unknown". */
export function pickJoinIdentity(v: unknown): JoinIdentityRequirement | null {
  return v === "none" || v === "displayName" || v === "fullName" ? v : null;
}

/**
 * 5925: what a join dialog may still send. `shown` is the requirement the
 * dialog shows, `current` the fresh read. A different current one stops the
 * send — the dialog then shows the new one and the person agrees again; the
 * request never carries more (or other) than the house asks now.
 */
export function joinIdentityStillHolds(shown: JoinIdentityRequirement, current: JoinIdentityRequirement | null): boolean {
  return current === null || current === shown;
}

// ── The join request ─────────────────────────────────────────────────────────

/**
 * The join request of an account that decides for itself, and what follows a
 * yes of the server: the own mark that this device asked (without it the
 * founder's answer and the first house state are refused here, 1157) and the
 * founder woken. The guardian path of a child is the caller's.
 */
export async function sendHouseJoin(
  identity: UserIdentity,
  auth: { signingKey: ReturnType<typeof getSigningKey>; publicKeyJwk: JsonWebKey },
  req: {
    spaceId: string;
    spaceName: string;
    founderId: string;
    user_name: string;
    name_kind: 'none' | 'displayName' | 'fullName';
    inviteCode?: string;
  },
): Promise<JoinRequestResult> {
  // 3510gg: the mark goes down BEFORE the request leaves. The house's node
  // answers an invite at once — the server hands it the request within this
  // very call — and its yes could arrive before a mark set afterwards: without
  // the mark this device took the node's grant from nobody, laid the house
  // without it, refused every house state of the node and never sent the node
  // its name. Not sent → the mark that stood before comes back.
  const before = houseServerSync<PendingJoinRequest | null>('houseJoinMark', { at: houseText(Date.now()), req: houseText(req) }, {}, true);
  const versuch = await sendJoinRequest({
    user_id: identity.deviceId,
    user_name: req.user_name,
    space_id: req.spaceId,
    gruender_id: req.founderId,
    name_kind: req.name_kind,
    name_verification: 'self',
    ...(req.inviteCode ? { inviteCode: req.inviteCode } : {}),
  }, auth);
  if (!versuch.ok) {
    houseServerSync('houseJoinUndo', { at: houseText(Date.now()), spaceId: houseText(req.spaceId), before: houseText(before) }, {}, true);
    return versuch;
  }
  // 873i/880: the founder woken even with the app closed (the core asks no wake: the line's own part does).
  wakeSpaceMembers(identity, { id: req.spaceId }, { important: [req.founderId] });
  return versuch;
}

// ── Closing ──────────────────────────────────────────────────────────────────

/**
 * `not-founder`: neither the founder's device nor one of his account's;
 * `sign-failed`: the death was not signed, nothing changed; `store-failed`:
 * signed, but this device could not keep the proof — nothing went out.
 */
export type CloseHouseResult = "closed" | "not-founder" | "sign-failed" | "store-failed";

/**
 * 1097: Der Gründer schließt sein Haus — es stirbt bei ALLEN.
 *
 * Reihenfolge und ihr Grund:
 *  1. Unterschreiben. Scheitert das, wird NICHT gelöscht — genau wie bei der
 *     manuellen Gründer-Übergabe. Ein Tod, der nur auf diesem Gerät gilt, ist
 *     der Zustand, den dieses Deckblatt abschafft.
 *  2. Lokal ins Toten-Buch. Ab dieser Zeile greifen alle Sperren; das Haus
 *     sendet und empfängt nichts mehr.
 *  3. Verteilen (mit der Mitgliederliste von VOR dem Aufräumen — danach ist
 *     sie weg). Best-effort: wer offline ist, erfährt es über ein anderes
 *     Mitglied oder über die Antwort auf sein nächstes Paket.
 *  4. Abbau am Server (gehalten bis bestätigt) und lokal aufräumen.
 *
 * `identity` is the one this house knows me as (3301 H1); `listIndex` the
 * house's place in the list the founder sees (kept for the closing row).
 */
export async function closeHouse(identity: UserIdentity, space: Space, listIndex = loadSpaces().findIndex(s => s.id === space.id)): Promise<CloseHouseResult> {
  // 4009z: who may close and the order are the core's
  // (`core/src/cards/house/server/founding.rs`); each step is the file that
  // keeps it. The death proof stays here byte for byte as it was signed.
  let death: SpaceDeath | null = null;
  // 2945: nullable — without a key only the directory fallback is skipped.
  let ownerAuth: ReturnType<typeof tryOwnerAuth> = null;
  // The flush and the local purge run beside the close; they start once the
  // core has answered, in its order (the broadcast goes out at its step).
  const beside: Array<() => void> = [];
  const result = await houseServer<CloseHouseResult>("closeHouse", {
    at: houseText(Date.now()),
    deviceId: houseText(identity.deviceId),
    listIndex: houseText(listIndex),
    space: houseText({ id: space.id, name: space.name, founderId: space.founderId, visibility: space.visibility, members: space.members }),
  }, {
    createSpaceDeath: async (args: Parameters<typeof createSpaceDeath>[0]) => {
      death = await createSpaceDeath(args);
      return death ? true : null;
    },
    recordSpaceDeath: () => recordSpaceDeath(death!),
    isSpaceDead: (id: string) => isSpaceDead(id),
    rememberClosedSpace: (id: string, name: string, index: number) => { rememberClosedSpace(id, name, index); return null; },
    broadcastSpaceDeath: (b: { members: Space["members"]; myDeviceId: string }) => {
      void broadcastSpaceDeath({ death: death!, members: b.members, myDeviceId: b.myDeviceId });
      return null;
    },
    canSign: () => (ownerAuth = tryOwnerAuth(identity)) !== null,
    setPurgePending: (id: string) => { setPurgePending(id); return null; },
    // 2096: held until the server confirms it, retried by the backoff tick;
    // the directory entry is the fallback (no network, an older server).
    flushSpacePurges: (opts: { onlySpaceId: string; interactive: boolean }, fallback: boolean) => {
      const auth = ownerAuth;
      beside.push(() => {
        void flushSpacePurges(opts).then((outcomes) => {
          if (fallback && auth && outcomes.get(opts.onlySpaceId) !== "done") {
            unregisterPublicSpace(opts.onlySpaceId, identity.deviceId, auth).catch(() => {});
          }
        }).catch(() => {});
      });
      return null;
    },
    // 1097 / Card 6.98: den lokalen Bestand wegräumen (`space-purge.ts`, S12).
    purgeSpaceData: (id: string) => {
      beside.push(() => { void purgeSpaceData(id).catch(err => console.warn("[space-purge] Räumen fehlgeschlagen", err)); });
      return null;
    },
  });
  for (const run of beside) run();
  return result;
}
