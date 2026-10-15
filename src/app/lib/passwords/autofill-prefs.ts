/**
 * The two small markers of the autofill card (597j). Both stay on THIS phone:
 * Chrome's setting and the dismissed hint are facts about this device.
 */

import { readLocal, writeLocal, localKey } from "@/app/lib/local-store";

const CHROME_KEY = localKey("aregoland_autofill_chrome_ticked", {
  stays: "device",
  why: "Ob Chrome auf DIESEM Handy einen anderen Ausfüll-Dienst nutzt, gilt nur hier — die App kann es nicht einmal sehen.",
});

const HINT_KEY = localKey("aregoland_autofill_hint_dismissed", {
  stays: "marker",
  why: "Der Hinweis „Direkt in anderen Apps ausfüllen“ ist auf diesem Gerät weggetippt oder erledigt.",
});

export function isChromeAutofillTicked(): boolean {
  return readLocal(CHROME_KEY) === "1";
}

export function setChromeAutofillTicked(on: boolean): void {
  writeLocal(CHROME_KEY, on ? "1" : "0");
}

export function isAutofillHintDismissed(): boolean {
  return readLocal(HINT_KEY) === "1";
}

export function dismissAutofillHint(): void {
  writeLocal(HINT_KEY, "1");
}
