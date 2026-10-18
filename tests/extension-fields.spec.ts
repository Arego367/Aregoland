import { test, expect } from '@playwright/test';

/**
 * The fill card's field rules (597ax, `extension/src/fields.ts`), on real DOM:
 * which inputs get a card at all, and which user/password pair a login fills.
 *
 *   - a login form: the e-mail and the current password are ours;
 *   - a sign-up form (`new-password`) gets nothing — no old password is offered there;
 *   - a search box, a newsletter e-mail, a comment field are not ours;
 *   - a code field by `one-time-code`, or by its words when it is short;
 *   - a login on two steps (only the user field, `autocomplete=username`) is ours;
 *   - the pair: the user field before the password in the same form, not one from another form.
 */

const FORMS = `
<form id="login"><input id="mail" type="email"><input id="pw" type="password" autocomplete="current-password"></form>
<form id="signup"><input id="su-mail" type="email"><input id="su-pw" type="password" autocomplete="new-password"></form>
<input id="search" type="search" placeholder="Suche"><input id="q" type="text" name="q">
<form id="news"><input id="nl" type="email" name="newsletter-email"></form>
<textarea id="comment"></textarea>
<input id="otp1" type="text" autocomplete="one-time-code">
<input id="otp2" type="text" name="verification_code" maxlength="6">
<input id="zip" type="text" name="zip" maxlength="5">
<form id="step1"><input id="who" type="text" autocomplete="username"></form>
`;

test('field rules of the fill card', async ({ page }) => {
  await page.goto('/');
  const result = await page.evaluate(async (html) => {
    document.body.innerHTML = html;
    const { fieldKind, loginPair } = await import('/extension/src/fields.ts');
    const kinds: Record<string, string | null> = {};
    for (const el of Array.from(document.querySelectorAll('input, textarea'))) kinds[el.id] = fieldKind(el);
    const pair = loginPair(document.getElementById('pw') as HTMLInputElement);
    return { kinds, pair: { user: pair.user?.id ?? null, password: pair.password?.id ?? null } };
  }, FORMS);
  expect(result.kinds).toEqual({
    mail: 'user', pw: 'password',
    'su-mail': null, 'su-pw': null,
    search: null, q: null, nl: null, comment: null,
    otp1: 'code', otp2: 'code', zip: null,
    who: 'user',
  });
  expect(result.pair).toEqual({ user: 'mail', password: 'pw' });
});
