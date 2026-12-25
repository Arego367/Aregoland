import { useLayoutEffect, useRef } from "react";
import type { LucideIcon } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { showAppToast } from "@/app/lib/app-toast";
import type { DashboardColumns, DashboardTileId } from "@/app/lib/dashboard-tiles";
import { FIT_ROOM, FIT_ROUNDING, FULL_SIZE_COPY, fitSize, shownScale, watchFit } from "@/app/lib/fit-text";
import { motion } from "@/app/components/ui/motion";
import Badge from "./Badge";

/** The smallest size a tile's name shrinks to, in pixels as really shown (6939). */
const MIN_SHOWN_PX = 11;
/** How far icon and name stay away from the tile's top and bottom edge. */
const EDGE_PX = 8;
/** The name's line height as a factor of its size. */
const LINE_HEIGHT = 1.25;

export interface DashboardTileView {
  id: DashboardTileId;
  label: string;
  icon: LucideIcon;
  color: string;
  ring: string;
  image: string | null;
  disabled?: boolean;
  comingSoonToastKey?: string;
}

interface DashboardTileProps {
  tile: DashboardTileView;
  /** Three columns: smaller icon and name. */
  three: boolean;
  index: number;
  unread: number;
  onOpen: () => void;
  onImageBroken: () => void;
}

/** The grid the tiles stand in (725: two or three columns, the person's choice). */
export function tileGridClass(columns: DashboardColumns): string {
  return `grid ${columns === 3 ? "grid-cols-3 gap-3" : "grid-cols-2 gap-4"} content-start`;
}

/**
 * One tile of the start page (card 3.3, 0.1.22).
 *
 * 6939: the name keeps the person's own text size as long as it is whole: no
 * word split, 12 px (three columns: 4 px) away from the side edges and 8 px
 * from top and bottom. Otherwise it takes the largest size at which that holds,
 * down to 11 px as shown. Only a name too long even for that has a word split,
 * and the tile grows if it has to; the name is never cut. How it is measured
 * stands in `fit-text.ts`. The tile's padding (and its 1 px border) are those
 * distances: icon and name are centred, so nothing else moves with them.
 * 7028: no `overflow` on the tile. In WebKit even `clip` keeps a box with an
 * aspect ratio from growing with its content, and the name reached the edge.
 */
