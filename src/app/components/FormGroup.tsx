/**
 * The open groups of the pages „Neuer Termin“ (4115) and „Neue Aufgabe“ (4390),
 * card 0.1.113 „second round“: a small head over one card, its parts separated
 * by {@link FormPart}. One place, so both pages look the same.
 */
import type { ReactNode } from "react";

export function FormGroup({ title, children }: { title: string; children: ReactNode }) {
  return (
    <section>
      <h3 className="text-xs font-bold text-fg-muted uppercase tracking-wider px-2 mb-2">{title}</h3>
      <div className="bg-surface rounded-2xl border border-line overflow-hidden">
        <div className="p-3 space-y-3">{children}</div>
      </div>
    </section>
  );
}

/** One part of a group or of „Weitere Angaben“, under a line — unless it is the first. */
export function FormPart({ children, first = false }: { children: ReactNode; first?: boolean }) {
  return <div className={first ? "space-y-3" : "border-t border-line pt-3 space-y-3"}>{children}</div>;
}

/** The small head over one entry inside a group or „Weitere Angaben“. */
export function FormHead({ children }: { children: ReactNode }) {
  return <p className="text-xs font-bold text-fg-muted mb-2">{children}</p>;
}
