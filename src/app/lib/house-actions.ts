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
import { wireName, type ShareableName } from "@/app/lib/shareable-name";
import { ownNameToNewContacts } from "@/app/lib/own-name-gate";
import { isFounderDevice } from "@/app/lib/founder-acting";
import { getLearnedIdentityKey } from "@/app/lib/learned-identity-keys";
import { decryptStringWithCode, encryptStringWithCode } from "@/app/lib/short-code-crypto";
import { spaceBanNoticeFrom, type SpaceBanNotice } from "@/app/lib/space-bans";
import { createSpaceDeath, isSpaceDead, recordSpaceDeath, rememberClosedSpace, setPurgePending } from "@/app/lib/space-death";
import { broadcastSpaceDeath, flushSpacePurges } from "@/app/lib/space-death-sync";
import { createSpaceId } from "@/app/lib/space-id";
import { purgeSpaceData } from "@/app/lib/space-purge";
import { wakeSpaceMembers } from "@/app/lib/space-wake";
import { DEFAULT_FOUNDER_GONE_ACTION } from "@/app/lib/space-founder-gone";
import {
  fetchInviteByCode, inviteCreateCanonical, inviteSealedContent, learnFounderKeyFromInvite, postInviteCode, savePendingRequest, loadPendingRequests, removePendingRequest,
  sendJoinRequest, unregisterPublicSpace, type JoinRequestResult, type SpaceFeatures,
} from "@/app/lib/spaces-api";
import {
  createGlobalChannel, loadSpaces, memberHasDevice, spaceFskLevels,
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
  // Die Kennung trägt ihren Gründer in sich (`space-id.ts`). Vorher stand hier
  // `space-${Date.now().toString(36)}` — ein blanker Zeitstempel, im Voraus
  // ausrechenbar, und damit war jede noch unbenutzte Kennung im Voraus
  // besetzbar (1267: 20 in 64 ms, keine abgelehnt).
  const spaceId = await createSpaceId(o.founderId);
  // 1168 Sub c: 7-Tage-Trial bei Erstellung. Server kriegt den Init-Aufruf
  // (Anker) — bei Offline fällt der Client auf den lokal initialen Trial-Stand
  // zurück, der spätere Sync setzt das Server-Original drüber.
  const initialPay = makeInitialSpacePayState();
  const now = new Date().toISOString();
  return {
    id: spaceId,
    name: o.name.trim(),
    description: o.description.trim(),
    template: o.template,
    color: o.color,
    founderId: o.founderId,
    members: [{
      deviceId: o.founderId,
      displayName: ownShareableNameAs(o.founderId), // 3301: the founding identity's name
      role: "founder",
      joinedAt: now,
    }],
    posts: [],
    channels: [createGlobalChannel(spaceId)],
    rooms: [],
    customRoles: [],
    tags: o.tags,
    createdAt: now,
    visibility: "private",
    // 1258d: jeder neue Raum entsteht als FSK 18 (Festwert). Senkung läuft
    // ausschließlich über den Antrags-/Reviewer-Pfad in den Settings (6.49).
    fsk: 18,
    paidUntil: initialPay.paidUntil,
    autoRenew: initialPay.autoRenew,
    payStatus: initialPay.payStatus,
    // Aufgabe 1170b: features vom Vorlagen-Default oder vom Gründer angepasst.
    features: o.features,
    // Frischer Heartbeat-Stempel (er trägt den Roster).
    founderLastSeen: now,
    // Ein neues Haus bleibt stehen, wenn der Gründer wegfällt — es kann dann
    // über einen Antrag bei uns einen neuen Gründer bekommen. Umstellbar in
    // den Haus-Einstellungen.
    founderGoneAction: DEFAULT_FOUNDER_GONE_ACTION,
  };
}

// ── Invite codes ─────────────────────────────────────────────────────────────

// 366u: Zeichenvorrat des 6-Zeichen-Einladungscodes — identisch zum CHARSET des
// Servers (ohne verwechselbare Zeichen I/O/0/1). Der Client erzeugt den Code
// selbst, damit er Haus-/Gründer-Name VOR dem Registrieren mit dem aus dem
// Code abgeleiteten Schlüssel sealen kann.
const INVITE_CODE_CHARSET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';

