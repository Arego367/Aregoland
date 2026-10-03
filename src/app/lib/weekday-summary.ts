/**
 * Short spoken form of a weekday selection for a collapsed summary line
 * (2840, variant C): every day -> `everyDay`, runs of three or more
 * consecutive days -> a range ("Mo–Fr"), the rest as single short names.
 * Indices are 0 = first weekday of `shortNames` (Monday) … 6.
 */
export function compactWeekdays(selected: readonly number[], shortNames: readonly string[], everyDay: string): string {
  const days = [...new Set(selected)].filter((d) => d >= 0 && d < shortNames.length).sort((a, b) => a - b);
  if (days.length === shortNames.length) return everyDay;
  const parts: string[] = [];
  for (let i = 0; i < days.length; ) {
    let j = i;
    while (j + 1 < days.length && days[j + 1] === days[j] + 1) j++;
    if (j - i >= 2) {
      parts.push(`${shortNames[days[i]]}–${shortNames[days[j]]}`);
    } else {
      for (let k = i; k <= j; k++) parts.push(shortNames[days[k]]);
    }
    i = j + 1;
  }
  return parts.join(', ');
}
