import { useEffect, useState } from "react";
import { useTranslation } from "react-i18next";
import { Download, Smartphone, Monitor, Info } from "lucide-react";

// Aufgabe 375 — Download-Panel im Aregoland Official Raum.
// Liest /api/downloads (Server-Proxy auf die Forgejo-Release-Assets) und bietet
// die fertigen Desktop-Installer + die signierte Android-APK zum Herunterladen
// an. Eingebunden in App (SpacesScreen) und auf der öffentlichen
// aregoland.eu-Seite (PublicOfficialSpace) — gleiche Komponente.
//
// Aufgabe 493 — die früher pro Datei angezeigte SHA-256-Prüfsumme samt
// Prüf-Hinweis wurde entfernt: Eine Prüfsumme von derselben Seite, von der man
// auch lädt, schützt nicht gegen Manipulation der Seite und suggeriert nur
// falsche Sicherheit. Manipulationsschutz läuft über die signierten Installer
// (Tauri-Update-Signatur), nicht über eine Selbst-Prüfsumme.

interface DownloadFile {
  label: string;
  filename: string;
  url: string;
  size: number;
}

interface DownloadGroup {
  os: "android" | "windows" | "linux" | "macos";
  label: string;
  release_tag: string;
  release_url: string;
  sideload?: boolean;
  files: DownloadFile[];
}

interface DownloadsResponse {
  generated_at: number;
  groups: DownloadGroup[];
}

const OS_ICON: Record<DownloadGroup["os"], typeof Smartphone> = {
  android: Smartphone,
  windows: Monitor,
  linux: Monitor,
  macos: Monitor,
};

const OS_TILE: Record<DownloadGroup["os"], string> = {
  android: "bg-icon-green-solid text-white",
  windows: "bg-icon-blue-solid text-white",
  linux: "bg-icon-amber-solid text-white",
  macos: "bg-surface-2 text-fg",
};

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb.toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
}

export function DownloadPanel() {
  const { t } = useTranslation();
  const [data, setData] = useState<DownloadsResponse | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch("/api/downloads", { headers: { Accept: "application/json" } });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const json = (await res.json()) as DownloadsResponse;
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
      <div className="bg-surface border border-line rounded-xl p-4">
        <p className="text-sm text-fg-muted leading-relaxed">
          {t("spaces.officialDownloadIntro")}
        </p>
      </div>

      {loading && (
        <div className="text-center text-sm text-fg-muted py-8">{t("spaces.officialDownloadLoading")}</div>
      )}

      {error && !loading && (
        <div className="bg-danger-soft border border-danger/30 rounded-xl p-4 text-sm text-danger">
          {t("spaces.officialDownloadError", { error })}
        </div>
      )}

      {!loading && !error && data && data.groups.length === 0 && (
        <div className="bg-surface border border-line rounded-xl p-4 text-sm text-fg-muted">
          {t("spaces.officialDownloadEmpty")}
        </div>
      )}

      {!loading && !error && data &&
        data.groups.map(group => {
          const Icon = OS_ICON[group.os];
          return (
            <div
              key={group.os}
              className="bg-surface border border-line rounded-xl p-4"
            >
              <div className="flex items-center gap-3 mb-3">
                {/* Die Aufschrift-Farbe kommt aus `OS_TILE` (weiss auf voll-
                    deckender Palette-Kachel, grau-neutral auf `surface-2`) —
                    das Zeichen erbt sie und setzt keine eigene Rolle darüber.
                    Vorher stand hier `text-fg`, das im Hell-Modus dunkel ist
                    und die Paarung der Kachel aushebelte. */}
                <div
                  className={`w-9 h-9 rounded-lg ${OS_TILE[group.os]} flex items-center justify-center shrink-0`}
                >
                  <Icon size={18} aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-fg">{group.label}</h3>
                  <a
                    href={group.release_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-fg-muted hover:text-fg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded"
                  >
                    {t("spaces.officialDownloadVersion", { version: group.release_tag.replace(/^(desktop-)?v/, "") })}
                  </a>
                </div>
              </div>

              {group.sideload && (
                <div className="bg-accent-soft border border-accent/30 rounded-xl px-3 py-2 flex items-start gap-2 mb-3">
                  <Info size={14} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-[11px] text-accent leading-relaxed">
                    {t("spaces.officialDownloadSideload")}
                  </div>
                </div>
              )}

              {group.os === "linux" && (
                <div className="bg-accent-soft border border-accent/30 rounded-xl px-3 py-2 flex items-start gap-2 mb-3">
                  <Info size={14} className="text-accent shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-[11px] text-accent leading-relaxed">
                    {t("spaces.officialDownloadLinuxHint")}
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {group.files.map(file => (
                  <div
                    key={file.filename}
                    className="bg-background border border-line rounded-xl p-3"
                  >
                    <a
                      href={file.url}
                      download
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-3 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent rounded-lg min-h-[44px]"
                    >
                      <div className="w-10 h-10 rounded-lg bg-accent-soft border border-accent/30 flex items-center justify-center shrink-0 group-hover:bg-accent-soft transition-colors">
                        <Download size={18} className="text-accent" aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-fg group-hover:text-accent transition-colors leading-snug">
                          {file.label}
                        </div>
                        <div className="text-[11px] text-fg-muted truncate">
                          {file.filename} · {formatSize(file.size)}
                        </div>
                      </div>
                    </a>
                  </div>
                ))}
              </div>
            </div>
          );
        })}
    </div>
  );
}
