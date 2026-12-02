// ── Questions in a house call — the state the server keeps (556) ──────────
//
// Participants of a running house call ask questions, the others vote them
// up, a call moderator takes them in turn („Jetzt dran" → „Beantwortet"),
// hides one, or — with „Fragen erst freigeben" on — approves or rejects each
// new one first. The server is the one place every participant reaches, so it
// holds the order and enforces the rights: who may moderate is the server's
// own call-moderator check (`isCallModerator`), not the app's word.
//
// WHAT THE SERVER CANNOT READ. A question's text is sealed on the asking
// device (AES-256-GCM) under the call's question key — a random key one
// participant makes and hands to the others sealed under the call sender keys
// (6.24). The server only ever holds the key's fingerprint (`keyId`, SHA-256)
// and the sealed bytes, like the sealed call setup beside it (448bs).
//
// ANONYMOUS MEANS ANONYMOUS FOR EVERYONE, THE MODERATOR INCLUDED (Aras 556f,
// Q302 A). The server knows which line a question came on — it has to, to
// show the asker „Wartet auf Freigabe" on his own question — but it never
// hands that device id on for an anonymous one: `by` is null in every view,
// and only the asker's own view says `mine`.
//
// RAM ONLY. The state hangs on the call object (`call.questions`) and dies
// with the call; a server restart forgets it like it forgets the roster. No
// table, no buffer, no copy to the house nodes (a node keeps its own from
// the frames the app sends it, 5659a).
//
// PURE: no socket, no clock of its own. Cases in call-questions.smoke.mjs.
//
// 5659a — THE SAME RULES ON THE HOUSE'S NODE. The node keeps the questions of
// the calls it carries with this very file (`daemon/call-questions.js`, kept
// byte-equal by tests/call-questions-parity.smoke.mjs). The app sends every
// question frame both ways, so both copies name a question alike: its id is
// the nonce of its sealed text (`questionIdOf`), not a counter that two places
// would count apart — a vote or a pin sent with an id lands on the same
// question at both. A second ask with a nonce already in use is refused
// (`duplicate`).

/** At most this many questions per call — a pump stops here. */
export const CALL_QA_MAX_QUESTIONS = 200;
/** At most this many questions one device asks in one call. */
export const CALL_QA_MAX_PER_ASKER = 30;
/** Sealed text cap (base64 of iv + ct): 500 characters of question fit well below. */
export const CALL_QA_MAX_SEALED_CHARS = 4096;
/** A key fingerprint: SHA-256 as 64 lowercase hex digits. */
const KEY_ID_RE = /^[0-9a-f]{64}$/;
const B64_RE = /^[A-Za-z0-9+/]+={0,2}$/;
/** 5659a: the nonce of a sealed text — 12 bytes, as the app makes it (16 base64 characters). */
const IV_RE = /^[A-Za-z0-9+/]{16}$/;

/** A fresh question state for a call. */
export function createCallQuestions() {
  return {
    /** Fingerprint of the question key in use, or null until someone asks. */
    keyId: null,
    /** Devices that said they hold the key (claimed it, or opened a share). */
    holders: new Set(),
    /** „Fragen erst freigeben" — per session, default off (556f). */
    approval: false,
    seq: 0,
    /** id → question, in asking order. */
    questions: new Map(),
  };
}

/** A well-formed sealed blob `{v:1, iv, ct}`, or null. */
export function readSealed(sealed) {
  if (!sealed || typeof sealed !== 'object') return null;
  const { v, iv, ct } = sealed;
  if (v !== 1 || typeof iv !== 'string' || typeof ct !== 'string') return null;
  if (!IV_RE.test(iv) || !B64_RE.test(ct)) return null;
  if (iv.length + ct.length > CALL_QA_MAX_SEALED_CHARS) return null;
  return { v: 1, iv, ct };
}

export function isKeyId(keyId) {
  return typeof keyId === 'string' && KEY_ID_RE.test(keyId);
}

/**
 * 5659a: a question's id — `q` and the nonce of its sealed text (base64url),
 * the same wherever the ask lands.
 */
export function questionIdOf(sealed) {
  return `q${String(sealed.iv).replace(/\+/g, '-').replace(/\//g, '_')}`;
}

/**
 * A device claims the question key. The first claim of a call wins; a later
 * one with another fingerprint changes nothing (the device then asks for the
 * key in use). Returns true when the claim set or matched the key.
 */
export function claimKey(qa, deviceId, keyId) {
  if (!isKeyId(keyId)) return false;
  if (qa.keyId === null) {
    qa.keyId = keyId;
    qa.holders = new Set([deviceId]);
    return true;
  }
  if (qa.keyId !== keyId) return false;
  qa.holders.add(deviceId);
  return true;
}

/**
 * Who of the call can hand the key on to `requesterId` — holders sitting in
 * the call, longest-holding first, at most `max`. Empty while a key is in use
 * means nobody present can open the questions any more.
 */
export function keyHoldersFor(qa, participantIds, requesterId, max = 3) {
  const present = new Set(participantIds);
  const out = [];
  for (const id of qa.holders) {
    if (id === requesterId || !present.has(id)) continue;
    out.push(id);
    if (out.length >= max) break;
  }
  return out;
}

