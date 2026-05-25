// Kachel-Wrapper mit dnd-kit-Sortable für das Overview-Grid.
// Genutzt in SpacesScreen: jede Aktions-Kachel ist per Long-Press
// reorderbar; Aktivierungs-Distance/Delay sitzt im Sensor-Setup im Parent.

import { useSortable } from "@dnd-kit/sortable";
import { CSS } from "@dnd-kit/utilities";

interface SortableTileProps {
  id: string;
  children: React.ReactNode;
}

export default function SortableTile({ id, children }: SortableTileProps) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({ id });
  const style = {
    transform: CSS.Transform.toString(transform),
    transition,
    zIndex: isDragging ? 50 : undefined,
    opacity: isDragging ? 0.9 : 1,
  };
  return (
    <div ref={setNodeRef} style={style} {...attributes} {...listeners}>
      {children}
    </div>
  );
}
