import type { KeyboardEvent } from 'react';

/**
 * 7204: a key pressed on the element itself, not on a control inside it. Keys
 * bubble, and React carries them even out of a menu or dialog drawn elsewhere:
 * without this, Enter on a row's menu button also opened the row.
 */
export function isOwnKey(event: KeyboardEvent): boolean {
  return event.target === event.currentTarget;
}

/** `onKeyDown` for an element with `role="button"`: Enter and Space press it, a control inside keeps its own keys. */
export function pressKeys(press: () => void) {
  return (event: KeyboardEvent): void => {
    if (!isOwnKey(event) || (event.key !== 'Enter' && event.key !== ' ')) return;
    event.preventDefault();
    press();
  };
}
