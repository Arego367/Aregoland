import type { BrowserContext, Page } from '@playwright/test';

/**
 * Seed `localStorage` the way a real device gets its data: once, before the
 * app has ever started on it (1841a, `0 App Module.md` 0.88).
 *
 * The device vault seals the key store at boot and, after it has brought an
 * existing plaintext store over, no longer believes plaintext: whoever can
 * write the browser's store must not be able to plant values the app trusts
 * (S12). A spec that seeds with `addInitScript` on EVERY navigation was doing
 * exactly that from the second navigation on — the seed silently stopped
 * arriving, and the spec failed somewhere far away (no identity, onboarding
 * instead of a chat list).
 *
 * This helper runs the seed once per browser context:
 *   * the first navigation of the context clears the raw store (a device that
 *     already booted the app in this test — e.g. a `goto('/')` to import
 *     modules — becomes a fresh device again) and writes the seed; the vault
 *     then brings it over at boot like any existing data;
 *   * later navigations and further pages of the same context leave the store
 *     alone — the data is there, sealed, including what the app wrote since.
 *
 * The once-mark is a cookie, because it has to be context-wide and survive
 * reloads, and the vault would remove a plaintext `localStorage` mark.
 */
export async function seedFreshDevice<A>(
  target: Page | BrowserContext,
  seed: (arg: A) => void,
  arg: A,
  id = 'default',
): Promise<void> {
  await target.addInitScript(
    ({ source, value, mark }) => {
      if (location.protocol !== 'http:' && location.protocol !== 'https:') return;
      const cookie = `aregoland_test_seeded_${mark}`;
      if (document.cookie.split('; ').some((c) => c === `${cookie}=1`)) return;
      // Before any page script runs, Storage.prototype still has the browser's
      // own methods: this clears and writes the raw store.
      Storage.prototype.clear.call(localStorage);
      // The language choice every spec starts with (playwright.config.ts,
      // storageState) went with the clear; the seed may still overwrite it.
      Storage.prototype.setItem.call(localStorage, 'aregoland_language', 'de');
      // eslint-disable-next-line no-new-func
      new Function('arg', `(${source})(arg);`)(value);
      document.cookie = `${cookie}=1; path=/`;
    },
    { source: seed.toString(), value: arg, mark: id },
  );
}
