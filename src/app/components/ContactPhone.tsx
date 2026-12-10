import { telHref } from "@/app/lib/tel-href";

/**
 * The phone of a public page's „Kontakt" (card 6.102, 6188): a `tel:` link
 * only when a dialable number is left (`telHref`), else the field stays plain
 * text — a field like „a@b.de, c@d.de" never becomes an empty `tel:` link.
 * Its own file so the test devices' scenario `connection.tel-link` renders the
 * very line the page shows.
 */
export default function ContactPhone({ phone, linkClassName }: { phone: string; linkClassName: string }) {
  const href = telHref(phone);
  return href ? (
    <a href={href} className={linkClassName}>
      {phone}
    </a>
  ) : (
    <p className="text-sm text-fg-muted">{phone}</p>
  );
}
