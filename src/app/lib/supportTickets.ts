/**
 * 570b — Lokaler Anliegen-Speicher (Support-Tickets).
 *
 * Der Server kennt KEINE Nutzer-Identität (Anonymität, 565/566). Es gibt darum
 * KEINE server-seitige „meine Tickets"-Abfrage. Jedes Gerät merkt sich ALLEIN
 * LOKAL, welche Anliegen es angelegt hat — je Anliegen die Forgejo-Issue-Nummer
 * + das beim Anlegen erzeugte Antwort-Geheimnis (Token, 566b). Aus genau dieser
 * Liste baut die Anliegen-Übersicht (`SupportTicketsTab`) ihre Einträge;
 * Status/Antworten je Anliegen kommen über den schmalen per-Anliegen-Check
 * `GET /support/replies?issue_number&token`.
 *
 * Vor 570b hielt der Support-Chat nur EIN Ticket unter dem Alt-Schlüssel
 * `aregoland_support_ticket`. Seit 570b liegt eine LISTE unter
 * `aregoland_support_tickets`; das Alt-Einzel-Ticket wird beim ersten Laden
 * einmalig in die Liste übernommen.
 */

import { readDraft, writeDraft } from "@/app/lib/drafts";
import { writeLocal, localKey } from "@/app/lib/local-store";

export type SupportMsg = { id: string; from: "me" | "team"; text: string; ts: string };

export type SupportTicket = {
  issueNumber: number;
  token: string;
  state: "open" | "closed";
  /**
   * 990 — ENDGÜLTIG abgeschlossen: hier liest niemand mehr mit, das Anliegen ist
   * schreibgeschützt.
   *
   * NICHT OFFENSICHTLICH: Das ist NICHT dasselbe wie `state === "closed"`. Ein
   * Anliegen wird auch nach jeder Team-Antwort geschlossen — dort liest weiter
   * jemand mit, und Nachhaken nimmt es wieder auf (618). Erst wenn es nach langer
   * Stille endgültig verabschiedet wurde (Abschluss-Kommentar), ist Schluss.
   * Unterscheiden kann das nur der Server; die App übernimmt sein Urteil aus dem
   * Feld `final` von `/support/replies` und entscheidet das nicht selbst.
   *
   * Folgt dem Anliegen, wird nicht eingebrannt: wird es wieder geöffnet, kommt
   * `final: false` zurück und das Anliegen ist wieder beschreibbar.
   */
  finalClosed?: boolean;
  messages: SupportMsg[];
  lastTeamId: number;
  /** ISO — letzte lokale Aktivität (Eigen-Nachricht oder Team-Antwort). Sortiert die Übersicht. */
  updatedAt: string;
  /**
   * epoch ms — wann dieses Anliegen zuletzt beim Server nachgefragt wurde (VERSUCH,
   * unabhängig vom Ergebnis). Steuert den sparsamen Reihum-Abruf ({@link dueSupportTickets}).
   * Fehlt das Feld (Bestands-Anliegen), ist das Anliegen sofort fällig.
   */
  checkedAt?: number;
  /**
   * Wie oft der Server dieses Anliegen HINTEREINANDER nicht kannte (404/403). Ab
   * {@link SUPPORT_CHECK_MISS_LIMIT} gilt es als verschollen und wird nur noch
   * einmal am Tag nachgefragt. Eine erfolgreiche Antwort setzt den Zähler zurück.
   */
  misses?: number;
};

/**
 * 990 — Der unsichtbare Marker, mit dem die Kommandozentrale einen endgültigen
 * Abschluss kennzeichnet. Er ist ein Merkmal für uns, nichts für den Nutzer.
 *
 * NICHT OFFENSICHTLICH, warum das hier nochmal steht: Der Server schneidet ihn beim
 * Ausliefern schon heraus — aber Anliegen, die VOR dieser Änderung abgerufen wurden,
 * tragen ihn noch im lokalen Speicher. Team-Antworten werden als REINER TEXT
 * angezeigt (bewusst, siehe Sprechblase), ein HTML-Kommentar verschwindet dort also
 * nicht von selbst: er stünde wörtlich in der Blase. Darum wird beim Anzeigen
 * nochmal gefiltert.
 *
 * Toleranz wie auf beiden anderen Seiten (Signaling-Server, Kommandozentrale):
 * Leerraum und Groß/Klein egal.
 */
const SUPPORT_FINAL_MARKER = /<!--\s*al-closed-final\s*-->/gi;

