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

export type SupportMsg = { id: string; from: "me" | "team"; text: string; ts: string };

export type SupportTicket = {
  issueNumber: number;
  token: string;
  state: "open" | "closed";
  messages: SupportMsg[];
  lastTeamId: number;
  /** ISO — letzte lokale Aktivität (Eigen-Nachricht oder Team-Antwort). Sortiert die Übersicht. */
  updatedAt: string;
};

export const SUPPORT_TICKETS_KEY = "aregoland_support_tickets";
const LEGACY_TICKET_KEY = "aregoland_support_ticket";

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
    messages,
    lastTeamId: typeof t.lastTeamId === "number" ? t.lastTeamId : 0,
    updatedAt,
  };
};

export const saveSupportTickets = (list: SupportTicket[]): void => {
  try {
    localStorage.setItem(SUPPORT_TICKETS_KEY, JSON.stringify(list));
  } catch {
    /* localStorage nicht verfügbar — Liste bleibt nur im Speicher */
  }
};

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
      localStorage.removeItem(LEGACY_TICKET_KEY);
      saveSupportTickets(list);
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

/** Ein Anliegen lokal vergessen (entfernt nur die Geräte-Referenz, kein Server-Effekt). */
export const removeSupportTicket = (issueNumber: number): SupportTicket[] => {
  const list = loadSupportTickets().filter((x) => x.issueNumber !== issueNumber);
  saveSupportTickets(list);
  return list;
};

export const getSupportTicket = (issueNumber: number): SupportTicket | null =>
  loadSupportTickets().find((x) => x.issueNumber === issueNumber) ?? null;

/** Jüngstes Anliegen — für „Support-Chat" direkt aus dem Menü (Kontinuität). */
export const latestSupportTicket = (): SupportTicket | null => {
  const list = loadSupportTickets();
  if (!list.length) return null;
  return [...list].sort((a, b) => (a.updatedAt < b.updatedAt ? 1 : a.updatedAt > b.updatedAt ? -1 : 0))[0];
};

/** Erste Eigen-Nachricht als Betreff/Vorschau eines Anliegens (für die Übersicht). */
export const supportTicketSubject = (ticket: SupportTicket): string => {
  const firstMine = ticket.messages.find((m) => m.from === "me");
  return (firstMine?.text || "").replace(/\s+/g, " ").trim();
};
