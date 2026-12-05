/**
 * 5906c — how a diag line names a caught error. One place for every probe.
 *
 * Diagnose #361 (iPhone, 04.12.) read „Nachweis nicht abgelegt fehler=object“:
 * the line wrote `typeof err` for anything not an `Error` instance. IndexedDB
 * rejects with `tx.error`/`req.error`, which is `null` on an abort without a
 * reason (WebKit drops the IndexedDB connection when the app goes to the
 * background) or a DOMException that is no `Error` instance in the WebView —
 * both said only „object“. `String(err)` had the twin fault: a plain object
 * said „[object Object]“.
 *
 * Guarded by scripts/check-diag-error.mjs: no diag line turns an error into
 * text on its own.
 */

/** A one-word code — safe in a diag line (it carries no content). */
const CODE_WORD = /^[A-Za-z][A-Za-z0-9_.-]{0,39}$/;

/**
 * The name of an error, never its message (for lines that carry no content).
 * Error / DOMException / anything with a code-word `name` → that name; a
 * code-word string (the Android shell's `device_locked`, 4868c) → itself; an
 * object with a code-word `code` or `error` → that; `null` → „null“; free text
 * → its type only.
 */
export function diagErrorName(err: unknown): string {
  if (err === null) return 'null';
  if (typeof err === 'string') return /^[a-z][a-z0-9_]{0,39}$/.test(err) ? err : 'string';
  if (typeof err === 'object') {
    const o = err as { name?: unknown; code?: unknown; error?: unknown };
    for (const v of [o.name, o.code, o.error]) {
      if (typeof v === 'string' && CODE_WORD.test(v) && v !== 'Error') return v;
      if (typeof v === 'number' && Number.isFinite(v) && v !== 0) return `code ${v}`;
    }
    if (typeof o.name === 'string' && CODE_WORD.test(o.name)) return o.name;
    return Array.isArray(err) ? 'array' : 'object';
  }
  return typeof err;
}

/**
 * Name and message of an error, cut to `max` characters — for lines that
 * already wrote the message. Never „[object Object]“ and never „object“.
 */
export function diagErrorText(err: unknown, max = 160): string {
  const name = diagErrorName(err);
  let message = '';
  if (typeof err === 'string') message = err;
  else if (err && typeof err === 'object' && typeof (err as { message?: unknown }).message === 'string') {
    message = (err as { message: string }).message;
  }
  const text = message && message !== name ? (name === 'string' ? message : `${name}: ${message}`) : name;
  return text.length > max ? `${text.slice(0, max - 1)}…` : text;
}