export default function DashboardTile({ tile, three, index, unread, onOpen, onImageBroken }: DashboardTileProps) {
  const { t } = useTranslation();
  const tileRef = useRef<HTMLButtonElement>(null);
  const iconRef = useRef<HTMLDivElement>(null);
  const nameRef = useRef<HTMLSpanElement>(null);
  const roomRef = useRef<HTMLSpanElement>(null);
  const copyRef = useRef<HTMLSpanElement>(null);

  useLayoutEffect(() => {
    const button = tileRef.current;
    const icon = iconRef.current;
    const name = nameRef.current;
    const room = roomRef.current;
    const copy = copyRef.current;
    if (!button || !icon || !name || !room || !copy) return;

    // Not the tile itself: its height grows with a name too long for it.
    return watchFit(copy, [room], (fullPx) => {
      const iconStyle = getComputedStyle(icon);
      const width = parseFloat(getComputedStyle(room).width);
      const height = parseFloat(getComputedStyle(button).width) * 5 / 4 - 2 * EDGE_PX
        - parseFloat(iconStyle.height) - parseFloat(iconStyle.marginBottom);
      fitName(name, three, width, height, fullPx);
    });
  }, [tile.label, three]);

  return (
    <motion.button
      ref={tileRef}
      // 448cc: Unsichtbarer Test-Anker an der Start-Kachel. Tests hängen
      // an der stabilen Kachel-ID (`menschen`/`community`/…) statt am
      // deutschen Knopf-Namen — eine Kachel-Beschriftung darf einen Test
      // nie wieder fälschlich rot färben (Test-Härtung aus Audit 448be,
      // Punkt C). Für Nutzer unsichtbar: data-testid ist nur ein DOM-
      // Attribut ohne Optik/Verhalten (kein Text, kein a11y-Effekt).
      data-testid={`dashboard-tile-${tile.id}`}
      initial={{ opacity: 0, scale: 0.9 }}
      animate={{ opacity: 1, scale: 1 }}
      transition={{ delay: index * 0.1 }}
      whileHover={{ scale: tile.disabled ? 1 : 1.02 }}
      whileTap={{ scale: tile.disabled ? 1 : 0.95 }}
      onClick={() => {
        if (tile.disabled) {
          const toastKey = tile.comingSoonToastKey ?? 'dashboard.comingSoon';
          showAppToast({ text: t(toastKey), type: 'info', icon: <tile.icon size={16} aria-hidden="true" />, durationMs: 2500 });
          return;
        }
        onOpen();
      }}
      className={`flex flex-col items-center justify-center ${three ? "px-[3px]" : "px-[11px]"} py-[7px] rounded-3xl bg-surface border transition-colors shadow-lg group aspect-[4/5] relative focus-visible:outline-none focus-visible:ring-2 ${tile.ring} focus-visible:ring-offset-2 focus-visible:ring-offset-background ${tile.disabled ? "opacity-50 cursor-default border-line" : "border-line hover:brightness-110"}`}
    >
      {/* Background Glow */}
      <div className={`absolute inset-0 rounded-[inherit] opacity-0 group-hover:opacity-10 transition-opacity duration-500 bg-gradient-to-br from-fg to-transparent`} />

      {tile.disabled && (
        <span className="absolute top-3 end-3 px-2 py-0.5 bg-surface-2 text-fg-muted text-[10px] font-semibold uppercase tracking-wider rounded-full">
          {t('dashboard.comingSoon')}
        </span>
      )}
      {/* 1172k: ZWEI Ebenen statt einer — der Zähler wurde sonst
          abgeschnitten. Er sitzt bewusst `-top-2 -end-2`, ragt also
          über die Icon-Fläche hinaus; die trug aber `overflow-hidden`
          (nötig, damit ein eigenes Bild die runden Ecken einhält) und
          schnitt ihn damit ab: gemessen 80 px Inhalt in einem 72 px
          breiten Behälter. Jetzt klammert eine Hülle OHNE Beschnitt
          Icon-Fläche und Zähler zusammen; der Beschnitt bleibt, wo er
          gebraucht wird — an der Icon-Fläche selbst. Gefunden vom
          Ansichts-Modus des UI-Standard-Prüfers. */}
      <div ref={iconRef} className={`relative ${three ? "mb-3" : "mb-4"}`}>
      <div className={`rounded-2xl shadow-lg shadow-fg/20 text-fg overflow-hidden ${tile.image ? "" : tile.color} ${tile.image ? "" : three ? "p-4" : "p-5"}`}>
        {tile.image ? (
          // 725: Eigenes Bild — füllt die quadratische Icon-Fläche.
          <img
            src={tile.image}
            alt=""
            aria-hidden="true"
            onError={onImageBroken}
            className={`${three ? "w-[58px] h-[58px]" : "w-[72px] h-[72px]"} object-cover`}
          />
        ) : (
          <tile.icon size={three ? 26 : 32} aria-hidden="true" />
        )}
      </div>
        {/* Ungelesen-Zähler an der Kachel — Menschen zählt ALLE Chats,
            Kreis nur die Gruppen (Forgejo #98: „auch nichts auf Kachel
            selbst"). Baustein `Badge form="count"` (0.1.39) statt der
            früher hier selbst gebauten Pille; er nennt seinen Stand
            selbst in Worten (`ariaLabel`), die Zahl ist also nicht
            mehr stumm. */}
        {unread > 0 && (
          <Badge
            form="count"
            tone="danger"
            count={unread}
            ariaLabel={t('dashboard.unreadAria', { count: unread })}
            className="absolute -top-2 -end-2 shadow-lg"
          />
        )}
      </div>
      <span ref={nameRef} className={`block max-w-full ${three ? "text-sm" : "text-lg"} font-bold text-fg text-center`} style={{ lineHeight: LINE_HEIGHT }}>
        {tile.label}
      </span>
      <span ref={roomRef} aria-hidden="true" className={`${FIT_ROOM} ${three ? "inset-x-[3px]" : "inset-x-[11px]"}`}>
        <span ref={copyRef} data-text={tile.label} className={`${FULL_SIZE_COPY} ${three ? "text-sm" : "text-lg"}`} />
      </span>
    </motion.button>
  );
}

function fitName(name: HTMLElement, three: boolean, width: number, height: number, fullPx: number): void {
  const { style } = name;
  style.overflowWrap = "normal";
  style.hyphens = "manual";
  const text = document.createRange();
  text.selectNodeContents(name);
  const scale = shownScale(name);
  const whole = fitSize(name, three ? "--text-sm" : "--text-lg", MIN_SHOWN_PX, fullPx, () => {
    const box = text.getBoundingClientRect();
    return box.width / scale <= width + FIT_ROUNDING
      && name.getBoundingClientRect().height / scale <= height + FIT_ROUNDING;
  });
  if (!whole) {
    style.overflowWrap = "anywhere";
    style.hyphens = "auto";
  }
}
