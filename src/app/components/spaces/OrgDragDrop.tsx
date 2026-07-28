// Wrapper um die eigenen Zieh-Haken (`ui/DragDrop`) für das Organigramm.
// Werden im Organigramm-Tab im Edit-Mode benutzt: Rollen-Chips +
// Mitglieder-Karten sind ziehbar, Raum-Knoten + Mitglieder-Chips innerhalb
// der Räume sind Ablege-Flächen. Drop-Logik läuft in `handleOrgDragEnd` im
// SpacesScreen. Die Tastatur-Alternative sind die Knöpfe „Mitglied zuweisen"
// und „Rolle ändern" — freies Ziehen lässt sich nicht sinnvoll auf Tasten
// abbilden.

import { useDraggable, useDropTarget } from "@/app/components/ui/DragDrop";

export function OrgDraggable({
  id,
  children,
  className,
}: {
  id: string;
  children: React.ReactNode;
  className?: string;
}) {
  const { setNodeRef, handleProps, isDragging } = useDraggable({ id });
  return (
    <div
      ref={setNodeRef}
      {...handleProps}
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
  const { setNodeRef, isOver } = useDropTarget({ id, disabled });
  return (
    <div
      ref={setNodeRef}
      className={`${className ?? ''} ${isOver && !disabled ? (activeClassName ?? 'ring-2 ring-icon-indigo') : ''} transition-all`}
    >
      {children}
    </div>
  );
}