/** Den Endgültig-Marker aus einem Text entfernen — für die Anzeige. */
export const stripSupportFinalMarker = (text: string): string =>
  text.replace(SUPPORT_FINAL_MARKER, "").trim();

export const SUPPORT_TICKETS_KEY = localKey("aregoland_support_tickets", {
  stays: "unserved",
  why: "Eigene Anliegen samt Antwort-Schlüssel liegen nur auf dem anlegenden Gerät.",
});
const LEGACY_TICKET_KEY = "aregoland_support_ticket";

/**
 * Entwurfs-Schlüssel der Support-Schreibzeile (`useDraft`). Steht hier statt im
 * Chat selbst, weil auch andere Stellen einen fertigen Text vorlegen — der
 * Chat-Reiter wird nachgeladen, ein Import von dort zöge ihn unnötig mit.
 */
export const SUPPORT_DRAFT_KEY = "support-message";

/**
 * 997b: Legt einen fertigen Text als Entwurf in die Support-Schreibzeile. Für
 * Stellen, die dem Nutzer eine Meldung vorbereiten (z.B. „AL-ID melden" im
 * Profil): abgeschickt wird NICHT von selbst — er soll sehen, was rausgeht,
 * ergänzen können und selbst auf Senden drücken. Ein schon getippter Entwurf
 * bleibt erhalten und steht davor.
 */
export const appendSupportDraft = (text: string): void => {
  const existing = readDraft(SUPPORT_DRAFT_KEY);
  writeDraft(SUPPORT_DRAFT_KEY, existing ? `${existing}\n\n${text}` : text);
};

const sanitizeTicket = (raw: unknown): SupportTicket | null => {
  const t = raw as Record<string, unknown> | null;
  if (!t || typeof t.issueNumber !== "number" || typeof t.token !== "string") return null;
  const messages: SupportMsg[] = Array.isArray(t.messages)
    ? (t.messages as unknown[])
        .map((m) => m as Record<string, unknown>)
        .filter((m) => m && typeof m.text === "string")
        .map((m) => ({
          id: String(m.id ?? ""),
          from: m.from === "team" ? ("team" as const) : ("me" as const),
          text: String(m.text),
          ts: typeof m.ts === "string" ? m.ts : new Date().toISOString(),
        }))
    : [];
  const updatedAt =
    typeof t.updatedAt === "string"
      ? t.updatedAt
      : messages.length
        ? messages[messages.length - 1].ts
        : new Date().toISOString();
  return {
    issueNumber: t.issueNumber,
    token: t.token,
    state: t.state === "closed" ? "closed" : "open",
    // 990: nur mitführen, wenn gesetzt — ein Bestands-Anliegen ohne das Feld gilt
    // als beschreibbar, bis der nächste Abruf das Gegenteil sagt.
    ...(t.finalClosed === true ? { finalClosed: true as const } : {}),
    messages,
    lastTeamId: typeof t.lastTeamId === "number" ? t.lastTeamId : 0,
    updatedAt,
    ...(typeof t.checkedAt === "number" && t.checkedAt > 0 ? { checkedAt: t.checkedAt } : {}),
    ...(typeof t.misses === "number" && t.misses > 0 ? { misses: t.misses } : {}),
  };
};

/** `true` = the list really lies in the key store (2117). */
export const saveSupportTickets = (list: SupportTicket[]): boolean =>
  writeLocal(SUPPORT_TICKETS_KEY, JSON.stringify(list));

export const loadSupportTickets = (): SupportTicket[] => {
  let list: SupportTicket[] = [];
  try {
    const raw = localStorage.getItem(SUPPORT_TICKETS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        list = parsed.map(sanitizeTicket).filter((x): x is SupportTicket => x !== null);
      }
    }
  } catch {
    list = [];
  }
  // Einmalige Übernahme des Alt-Einzel-Tickets (vor 570b) in die Liste.
  try {
    const legacyRaw = localStorage.getItem(LEGACY_TICKET_KEY);
    if (legacyRaw) {
      const legacy = sanitizeTicket(JSON.parse(legacyRaw));
      if (legacy && !list.some((x) => x.issueNumber === legacy.issueNumber)) {
        list.push(legacy);
      }
      // 2117: first the list, then the old key — and the old key only once the
      // list with the ticket in it REALLY lies there.
      if (saveSupportTickets(list)) localStorage.removeItem(LEGACY_TICKET_KEY);
    }
  } catch {
    /* defektes Alt-Ticket ignorieren */
  }
  return list;
};

