// Aufgabe 1196d: Wrapper um `@dnd-kit/core`-Hooks für das Organigramm.
// Werden im Organigramm-Tab im Edit-Mode benutzt: Rollen-Chips +
// Mitglieder-Karten sind draggable, Raum-Knoten + Mitglieder-Chips innerhalb
// der Räume sind droppable. Drop-Logik läuft in `handleOrgDragEnd` im
// SpacesScreen.

import { useDraggable, useDroppable } from "@dnd-kit/core";

export function OrgDraggable({
  id,
  children,
  className,
}: {
  id: string;
  children: React.ReactNode;
  className?: string;
}) {
  const { attributes, listeners, setNodeRef, isDragging } = useDraggable({ id });
  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      className={`${className ?? ''} ${isDragging ? 'opacity-40' : ''} cursor-grab active:cursor-grabbing touch-none`}
    >
      {children}
    </div>
  );
}

export function OrgDroppable({
  id,
  children,
  className,
  activeClassName,
  disabled,
}: {
  id: string;
  children: React.ReactNode;
  className?: string;
  activeClassName?: string;
  disabled?: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({ id, disabled });
  return (
    <div
      ref={setNodeRef}
      className={`${className ?? ''} ${isOver && !disabled ? (activeClassName ?? 'ring-2 ring-icon-indigo') : ''} transition-all`}
    >
      {children}
    </div>
  );
}
