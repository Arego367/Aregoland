/**
 * One manifest for every store (597au): Chrome, Edge and Brave read the same
 * Manifest V3; Firefox wants a background page instead of a service worker and
 * an add-on id. Each part of 597r adds only what it uses (part b: the
 * offscreen document; c/d: content script) — nothing is asked for before.
 */

import { readFileSync } from "node:fs";

export type Browser = "chromium" | "firefox";

/** The store entry (media's texts) — the one source of name and short description. */
const listing = JSON.parse(readFileSync(new URL("./store/listing.json", import.meta.url), "utf8")) as {
  name: string;
  listing: Record<string, { shortDescription: string }>;
};

/**
 * 5494: the package's languages. Edge offers a store listing only in the
 * languages the package carries (3517m), so name and description stand in
 * `_locales/<lang>/messages.json` and the manifest names them by `__MSG_…__`;
 * English is the default, German the second. Chrome and Firefox read the same.
 */
export function buildLocales(): Record<string, Record<string, { message: string; description: string }>> {
  return Object.fromEntries(
    Object.entries(listing.listing).map(([lang, l]) => [
      lang,
      {
        extName: { message: listing.name, description: "Name of the extension." },
        extDescription: { message: l.shortDescription, description: "Short description: store summary and browser extension list (≤ 132 characters)." },
      },
    ]),
  );
}

export function buildManifest(browser: Browser, version: string): Record<string, unknown> {
  const common = {
    manifest_version: 3,
    name: "__MSG_extName__",
    short_name: "Aregoland",
    // 597dl: the store's short description (media's text) — Chrome shows the
    // manifest's description as the summary, so both are one text; per
    // language from listing.json (5494, buildLocales).
    description: "__MSG_extDescription__",
    version,
    default_locale: "en",
    // 597av: `offscreen` hosts the engine in Chrome (WebRTC needs a page).
    // 597aw: `activeTab` + `scripting` — the window's „Ausfüllen" writes into the
    // page that is open when the person clicks the extension, and only there.
    permissions: browser === "chromium" ? ["storage", "alarms", "offscreen", "activeTab", "scripting"] : ["storage", "alarms", "activeTab", "scripting"],
    action: { default_popup: "popup.html", default_title: "Aregoland" },
    // 597ax: the fill card — in the top frame of every web page, so a login field
    // can get its card on focus. It holds no vault; it asks the background,
    // which answers from the page's domain only.
    // 597cv: `webauthn-page.js` in the page's own world (MAIN), before the page's
    // scripts, wraps navigator.credentials for passkeys; both at document_start so
    // the relay stands before a page asks.
    content_scripts: [
      { matches: ["http://*/*", "https://*/*"], js: ["content.js"], run_at: "document_start", all_frames: false },
      { matches: ["https://*/*"], js: ["webauthn-page.js"], run_at: "document_start", all_frames: false, world: "MAIN" },
    ],
    icons: { "16": "icon-16.png", "32": "icon-32.png", "48": "icon-48.png", "128": "icon-128.png" },
    minimum_chrome_version: browser === "chromium" ? "116" : undefined,
  };
  const background =
    browser === "firefox"
      ? { scripts: ["background.js"], type: "module" }
      : { service_worker: "background.js", type: "module" };
  const extra =
    browser === "firefox"
      ? {
          browser_specific_settings: {
            gecko: {
              id: "tresor@aregoland.eu",
              strict_min_version: "128.0",
              // 597dv/3474a: AMO wants every new add-on to declare what is handled
              // outside it. The vault comes end-to-end encrypted from the person's
              // own devices, also through our server, and the extension signs its
              // pairing there — authentication information, as the Chrome/Edge
              // entry says too. The page's data stays on the page.
              data_collection_permissions: { required: ["authenticationInfo"] },
            },
          },
        }
      : {};
  // Tests only (`AREGOLAND_EXTENSION_TEST_HOSTS=1`): a browser driven by a test
  // cannot click the toolbar button that grants `activeTab`, so the test build
  // may write into any page. A store build never carries this.
  const testHosts = typeof process !== "undefined" && process.env.AREGOLAND_EXTENSION_TEST_HOSTS === "1" ? { host_permissions: ["http://*/*", "https://*/*"] } : {};
  return JSON.parse(JSON.stringify({ ...common, background, ...extra, ...testHosts }));
}
