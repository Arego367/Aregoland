/**
 * Aregoland — Empfänger-Web-Seite `aregoland.eu/get/<token>` (Sub 1254c).
 *
 * Minimale React-Komponente ohne Aregoland-App-Code. Liest Token aus dem
 * Pfad, Schlüssel aus dem URL-Hash, baut `ReceiverSession` auf und rendert
 * Status, Datei-Meta, Fortschritt und Speichern-Knopf.
 */

import { useEffect, useMemo, useRef, useState } from 'react';
import { ReceiverSession, type ReceiverState } from './receiver-session';
import { readKeyFromHash } from '@/app/lib/share-protocol';

const TOKEN_PATTERN = /^[A-Za-z0-9_-]{8,128}$/;

function readTokenFromPath(): string | null {
  // Erwartet `/get/<token>` (mit oder ohne abschließendem Slash).
  const path = window.location.pathname.replace(/\/+$/, '');
  const m = path.match(/^\/get\/([^/?#]+)$/);
  if (!m) return null;
  const token = decodeURIComponent(m[1]);
  return TOKEN_PATTERN.test(token) ? token : null;
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} Byte`;
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / 1024 / 1024).toFixed(1)} MB`;
  return `${(bytes / 1024 / 1024 / 1024).toFixed(2)} GB`;
}

function formatExpiresAt(iso: string | null): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleString('de-DE', { dateStyle: 'medium', timeStyle: 'short' });
}

function ErrorScreen({ title, body }: { title: string; body: string }) {
  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 px-4">
      <section className="max-w-md w-full rounded-2xl bg-slate-900 p-6 ring-1 ring-slate-800 shadow-xl">
        <h1 className="text-xl font-semibold mb-2">{title}</h1>
        <p className="text-slate-300 leading-relaxed">{body}</p>
        <p className="mt-6 text-xs text-slate-500">
          Aregoland Direkt-Download &middot; <a href="https://aregoland.eu/" className="underline hover:text-slate-300">aregoland.eu</a>
        </p>
      </section>
    </main>
  );
}

function PhaseLabel({ phase }: { phase: ReceiverState['phase'] }) {
  const labels: Record<ReceiverState['phase'], { label: string; tone: string }> = {
    connecting:     { label: 'Verbinde …',                                   tone: 'text-slate-400' },
    waiting_sender: { label: 'Warte auf den Absender …',                     tone: 'text-amber-300' },
    handshake:      { label: 'Stelle direkte Verbindung her …',              tone: 'text-amber-300' },
    ready:          { label: 'Verbunden — bereit zum Herunterladen',         tone: 'text-emerald-300' },
    downloading:    { label: 'Wird heruntergeladen …',                       tone: 'text-blue-300' },
    paused:         { label: 'Pausiert — verbinde neu …',                    tone: 'text-amber-300' },
    sender_offline: { label: 'Absender nicht erreichbar',                    tone: 'text-amber-300' },
    done:           { label: 'Fertig — Datei steht zum Speichern bereit',    tone: 'text-emerald-300' },
    aborted:        { label: 'Abgebrochen',                                  tone: 'text-slate-400' },
    failed:         { label: 'Fehler',                                       tone: 'text-rose-300' },
  };
  const { label, tone } = labels[phase];
  return <p className={`text-sm font-medium ${tone}`} aria-live="polite">{label}</p>;
}

interface ReceiverScreenProps {
  state: ReceiverState;
  onStart: () => void;
  onSave: () => void;
  onAbort: () => void;
}

