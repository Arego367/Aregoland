/**
 * Member Absence Status — localStorage-based storage for the absence/status system.
 * Purely local: data never leaves the reporting device (no network sync).
 */

import type { MemberAbsenceStatus } from "@/app/types";

const STATUS_KEY = "aregoland_absence_statuses";

// ── CRUD ──

export function loadAbsenceStatuses(): MemberAbsenceStatus[] {
  try {
    return JSON.parse(localStorage.getItem(STATUS_KEY) ?? "[]");
  } catch { return []; }
}

export function saveAbsenceStatuses(statuses: MemberAbsenceStatus[]): void {
  localStorage.setItem(STATUS_KEY, JSON.stringify(statuses));
}

export function addAbsenceStatus(
  status: Omit<MemberAbsenceStatus, "id" | "reportedAt">,
): MemberAbsenceStatus {
  const all = loadAbsenceStatuses();
  const record: MemberAbsenceStatus = {
    ...status,
    id: crypto.randomUUID(),
    reportedAt: new Date().toISOString(),
  };
  all.push(record);
  saveAbsenceStatuses(all);
  return record;
}

export function removeAbsenceStatus(id: string): void {
  const all = loadAbsenceStatuses().filter((s) => s.id !== id);
  saveAbsenceStatuses(all);
}

export function deleteAllAbsenceStatuses(): void {
  localStorage.removeItem(STATUS_KEY);
}

// ── Queries ──

export function getAbsencesBySpace(spaceId: string): MemberAbsenceStatus[] {
  return loadAbsenceStatuses().filter((s) => s.spaceId === spaceId);
}

export function getActiveAbsences(spaceId: string, date: string): MemberAbsenceStatus[] {
  return getAbsencesBySpace(spaceId).filter((s) => {
    if (s.startDate > date) return false;
    if (s.endDate && s.endDate < date) return false;
    return true;
  });
}
