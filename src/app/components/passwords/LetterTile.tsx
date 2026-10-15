import { PALETTE_SOLID_CLASS, type PaletteTone } from "@/app/lib/palette-color";

/**
 * The vault's row tile (`Tresor-597.html` 1–3): like the SectionTile (0.1.11),
 * but with the entry's first letter instead of a glyph. Never a logo from the
 * web — fetching one would tell a foreign server which services someone has.
 * Decorative; the row's text names the entry.
 */
export default function LetterTile({ name, tone, size = 40 }: { name: string; tone: PaletteTone; size?: 40 | 64 }) {
  const letter = Array.from(name.trim())[0]?.toLocaleUpperCase() ?? "?";
  return (
    <span
      aria-hidden="true"
      /* rollen-umbau: nicht anfassen — die Palette-Kachel ist theme-fest, ihr Buchstabe bleibt weiss */
      className={`${size === 64 ? "w-16 h-16 text-2xl rounded-2xl" : "w-10 h-10 text-base rounded-xl"} ${PALETTE_SOLID_CLASS[tone]} shrink-0 flex items-center justify-center font-semibold text-white`} /* rollen-umbau: nicht anfassen */
    >
      {letter}
    </span>
  );
}
