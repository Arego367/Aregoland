/**
 * The two letters of the avatar circle when a person has no picture — the same
 * letters as in the Menschen list and the chat header (4.2: the avatar is the
 * same everywhere). „Prüf-A" → „PR", „Anna Berg" → „AB".
 */
export function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/);
  const first = (parts[0]?.[0] ?? "").toUpperCase();
  const second = (parts[1]?.[0] ?? parts[0]?.[1] ?? "").toUpperCase();
  return first + second;
}
