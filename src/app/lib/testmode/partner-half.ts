/**
 * The partner's half of the scenarios between test devices (3461g): runs on
 * every test device while it holds a role, and answers what another role's
 * device does — never anyone else's.
 *   * a contact request from a partner device → accepted;
 *   * a test text `[Testlauf] <scenario> <nonce>` from a partner, or a test
 *     picture `testlauf-<scenario>-<nonce>.png` (3461bl) → answered with
 *     `[Testlauf-Quittung] <nonce>`, once per nonce.
 */

import { contactRequestEntryId, loadContactRequests } from '@/app/lib/contact-requests';
import { answerContactRequest } from '@/app/lib/contact-request-notice';
import { CHATS_CHANGED_EVENT } from '@/app/lib/chats';
import { historyWith, isContact, partners, readTestFileName, readTestText, receiptText, sendText } from '@/app/lib/testmode/peer';

const CONTACT_REQUESTS_EVENT = 'aregoland-contact-requests-changed';

let running = false;
const answered = new Set<string>();
const accepted = new Set<string>();

async function partnerIds(): Promise<Set<string>> {
  try { return new Set((await partners()).map((p) => p.deviceId)); } catch { return new Set(); }
}

async function acceptRequests(): Promise<void> {
  const ids = await partnerIds();
  for (const req of loadContactRequests()) {
    const id = contactRequestEntryId(req);
    if (!ids.has(req.deviceId) || accepted.has(id)) continue;
    accepted.add(id);
    answerContactRequest(id, 'accept');
  }
}

async function answerTexts(): Promise<void> {
  const ids = await partnerIds();
  for (const peer of ids) {
    if (!isContact(peer)) continue;
    const history = historyWith(peer);
    const mine = new Set(history.filter((m) => m.sender === 'me').map((m) => m.text.trim()));
    for (const m of history.slice(-30)) {
      if (m.sender !== 'them') continue;
      const t = readTestText(m.text) ?? (m.type === 'image' || m.type === 'file' ? readTestFileName(m.fileName) : null);
      if (!t || answered.has(t.nonce) || mine.has(receiptText(t.nonce))) continue;
      answered.add(t.nonce);
      await sendText(peer, receiptText(t.nonce)).catch(() => answered.delete(t.nonce));
    }
  }
}

export function startPartnerHalf(): () => void {
  if (running) return () => {};
  running = true;
  const onRequests = () => { void acceptRequests(); };
  const onChats = () => { void answerTexts(); };
  window.addEventListener(CONTACT_REQUESTS_EVENT, onRequests);
  window.addEventListener(CHATS_CHANGED_EVENT, onChats);
  const tick = setInterval(() => { onRequests(); onChats(); }, 30_000);
  onRequests();
  onChats();
  return () => {
    running = false;
    clearInterval(tick);
    window.removeEventListener(CONTACT_REQUESTS_EVENT, onRequests);
    window.removeEventListener(CHATS_CHANGED_EVENT, onChats);
  };
}
