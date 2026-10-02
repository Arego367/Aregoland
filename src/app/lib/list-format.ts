/**
 * A list of names as one phrase („A, B und C") — over `Intl.ListFormat` where
 * the engine has it.
 *
 * Why the guard (2786f): `Intl.ListFormat` came late to some engines (Safari
 * 14.1, older Android WebViews). There `new Intl.ListFormat` throws, and a
 * throw during render takes the whole screen down — for a sentence that only
 * names devices. Without the API, or with a locale tag it refuses, the names
 * stand separated by commas: plainer, and the same in every language, so no
 * text is needed for it.
 */
export function formatNameList(locale: string, names: readonly string[]): string {
  try {
    const ListFormat = (Intl as { ListFormat?: new (locale: string, options: { type: string }) => { format(list: readonly string[]): string } }).ListFormat;
    if (typeof ListFormat === "function") return new ListFormat(locale, { type: "conjunction" }).format(names);
  } catch {
    /* falls through to the plain form */
  }
  return names.join(", ");
}
