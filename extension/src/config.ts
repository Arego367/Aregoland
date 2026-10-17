/**
 * Which Aregoland server the extension talks to (597av) — fixed at build time
 * (`scripts/build-extension.ts --server=dev|live`), never chosen by a page.
 * The end-to-end test builds against a local server (`__AREGOLAND_ORIGIN__`).
 */
declare const __AREGOLAND_ORIGIN__: string;

export const SERVER_HTTP: string = typeof __AREGOLAND_ORIGIN__ === "string" ? __AREGOLAND_ORIGIN__ : "https://app.aregoland.eu";
export const SERVER_WS = `${SERVER_HTTP.replace(/^http/, "ws")}/ws-signal`;