/** Ticket anlegen oder ersetzen (über die Issue-Nummer). Gibt die neue Liste zurück. */
export const upsertSupportTicket = (ticket: SupportTicket): SupportTicket[] => {
  const list = loadSupportTickets();
  const idx = list.findIndex((x) => x.issueNumber === ticket.issueNumber);
  if (idx >= 0) list[idx] = ticket;
  else list.push(ticket);
  saveSupportTickets(list);
  return list;
};

/**
 * Ein vorhandenes Anliegen an Ort und Stelle ändern. NICHT OFFENSICHTLICH: anders als
 * {@link upsertSupportTicket} legt das KEIN Anliegen neu an. Der Abruf läuft nebenher —
 * wer währenddessen ein Anliegen aus der Übersicht wirft, soll es nicht durch die
 * eintrudelnde Server-Antwort zurückbekommen. Gibt das geänderte Anliegen zurück,
 * oder null, wenn es inzwischen weg ist.
 */
const patchSupportTicket = (issueNumber: number, patch: Partial<SupportTicket>): SupportTicket | null => {
  const list = loadSupportTickets();
  const idx = list.findIndex((x) => x.issueNumber === issueNumber);
  if (idx < 0) return null;
  const next: SupportTicket = { ...list[idx], ...patch };
  list[idx] = next;
  saveSupportTickets(list);
  return next;
};

/** Ein Anliegen lokal vergessen (entfernt nur die Geräte-Referenz, kein Server-Effekt). */
export const removeSupportTicket = (issueNumber: number): SupportTicket[] => {
  const list = loadSupportTickets().filter((x) => x.issueNumber !== issueNumber);
  saveSupportTickets(list);
  return list;
};

export const getSupportTicket = (issueNumber: number): SupportTicket | null =>
  loadSupportTickets().find((x) => x.issueNumber === issueNumber) ?? null;

/*
 * 1189 — Hier stand `latestSupportTicket()`: das jüngste Anliegen, mit dem der
 * Support-Chat beim Öffnen aus dem Menü weitermachte. Der Weg ist weg, und die
 * Funktion mit ihm — der Chat beginnt aus dem Menü immer neu (Aras, Support #112).
 * Ein Anliegen wird nur noch über seine Issue-Nummer geöffnet (`getSupportTicket`),
 * also allein aus der Anliegen-Übersicht heraus.
 */

/** Erste Eigen-Nachricht als Betreff/Vorschau eines Anliegens (für die Übersicht). */
export const supportTicketSubject = (ticket: SupportTicket): string => {
  const firstMine = ticket.messages.find((m) => m.from === "me");
  return (firstMine?.text || "").replace(/\s+/g, " ").trim();
};

/**
 * 625j — Ungelesene Support-Antwort: höchste bekannte Team-Antwort-ID liegt über
 * dem zuletzt als gelesen gemerkten Stand (`lastTeamId`). `lastTeamId` wird erst
 * im Support-Chat hochgesetzt (Anliegen geöffnet = gelesen), darum bleibt der
 * Hinweis stehen, bis der Faden wirklich angesehen wurde.
 */
export const hasUnreadReply = (ticket: SupportTicket): boolean => {
  const maxTeamId = ticket.messages
    .filter((m) => m.from === "team")
    .reduce((max, m) => Math.max(max, parseInt(m.id, 10) || 0), 0);
  return maxTeamId > ticket.lastTeamId;
};

/** 625j — Wie viele Anliegen eine ungelesene Team-Antwort haben (für Profil-Punkt/Badge). */
export const countUnreadSupportTickets = (): number => loadSupportTickets().filter(hasUnreadReply).length;

/**
 * 625j — App-weites Signal „ungelesener-Stand hat sich geändert". Gleiches Muster
 * wie `aregoland-al-id-updated`/`-profile-updated`: same-tab-Hörer (Profil-Avatar)
 * aktualisieren ihren Punkt sofort, ohne auf das `storage`-Event zu warten (das im
 * selben Tab nicht feuert). Cross-Tab deckt zusätzlich `storage` ab.
 */
export const SUPPORT_UNREAD_EVENT = "aregoland-support-unread-updated";
export const notifySupportUnreadChanged = (): void => {
  try {
    window.dispatchEvent(new Event(SUPPORT_UNREAD_EVENT));
  } catch {
    /* kein window (SSR/Tests) — Signal ist best-effort */
  }
};

