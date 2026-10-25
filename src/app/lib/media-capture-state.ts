/**
 * What this device keeps about its own pictures going out by themselves —
 * the photo backup into the cloud (`photo-backup-manager.ts`) and the Nest's
 * auto-capture (`nest/nest-capture-manager.ts`): the photo backup's switch,
 * the „Aufnahmen" folder it remembers, and the two waiting lists (failed or
 * parked photo uploads; Nest captures waiting for Wi-Fi). Per account on the
 * device (`<deviceId>`), never sent.
 *
 * Since 3835c (card 10) the state runs in the core (`core/src/cards/cloud/
 * capture.rs`, cards module): this file is the adapter and keeps the key
 * declarations. The managers call it only once the cards module stands.
 */
import { localKeyFamily } from "@/app/lib/local-store";
import { actCard, queryCard, CoreCard } from "@/app/lib/core/app-core";
import type { PhotoBackupItem } from "@/app/lib/native/photo-backup-bridge";

// Declared here so the core's door knows the families (and their reach).
localKeyFamily("aregoland.photoBackup.enabled.v1.", {
  stays: "device",
  why: "Ob DIESES Gerät seine Galerie automatisch sichert; braucht die Berechtigung dieses Geräts.",
});
localKeyFamily("aregoland.photoBackup.folderId.v1.", {
  stays: "cache",
  why: "Gemerkte Wolke-Ordner-Kennung für die Aufnahmen dieses Geräts.",
});
localKeyFamily("aregoland.photoBackup.retryQueue.v1.", {
  stays: "transport",
  why: "Warteschlange fehlgeschlagener Hochladungen dieses Geräts.",
});
// 939: the Nest captures waiting for Wi-Fi — on disk, so a picture taken on
// mobile data still reaches the Nest after a restart; the gallery item
// (address + name), never the bytes.
localKeyFamily("aregoland.nestCapture.waitingQueue.v1.", {
  stays: "transport",
  why: "Aufnahmen dieses Geräts, die aufs WLAN warten.",
});

/** `backup` = the photo backup's waiting uploads, `nest` = Nest captures waiting for Wi-Fi. */
export type WaitingList = "backup" | "nest";

function act<T = null>(op: Record<string, unknown>): T {
  return actCard<T>(CoreCard.Cloud, { capture: op });
}

function ask<T>(q: Record<string, unknown>): T {
  return queryCard<T>(CoreCard.Cloud, { capture: q });
}

/** Sichert DIESES Gerät seine Galerie automatisch? */
export function isPhotoBackupEnabledPref(deviceId: string): boolean {
  return ask<boolean>({ q: "backup", deviceId });
}

export function setPhotoBackupEnabledPref(deviceId: string, enabled: boolean): void {
  act({ op: "backup", deviceId, on: enabled });
}

/** Die gemerkte Kennung des „Aufnahmen"-Ordners. */
export function getCachedFolderId(deviceId: string): string | null {
  return ask<string | null>({ q: "folder", deviceId });
}

export function setCachedFolderId(deviceId: string, id: string): void {
  act({ op: "folder", deviceId, id });
}

/** Diese Aufnahmen warten hinter den schon wartenden (die neuesten 500 bleiben). */
export function parkWaiting(list: WaitingList, deviceId: string, items: readonly PhotoBackupItem[]): void {
  act({ op: "park", list, deviceId, items: JSON.stringify(items) });
}

/** Ein fehlgeschlagener Foto-Upload wird vorgemerkt — nur solange das Foto-Backup an ist. */
export function noteFailedBackup(deviceId: string, item: PhotoBackupItem): boolean {
  return act<boolean>({ op: "noteFailed", deviceId, item: JSON.stringify(item) });
}

export function clearWaiting(list: WaitingList, deviceId: string): void {
  act({ op: "clear", list, deviceId });
}

/**
 * Was zurück in die Arbeits-Schlange geht; die Liste ist danach leer. Ist das
 * Foto-Backup aus, fällt seine Liste weg (`off` — der Aufrufer leert auch seine
 * Arbeits-Schlange, 2949 J F4).
 */
export function takeWaiting(list: WaitingList, deviceId: string): { items: PhotoBackupItem[]; off: boolean } {
  const done = act<{ items: string; off: boolean }>({ op: "take", list, deviceId });
  return { items: JSON.parse(done.items) as PhotoBackupItem[], off: done.off };
}
