/**
 * Is this page the Apple app (iPhone, iPad, Mac — native/ios)? Its shell serves
 * the bundle under its own scheme `aregoland://app.localhost` (card 0.91 „The
 * origin"), which no other shell and no browser uses — so the origin answers
 * for all three, also on the Mac, whose shell reports no `shell_info`.
 *
 * Used where Apple's rules differ from everyone else's (3375cj): Apple lets an
 * app ask for money for its maker only through in-app purchase (App Review
 * 3.1.1), so the Apple app shows no donation.
 */
export function isAppleApp(): boolean {
  return typeof window !== "undefined" && window.location?.protocol === "aregoland:";
}