const MINUTE = 60_000;
const HOUR = 60 * MINUTE;

/** Ab so vielen „kennt der Server nicht"-Antworten (404/403) am Stück gilt ein Anliegen als verschollen. */
export const SUPPORT_CHECK_MISS_LIMIT = 3;

/**
 * 1018l — Hat dieses Anliegen den Faden zum Server verloren?
 *
 * Der Server hält je Anliegen einen Antwort-Schlüssel, mit dem die App die
 * Team-Antworten abholt. Seit 1018d hat der eine Frist: 30 Tage nach dem
 * Schließen des Anliegens, und als äußerer Deckel 30 Tage ohne jeden Abruf.
 * Danach beantwortet `/support/replies` mit 404 — die App kommt an neue
 * Antworten nicht mehr heran.
 *
 * NICHT OFFENSICHTLICH — was dabei NICHT passiert: Das Anliegen verschwindet
 * nicht. Es bleibt vollständig in der Übersicht stehen, der ganze Verlauf ist
 * weiter lesbar, und geschrieben werden kann auch noch (`POST /support` verlangt
 * keinen Schlüssel und vergibt bei dieser Gelegenheit einen frischen). Verloren
 * geht ausschließlich das ABHOLEN neuer Antworten. Vor 1018l stand darüber
 * nirgends ein Wort: die Übersicht zeigte weiter „Wartet auf Antwort" für einen
 * Faden, auf dem nie wieder eine ankommen konnte.
 *
 * Warum der Zähler und nicht ein eigenes Feld: Alle drei Wege, auf denen der
 * Faden reißen kann (Schlüssel abgelaufen → 404, Schlüssel passt nicht → 403,
 * Anliegen serverseitig fort), enden in derselben Lage und sind für den Nutzer
 * dasselbe. `misses` zählt genau diese Antworten und wird von jedem geglückten
 * Abruf und von jedem Schreiben wieder auf 0 gesetzt — der Zustand heilt also
 * von selbst, sobald der Faden wieder steht.
 */
export const supportTicketDetached = (ticket: SupportTicket): boolean =>
  (ticket.misses ?? 0) >= SUPPORT_CHECK_MISS_LIMIT;

/**
 * 924 — Wie lange dieses Anliegen nach einem Abruf Ruhe hat.
 *
 * NICHT OFFENSICHTLICH, warum es das gibt: Ein Gerät kann viele Dutzend Anliegen
 * gemerkt haben (jede Support-Meldung ist eins, sie bleiben ewig in der Übersicht).
 * Vor 924 fragte der Hintergrund-Abruf ALLE davon jede Minute gleichzeitig ab —
 * auf einem Testgerät ~90 Anfragen pro Takt, die sich gegenseitig stauten und den
 * Diagnose-Ring (240 Einträge) in drei Minuten vollschrieben, sodass vom
 * eigentlichen Vorfall nichts mehr drin stand.
 *
 * Die Staffel richtet sich danach, wie wahrscheinlich noch etwas kommt: frisch
 * bewegte Anliegen oft, alte selten, abgeschlossene fast nie, verschollene
 * praktisch gar nicht. Zusammen mit dem harten Deckel von einem Abruf pro Takt
 * ({@link dueSupportTickets}) bleibt der Verkehr sparsam, egal wie viele Anliegen
 * ein Gerät kennt.
 */
export const supportCheckIntervalMs = (ticket: SupportTicket, now: number = Date.now()): number => {
  if ((ticket.misses ?? 0) >= SUPPORT_CHECK_MISS_LIMIT) return 24 * HOUR;
  if (ticket.state === "closed") return 12 * HOUR;
  const last = Date.parse(ticket.updatedAt);
  // Unlesbarer Zeitstempel → wie ein sehr altes Anliegen behandeln (nicht wie ein frisches).
  const idle = Number.isFinite(last) ? Math.max(0, now - last) : Number.POSITIVE_INFINITY;
  if (idle < 15 * MINUTE) return MINUTE;
  if (idle < 2 * HOUR) return 5 * MINUTE;
  if (idle < 24 * HOUR) return 30 * MINUTE;
  return 6 * HOUR;
};