/**
 * Nobody in the call holds the key any more: every question is unreadable for
 * everyone left, so they go and the next asker makes a new key. The approval
 * switch stays — it is the moderator's choice for this session.
 */
export function resetQuestions(qa) {
  qa.keyId = null;
  qa.holders = new Set();
  qa.questions = new Map();
}

/**
 * A participant asks. Returns `{ question }` or `{ error }`:
 * `no_key` (sealed under another key than the one in use), `bad_question`,
 * `too_many`, 5659a `duplicate` (its nonce names a question already).
 */
export function askQuestion(qa, askerId, { sealed, keyId, anon }, now) {
  if (qa.keyId === null || keyId !== qa.keyId) return { error: 'no_key' };
  const s = readSealed(sealed);
  if (!s) return { error: 'bad_question' };
  const id = questionIdOf(s);
  if (qa.questions.has(id)) return { error: 'duplicate' };
  if (qa.questions.size >= CALL_QA_MAX_QUESTIONS) return { error: 'too_many' };
  let mine = 0;
  for (const q of qa.questions.values()) if (q.askerId === askerId) mine++;
  if (mine >= CALL_QA_MAX_PER_ASKER) return { error: 'too_many' };
  qa.seq += 1;
  const question = {
    id,
    sealed: s,
    keyId,
    anon: anon === true,
    askerId,
    status: qa.approval ? 'pending' : 'open',
    now: false,
    votes: new Set(),
    at: now,
    /** Viewers that were sent this question — they get `gone` when it leaves their view. */
    seenBy: new Set(),
  };
  qa.questions.set(question.id, question);
  return { question };
}

/** Vote up (`on`) or take the vote back. Only open questions take votes. */
export function voteQuestion(qa, voterId, id, on) {
  const q = qa.questions.get(String(id));
  if (!q || q.status !== 'open') return null;
  const had = q.votes.has(voterId);
  if (on === had) return null;
  if (on) q.votes.add(voterId); else q.votes.delete(voterId);
  return q;
}

/**
 * A moderator acts on one question. Returns the questions that changed (the
 * one, and a former „Jetzt dran" that lost its pin), or null when the action
 * does not fit the question's state. `reject` deletes — the asker sees it
 * disappear, without a reason (556g).
 */
export function moderateQuestion(qa, id, action) {
  const q = qa.questions.get(String(id));
  if (!q) return null;
  switch (action) {
    case 'approve':
      if (q.status !== 'pending') return null;
      q.status = 'open';
      return [q];
    case 'reject':
      if (q.status !== 'pending') return null;
      q.status = 'rejected';
      qa.questions.delete(q.id);
      return [q];
    case 'now': {
      if (q.status !== 'open' || q.now) return null;
      const changed = [q];
      for (const other of qa.questions.values()) {
        if (other.now) { other.now = false; changed.push(other); }
      }
      q.now = true;
      return changed;
    }
    case 'answered':
      if (q.status !== 'open') return null;
      q.status = 'answered';
      q.now = false;
      return [q];
    case 'hide':
      if (q.status !== 'open') return null;
      q.status = 'hidden';
      q.now = false;
      return [q];
    case 'unhide':
      if (q.status !== 'hidden') return null;
      q.status = 'open';
      return [q];
    default:
      return null;
  }
}

/** May this viewer see this question at all? */
export function questionVisibleTo(q, viewerId, isModerator) {
  switch (q.status) {
    case 'open':
    case 'answered':
      return true;
    case 'pending':
      return isModerator || q.askerId === viewerId;
    case 'hidden':
      return isModerator;
    default:
      return false;
  }
}

/**
 * The question as this viewer gets it, or null when it is not for him.
 * `by` is the asker's device id for a named question and null for an
 * anonymous one — for every viewer alike, the moderator included.
 */
export function questionView(q, viewerId, isModerator) {
  if (!questionVisibleTo(q, viewerId, isModerator)) return null;
  return {
    id: q.id,
    sealed: q.sealed,
    keyId: q.keyId,
    by: q.anon ? null : q.askerId,
    anon: q.anon,
    mine: q.askerId === viewerId,
    status: q.status,
    now: q.now,
    votes: q.votes.size,
    voted: q.votes.has(viewerId),
    at: q.at,
  };
}

/** Every question this viewer may see, marking them as seen by him. */
export function questionsSnapshot(qa, viewerId, isModerator) {
  const out = [];
  for (const q of qa.questions.values()) {
    const view = questionView(q, viewerId, isModerator);
    if (view) { q.seenBy.add(viewerId); out.push(view); }
    else q.seenBy.delete(viewerId);
  }
  return out;
}

/**
 * What one viewer gets for a changed question: `{ question }` to show or
 * update it, `{ gone: id }` when it left his view (only to who had it), or
 * null when it is none of his business.
 */
export function questionUpdateFor(q, viewerId, isModerator) {
  const view = questionView(q, viewerId, isModerator);
  if (view) { q.seenBy.add(viewerId); return { question: view }; }
  if (q.seenBy.delete(viewerId)) return { gone: q.id };
  return null;
}
