// Aufgabe 1209: Erben-Auswahl bei Hard-Delete des Gründer-Kontos.
// Server pflegt nur Zeitachse + current_heir_index. Welcher User der aktuelle
// Erbe ist, entscheiden die Clients lokal anhand der Reihenfolge:
//   1. heirOrder (gepflegt vom Gründer, Card 6.26) — gefiltert auf User,
//      die noch Admin sind. Custom-Rollen sind explizit nicht in der
//      Erbfolge — siehe Aras-Entscheidung in 1209: Custom-Rollen haben
//      keine Hierarchie, die wir hier ableiten könnten.
//   2. Admin-Fallback — alle übrigen Admins (nicht schon in heirOrder),
//      sortiert nach aregolandId, damit alle Clients deterministisch
//      dieselbe Reihenfolge bilden.
// Gründer selbst und das alte gelöschte Gründer-Konto kommen nie in die Liste.

interface HeirCandidate {
  aregolandId: string;
}

interface MemberLike {
  aregolandId: string;
  role: string;
}

export function buildEffectiveHeirOrder(
  members: MemberLike[] | undefined,
  heirOrder: string[] | undefined,
  oldFounderId: string,
): string[] {
  const adminIds = new Set(
    (members ?? [])
      .filter(m => m.role === "admin" && m.aregolandId !== oldFounderId)
      .map(m => m.aregolandId)
  );
  const seen = new Set<string>();
  const result: string[] = [];
  for (const id of heirOrder ?? []) {
    if (!adminIds.has(id)) continue;
    if (seen.has(id)) continue;
    seen.add(id);
    result.push(id);
  }
  const fallback: string[] = [];
  for (const id of adminIds) {
    if (seen.has(id)) continue;
    fallback.push(id);
  }
  fallback.sort();
  for (const id of fallback) {
    seen.add(id);
    result.push(id);
  }
  return result;
}

export function getCurrentHeirAtIndex(
  members: MemberLike[] | undefined,
  heirOrder: string[] | undefined,
  oldFounderId: string,
  currentHeirIndex: number,
): string | null {
  const list = buildEffectiveHeirOrder(members, heirOrder, oldFounderId);
  if (currentHeirIndex < 0 || currentHeirIndex >= list.length) return null;
  return list[currentHeirIndex];
}

// Convenience: bin ich derzeit der Erbe? Wird vom Banner-Render-Pfad genutzt.
export function isCurrentHeir(
  myAregolandId: string,
  members: MemberLike[] | undefined,
  heirOrder: string[] | undefined,
  oldFounderId: string,
  currentHeirIndex: number,
): boolean {
  return getCurrentHeirAtIndex(members, heirOrder, oldFounderId, currentHeirIndex) === myAregolandId;
}

export type { HeirCandidate, MemberLike };
