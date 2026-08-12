/**
 * Test-Helfer zu `emoji-picker-offline.spec.ts`. Liegt wie `app-toast.mount.ts`
 * unter tests/, wird vom Vite-Dev-Server ausgeliefert und transformiert — so
 * loesen sich die nackten Import-Namen (react, @/…) wie im echten App-Code auf.
 *
 * Gemountet wird der ECHTE Emoji-Waehler (`src/app/components/EmojiPicker.tsx`),
 * und zwar genau so, wie ChatScreen ihn benutzt: nur `onEmojiSelect`, sonst
 * nichts. Alles, was ueber Sprache und Beschriftungen entscheidet, steckt in der
 * Komponente selbst — der Aufrufer reicht nichts durch. Wuerde hier ein
 * zusaetzliches Prop gesetzt, pruefte der Test einen Zustand, den es in der App
 * nicht gibt.
 */
import React from 'react';
import { createRoot } from 'react-dom/client';
import EmojiPicker from '@/app/components/EmojiPicker';

export const HOST_ID = 'emoji-picker-test-host';

/** Welche Emojis der Nutzer wirklich ausgewaehlt hat. */
const picked: string[] = [];

export async function mountEmojiPicker(): Promise<void> {
  picked.length = 0;

  // Die echte App aus dem Weg raeumen — sonst liegt sie unter dem Waehler und
  // faengt Klicks ab. Ausblenden statt entfernen, damit sie nichts merkt.
  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(
    React.createElement(EmojiPicker, {
      onEmojiSelect: (emoji: { native: string }) => picked.push(emoji.native),
    }),
  );
}

export function readPicked(): string[] {
  return [...picked];
}