/**
 * 924 — Die Anliegen, die JETZT beim Server nachgefragt werden dürfen — höchstens
 * `limit` Stück. Fällig ist, wessen letzter Abruf länger her ist als sein Takt
 * ({@link supportCheckIntervalMs}); noch nie abgerufene sind sofort fällig.
 *
 * Reihenfolge: kurzer Takt zuerst (dort ist am ehesten eine Antwort unterwegs),
 * bei gleichem Takt der am längsten nicht Gefragte. So kommen alle reihum dran,
 * ohne dass ein Stapel alter Anliegen die frischen verdrängt.
 *
 * Ein Vermerk aus der Zukunft (Geräte-Uhr wurde zurückgestellt, Sicherung
 * eingespielt) gilt als fällig — sonst verstummte der Abruf für immer.
 */
export const dueSupportTickets = (now: number = Date.now(), limit = 1): SupportTicket[] => {
  if (limit <= 0) return [];
  return loadSupportTickets()
    .filter((tk) => !!tk.token)
    .map((tk) => ({ tk, iv: supportCheckIntervalMs(tk, now), last: tk.checkedAt ?? 0 }))
    .filter((r) => now < r.last || now - r.last >= r.iv)
    .sort((a, b) => a.iv - b.iv || a.last - b.last)
    .slice(0, limit)
    .map((r) => r.tk);
};

/**
 * 924 — Einen erfolgreichen Abruf vermerken, ohne den Inhalt anzufassen. Für den
 * Support-Chat, der sein offenes Anliegen selbst pollt: ohne diesen Vermerk hielte
 * der Hintergrund-Abruf dasselbe Anliegen für überfällig und fragte gleich noch
 * einmal nach.
 */
export const noteSupportTicketChecked = (issueNumber: number): void => {
  patchSupportTicket(issueNumber, { checkedAt: Date.now(), misses: 0 });
};

/**
 * 2043 — Einen Fehlgriff vermerken: Der Server kennt dieses Anliegen nicht (404)
 * oder der Schlüssel passt nicht mehr (403). Zählt {@link SupportTicket.misses}
 * hoch und vermerkt den Versuch; ab {@link SUPPORT_CHECK_MISS_LIMIT} gilt das
 * Anliegen als verschollen ({@link supportTicketDetached}) und wird nur noch
 * einmal am Tag gefragt.
 *
 * NICHT OFFENSICHTLICH, warum das neben {@link refreshSupportTicket} steht, das
 * dasselbe schon tut: Der Support-Chat pollt sein offenes Anliegen SELBST (er
 * setzt dabei `lastTeamId` hoch — offen = gelesen —, was der geteilte Abruf
 * ausdrücklich nicht darf). Ohne diesen Vermerk zählte der Chat den Fehlgriff
 * nicht mit: er fragte alle 25 s weiter gegen einen 404, der nie ein anderer
 * wird, und der Hinweis „Ruht" erschien im Chat nie aus eigener Kraft.
 *
 * Gibt das geänderte Anliegen zurück, oder null, wenn es inzwischen lokal weg ist.
 */
export const noteSupportTicketMiss = (issueNumber: number): SupportTicket | null => {
  const current = getSupportTicket(issueNumber);
  if (!current) return null;
  return patchSupportTicket(issueNumber, {
    checkedAt: Date.now(),
    misses: (current.misses ?? 0) + 1,
  });
};

/**
 * 625j — Ein Anliegen gegen den schmalen Server-Check `/support/replies` abgleichen
 * und neue Team-Antworten in die gemeinsame Liste übernehmen. `lastTeamId` bleibt
 * UNANGETASTET (kein Gelesen-Setzen — das macht nur der Chat beim Öffnen), damit der
 * ungelesen-Punkt steht. Gibt das aktualisierte Anliegen + die neu hinzugekommenen
 * Team-Nachrichten zurück. Geteilte Mechanik für Anliegen-Übersicht und Hintergrund-
 * Poll (App), die beide nur entdecken, nicht lesen.
 *
 * 924: JEDER Versuch wird vermerkt (`checkedAt`), auch der erfolglose — sonst bliebe
 * ein Anliegen dauerfällig und der Reihum-Abruf käme nie beim nächsten an. 404/403
 * („kennt der Server nicht", z.B. gelöschtes Anliegen) zählt als Fehlgriff und legt
 * das Anliegen nach {@link SUPPORT_CHECK_MISS_LIMIT} Versuchen still; genau so ein
 * Anliegen lief vorher endlos in jedem Takt gegen einen 404.
 */
