/**
 * Is this the playground? dev.aregoland.eu/.de/.com serve the dev bundle
 * (deploy/nginx/aregoland.conf). The bundle is the same code on dev and live,
 * so the bundle itself cannot know; the host can, and synchronously — the
 * notice stands from the first paint instead of jumping in while someone reads
 * (0.1.79). `/version` says the same (`channel: "test"`) but only after a
 * network round trip.
 *
 * Its own file since 2736an: the playground notice asks it, and so does the
 * demo's dev-only crowd (`src/demo/demo-stadt.ts`) — which must not pull a
 * React component in to get one line.
 */
export function isPlaygroundHost(host: string = typeof location !== "undefined" ? location.hostname : ""): boolean {
  return /^dev\.aregoland\.(eu|de|com)$/.test(host);
}
