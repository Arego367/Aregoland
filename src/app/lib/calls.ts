/** Anrufhistorie — lokaler Speicher, kein Server (siehe 33.1) */

const CALL_LOG_KEY = 'aregoland_call_log';

export type CallDirection = 'incoming' | 'outgoing' | 'missed';
export type CallType = 'audio' | 'video';

export interface CallLogEntry {
  id: string;
  contactId: string;
  contactName: string;
  contactAvatar: string;
  callType: CallType;
  direction: CallDirection;
  timestamp: number;
  durationSeconds: number | null;
}

export function loadCallLog(): CallLogEntry[] {
  try {
    return JSON.parse(localStorage.getItem(CALL_LOG_KEY) ?? '[]');
  } catch {
    return [];
  }
}

export function saveCallLogEntry(entry: CallLogEntry): void {
  const log = loadCallLog();
  log.unshift(entry);
  if (log.length > 500) log.splice(500);
  localStorage.setItem(CALL_LOG_KEY, JSON.stringify(log));
}

export function clearCallLog(): void {
  localStorage.removeItem(CALL_LOG_KEY);
}
