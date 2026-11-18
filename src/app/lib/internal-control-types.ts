/**
 * Interne `_t`-Steuerpaket-Typen — Pakete, die der Empfänger STILL verarbeitet und
 * NIE als Chat-Text rendert (507b/539a). Normalerweise trägt jedes dieser Pakete
 * einen Envelope-Typ (`msg.t`) und wird im P2P-Empfangs-Switch sauber abgezweigt.
 * Geht der Envelope-Typ unterwegs verloren (Transport-Race rund um 503/506) und
 * fällt das Paket in den Chat-Fallback durch, fängt diese Liste es dort ab: ein
 * `_t`, das hier steht, ist garantiert kein Chat-Inhalt und darf nie als rohes
 * JSON in der Unterhaltung auftauchen. Die regulär gerenderten Chat-Typen
 * (`file`, `group_msg`, `msg`) stehen bewusst NICHT in dieser Liste.
 *
 * Eigene Datei (539a), damit Empfangspfad (p2p-manager) und Anzeige-Pfad
 * (menschen-Liste) DIESELBE Wahrheit teilen, ohne den schweren p2p-manager zu
 * importieren.
 */
export const INTERNAL_CONTROL_TYPES: ReadonlySet<string> = new Set([
  'device_roster', 'profile_share',
  'calendar_invite', 'calendar_invite_cancel', 'calendar_rsvp',
  'calendar_proposal', 'calendar_proposal_response',
  // 3300g: the appointment request is gone, but an older client may still
  // send its three packets — they stay here so they never render as chat text.
  'slot_request', 'slot_response', 'slot_withdraw', 'event_alternative_proposal',
  // 2944e #23: die Rückholung (901/901b/901c) — fiel ihr Umschlag-Typ weg,
  // stand das Paket als rohes JSON im Chat.
  'history_restore_request', 'history_restore_chunk', 'calendar_resync_offer',
  'booking_relay', 'absence_relay',
  'task_invite', 'task_status_update', 'task_list_invite', 'task_list_item_status',
  'task_list_invite_revoke', 'task_invite_revoke', 'task_invite_decline',
  'task_approval_report', 'task_approval_decision',
  'moment_start', 'moment_chunk', 'moment_revoke', 'moment_react', 'moment_comment',
  // 1490af: the receiver's hold and its later ask for a moment's medium.
  'moment_media_hold', 'moment_media_request',
  'group_call_ring', 'group_call_cancel', 'group_call_key', 'group_call_live',
  'pocket_money_config', 'pocket_money_entry', 'pocket_money_request',
  'family_reward',
  'family_round',
  // Rückgebaute Sorte (Aras 1039b): wird nicht mehr gesendet, bleibt aber im Netz
  // — ein noch nicht aktualisiertes Gerät schickt sie weiter, und sie darf nie als
  // roher Text in der Unterhaltung landen.
  'family_group',
  'group_areas',
  'pinboard_post',
  'bring_list_post',
  'food_offer_post',
  'meal_suggestion_post',
  'shopping_list_post',
  'poll_post',
  'timetable_plan',
  'cost_item',
  'budget_item',
  'attachment_start', 'attachment_chunk',
  'room_task_upsert', 'room_task_remove', 'room_task_comment',
  'group_event', 'mls_welcome',
  'group_file_start', 'group_file_chunk', 'file_start', 'file_chunk', 'file_resume',
  // 802 (4.77): Empfangs-Bestätigung zwischen Personen — generische Paket-Quittung
  // + „was kam seit X?"-Delta. Netz für neue Clients, damit ein durchgefallener
  // Steuerrahmen nie als Chat-Text erscheint (die drei haben eigene Empfangs-Zweige).
  'pkt_ack', 'delivery_state_request', 'delivery_state',
  // 1816 (Card 0.69): die Nachfrage vor dem Nachsenden und ihre Antwort. Beide
  // tragen ihren `_t` im Paket, damit dieses Netz sie auch dann erkennt, wenn
  // der Umschlag-Typ unterwegs verlorengeht.
  'delivery_have_request', 'delivery_have',
]);

/**
 * 539a: String-Ebene-Netz für den Fall, dass ein internes Steuerpaket gar nicht
 * sauber als JSON-Objekt im Chat-Fallback landet (abgeschnittenes/fragmentiertes
 * Frame, doppelt kodierter Text, verlorener Envelope-Typ). Greift, sobald der
 * Rohtext den `_t`-Marker eines {@link INTERNAL_CONTROL_TYPES} trägt — so erscheint
 * NIE rohes `{"_t":"device_roster",…}` in der Unterhaltung oder als Vorschau, auch
 * wenn `JSON.parse` scheitert. Bewusst auf den `_t`-Marker beschränkt, damit eine
 * harmlose Chat-Nachricht, die zufällig diese Wörter enthält, nicht verschluckt wird.
 */
export function looksLikeInternalControlText(raw: unknown): boolean {
  if (typeof raw !== 'string' || !raw.includes('"_t"')) return false;
  const m = raw.match(/"_t"\s*:\s*"([^"]+)"/);
  return !!m && INTERNAL_CONTROL_TYPES.has(m[1]);
}
