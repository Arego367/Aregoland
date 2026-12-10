/**
 * The `tel:` link of a phone field (6188): the public page's „Kontakt"
 * (card 6.102) and the emergency contacts (2.3.4) both link through here.
 *
 * Only digits and a leading `+` go into the link. A field that leaves fewer
 * than three digits (e.g. „a@b.de, c@d.de" or „ab 9 Uhr") is no number one
 * can dial — then there is no link (`null`) and the field stays text. Three,
 * because the shortest numbers we link are emergency numbers like 112.
 */
const MIN_DIGITS = 3;

export function telHref(raw: string | null | undefined): string | null {
  const text = (raw ?? "").trim();
  const digits = text.replace(/\D/g, "");
  if (digits.length < MIN_DIGITS) return null;
  return `tel:${text.startsWith("+") ? "+" : ""}${digits}`;
}
