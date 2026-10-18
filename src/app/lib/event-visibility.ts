// 3399: the three answers to „Wer sieht den Termin?" (EventVisibilityChoice)
// and how they map onto the post flags `public` (guests) and `webPublic`.

export type EventVisibility = "members" | "guests" | "web";

export function eventVisibilityOf(p: { public?: boolean; webPublic?: boolean }): EventVisibility {
  if (p.public !== true) return "members";
  return p.webPublic === true ? "web" : "guests";
}

export function eventVisibilityFlags(v: EventVisibility): { public: boolean; webPublic: boolean } {
  return { public: v !== "members", webPublic: v === "web" };
}
