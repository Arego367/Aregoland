/**
 * 6682 (card 4 4.26): the child's device asks a released person for contact.
 * What comes back is kept by `release-answer.ts`.
 */
import { loadContacts } from "@/app/auth/contacts";
import { getVerwalter, requiresTouchToSign, type UserIdentity } from "@/app/auth/identity";
import { isChildLocked } from "@/app/lib/child-lock";
import { loadChildGuardianState, migrateLegacyGuardianState } from "@/app/lib/child-guardian-state";
import { askWhetherReleasedHolds, sendContactRequest, sendHealAsk, sendSymPairing } from "@/app/lib/contact-pairing";
import { whenCards } from "@/app/lib/core/app-core";
import { learnSealCert } from "@/app/lib/learned-identity-keys";
import { takeAskedMe } from "@/app/lib/pairing-offers";
import { noteReleaseAnswer, releaseAnswerHere } from "@/app/lib/release-answer";
import { isClaimedGuardianDevice } from "@/app/lib/share-consent";

/** Last unseen ask per person, while the app runs. */
const healAskedAt = new Map<string, number>();

const isGuardianDevice = (id: string) => isClaimedGuardianDevice(id) || getVerwalter().includes(id);

/**
 * After a release. First the pairing: somebody who asked the child before is
 * connected by it (3357) — the guardian's yes answers their request, so
 * nothing is asked of them (6660: the request went out all the same, met their
 * switch and the guardian read „off"). To everybody else goes the request: it is the
 * question itself, and its answer — unlike the pairing's — says openly when
 * their switch is off. Somebody who already holds the child answers it unseen
 * with a pairing (5734); that is how „accepted" becomes known.
 */
export async function askReleasedContact(identity: UserIdentity, contactId: string, key: JsonWebKey | null, isNew: boolean): Promise<void> {
  const guardian = isGuardianDevice(contactId);
  const answers = isNew && !guardian && takeAskedMe(contactId);
  noteReleaseAnswer(contactId, guardian ? "accepted" : "waiting", true);
  if (isNew) await sendSymPairing(identity, contactId, key).catch(() => false);
  if (guardian) return;
  if (answers) {
    // Unseen: do they hold the child now? Their answer makes it „accepted".
    await askWhetherReleasedHolds(identity, contactId, key);
    return;
  }
  await sendContactRequest(identity, contactId, { recipientPublicKeyJwk: key }).catch(() => undefined);
  // The switch refuses before anybody looks whether the person holds the child already — the unseen ask does.
  if (!isNew && key && releaseAnswerHere(contactId) === "off") {
    healAskedAt.set(contactId, Date.now());
    await sendHealAsk(identity, contactId, key);
  }
}

/**
 * Seal certificates a guardian's app holds for people it released here
 * (`contact_seal_certs` at its question for the state). A new one means that
 * the request sent before could not be opened by the person: ask again. The
 * frame itself proves nothing — `learnSealCert` checks each certificate against
 * the key of the stored contact.
 */
export async function takeReleaseSealCerts(identity: UserIdentity, certs: unknown): Promise<void> {
  if (!certs || typeof certs !== "object" || !isChildLocked()) return;
  await whenCards();
  const contacts = new Map(loadContacts().map((c) => [c.deviceId, c]));
  for (const [id, cert] of Object.entries(certs).slice(0, PER_CONNECT)) {
    const key = contacts.get(id)?.publicKeyJwk;
    const released = loadChildGuardianState().contacts[id];
    if (!key || !released?.granted || released.answer === "accepted") continue;
    if (await learnSealCert(id, key, cert).catch(() => false) && !requiresTouchToSign(identity)) await askReleasedContact(identity, id, key, false);
  }
}

/** The server takes ten requests a minute from one sender; the rest goes with the next connect. */
const PER_CONNECT = 8;
const HEAL_GAP_MS = 6 * 60 * 60_000;

/**
 * On connect. People released before 6682 were never really asked: with the
 * switch off by default the pairing was dropped, and nothing repeated it. Each
 * is asked once. After a refusal the unseen heal ask looks now and then
 * whether the person holds the child after all (they had asked the child
 * themselves and got the pairing late). The same for somebody who had asked
 * and has not confirmed yet (6660). Not on an account that confirms every
 * signature by finger (456).
 */
export async function askOpenReleases(identity: UserIdentity): Promise<void> {
  if (!isChildLocked() || requiresTouchToSign(identity)) return;
  await whenCards();
  migrateLegacyGuardianState();
  const contacts = new Map(loadContacts().map((c) => [c.deviceId, c]));
  let asked = 0;
  for (const [id, released] of Object.entries(loadChildGuardianState().contacts)) {
    const key = contacts.get(id)?.publicKeyJwk;
    if (!released?.granted || !key || asked >= PER_CONNECT) continue;
    if (!released.answer) {
      asked++;
      await askReleasedContact(identity, id, key, false);
    } else if (released.answer === "waiting") {
      if (!released.askedAt) noteReleaseAnswer(id, "waiting"); // asked before 6682x: the seven days count from here
      if (Date.now() - (healAskedAt.get(id) ?? 0) > HEAL_GAP_MS) {
        healAskedAt.set(id, Date.now());
        if (await askWhetherReleasedHolds(identity, id, key)) asked++;
      }
    } else if (released.answer === "off" && Date.now() - (healAskedAt.get(id) ?? 0) > HEAL_GAP_MS) {
      asked++;
      healAskedAt.set(id, Date.now());
      await sendHealAsk(identity, id, key);
    }
  }
}
