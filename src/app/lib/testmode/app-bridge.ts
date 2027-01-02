/**
 * What the scenarios between devices need from the running app (3461g): the
 * shared P2P line and the own identity. App.tsx hands them over while it runs;
 * a scenario that finds no bridge fails with that as its reason instead of
 * reaching into the app.
 */

import type { P2PManager } from '@/app/lib/p2p-manager';
import type { UserIdentity } from '@/app/auth/identity';
import type { HousePlace } from '@/app/lib/screen-trail';
import { offerTestBridge, offeredTestBridge, type TestHouseCallNow } from '@/app/lib/test-app';

export interface TestCalls {
  /** Opens the chat with a contact and calls it. False when it is no contact. */
  start(peerId: string, type: 'audio' | 'video'): boolean;
  /** The incoming call's banner answer — what the person's tap does. */
  accept(): void;
  reject(): void;
  /** 6751: the room of the call the banner rings for, or null. */
  rings(): string | null;
  /** Hangs up the running call (the chat's own hang-up; 5021: and a group call). */
  hangup(): void;
  /** 3483: does a call run on this device (ringing, being set up or talking)? 5021: a group call counts. */
  inCall(): boolean;
  /** 3489: is that call talking — its line stands, not just ringing or being set up? */
  talking(): boolean;
  /**
   * Leaves the chat again — a call to a peer whose chat is open runs inside the
   * chat screen without the banner, and the partner's half answers the banner.
   */
  leave(): void;
  /** 3489: the peer whose chat is open on this device, or null. */
  openChat(): string | null;
}

/** 3964: the house call of the house screen (SpacesScreen) — the one a person sees and works. */
export interface TestHouseCall {
  /** Opens the house (6765: with this channel open) on the house screen and joins its call (audio), as the call button does. */
  open(spaceId: string, channelId?: string): void;
  /** The house screen's call: its house, state and error line; null when none is there. */
  now(): TestHouseCallNow | null;
  /** Hangs the house screen's call up. */
  leave(): void;
}

/** 5021: what the group call of the App (Kreis card, group chat, group profile) shows. */
export interface TestGroupCallNow {
  /** The call manager's state (`joining`, `active`, …). */
  state: string;
  /** The other devices in the call, as this device sees them. */
  participants: string[];
  /** 7308: who has the moderator's buttons, as the call screen draws them (this device included). */
  moderators?: string[];
  /** 7308: this device's line to our server stands and the call joined on it. */
  lineStands?: boolean;
}

/** 5021: what flows from one participant here — its mesh line, its audio track, the audio bytes received. */
export interface TestGroupCallMedia {
  /** The mesh line to it is connected (`isPeerConnected`). */
  line: boolean;
  /**
   * 5345: that line's connectionState (`peerLineState`), null when no mesh
   * line to it exists at all — a red then says whether the line was never
   * built or dropped, or stands half open.
   */
  lineState?: string | null;
  /** Its stream carries a live audio track. */
  track: boolean;
  /** Audio bytes received from it so far; null without a line or report. */
  bytes: number | null;
  /**
   * 5155: audio bytes this device sent to it so far (outbound-rtp); null
   * without a line or report — a red names which side stays silent.
   */
  sent?: number | null;
  /** 5204: the sending side's state toward it (`peerAudioSendState`) — named when nothing goes out. */
  sendState?: string | null;
  /**
   * 5519: all bytes the line itself received from it (its transports, any
   * packet) and its route („direkt"/„Relay") — beside no audio report it says
   * whether nothing reaches this end at all or only no audio. Unread: absent.
   */
  lineIn?: { bytes: number; route: string } | null;
  /** 6800: the codec of the audio received from it; null while none is named. */
  codec?: string | null;
}

/** 5021: the App's group call — rung, answered and hung up as a person does it. */
export interface TestGroupCall {
  /** Rings these devices into a new group call (`startGroupCall`); null when it runs, else the reason. */
  start(memberDeviceIds: string[], type: 'audio' | 'video'): string | null;
  /** The running group call; null when none runs. */
  now(): TestGroupCallNow | null;
  /** 7308: drops this device's line to our server, the call itself stays; it joins again by itself. */
  cutLine?(): void;
  /** Hangs the group call up (the call screen's „Auflegen"). */
  leave(): void;
  /** What flows from this participant; null when no group call runs. */
  media(deviceId: string): Promise<TestGroupCallMedia | null>;
  /** 7300: the own camera on or off in it (the call screen's camera button); false when it did not happen. */
  camera(on: boolean): Promise<boolean>;
  /** 7300: the pictures decoded from this participant, and how many counted as key pictures (`peerPictureKinds`). */
  pictures(deviceId: string): Promise<{ decoded: number; keys: number | null } | null>;
}

/** 7196: the app's screens as a scenario walks them (house.way-back). */
export interface TestWay {
  /** Puts this screen up, as a tile or the head's menu does. */
  open(screen: 'dashboard' | 'spaces' | 'settings'): void;
  /** Opens a page of a house as a link from outside does. */
  link(spaceId: string, tab: string): void;
  screen(): string;
  /** The open house page as the house screen last noted it; null on the house list. */
  house(): HousePlace | null;
}

export interface TestBridge {
  manager: P2PManager;
  identity: UserIdentity;
  /** 3461bn: the call paths of App.tsx / ChatScreen. */
  calls: TestCalls;
  /** 3964: the house screen's call (house-partner.ts holds it for P152). */
  houseCall?: TestHouseCall;
  /** 5021: the App's group call (calls.group-accept). */
  groupCall?: TestGroupCall;
  /** 7196: the app's screens (house.way-back). */
  way?: TestWay;
}

export { TEST_HANGUP_EVENT, TEST_INCOMING_CALL_EVENT } from '@/app/lib/test-app';

/** 3658: the bridge lives in test-app.ts — App sets it there without loading this piece. */
export function setTestBridge(b: TestBridge | null): void {
  offerTestBridge(b);
}

export function getTestBridge(): TestBridge {
  const bridge = offeredTestBridge() as TestBridge | null;
  if (!bridge) throw new Error('the app is not ready (no P2P line, no identity)');
  return bridge;
}
