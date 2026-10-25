/**
 * The two small markers of the autofill card (597j). Both stay on THIS phone:
 * Chrome's setting and the dismissed hint are facts about this device.
 *
 * Since 3828d they are read and written by the core's cards module
 * (`core/src/cards/passwords/autofill.rs`, card 0.134.5); the keys are
 * declared here, where the store door learns their reach.
 */

import { localKey } from "@/app/lib/local-store";
import { actCard, CoreCard, queryCard } from "@/app/lib/core/app-core";

export const CHROME_KEY = localKey("aregoland_autofill_chrome_ticked", {
  stays: "device",
  why: "Ob Chrome auf DIESEM Handy einen anderen Ausfüll-Dienst nutzt, gilt nur hier — die App kann es nicht einmal sehen.",
});

export const HINT_KEY = localKey("aregoland_autofill_hint_dismissed", {
  stays: "marker",
  why: "Der Hinweis „Direkt in anderen Apps ausfüllen“ ist auf diesem Gerät weggetippt oder erledigt.",
});

export function isChromeAutofillTicked(): boolean {
  return queryCard<boolean>(CoreCard.Passwords, { autofill: { q: "chrome" } });
}

export function setChromeAutofillTicked(on: boolean): void {
  actCard(CoreCard.Passwords, { autofill: { op: "setChrome", on } });
}

export function isAutofillHintDismissed(): boolean {
  return queryCard<boolean>(CoreCard.Passwords, { autofill: { q: "hint" } });
}

export function dismissAutofillHint(): void {
  actCard(CoreCard.Passwords, { autofill: { op: "dismissHint" } });
}
