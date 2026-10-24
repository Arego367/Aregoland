/**
 * Stand-in for `src/app/lib/diagnostics.ts` in the extension (3724, see
 * README.md): the extension keeps no diagnostic log — no screen shows it, no
 * report sends it — so a probe line goes nowhere.
 */

export function shortId(id: string | null | undefined): string {
  if (!id) return "—";
  return id.length > 12 ? `${id.slice(0, 12)}…` : id;
}

export function logDiag(_id: string, _ev: string, _detail?: string): void {}
