/**
 * One manifest for every store (597au): Chrome, Edge and Brave read the same
 * Manifest V3; Firefox wants a background page instead of a service worker and
 * an add-on id. Each part of 597r adds only what it uses (part b: the
 * offscreen document; c/d: content script) — nothing is asked for before.
 */

export type Browser = "chromium" | "firefox";

export function buildManifest(browser: Browser, version: string): Record<string, unknown> {
  const common = {
    manifest_version: 3,
    name: "Aregoland Tresor",
    short_name: "Aregoland",
    description: "Deine Passwörter und 2FA-Codes aus Aregoland — nur lesen, Ausfüllen nur auf der passenden Seite.",
    version,
    default_locale: undefined,
    // 597av: `offscreen` hosts the engine in Chrome (WebRTC needs a page).
    permissions: browser === "chromium" ? ["storage", "alarms", "offscreen"] : ["storage", "alarms"],
    action: { default_popup: "popup.html", default_title: "Aregoland" },
    icons: { "16": "icon-16.png", "32": "icon-32.png", "48": "icon-48.png", "128": "icon-128.png" },
    minimum_chrome_version: browser === "chromium" ? "116" : undefined,
  };
  const background =
    browser === "firefox"
      ? { scripts: ["background.js"], type: "module" }
      : { service_worker: "background.js", type: "module" };
  const extra =
    browser === "firefox"
      ? { browser_specific_settings: { gecko: { id: "tresor@aregoland.eu", strict_min_version: "128.0" } } }
      : {};
  return JSON.parse(JSON.stringify({ ...common, background, ...extra }));
}
