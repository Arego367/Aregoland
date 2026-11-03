/**
 * Test-Helfer zu `group-ownership-notice.spec.ts` (1450, Card 11.41). Liegt wie
 * die anderen `*.mount.ts` unter tests/, wird vom Vite-Dev-Server ausgeliefert
 * und transformiert — so loesen sich die nackten Import-Namen (react, @/…) auf
 * wie im echten App-Code. Nur der Dev-Server laedt das.
 *
 * Er baut die drei Lagen, in denen die Eigentuemer-Frage etwas ANDERES
 * antwortet als frueher, plus die Gegenprobe. Die Identitaet ist echt (frisches
 * P-256-Paar, deviceId aus dem Fingerabdruck) und der Konto-Schluessel auch —
 * mit einer Attrappe faende `isMyBoundGroup` seinen Anker nie und der
 * Anker-Weg waere still tot, waehrend der Lauf gruen bliebe.
 */
import React from 'react';
import { createRoot, type Root } from 'react-dom/client';
import GroupProfileScreen from '@/app/components/GroupProfileScreen';
import { ensureAccountKey } from '@/app/lib/account-key';
import { generateBoundGroupId } from '@/app/lib/group-founder-binding';
import { currentGroupId } from '@/app/lib/group-move';
import { generateIdentityKeyPair, exportKeyPairAsJWK, deriveDeviceIdFromJwk } from '@/app/auth/crypto';

let root: Root | null = null;

/** Lagen, in denen dieses Geraet bewusst noch keinen Konto-Schluessel hat. */
function lageOhneKontoSchluessel(lage: string): boolean {
  return lage === 'ersatz-liste';
}

/**
 * `lage` — A1 ist das alte Geraet, an dem die Gruppe entstand; gemountet wird
 * immer am ERSATZgeraet:
 *   'ersatz-liste' — alte Kennung, A1 steht noch in der Geraete-Liste  → Gruenderin
 *                    (OHNE Konto-Schluessel — siehe unten, sonst zieht der
 *                    Umzug die Gruppe unter dem Schirm weg)
 *   'ersatz-anker' — gebundene Kennung, Geraete-Liste LEER             → Gruenderin
 *   'p14'          — alte Kennung, A1 abgemeldet (Liste leer)          → Hinweis
 *   'fremd'        — Ben ist Gruender, ich bin Mitglied                → nichts
 *
 * Der Fall „eigene Gruppe an dem Geraet, an dem sie entstand" fehlt hier mit
 * Absicht: den misst der UI-Standard-Audit (`menschen/gruppen-profil`) schon,
 * und er ist der einzige, bei dem der UMZUG (11.36) losliefe — sein Ergebnis
 * haenge dann an dessen Laufzeit statt an dieser Frage.
 */
