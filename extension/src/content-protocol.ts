/**
 * The fill card's channel (597ax): the content script on a page ⇄ the
 * background. Narrow on purpose — the background works out the page's domain
 * from the sender (never from the message), offers only display data of the
 * entries matching it, and hands out a password or code only on `cs-take`,
 * after checking the domain again.
 */
import type { FieldKind } from "./fields";

export type ContentRequest =
  | { kind: "cs-suggest"; field: FieldKind }
  | { kind: "cs-take"; field: FieldKind; id: string }
  | { kind: "cs-open" };

export interface SuggestRow {
  id: string;
  /** „GitHub · aras" for a login, the entry's name for a code. */
  title: string;
  name: string;
  /** Code fields: the code now and its seconds left. */
  code?: string;
  left?: number;
}

export type SuggestAnswer = { state: "none" } | { state: "locked" } | { state: "rows"; rows: SuggestRow[] };

export type TakeAnswer =
  | { ok: false }
  | { ok: true; username?: string; password?: string; code?: string };
