import { useEffect, useState } from "react";
import {
  Download,
  Copy,
  Check,
  Smartphone,
  Monitor,
  ShieldCheck,
  AlertTriangle,
  Info,
} from "lucide-react";

// Aufgabe 375 — Download-Panel im Aregoland Official Raum.
// Liest /api/downloads (Server-Proxy auf die Forgejo-Release-Assets) und bietet
// die fertigen Desktop-Installer + die signierte Android-APK zum Herunterladen
// an. Pro Datei eine SHA-256-Prüfsumme (aus der SHA256SUMS-Release-Asset), damit
// der Download verifizierbar ist. Eingebunden in App (SpacesScreen) und auf der
// öffentlichen aregoland.eu-Seite (PublicOfficialSpace) — gleiche Komponente.

interface DownloadFile {
  label: string;
  filename: string;
  url: string;
  size: number;
  sha256: string | null;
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

const OS_GRADIENT: Record<DownloadGroup["os"], string> = {
  android: "from-emerald-600 to-green-500",
  windows: "from-blue-600 to-cyan-500",
  linux: "from-amber-600 to-orange-500",
  macos: "from-gray-500 to-gray-400",
};

function formatSize(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return "—";
  const mb = bytes / (1024 * 1024);
  if (mb < 1) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${mb.toLocaleString("de-DE", { maximumFractionDigits: 1 })} MB`;
}

function ChecksumRow({ sha256 }: { sha256: string | null }) {
  const [copied, setCopied] = useState(false);

  if (!sha256) {
    return (
      <p className="text-[11px] text-gray-600 leading-snug">
        Prüfsumme noch nicht verfügbar — kommt mit der nächsten Version.
      </p>
    );
  }

  const copy = async () => {
    try {
      await navigator.clipboard.writeText(sha256);
      setCopied(true);
      setTimeout(() => setCopied(false), 1600);
    } catch {
      /* Clipboard nicht verfügbar — Nutzer kann den Text markieren. */
    }
  };

  return (
    <div className="mt-2">
      <div className="flex items-center justify-between gap-2 mb-1">
        <span className="text-[10px] uppercase tracking-wider text-gray-500 font-bold flex items-center gap-1">
          <ShieldCheck size={11} className="text-emerald-400" aria-hidden="true" />
          SHA-256
        </span>
        <button
          onClick={copy}
          className="flex items-center gap-1 text-[11px] text-gray-400 hover:text-white px-2 min-h-[44px] -my-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
          aria-label={copied ? "Prüfsumme kopiert" : "Prüfsumme kopieren"}
        >
          {copied ? (
            <Check size={12} className="text-emerald-400" aria-hidden="true" />
          ) : (
            <Copy size={12} aria-hidden="true" />
          )}
          {copied ? "Kopiert" : "Kopieren"}
        </button>
      </div>
      <code className="block text-[10px] text-gray-400 font-mono break-all bg-gray-900/60 border border-gray-700/50 rounded-lg px-2.5 py-1.5 leading-relaxed">
        {sha256}
      </code>
    </div>
  );
}

export function DownloadPanel() {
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
      <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4">
        <p className="text-sm text-gray-300 leading-relaxed">
          Hol dir Aregoland auf deine Geräte. Die Installer liegen auf unserer
          eigenen Infrastruktur — kein App-Store nötig. Zu jeder Datei steht eine
          Prüfsumme, mit der du nachprüfen kannst, dass die Datei unverändert bei
          dir ankommt.
        </p>
      </div>

      {loading && (
        <div className="text-center text-sm text-gray-500 py-8">Lade Downloads …</div>
      )}

      {error && !loading && (
        <div className="bg-rose-500/10 border border-rose-500/30 rounded-xl p-4 text-sm text-rose-300">
          Konnte die Downloads gerade nicht laden ({error}). Bitte später nochmal
          versuchen.
        </div>
      )}

      {!loading && !error && data && data.groups.length === 0 && (
        <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4 text-sm text-gray-400">
          Aktuell sind keine Installer veröffentlicht. Schau bald wieder vorbei.
        </div>
      )}

      {!loading && !error && data &&
        data.groups.map(group => {
          const Icon = OS_ICON[group.os];
          return (
            <div
              key={group.os}
              className="bg-gray-800/50 border border-gray-700/50 rounded-xl p-4"
            >
              <div className="flex items-center gap-3 mb-3">
                <div
                  className={`w-9 h-9 rounded-lg bg-gradient-to-br ${OS_GRADIENT[group.os]} flex items-center justify-center shrink-0`}
                >
                  <Icon size={18} className="text-white" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h3 className="text-sm font-bold text-white">{group.label}</h3>
                  <a
                    href={group.release_url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="text-[11px] text-gray-500 hover:text-gray-300 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
                  >
                    Version {group.release_tag.replace(/^(desktop-)?v/, "")}
                  </a>
                </div>
              </div>

              {group.sideload && (
                <div className="bg-blue-500/10 border border-blue-500/30 rounded-xl px-3 py-2 flex items-start gap-2 mb-3">
                  <Info size={14} className="text-blue-400 shrink-0 mt-0.5" aria-hidden="true" />
                  <div className="text-[11px] text-blue-200/90 leading-relaxed">
                    Die APK ist von uns signiert. Beim Öffnen fragt Android, ob du
                    „Installation aus unbekannten Quellen" erlauben willst — das
                    musst du einmal bestätigen. Der Weg über den Play Store bleibt
                    parallel der offizielle Android-Weg.
                  </div>
                </div>
              )}

              <div className="space-y-2">
                {group.files.map(file => (
                  <div
                    key={file.filename}
                    className="bg-gray-900/40 border border-gray-700/50 rounded-xl p-3"
                  >
                    <a
                      href={file.url}
                      download
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex items-center gap-3 group focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded-lg min-h-[44px]"
                    >
                      <div className="w-10 h-10 rounded-lg bg-blue-600/20 border border-blue-500/30 flex items-center justify-center shrink-0 group-hover:bg-blue-600/30 transition-colors">
                        <Download size={18} className="text-blue-400" aria-hidden="true" />
                      </div>
                      <div className="flex-1 min-w-0">
                        <div className="text-sm font-medium text-white group-hover:text-blue-400 transition-colors leading-snug">
                          {file.label}
                        </div>
                        <div className="text-[11px] text-gray-500 truncate">
                          {file.filename} · {formatSize(file.size)}
                        </div>
                      </div>
                    </a>
                    <ChecksumRow sha256={file.sha256} />
                  </div>
                ))}
              </div>
            </div>
          );
        })}

      {!loading && !error && data && data.groups.length > 0 && (
        <div className="bg-gray-800/50 border border-gray-700/50 rounded-xl px-4 py-3 flex items-start gap-2">
          <AlertTriangle size={14} className="text-amber-400 shrink-0 mt-0.5" aria-hidden="true" />
          <p className="text-[11px] text-gray-400 leading-relaxed">
            So prüfst du eine Datei: Lade sie herunter, bilde auf deinem Gerät die
            SHA-256-Prüfsumme (z.B. <code className="font-mono text-gray-300">sha256sum datei</code> unter
            Linux/Mac, <code className="font-mono text-gray-300">certutil -hashfile datei SHA256</code> unter
            Windows) und vergleiche sie mit dem Wert hier. Stimmen beide überein,
            ist die Datei echt und unverändert.
          </p>
        </div>
      )}
    </div>
  );
}
