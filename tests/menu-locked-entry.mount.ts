/**
 * Test helper for `menu-locked-entry.spec.ts` (0.1.33, "Und mit der Tastatur
 * ist er erreichbar"). Served by the Vite dev server like
 * `select-menu.mount.ts`, so bare imports resolve as in the app.
 *
 * Mounts the REAL building blocks: two `AppMenu`s carrying locked entries with
 * the two built reasons (`spaces.createRoomNoPermission`,
 * `menschen.addContactDisabled`), and — as the counter-check — a `SelectField`
 * with a locked option, which must keep skipping it (0.1.32).
 *
 * Plus a BARE `MenuSurface` (`RawSurface`): entries built here by hand, whose
 * own `onClick` carries no guard of its own. That is the one rig in which the
 * bolt of the foundation stands alone — everywhere else `AppMenu`'s own
 * `if (disabled) return;` would hold the entry even if the foundation let go.
 */
import React, { useState } from 'react';
import { createRoot } from 'react-dom/client';
import { Pencil, Plus, Search, Trash2, UserPlus, Smartphone } from 'lucide-react';
import AppMenu, { AppMenuDotsButton } from '@/app/components/AppMenu';
import SelectField from '@/app/components/SelectField';
import { MENU_ITEM_BASE, MenuSurface, menuContentClass } from '@/app/components/ui/menu';
import i18n from '@/i18n/i18n';

export const HOST_ID = 'menu-locked-entry-host';

/** What was really triggered — calls, not what is shown. */
const fired: string[] = [];

/**
 * A `MenuSurface` without `AppMenu` around it. The locked entry fires into
 * `fired` unguarded ON PURPOSE: whatever does not happen here is held by the
 * foundation itself, not by the caller.
 */
function RawSurface() {
  const [open, setOpen] = useState(false);
  const [anchor, setAnchor] = useState<HTMLElement | null>(null);

  const item = (id: string, label: string, locked: boolean) =>
    React.createElement(
      'div',
      {
        key: id,
        role: 'menuitem',
        tabIndex: -1,
        'aria-disabled': locked || undefined,
        className: MENU_ITEM_BASE,
        onClick: () => fired.push(`raw:${id}`),
      },
      label,
    );

  return React.createElement(
    React.Fragment,
    null,
    React.createElement(
      'button',
      { key: 'trigger', ref: setAnchor, onClick: () => setOpen((o) => !o) },
      'Rohe Fläche',
    ),
    React.createElement(
      MenuSurface,
      {
        key: 'surface',
        anchor,
        open,
        onClose: () => setOpen(false),
        lockedItems: 'reachable' as const,
        autoFocus: 'first' as const,
        className: menuContentClass(),
      },
      [item('frei', 'Rohe Aktion', false), item('gesperrt', 'Rohe gesperrte Aktion', true)],
    ),
  );
}

function Harness() {
  const [fruit, setFruit] = useState('apfel');
  return React.createElement(
    'div',
    { style: { padding: 40, display: 'flex', flexDirection: 'column', gap: 24, alignItems: 'flex-start' } },
    // The locked entry sits in the middle: arrows have to stop on it.
    React.createElement(AppMenu, {
      key: 'haus',
      trigger: React.createElement(AppMenuDotsButton, { 'aria-label': 'Menü Haus' }),
      align: 'start',
      actions: [
        { id: 'rename', label: 'Umbenennen', icon: Pencil, onClick: () => fired.push('haus:rename') },
        {
          id: 'room',
          label: 'Raum anlegen',
          disabledLabel: i18n.t('spaces.createRoomNoPermission'),
          disabled: true,
          icon: Plus,
          onClick: () => fired.push('haus:room'),
        },
        { id: 'delete', label: 'Löschen', icon: Trash2, danger: true, onClick: () => fired.push('haus:delete') },
      ],
    }),
    // Locked entries at both ends: opened by keyboard, the first one is focused
    // although it is locked; Home/End reach the ends.
    React.createElement(AppMenu, {
      key: 'menschen',
      trigger: React.createElement(AppMenuDotsButton, { 'aria-label': 'Menü Menschen' }),
      align: 'start',
      actions: [
        {
          id: 'add',
          label: 'Kontakt hinzufügen',
          disabledLabel: i18n.t('menschen.addContactDisabled'),
          disabled: true,
          icon: UserPlus,
          onClick: () => fired.push('menschen:add'),
        },
        { id: 'search', label: 'Suchen', icon: Search, onClick: () => fired.push('menschen:search') },
        {
          id: 'device',
          label: 'Gerät verbinden',
          disabled: true,
          icon: Smartphone,
          onClick: () => fired.push('menschen:device'),
        },
      ],
    }),
    React.createElement(RawSurface, { key: 'roh' }),
    React.createElement(
      'div',
      { key: 'obst', style: { width: 260 } },
      React.createElement(SelectField, {
        value: fruit,
        onChange: (v: string) => {
          setFruit(v);
          fired.push(`select:${v}`);
        },
        ariaLabel: 'Obst',
        options: [
          { value: 'apfel', label: 'Apfel' },
          { value: 'kirsche', label: 'Kirsche', disabled: true },
          { value: 'birne', label: 'Birne' },
        ],
      }),
    ),
  );
}

export async function mountMenuLockedEntry(): Promise<void> {
  fired.length = 0;
  await i18n.changeLanguage('de');

  for (const id of ['root', 'boot-splash']) {
    const el = document.getElementById(id);
    if (el) el.style.display = 'none';
  }

  document.getElementById(HOST_ID)?.remove();
  const host = document.createElement('div');
  host.id = HOST_ID;
  document.body.appendChild(host);
  createRoot(host).render(React.createElement(Harness));
  await new Promise((resolve) => setTimeout(resolve, 120));
}

export function readFired(): string[] {
  return [...fired];
}
