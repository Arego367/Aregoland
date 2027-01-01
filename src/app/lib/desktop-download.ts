/**
 * 7208 (card 10.4): the address that hands out the newest PC app. The
 * signaling server answers
 * `/release/desktop-<platform>/latest` with a redirect to the file of the
 * newest released version — the same source the PC app's updater reads. nginx
 * routes it on aregoland.eu and on the app hosts.
 */
export const DESKTOP_PLATFORMS = ['windows'] as const; // 7415: the Linux app is retired
export type DesktopPlatform = (typeof DESKTOP_PLATFORMS)[number];

/** The public site; installed apps carry this address, so it has to stay. */
const DOWNLOAD_SITE = 'https://aregoland.eu';

/** `base`: another server world — the test devices ask their own. */
export function desktopDownloadUrl(platform: DesktopPlatform, base: string = DOWNLOAD_SITE): string {
  return `${base}/release/desktop-${platform}/latest`;
}