export const refreshSupportTicket = async (
  ticket: SupportTicket,
): Promise<{ ticket: SupportTicket; newTeam: SupportMsg[] }> => {
  if (!ticket.token) return { ticket, newTeam: [] };
  // Fehlgriff-Zähler nur bei einer echten „kenne ich nicht"-Antwort hochzählen —
  // Netz-Aussetzer, Bremse (429) und Server-Fehler lassen ihn unberührt.
  const noteAttempt = (missed: boolean): SupportTicket => {
    const misses = missed ? (ticket.misses ?? 0) + 1 : 0;
    return (
      patchSupportTicket(ticket.issueNumber, { checkedAt: Date.now(), misses }) ?? {
        ...ticket,
        checkedAt: Date.now(),
        misses,
      }
    );
  };
  try {
    const res = await fetch(
      `/support/replies?issue_number=${ticket.issueNumber}&token=${encodeURIComponent(ticket.token)}`,
    );
    if (!res.ok) return { ticket: noteAttempt(res.status === 404 || res.status === 403), newTeam: [] };
    const data = await res.json();
    if (!data?.ok) return { ticket: noteAttempt(false), newTeam: [] };
    const replies: Array<{ id: number; body: string; created_at: string }> = Array.isArray(data.replies)
      ? data.replies
      : [];
    const nextState: "open" | "closed" = data.state === "closed" ? "closed" : "open";
    // 990: Das Urteil „endgültig zu" fällt allein der Server (er sieht den Abschluss-
    // Kommentar). Fehlt das Feld (alter Server), bleibt das Anliegen beschreibbar.
    const nextFinal = data.final === true;
    const wasFinal = ticket.finalClosed === true;
    const knownTeamIds = new Set(ticket.messages.filter((m) => m.from === "team").map((m) => m.id));
    const newTeam: SupportMsg[] = replies
      .filter((r) => !knownTeamIds.has(String(r.id)))
      .map((r) => ({
        id: String(r.id),
        from: "team" as const,
        text: String(r.body || ""),
        ts: r.created_at || new Date().toISOString(),
      }));
    // 990: `finalClosed` gehört in diesen Vergleich — sonst käme eine reine
    // Sperr-Änderung (Zustand schon `closed`, jetzt zusätzlich verabschiedet) nie
    // im Speicher an und die Sperre bliebe unsichtbar.
    if (newTeam.length === 0 && nextState === ticket.state && nextFinal === wasFinal) {
      return { ticket: noteAttempt(false), newTeam: [] };
    }
    const newestTs = newTeam.reduce((ts, m) => (m.ts > ts ? m.ts : ts), ticket.updatedAt);
    const merged: SupportTicket = {
      ...ticket,
      state: nextState,
      // Immer setzen, nie nur bei true: ein wieder geöffnetes Anliegen muss ein
      // stehengebliebenes `true` auch wieder loswerden (Regel 6).
      finalClosed: nextFinal,
      messages: [...ticket.messages, ...newTeam],
      updatedAt: newTeam.length ? newestTs : ticket.updatedAt,
      checkedAt: Date.now(),
      misses: 0,
    };
    // Inzwischen lokal weggeworfen? Dann nichts wiederbeleben und nichts melden.
    if (!patchSupportTicket(ticket.issueNumber, merged)) return { ticket, newTeam: [] };
    if (newTeam.length) notifySupportUnreadChanged();
    return { ticket: merged, newTeam };
  } catch {
    return { ticket: noteAttempt(false), newTeam: [] };
  }
};

/**
 * 625j — Anliegen als gelesen markieren: `lastTeamId` auf die höchste bekannte
 * Team-Antwort-ID setzen. Räumt den ungelesen-Punkt weg, sobald der Faden im Chat
 * geöffnet wurde. Gibt das aktualisierte Anliegen zurück (oder null, wenn nichts zu
 * tun war / unbekannt) und meldet die Änderung app-weit.
 */
export const markSupportTicketRead = (issueNumber: number): SupportTicket | null => {
  const ticket = getSupportTicket(issueNumber);
  if (!ticket) return null;
  const maxTeamId = ticket.messages
    .filter((m) => m.from === "team")
    .reduce((max, m) => Math.max(max, parseInt(m.id, 10) || 0), 0);
  if (maxTeamId <= ticket.lastTeamId) return null;
  const updated: SupportTicket = { ...ticket, lastTeamId: maxTeamId };
  upsertSupportTicket(updated);
  notifySupportUnreadChanged();
  return updated;
};