export function generateInviteCode(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(6));
  return Array.from(bytes, (b) => INVITE_CODE_CHARSET[b % INVITE_CODE_CHARSET.length]).join('');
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
export const QR_INVITE_TOKEN_LENGTH = 26;
export function generateQrInviteToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(QR_INVITE_TOKEN_LENGTH));
  return 'QR' + Array.from(bytes, (b) => INVITE_CODE_CHARSET[b % INVITE_CODE_CHARSET.length]).join('');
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
  return Math.max(...spaceFskLevels(space), 0) < 16;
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
  try {
    // 366u (Grundsatz „Server nur Ciphertext"): Der Client erzeugt den Code
    // selbst, leitet daraus einen Schlüssel ab und sealt die Namen (`enc:sc1:`,
    // short-code-crypto). Der Server speichert nur Ciphertext; die
    // Klartext-Felder reisen leer mit. Der Einlöser tippt/scannt den Code und
    // entsiegelt damit.
    // 2957ac: and this device's public identity key, so the joiner can seal
    // its name and AL-ID for the inviter (`inviteSealedContent`).
    // 3005ai: whoever holds the code is nobody I know yet — the new-contact rule.
    // 3510en (CEO 3510em): an admin's code names the house's founder as its
    // addressee — the request goes to him and the joiner anchors him. Sealed
    // then: the founder's own key (public, self-certifying — the joiner seals
    // its name for him) and no founder name (his name to a stranger is his
    // choice, `ownNameToNewContacts`, not the admin's).
    const forFounder = !!space.founderId && !isFounderDevice(space, identity);
    const founderKey = forFounder
      ? (space.members.find((m) => m.deviceId === space.founderId)?.signalBundle?.publicKeyJwk ?? getLearnedIdentityKey(space.founderId) ?? null)
      : identity.publicKeyJwk;
    const sealedContent = forFounder
      ? inviteSealedContent(space.name, '', founderKey)
      : inviteSealedContent(space.name, ownNameToNewContacts(ownShareableNameAs(identity.deviceId), identity.deviceId), identity.publicKeyJwk);
    // 1137: Eigentümer-Nachweis. EINMAL signieren, bevor die Kollisions-Schleife
    // losläuft — der Code steht bewusst nicht im Signier-String, sonst
    // verlangte jeder der bis zu 5 Versuche bei einem Touch-Konto einen eigenen
    // Fingerabdruck.
    const auth = tryOwnerAuth(identity);
    if (!auth) return { ok: false, error: "sign" };
    const timestamp = Date.now();
    // 1173: Das Signieren hat einen EIGENEN catch — ein abgebrochener
    // Fingerabdruck ist kein totes Netz (P14: der Grund muss stimmen).
    let signature: string;
    try {
      signature = await signData(auth.signingKey, inviteCreateCanonical(space.id, identity.deviceId, timestamp));
    } catch {
      return { ok: false, error: "sign" };
    }
    // 1133i: Kinder-Haus → Vor-Ort-QR statt Kurzcode. Weiß dieses Gerät die
    // Stufen-Menge noch nicht, fängt es beim Kurzcode an und stellt um, sobald
    // der Server `qr_only` sagt — entschieden wird dort, nicht hier.
    let qrOnly = spaceNeedsQrInvite(space);
    let last: IssueInviteResult = { ok: false, error: "retry" };
    // Bis zu 5 Versuche bei (sehr seltener) Code-Kollision (Server antwortet 409).
    for (let attempt = 0; attempt < 5; attempt++) {
      const code = qrOnly ? generateQrInviteToken() : generateInviteCode();
      const sealed = await encryptStringWithCode(code, sealedContent);
      const res = await postInviteCode({
        spaceId: space.id,
        role,
        founderId: identity.deviceId,
        ...(forFounder ? { addresseeId: space.founderId } : {}),
        expiresAt,
        // 1133i: Beim Vor-Ort-QR ist die Einmal-Verwendung Pflicht — der Server
        // erzwingt sie ohnehin, hier steht sie, damit die Anfrage die Wahrheit sagt.
        singleUse: qrOnly,
        code,
        sealed,
        // Aufgabe 415: Beitritts-Anforderung am Kurzcode mitführen, damit der
        // Einlöser sie VOR dem Beitritt sieht (Default 'displayName').
        joinIdentity: space.joinIdentityRequirement ?? 'displayName',
      }, auth, { signature, timestamp });
      if (res.status === 409) { last = { ok: false, error: "retry" }; continue; } // Kollision → neuer Code
      // 1133i: Sagt der Server `qr_only`, war die Vermutung oben zu lasch —
      // einmal umstellen und denselben Weg mit dem langen Token gehen.
      if (!res.ok && res.error === 'qr_only' && !qrOnly) { qrOnly = true; continue; }
      if (res.ok) return { ok: true, code: res.code ?? code, qrOnly };
      // 1173: `status: 0` heißt, die Anfrage kam gar nicht erst an — nur DAS
      // ist „Server nicht erreichbar". Jede andere Antwort hat der Server
      // selbst geschickt: er ist erreichbar und sagt Nein.
      return { ok: false, error: res.status === 0 ? "offline" : "denied" };
    }
    return last;
  } catch {
    // 1173: Hierher kommt nur, was NEBEN dem Signieren und dem Aufruf
    // schiefgeht (Sealen des Namens-Blobs, Code-Erzeugung).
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
  const clean = code.trim().toUpperCase();
  // 1133i: Neben dem Kurzcode kommt auch der Vor-Ort-Token eines Kinder-Hauses
  // hier an (`QR` + 26 Zeichen).
  const isQrToken = clean.length === QR_INVITE_TOKEN_LENGTH + 2 && clean.startsWith('QR');
  if (!isQrToken && (clean.length < 4 || clean.length > 8)) return { ok: false, reason: "malformed" };
  try {
    // 2945t: the lookup needs a proven caller — the server answers only an
    // account whose level the house admits (a too-young one gets the same
    // 404 as an unknown code), so the house name is never even loaded.
    // 2957dk: right after a start the handshake may not be through yet —
    // without the token the server's answer is the same 404 as a bad code.
    const inviteToken = getSessionToken() ?? await waitForSessionToken(INVITE_TOKEN_WAIT_MS);
    const res = await fetchInviteByCode(clean, inviteToken);
    if (res.status !== 200) {
      if (res.status === 404) return { ok: false, reason: "unknown" };
      // 3299: the house banned this person — the code is good, the way in is not.
      if (res.status === 403) {
        const notice = spaceBanNoticeFrom(res.json);
        if (notice) return { ok: false, reason: "banned", notice };
      }
      return { ok: false, reason: "failed" };
    }
    const data = (res.json ?? {}) as Record<string, unknown>;
    let spaceName = typeof data.spaceName === 'string' && data.spaceName ? data.spaceName : undefined;
    let founderName = typeof data.founderName === 'string' && data.founderName ? wireName(data.founderName) : undefined;
    // 366u: Haus-Name + Gründer-Name aus dem mit dem Code abgeleiteten Schlüssel
    // entsiegeln (`enc:sc1:`). Alt-Codes ohne `sealed` tragen die Namen weiter
    // im Klartext (`data.spaceName`/`data.founderName`).
    if (typeof data.sealed === 'string' && data.sealed) {
      try {
        const parsed = JSON.parse(await decryptStringWithCode(clean, data.sealed)) as { spaceName?: unknown; founderName?: unknown; founderKey?: unknown };
        if (typeof parsed.spaceName === 'string' && parsed.spaceName) spaceName = parsed.spaceName;
        if (typeof parsed.founderName === 'string' && parsed.founderName) founderName = wireName(parsed.founderName);
        // 2957ac: the inviter's key, checked against the founder id the
        // request goes to — then the join request carries name and AL-ID
        // sealed for the founder instead of nothing.
        await learnFounderKeyFromInvite(data.founderId, parsed.founderKey);
      } catch { /* Blob unlesbar (abweichender Code) → Klartext-Werte behalten */ }
    }
    if (typeof data.spaceId !== 'string' || !data.spaceId) return { ok: false, reason: "failed" };
    return {
      ok: true,
      invite: {
        spaceId: data.spaceId,
        spaceName,
        founderName,
        founderId: typeof data.founderId === 'string' && data.founderId ? data.founderId : undefined,
        joinIdentity: data.joinIdentity as JoinIdentityRequirement | undefined,
        needsGuardian: data.needsGuardian === true,
        inviteCode: clean,
      },
    };
  } catch {
    return { ok: false, reason: "failed" };
  }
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
  const marksBefore = loadPendingRequests();
  savePendingRequest({
    space_id: req.spaceId, space_name: req.spaceName, gruender_id: req.founderId, sent_at: new Date().toISOString(),
    // 3510do: the name it sealed for the founder — sent to the house's node
    // when the node carries the invite out (node-join.ts).
    ...(req.name_kind !== 'none' && req.user_name ? { join_name: req.user_name } : {}),
  });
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
    const before = marksBefore.find((r) => r.space_id === req.spaceId);
    if (before) savePendingRequest(before); else removePendingRequest(req.spaceId);
    return versuch;
  }
  // 873i: Den Gründer auch bei geschlossener App wecken — eine Beitrittsanfrage
  // blieb sonst liegen, bis er zufällig online kam. (Nur der Gründer ist hier
  // bekannt; weitere Moderatoren erfahren es über den Haus-Abgleich.)
  // 880: Ohne Mitglieder-Liste — als Nicht-Mitglied kennen wir die Weck-Wünsche
  // des Hauses nicht; der Gründer zählt damit als Standard und wird für dieses
  // wichtige Ereignis geweckt.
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
  const id = space.id;
  // 3305: der Gründer ist die PERSON — auf seinem weiteren Gerät schließt auch
  // dieses Gerät, im Namen des Gründers.
  const founderMember = space.members.find(m => m.deviceId === space.founderId);
  const onFounderDevice = space.founderId === identity.deviceId;
  if (!onFounderDevice && !(founderMember && memberHasDevice(founderMember, identity.deviceId))) return "not-founder";
  const death = await createSpaceDeath({
    spaceId: id,
    allowTouch: true,
    founderId: space.founderId,
    founderDevices: founderMember?.memberDevices,
  });
  if (!death) return "sign-failed";
  recordSpaceDeath(death);
  // The death proof must be on this device before anything goes out: a full
  // store would broadcast a close that this device itself does not hold.
  if (!isSpaceDead(id)) return "store-failed";
  // 2096 (card 0.1.90): the row stays in the founder's list, at its spot,
  // until the close is over there. The clearing below takes the space
  // record, so the name and the position are kept beside the proof.
  rememberClosedSpace(id, space.name, listIndex);
  void broadcastSpaceDeath({ death, members: space.members, myDeviceId: identity.deviceId });
  // 1153: Der Server soll das geschlossene Haus wirklich abbauen — Anker-Zeile,
  // AL-H-ID und alles übrige Haus-Gebundene. Der Abbau schließt den
  // Verzeichnis-Eintrag mit ein; `unregisterPublicSpace` bleibt nur der
  // Rückfall, falls der Aufruf nicht ankommt (kein Netz, älterer Server).
  //
  // 2096: The teardown is HELD until the server confirms it (`purgePending`
  // in the death book, retried by the backoff tick in `App.tsx`). Sent once
  // and forgotten, a close made offline left the space alive at the server.
  // 2945: nullable — without a key only the directory fallback is skipped.
  const ownerAuth = tryOwnerAuth(identity);
  setPurgePending(id);
  void flushSpacePurges({ onlySpaceId: id, interactive: true }).then((outcomes) => {
    if (outcomes.get(id) !== "done" && space.visibility === "public" && ownerAuth) {
      unregisterPublicSpace(id, identity.deviceId, ownerAuth).catch(() => {});
    }
  }).catch(() => {});
  // 1097 / Card 6.98: den lokalen Bestand wegräumen (`space-purge.ts`, S12).
  void purgeSpaceData(id).catch(err => console.warn("[space-purge] Räumen fehlgeschlagen", err));
  return "closed";
}