export async function mount(lage: string): Promise<void> {
  localStorage.clear();
  const kp = await exportKeyPairAsJWK(await generateIdentityKeyPair());
  const me = await deriveDeviceIdFromJwk(kp.publicKeyJwk);
  localStorage.setItem('aregoland_identity', JSON.stringify({ ...kp, deviceId: me, displayName: 'Ich' }));
  localStorage.setItem('aregoland_language', 'de');
  // An adult whose age is verified: since 2950ae only an account that decides
  // its own groups (`groupAdmission() === "self"`) gets „Mitglied hinzufügen" —
  // an unverified account holds no list of its own. Without this record every
  // case below lost the button for that reason, not for the ownership asked here.
  localStorage.setItem('aregoland_fsk', JSON.stringify({ level: 18, verified: true, verifiedAt: '2026-01-01T08:00:00.000Z', method: 'eudi', eudiHash: 'group-ownership-notice' }));

  // WARUM 'ersatz-liste' OHNE KONTO-SCHLUESSEL steht (1450 Schritt B).
  //
  // Seit der Umzug (11.36) konto-weit fragt, ist genau diese Lage eine, in der
  // er LOSLAEUFT: alte Kennung, Gruender-Eintrag auf einem verknuepften Geraet
  // meines Kontos — das ist der Fall, fuer den Schritt B gebaut ist. Er zoege
  // die Gruppe unter dem Schirm weg, und der Lauf waere aus dem falschen Grund
  // rot („Gruppe nicht gefunden"). Gemessen: genau so ist er es geworden.
  //
  // Der Ausweg ist keine Attrappe, sondern die ECHTE Lage, in der die
  // Geraete-Liste allein antworten muss: ein frisch verknuepftes Ersatzgeraet
  // VOR seinem Erst-Schnappschuss. Es hat noch keinen Konto-Schluessel
  // (`ensureAccountKey` erzeugt mit diesem Marker bewusst keinen), also kann
  // der Umzug keine Ziel-Kennung ableiten und laeuft nicht. Seine Geraete-Liste
  // hat es trotzdem — die fuellt `seedKnownDevices` aus der EUDI-Registry
  // (483g), unabhaengig vom Konto-Schluessel.
  //
  // Und der Anker-Weg ist damit sicher tot: faellt die Geraete-Quelle aus,
  // kann ihn hier nichts zudecken.
  if (lageOhneKontoSchluessel(lage)) {
    localStorage.setItem('aregoland_device_sync_needs_initial', '1');
  } else {
    await ensureAccountKey();
  }

  const A1 = 'A1-ALTES-HANDY';
  const BEN = 'BEN-HANDY';
  let groupId = 'group-' + 'a'.repeat(24);
  let owner = A1;
  let liste: string[] = [];
  if (lage === 'ersatz-liste') liste = [A1];
  if (lage === 'ersatz-anker') groupId = (await generateBoundGroupId())!;
  if (lage === 'fremd') owner = BEN;

  const members = lage === 'fremd'
    ? [{ deviceId: BEN, displayName: 'Ben', role: 'owner' }, { deviceId: me, displayName: 'Ich', role: 'member' }]
    : [{ deviceId: owner, displayName: 'Ich', role: 'owner' }, { deviceId: BEN, displayName: 'Ben', role: 'member' }];
  localStorage.setItem('aregoland_group_meta', JSON.stringify({ [groupId]: { id: groupId, name: 'Kegelclub', createdAt: '2026-01-02T03:04:05.000Z' } }));
  localStorage.setItem('aregoland_group_members', JSON.stringify({ [groupId]: members }));
  localStorage.setItem('aregoland_device_sync_known_devices', JSON.stringify(liste));

  // RIEGEL, kein Warten: In keiner dieser Lagen darf der Umzug (11.36)
  // loslaufen — er greift nur bei geraete-exakter Gruenderschaft, und die gibt
  // es hier nirgends. Zoege er trotzdem, zeigte der Schirm auf eine Gruppe, die
  // es nicht mehr gibt (die 1472-Falle), und der Lauf waere aus dem falschen
  // Grund rot. Dann soll er HIER abbrechen und sagen, warum.
  if (currentGroupId(groupId) !== groupId) {
    throw new Error(`Aufbau '${lage}': der Umzug hat '${groupId}' weggezogen — `
      + 'die Eigentuemer-Frage ist geraete-weit geworden (11.41, Halt 7)');
  }

  const host = document.createElement('div');
  host.id = 'tmp-1450';
  document.body.appendChild(host);
  const NOOP = () => {};
  root = createRoot(host);
  root.render(React.createElement(GroupProfileScreen, {
    groupId, myDeviceId: me, onBack: NOOP, onStartChat: NOOP, onStartCall: () => null,
    onOpenMember: NOOP, onGroupLeft: NOOP, onOpenProfile: NOOP, onOpenQRCode: NOOP,
    onOpenSettings: NOOP, onOpenHelp: NOOP,
  } as never));
  await new Promise((r) => setTimeout(r, 300));

  // DERSELBE RIEGEL NOCH EINMAL — und er ist der eigentliche. Der oben prueft
  // VOR dem Rendern und kann ein Umziehen nicht fangen, das erst danach
  // losgeht: der Umzug haengt am Identitaets-Effekt der App, und die Identitaet
  // setzt dieser Aufbau selbst. Genau so ist er einmal durchgerutscht — der
  // Riegel war gruen, und der Schirm zeigte trotzdem „Gruppe nicht gefunden".
  if (currentGroupId(groupId) !== groupId) {
    throw new Error(`Aufbau '${lage}': der Umzug hat '${groupId}' waehrend des `
      + 'Rendern weggezogen (11.36) — der Aufbau misst die Eigentuemer-Frage '
      + 'damit an einer Gruppe, die es nicht mehr gibt');
  }
}

export function unmount(): void { root?.unmount(); root = null; document.getElementById('tmp-1450')?.remove(); }
