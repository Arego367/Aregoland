// 7434 — what a kept mail is worth to the person: the kind its wake names.
//
// WHY. Until Nest 1.106 every newly kept mail woke the owner's devices as „New
// message" (6291). But contacts hand in far more than messages: a child's
// family round, a correction, a withdrawal, a group's new name. Aras was told
// of messages that did not exist, and the tap showed none.
//
// The answer follows the delivery table of the app (`wake` of the row each tag
// belongs to, `core/src/transport/delivery/outbound.rs` +
// `native/shared/generated/vectors/delivery-rules.json`): the kind the sender's
// own wake-up names for the same packet. Two rows differ on purpose:
// `family_round` is bookkeeping between devices with nothing to see, and a
// house chat's own notice is the house wake the sender sends (space-wake.ts).
//
// A tag not listed here wakes SILENTLY: the device takes the mail and the app
// says itself what is new. A new tag that deserves a notice of its own belongs
// here in the same change that adds it to the outbound table.

import { NEST_BODY_TAG, NEST_MAIL_PROBE_TAG } from './nest-mail.js';

/** The wake-up that shows nothing: the page runs and takes the mail. */
export const SILENT = 'revoke';
/** The app's `NEST_FRAMES_TAG`: one medium as a list of frames. */
const FRAMES_TAG = 'nest:frames';

const KIND_OF_TAG = new Map(Object.entries({
  'untagged:message': 'message',
  'untagged:group-message': 'message',
  file: 'file',
  'file:group': 'file',
  calendar_invite: 'calendar',
  calendar_rsvp: 'calendar',
  calendar_proposal: 'calendar',
  calendar_proposal_response: 'calendar',
  event_alternative_proposal: 'calendar',
  meal_suggestion_post: 'calendar',
  task_invite: 'task',
  task_status_update: 'task',
  task_approval_report: 'task',
  task_approval_decision: 'task',
  room_task_upsert: 'task',
  room_task_comment: 'task',
  task_list_invite: 'list',
  task_list_item_status: 'list',
  shopping_list_post: 'list',
  moment_start: 'moment',
  moment_react: 'moment',
  moment_comment: 'moment',
  pinboard_post: 'moment',
  attachment_start: 'moment',
  bring_list_post: 'moment',
  food_offer_post: 'moment',
  poll_post: 'moment',
  timetable_plan: 'moment',
  cost_item: 'moment',
  budget_item: 'moment',
  points_item: 'moment',
  pocket_money_config: 'moment',
  pocket_money_entry: 'moment',
  pocket_money_request: 'moment',
  booking_relay: 'space',
  absence_relay: 'space',
  house_points: 'space',
  mls_welcome: 'space', // as the founder's own wake-up (use-p2p-handlers)
}));

/** Most urgent first — the order the wakes of one round go out in. */
const ORDER = ['message', 'file', 'calendar', 'task', 'list', 'moment', 'space', SILENT];
export const wakeRank = (kind) => { const i = ORDER.indexOf(kind); return i < 0 ? ORDER.length : i; };

const parsed = (text) => { try { return JSON.parse(text); } catch { return null; } };

function kindOfPacket(tag, payload) {
  // A new group is news; its new name, a member more or less and „catch me up" are not.
  if (tag === 'group_event') return parsed(payload)?.action === 'group_announce' ? 'moment' : SILENT;
  return KIND_OF_TAG.get(tag) ?? SILENT;
}

/** The kind the wake for this mail names. `inner` = the packet as the contact sent it. */
export function wakeKindOfMail(inner) {
  const packet = parsed(inner);
  const tag = packet?.tag;
  const payload = packet?.payload;
  if (typeof tag !== 'string') return SILENT;
  if (tag === FRAMES_TAG) return kindOfPacket(parsed(payload)?.[0]?.tag);
  if (tag === NEST_BODY_TAG) return kindOfPacket(parsed(payload)?.first?.tag);
  // The scenario `connection.nest-mail-wake`: a probe stands for a message, or for the tag it names.
  if (tag === NEST_MAIL_PROBE_TAG) {
    const as = parsed(payload)?.wakeTag;
    return typeof as === 'string' ? kindOfPacket(as) : 'message';
  }
  return kindOfPacket(tag, payload);
}
