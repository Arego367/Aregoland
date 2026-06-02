import { useEffect, useState } from "react";
import { BarChart3, Users, Fingerprint, LayoutGrid, CreditCard, Server } from "lucide-react";

// Aufgabe 1138 — Transparenz-Panel im Aregoland Official Raum.
// Liest /api/public-stats (Snapshot stündlich aktualisiert) und rendert die
// Zähler als Liste. Werte < 10 kommen vom Server bereits maskiert als "<10".
// Aregoland-Filter: kein Tracking, kein Analytics — reines GET.

type CounterValue = number | string;

interface PublicStatsResponse {
  counters: Record<string, CounterValue>;
  privacy_threshold: number;
  computed_at: string | null;
}

interface CounterEntry {
  key: string;
  label: string;
}

interface SectionDef {
  icon: typeof BarChart3;
  gradient: string;
  title: string;
  rows: CounterEntry[];
  formatRow?: (key: string, value: CounterValue) => string;
}

const SECTIONS: SectionDef[] = [
  {
    icon: Users,
    gradient: "from-violet-600 to-purple-500",
    title: "Aregoland-IDs",
    rows: [
      { key: "aregoland_ids_total_created", label: "Total erstellt" },
      { key: "aregoland_ids_active", label: "Aktiv" },
      { key: "aregoland_ids_deleted_auto", label: "Auto-Cleanup-gelöscht" },
      { key: "aregoland_ids_deleted_manual", label: "Manuell zurückgesetzt" },
      { key: "aregoland_ids_deleted_unpaid", label: "Wegen Nichtzahlung gelöscht" },
    ],
  },
  {
    icon: Fingerprint,
    gradient: "from-emerald-600 to-teal-500",
    title: "EUDI-Hashes",
    rows: [
      { key: "eudi_hashes_total_linked", label: "Total verknüpft" },
      { key: "eudi_hashes_active", label: "Aktiv (mind. eine ID lebt)" },
      { key: "eudi_hashes_with_deleted", label: "Mit gelöschten Konten" },
    ],
  },
  {
    icon: LayoutGrid,
    gradient: "from-amber-600 to-orange-500",
    title: "Räume",
    rows: [
      { key: "spaces_total_created", label: "Total erstellt" },
      { key: "spaces_active", label: "Aktiv" },
      { key: "spaces_deleted", label: "Gelöscht" },
    ],
  },
  {
    icon: CreditCard,
    gradient: "from-blue-600 to-cyan-500",
    title: "Abos",
    rows: [
      { key: "subscriptions_active", label: "Aktive Abos" },
      { key: "monthly_revenue_estimate_eur", label: "Monatliche Einnahmen-Schätzung" },
    ],
    formatRow: (key, value) =>
      key === "monthly_revenue_estimate_eur" ? formatEur(value) : formatCounter(value),
  },
  {
    icon: Server,
    gradient: "from-rose-600 to-red-500",
    title: "Server-Kosten",
    rows: [{ key: "monthly_costs_eur", label: "Pro Monat (Hetzner + Domains + S3)" }],
    formatRow: (_key, value) => formatEur(value),
  },
];

function formatCounter(value: CounterValue): string {
  if (typeof value === "string") return value === "<10" ? "weniger als 10" : value;
  if (!Number.isFinite(value)) return "—";
  return value.toLocaleString("de-DE");
}

function formatEur(value: CounterValue): string {
  if (typeof value === "string") return value === "<10" ? "weniger als 10 €" : value;
  if (!Number.isFinite(value) || value <= 0) return "—";
  return `${(value as number).toLocaleString("de-DE")} €`;
}

function formatStandDate(iso: string | null): string {
  if (!iso) return "—";
  try {
    const d = new Date(iso);
    return d.toLocaleDateString("de-DE", { day: "2-digit", month: "2-digit", year: "numeric" });
  } catch {
    return "—";
  }
}

export function TransparencyPanel() {
  const [data, setData] = useState<PublicStatsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/public-stats", { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as PublicStatsResponse;
        if (!cancelled) {
          setData(json);
          setError(null);
        }
      } catch (err) {
        if (!cancelled) setError(err instanceof Error ? err.message : String(err));
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, []);

  return (
    <div className="space-y-4">
      <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4">
        <p className="text-sm text-gray-300 leading-relaxed">
          Aregoland legt seine Zahlen offen. Hier siehst du wie viele Konten, EUDI-Verknüpfungen und Räume existieren, wie viele Abos laufen und wie hoch die Server-Kosten sind — kein Tracking, kein Analytics, nur ein SQL-Aggregat.
        </p>
        <p className="text-[11px] text-gray-500 mt-2 italic leading-relaxed">
          Werte unter {data?.privacy_threshold ?? 10} werden als „weniger als {data?.privacy_threshold ?? 10}" angezeigt — damit niemand auf einzelne Personen schließen kann.
        </p>
      </div>

      {loading && (
        <div className="text-center text-sm text-gray-500 py-8">Lade Zahlen …</div>
      )}

      {error && !loading && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 text-sm text-rose-300">
          Konnte die Zahlen nicht laden ({error}).
        </div>
      )}

      {!loading && !error && data && (
        <>
          {SECTIONS.map(section => {
            const Icon = section.icon;
            return (
              <div key={section.title} className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4">
                <div className="flex items-center gap-3 mb-3">
                  <div className={`w-9 h-9 rounded-lg bg-gradient-to-br ${section.gradient} flex items-center justify-center`}>
                    <Icon size={16} className="text-white" aria-hidden="true" />
                  </div>
                  <h3 className="text-sm font-bold text-white">{section.title}</h3>
                </div>
                <dl className="space-y-1.5">
                  {section.rows.map(row => {
                    const raw = data.counters[row.key];
                    const value = raw === undefined ? "—" : raw;
                    const display = section.formatRow
                      ? section.formatRow(row.key, value)
                      : formatCounter(value);
                    return (
                      <div key={row.key} className="flex items-baseline justify-between gap-3 text-sm">
                        <dt className="text-gray-400 leading-snug">{row.label}</dt>
                        <dd className="font-mono font-bold text-white tabular-nums">{display}</dd>
                      </div>
                    );
                  })}
                </dl>
              </div>
            );
          })}

          <p className="text-[11px] text-gray-500 text-center pt-2">
            Stand vom {formatStandDate(data.computed_at)} · Aktualisierung 1× pro Stunde
          </p>
        </>
      )}
    </div>
  );
}