function ReceiverScreen({ state, onStart, onSave, onAbort }: ReceiverScreenProps) {
  const { fileMeta, senderId, expiresAt, receivedBytes, totalBytes, phase } = state;
  const percent = totalBytes > 0 ? Math.min(100, Math.round((receivedBytes / totalBytes) * 100)) : 0;

  const canStart = phase === 'ready' && fileMeta != null;
  const canSave = phase === 'done' && state.resultBlob != null;
  const showFallback = phase === 'sender_offline';

  return (
    <main className="min-h-screen flex items-center justify-center bg-slate-950 text-slate-100 px-4 py-10">
      <section className="max-w-md w-full rounded-2xl bg-slate-900 ring-1 ring-slate-800 shadow-xl p-6 space-y-5">
        <header className="flex items-center justify-between">
          <h1 className="text-lg font-semibold">Direkt-Download</h1>
          <a
            href="https://aregoland.eu/"
            className="text-xs text-slate-400 hover:text-slate-200 underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-500 rounded"
            aria-label="Zur Aregoland-Hauptseite"
          >
            aregoland.eu
          </a>
        </header>

        <div className="space-y-1.5">
          <div className="text-sm text-slate-400">Datei</div>
          <div className="text-base font-medium break-all" aria-live="polite">
            {fileMeta?.name ?? <span className="text-slate-500">(noch unbekannt)</span>}
          </div>
          {totalBytes > 0 && (
            <div className="text-xs text-slate-400">Größe: {formatBytes(totalBytes)}</div>
          )}
        </div>

        <div className="space-y-1.5">
          <div className="text-sm text-slate-400">Absender</div>
          <div className="text-base break-all">
            {senderId ?? <span className="text-slate-500">(wird geprüft …)</span>}
          </div>
          {expiresAt && (
            <div className="text-xs text-slate-400">Link gültig bis: {formatExpiresAt(expiresAt)}</div>
          )}
        </div>

        <div className="space-y-2">
          <PhaseLabel phase={phase} />
          {(phase === 'downloading' || percent > 0) && phase !== 'failed' && (
            <div>
              <div
                className="h-2 rounded-full bg-slate-800 overflow-hidden"
                role="progressbar"
                aria-valuemin={0}
                aria-valuemax={100}
                aria-valuenow={percent}
                aria-label="Fortschritt"
              >
                <div
                  className="h-full bg-blue-500 transition-all duration-150 ease-out"
                  style={{ width: `${percent}%` }}
                />
              </div>
              <div className="mt-1 text-xs text-slate-400">
                {formatBytes(receivedBytes)} / {formatBytes(totalBytes)} ({percent}%)
              </div>
            </div>
          )}
          {showFallback && (
            <p className="rounded-lg bg-amber-950/40 ring-1 ring-amber-900/60 p-3 text-sm text-amber-200 leading-relaxed">
              Der Absender ist gerade nicht erreichbar. Aregoland fragt jetzt den
              Aregoland-Desktop des Absenders an — sobald dort jemand abnimmt,
              läuft der Download automatisch weiter.
            </p>
          )}
          {phase === 'failed' && state.errorMessage && (
            <p className="rounded-lg bg-rose-950/40 ring-1 ring-rose-900/60 p-3 text-sm text-rose-200 leading-relaxed">
              {state.errorMessage}
            </p>
          )}
        </div>

        <div className="flex flex-wrap gap-2 pt-2">
          {canStart && (
            <button
              type="button"
              onClick={onStart}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-blue-600 hover:bg-blue-500 px-4 py-2 text-sm font-semibold text-white shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 motion-reduce:transition-none"
            >
              Herunterladen
            </button>
          )}
          {canSave && (
            <button
              type="button"
              onClick={onSave}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-emerald-600 hover:bg-emerald-500 px-4 py-2 text-sm font-semibold text-white shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-emerald-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 motion-reduce:transition-none"
            >
              Speichern
            </button>
          )}
          {(phase === 'downloading' || phase === 'paused' || phase === 'sender_offline') && (
            <button
              type="button"
              onClick={onAbort}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 px-4 py-2 text-sm font-semibold text-slate-200 ring-1 ring-slate-700 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-slate-400 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-900 motion-reduce:transition-none"
            >
              Abbrechen
            </button>
          )}
        </div>

        <p className="text-xs text-slate-500 leading-relaxed pt-3 border-t border-slate-800">
          Aregoland leitet hier nur die Signalisierung weiter — die Datei läuft
          direkt vom Gerät des Absenders zu Ihnen. Der Schlüssel steckt im
          URL-Anker hinter dem `#` und verlässt Ihren Browser nicht.
        </p>
      </section>
    </main>
  );
}

export default function ReceiverApp() {
  const token = useMemo(() => readTokenFromPath(), []);
  const keyB64 = useMemo(() => readKeyFromHash(window.location.hash), []);

  const sessionRef = useRef<ReceiverSession | null>(null);
  const [state, setState] = useState<ReceiverState | null>(null);

  useEffect(() => {
    if (!token || !keyB64) return;
    const session = new ReceiverSession({ token, keyB64Url: keyB64 });
    sessionRef.current = session;
    setState(session.getState());
    const off = session.subscribe(setState);
    session.start();
    return () => { off(); session.abort(); };
  }, [token, keyB64]);

  if (!token) {
    return (
      <ErrorScreen
        title="Ungültiger Link"
        body="Dieser Link hat kein gültiges Token im Pfad. Erwartet wird die Form aregoland.eu/get/<token>#key=…"
      />
    );
  }
  if (!keyB64) {
    return (
      <ErrorScreen
        title="Schlüssel fehlt"
        body="Im URL-Anker (#key=…) fehlt der Entschlüsselungs-Schlüssel. Bitte den vollständigen Link verwenden, den der Absender geschickt hat — den Teil hinter dem #-Zeichen niemals weglassen."
      />
    );
  }

  if (!state) {
    return (
      <ErrorScreen
        title="Lade …"
        body="Verbindung wird aufgebaut."
      />
    );
  }

  const onStart = () => sessionRef.current?.requestDownload();
  const onAbort = () => sessionRef.current?.abort();
  const onSave = () => {
    const blob = state.resultBlob;
    const name = state.fileMeta?.name ?? 'download.bin';
    if (!blob) return;
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = name;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    setTimeout(() => URL.revokeObjectURL(url), 30_000);
  };

  return <ReceiverScreen state={state} onStart={onStart} onSave={onSave} onAbort={onAbort} />;
}
