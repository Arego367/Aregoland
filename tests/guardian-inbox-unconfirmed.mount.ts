/**
 * Test helper for `guardian-inbox-unconfirmed.spec.ts` (2822y; 3385d test gap).
 * The guardian inbox of `verwalter-inbox-name.mount.ts` (a stranger asks to
 * connect with Mia, 6) on a device that is confirmed or not.
 */
import { setDeviceTrust } from '@/app/auth/device-trust';
import { mountInbox } from './verwalter-inbox-name.mount';

export async function mountInboxTrust(trusted: boolean): Promise<void> {
  setDeviceTrust(trusted);
  await mountInbox('kontakt');
}
