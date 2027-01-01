/**
 * 863f: Rollen-VOLLMACHTEN pflegen (nur Gründer) — die unsichtbare Mechanik
 * hinter dem bestehenden Recht „Rollen verwalten" (Aras 863e, Weg b). Kein
 * neuer Knopf: wer das Recht trägt, bekommt automatisch eine Vollmacht; wer es
 * verliert, bekommt automatisch einen Widerruf; laufende werden vor Ablauf
 * erneuert. Touch-frei (`allowTouch:false`) — passiert also nur, wenn schon ein
 * Konto-Zertifikat da ist; sonst holt der erste interaktive Rollen-Wechsel den
 * Beglaubigungs-Touch nach und der nächste Lauf zieht die Vollmachten nach.
 * Idempotent: `planDelegationChanges` liefert nach getaner Arbeit leere Listen,
 * der spaces-Effekt läuft also nicht endlos.
 *
 * Wiederhol-Bremse: der spaces-Effekt feuert bei JEDER Haus-Änderung (Sync,
 * Chat, lokale Edits), das Prüfen der Vollmachten kostet aber Krypto (je
 * Vollmacht die volle Konto-Schlüssel-Kette). Solange sich weder die Vollmacht-
 * Liste noch der Kreis der Berechtigten geändert hat, ist das Ergebnis
 * zwangsläufig dasselbe — dann wird der Lauf übersprungen. Die Bremse
 * entscheidet NICHTS inhaltlich (sie überspringt nur identische Eingaben), ein
 * manipulierter Sync kann über sie also nichts erschleichen; er ändert die
 * Signatur und löst damit gerade einen frischen, voll geprüften Lauf aus. Die
 * Zeit-Komponente (Ablauf/Erneuerung) deckt der Tages-Anteil ab.
 *
 * 7102k: taken out of `SpacesScreen.tsx`, so a test device can run it. It runs
 * on every change of the houses and when „Wer darf verwalten" is saved.
 */
import { isFounderDevice } from "@/app/lib/founder-acting";
import { retiredKeyRecords } from "@/app/lib/founder-record-currency";
import { loadDelegationPolicy } from "@/app/lib/space-cloud-delegation-policy";
import {
  createRoleDelegation, entitledRoleManagers, mergeRoleDelegations, planDelegationChanges, type RoleDelegation,
} from "@/app/lib/space-role-signature";
import { loadSpaces, saveSpaces, type Space } from "@/app/lib/spaces-domain";

export interface SignedDelegations { spaces: Space[]; space: Space; /** Who gets the house now. */ to: string[] }

