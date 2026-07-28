// Kachel-Wrapper für das Overview-Grid, gebaut auf der eigenen Sortier-Liste
// (`ui/DragDrop`). Genutzt in SpacesScreen: jede Aktions-Kachel ist per
// Long-Press (Finger) bzw. kurzem Ziehen (Maus) umsortierbar; wann der Druck
// zum Zug wird, steht in der `SortableList` im Parent. Die ganze Kachel ist
// zugleich der Griff — mit Tab anspringbar, Leertaste greift, Pfeiltasten
// verschieben.

import { useTranslation } from "react-i18next";
import { useSortableItem } from "@/app/components/ui/DragDrop";

interface SortableTileProps {
  id: string;
  /** Name der Kachel — für die Beschriftung des Greif-Ziels. */
  label: string;
  children: React.ReactNode;
}

export default function SortableTile({ id, label, children }: SortableTileProps) {
  const { t } = useTranslation();
  const { setNodeRef, handleProps, transform, transition, isDragging } = useSortableItem(id);
  const style = {
    transform,
    transition,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.9 : 1,
  };
  return (
    <div
      ref={setNodeRef}
      style={style}
      {...handleProps}
      aria-label={t("startScreen.dragHandle", { name: label })}
      className="rounded-2xl focus-visible:ring-2 focus-visible:ring-accent"
    >
      {children}
    </div>
  );
}
