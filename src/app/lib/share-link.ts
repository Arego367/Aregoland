/**
 * Where every share link the app hands out points (3337).
 *
 * Contact card (`?qr=`), house invitation (`?invite=`) and theme (`?theme=`)
 * all open in the app, and the app reads the parameter wherever it is loaded
 * (App.tsx). Until 3337 the links named `https://aregoland.de/?…` — but since
 * 27.08. that root shows the Aregoland house (card 6.106) and the query fell
 * away: the link did nothing. New links therefore name the app host directly.
 * Links already sent on the old address are caught by nginx (`location = /` of
 * the root domains in deploy/nginx/aregoland.conf: 302 here, query kept).
 *
 * A fixed address, not `window.location`: a link shared from the desktop shell
 * or the dev playground still has to open the real app for the receiver.
 */
export const SHARE_LINK_BASE = "https://app.aregoland.eu/";

/** `https://app.aregoland.eu/?<param>=<value>`, the value URL-encoded. */
export function shareLinkUrl(param: "qr" | "invite" | "theme", value: string): string {
  return `${SHARE_LINK_BASE}?${param}=${encodeURIComponent(value)}`;
}
