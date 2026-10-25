/**
 * Cases for `list-page.spec.ts` — the REAL list page (3695, card 5 5.39).
 *
 * The base comes from `ui-standard-audit.base.ts`; here stands only what makes
 * the case: a new list with two contacts, and whether the shopping list exists.
 */
import React from 'react';

import TaskListEditorModal from '@/app/components/TaskListEditorModal';

import { makeCaseApi, IDENTITY, NOOP, type AuditCase, type AuditCases } from './ui-standard-audit.base';

const CONTACTS = [
  { deviceId: 'dev-karin', displayName: 'Karin Wilkat' },
  { deviceId: 'dev-emma', displayName: 'Emma Wilkat' },
];

function page(shoppingListExists: boolean): AuditCase {
  return {
    deck: '3695',
    render: () =>
      React.createElement(TaskListEditorModal, {
        initial: null,
        myDeviceId: IDENTITY.deviceId,
        contacts: CONTACTS,
        samePerson: (a: string, b: string) => a === b,
        onSave: NOOP,
        onClose: NOOP,
        onOpenHelp: NOOP,
        onCreateShoppingList: NOOP,
        shoppingListExists,
      } as never),
  };
}

const CASES: AuditCases = {
  /** Neue Liste — no shopping list yet. */
  neu: page(false),
  /** Neue Liste — the shopping list already stands under „Listen". */
  einkaufDa: page(true),
};

export const { mountCase, caseTrigger, caseIds, unmountCase } = makeCaseApi(CASES);
