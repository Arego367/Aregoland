/**
 * „In der App öffnen" from a public page (3400, card 0.1.104 ③ → ④). The page
 * hands its report over in the address FRAGMENT (`#melden=…`, page-report.ts)
 * — the browser sends a fragment to no server. At start the app reads it once,
 * takes it out of the address at once (a reload or a shared link does not
 * carry it on), and opens the report window with it: there the copy is
 * signed with the person's AL-ID.
 */
import { useEffect, useState } from "react";
import PageReportSheet, { type PageReportStart } from "@/app/components/PageReportSheet";
import { decodeHandover, HANDOVER_PREFIX } from "@/app/lib/page-report";

export default function PageReportHandover({ ready }: { ready: boolean }) {
  const [start, setStart] = useState<PageReportStart | null>(null);
  const [open, setOpen] = useState(false);

  useEffect(() => {
    if (!ready || typeof location === "undefined") return;
    const fragment = location.hash.replace(/^#/, "");
    if (!fragment.startsWith(HANDOVER_PREFIX)) return;
    history.replaceState(null, "", location.pathname + location.search);
    let alive = true;
    void decodeHandover(fragment).then((r) => {
      if (!alive || !r) return;
      setStart({
        house: { name: r.snapshot.house, alHId: r.snapshot.data.space?.al_h_id ?? null, spaceId: r.snapshot.data.space?.id ?? null },
        snapshot: r.snapshot,
        target: r.target,
        fields: { reasons: r.reasons, note: r.note, name: r.name, goodFaith: r.goodFaith, contact: r.contact },
      });
      setOpen(true);
    });
    return () => { alive = false; };
  }, [ready]);

  return <PageReportSheet open={open} onClose={() => setOpen(false)} start={start} />;
}