/** `settled`: per house the state that needed nothing (the brake). Answers `null` when nothing was stored. */
export async function upkeepRoleDelegations(spaceId: string, identity: { deviceId: string }, settled: Map<string, string>): Promise<SignedDelegations | null> {
  const sp = loadSpaces().find(s => s.id === spaceId);
  if (!sp || !isFounderDevice(sp, identity)) return null; // 3510aw: any founder device signs as the founder
  const entitledSig = entitledRoleManagers({ members: sp.members, customRoles: sp.customRoles, founderId: sp.founderId }).join(',');
  const delSig = (sp.roleDelegations ?? [])
    .map(d => `${d.delegate_device_id}:${d.issued_at}`).sort().join(',');
  // 898: Der Verwalter-Kreis (Raum-Rechte) gehört mit in die Bremse — sonst
  // bliebe ein frisch ernannter/entfallener Verwalter bis zum Tageswechsel
  // ohne bzw. mit zu weiter Vollmacht.
  const manageSig = [...((loadDelegationPolicy(sp.id)?.issuedDeviceIds) ?? [])].sort().join(',');
  // 3510cd: active delegations still signed with an account key since retired.
  const retiredDelegations = (await retiredKeyRecords(sp.roleDelegations ?? []))
    .filter(d => (d.capabilities?.length ?? 0) > 0);
  const runSig = `${Math.floor(Date.now() / 86_400_000)}|${entitledSig}|${delSig}|${manageSig}|r${retiredDelegations.length}`;
  if (settled.get(spaceId) === runSig) return null;
  // Nur GÜLTIGE (gegen mich als Gründer signierte) Vollmachten als Ist-Stand —
  // sonst könnte ein manipulierter Sync die Planung mit Fantasie-Einträgen
  // steuern (z.B. einen Widerruf vortäuschen, den ich nie ausgestellt habe).
  const current = await mergeRoleDelegations(sp.id, sp.founderId, sp.roleDelegations, []);
  // „Darf Rollen vergeben" — gehärtete Fassung (`entitledRoleManagers`): sie
  // ignoriert Custom-Rollen, die einen EINGEBAUTEN Rollen-Namen überschreiben.
  // Ohne das genügte eine per Sync eingeschleuste Rolle namens `guest` mit
  // `manageRoles: true`, damit dieses Gründer-Gerät jedem beliebigen Gast
  // automatisch eine echte Vollmacht signiert. Der Gründer selbst braucht keine.
  const entitled = entitledRoleManagers({ members: sp.members, customRoles: sp.customRoles, founderId: sp.founderId });
  // 898: Zweiter Kreis — „darf Raum-Wolke-Rechte vergeben". Das sind genau die
  // CAP_MANAGE-Verwalter, denen ich als Gründer das Speicher-Geheimnis gegeben
  // habe; Quelle ist meine eigene Verwalter-Notiz (der Server führt keine
  // Rechte-Liste). Läuft die Notiz ab, ohne erneuert zu werden (= entziehen),
  // fällt der Kreis leer und der Planer widerruft die Vollmacht.
  const managePolicy = loadDelegationPolicy(sp.id);
  const memberIds = new Set(sp.members.map(m => m.deviceId));
  const roomRightsIds = (managePolicy && managePolicy.expiresAt > Date.now())
    ? managePolicy.issuedDeviceIds.filter(id => id && id !== sp.founderId && memberIds.has(id))
    : [];
  const plan = planDelegationChanges({
    delegations: current, entitledDeviceIds: entitled,
    roomRightsDeviceIds: roomRightsIds, now: Date.now(),
  });
  // Nichts zu tun → DIESEN Eingabe-Stand merken und künftig überspringen. Die
  // Bremse wird bewusst NUR hier gesetzt (nicht schon oben): scheitert der Lauf
  // am fehlenden Konto-Zertifikat, bleibt sie ungesetzt, damit der nächste Lauf
  // es sofort erneut versucht (statt bis zum Tageswechsel zu warten).
  // 3510cd: an active delegation on a retired key, not already in the plan,
  // is signed anew with the same rights.
  const resign = retiredDelegations.filter(d =>
    !plan.issue.includes(d.delegate_device_id) && !plan.revoke.includes(d.delegate_device_id)
    && current.some(c => c.delegate_device_id === d.delegate_device_id && c.issued_at === d.issued_at));
  if (plan.issue.length === 0 && plan.revoke.length === 0 && resign.length === 0) {
    settled.set(spaceId, runSig);
    return null;
  }
  const fresh: RoleDelegation[] = [];
  for (const id of plan.issue) {
    // 898: `capabilities[id]` ist die VEREINIGUNG beider Kreise — pro
    // Bevollmächtigtem zählt nur die neueste Vollmacht, beide Befugnisse
    // müssen also gemeinsam drinstehen.
    const d = await createRoleDelegation({
      spaceId: sp.id, delegateDeviceId: id,
      capabilities: plan.capabilities[id], allowTouch: false,
    });
    if (d) fresh.push(d);
  }
  for (const d0 of resign) {
    const d = await createRoleDelegation({
      spaceId: sp.id, delegateDeviceId: d0.delegate_device_id,
      capabilities: d0.capabilities, allowTouch: false,
    });
    if (d) fresh.push(d);
  }
  for (const id of plan.revoke) {
    // Widerruf = neuere Vollmacht mit LEEREN Capabilities (gewinnt per
    // `issued_at`-LWW). Vor dem Widerruf vergebene Rollen bleiben stehen.
    const d = await createRoleDelegation({ spaceId: sp.id, delegateDeviceId: id, capabilities: [], allowTouch: false });
    if (d) fresh.push(d);
  }
  if (fresh.length === 0) return null; // kein Zertifikat → später erneut
  // Frisch re-lesen und mergen (der Stand kann sich seit dem Signieren geändert
  // haben). Kein Versions-Bump: die Vollmachten reisen mit dem nächsten Sync mit.
  const after = loadSpaces();
  const idx = after.findIndex(s => s.id === spaceId);
  if (idx < 0 || !isFounderDevice(after[idx], identity)) return null; // 3510aw
  const merged = await mergeRoleDelegations(spaceId, after[idx].founderId, after[idx].roleDelegations, fresh);
  // Nur schreiben, wenn sich inhaltlich etwas ändert. Ohne diesen Vergleich
  // liefe der spaces-Effekt endlos: käme eine gerade selbst signierte Vollmacht
  // nicht durch die eigene Verifikation (z.B. Gerät ohne selbst-zertifizierende
  // ID oder veraltetes Konto-Zertifikat), bliebe der Plan dauerhaft offen,
  // während `saveSpaces`/`setSpaces` jedes Mal eine neue Array-Referenz und
  // damit den nächsten Lauf auslösten (Sign+Verify-Dauerschleife).
  const sig = (ds: RoleDelegation[] | undefined) =>
    (ds ?? []).map(d => `${d.delegate_device_id}:${d.issued_at}`).sort().join(',');
  if (sig(merged) === sig(after[idx].roleDelegations)) {
    settled.set(spaceId, runSig);
    return null;
  }
  // Read anew: the houses may have changed while the signatures were checked.
  const spaces = loadSpaces();
  const at = spaces.findIndex(s => s.id === spaceId);
  if (at < 0 || !isFounderDevice(spaces[at], identity)) return null;
  const space = spaces[at] = { ...spaces[at], roleDelegations: merged };
  saveSpaces(spaces);
  // 3005n: the delegate needs the delegation BEFORE assigning a role — riding
  // only with the next sync that happens to go, a freshly made admin signed
  // no grant and the role change reached nobody. 7102k: and every other member
  // needs it too — whoever does not know it refuses what the delegate signs, a
  // decision on a delete request among it.
  return { spaces, space, to: space.members.map(m => m.deviceId).filter(id => id && id !== identity.deviceId) };
}
