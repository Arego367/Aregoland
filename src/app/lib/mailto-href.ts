/**
 * 3347r — a `mailto:` link from a typed e-mail field, or none.
 *
 * The public Haus page linked `mailto:${email.trim()}` from the founder's
 * field. A field like `a@b.de?cc=x@y.de&body=…` then opened the visitor's
 * mail app with headers and text the founder chose; a comma or semicolon added
 * recipients. A link is made only for ONE plain address — the same form check
 * as `isEmailShaped` (`spaces-api.ts`), plus none of the characters a mail
 * URI gives a meaning (`? & # % , ; / :` and angle brackets). Anything else is
 * shown as text, not linked.
 *
 * Own leaf without imports: the public page is its own bundle.
 */
export function mailtoHref(raw: string | null | undefined): string | null {
  const email = (raw ?? "").trim();
  if (!/^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/u.test(email)) return null;
  if (/[?&#%,;/:<>"]/.test(email)) return null;
  return `mailto:${email}`;
}
