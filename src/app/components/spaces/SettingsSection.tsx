// Aufgabe 1338: SettingsSection ist heute ein dünner Wrapper um
// CollapsibleSection (variant="slim"). Die ~14 Aufrufer in SpacesScreen.tsx
// bleiben unverändert, weil die Komponente exakt dieselbe Signatur behält.

import CollapsibleSection from "../CollapsibleSection";

export default function SettingsSection({
  id: _id,
  icon,
  title,
  children,
  visible = true,
  isOpen,
  onToggle,
  ariaLabel,
}: {
  id: string;
  icon: React.ReactNode;
  /** 5528f: a title with more than text (a hint at the header) needs `ariaLabel`. */
  title: React.ReactNode;
  ariaLabel?: string;
  children: React.ReactNode;
  visible?: boolean;
  isOpen: boolean;
  onToggle: () => void;
}) {
  return (
    <CollapsibleSection
      variant="slim"
      {...(typeof title === "string" ? { title, ariaLabel } : { title, ariaLabel: ariaLabel ?? "" })}
      leading={icon}
      isOpen={isOpen}
      onToggle={onToggle}
      visible={visible}
    >
      {children}
    </CollapsibleSection>
  );
}
