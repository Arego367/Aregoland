/**
 * Cases for `house-delete-stages.spec.ts` (3283, the delete questions of
 * 3276i). The base stock comes from `ui-standard-audit.base.ts` (identity,
 * house „Familie Wilkat" with me as founder, the template „Wochen-Putzplan");
 * here stands only what these cases render.
 */
import React from 'react';

import RoomTaskTemplatesSection from '@/app/components/RoomTaskTemplatesSection';
import SpacesScreen from '@/app/components/SpacesScreen';

import { IDENTITY, makeCaseApi, NAV, NOOP, type AuditCases } from './ui-standard-audit.base';

const CASES: AuditCases = {
  /** The settings page of the house, me as founder — the delete button stands at its foot. */
  'haus-einstellungen': {
    deck: '3283',
    modus: 'ansicht',
    render: () =>
      React.createElement(SpacesScreen, { ...NAV, deepLink: { spaceId: 'space-1', tab: 'settings' }, onShowToast: NOOP } as never),
  },
  /** The template section with one template, may manage. */
  'vorlagen': {
    deck: '3283',
    modus: 'ansicht',
    render: () =>
      React.createElement(RoomTaskTemplatesSection, {
        spaceId: 'space-1',
        myDeviceId: IDENTITY.deviceId,
        members: [{ deviceId: IDENTITY.deviceId, displayName: 'Ich selbst', role: 'founder' }],
        customRoleNames: [],
        canManage: true,
      } as never),
  },
};

export const { mountCase, unmountCase } = makeCaseApi(CASES);
