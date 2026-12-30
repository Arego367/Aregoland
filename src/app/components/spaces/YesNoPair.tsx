/**
 * Ja/Egal/Nein — one person's vote on one item (0 App Module 0.1.95, first
 * user: Wünsche, 2702). The name stays from the time it was a pair.
 *
 * Three equally wide buttons, always Ja · Egal · Nein (2702di), glyph + word
 * and no count. At rest only the glyph carries its vote tone; the own vote is
 * pressed and painted inward in its tone (soft fill, tone border, inset ring,
 * bold), so „mine" never rests on hue alone. A second tap on the own vote takes
 * it back, a tap on another moves it.
 *
 * Under them the counted bar (2702dj, 2702ea): 22 px, the count centred in
 * each piece; a piece is never narrower than its count, the rest is shared by
 * share (flex: grow by count from the content width); a piece with 0 votes is
 * left out. The bar is `role="img"` with every count in its label.
 *
 * When the person may not vote (a lock), the buttons are LEFT OUT — never shown
 * disabled — the bar stays, each piece with its sign before the count, a line
 * under it names the three signs, and an earlier own vote is named below.
 *
 * The form lives in `YesNoPairCore.tsx` (without words, for the public page);
 * this is the app's shell with the words translated.
 */
import { useTranslation } from "@/i18n/react";
import YesNoPairCore, { type YesNoPairProps } from "./YesNoPairCore";

export default function YesNoPair(props: YesNoPairProps) {
  const { t } = useTranslation();
  return <YesNoPairCore {...props} word={(key, values) => t(`spaces.wishes.${key}`, values)} />;
}
