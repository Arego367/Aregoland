/**
 * Which field on a page the fill card belongs to (597ax) — the browser half of
 * the Android autofill's field rules (`AutofillFieldRules.kt`, 597j): the page's
 * own hints first (`autocomplete`), then the input type, then id/name/
 * placeholder words.
 *
 * - **password**: `type=password` that is no new-password field (a sign-up or
 *   change-password form gets nothing — we never suggest an old password there).
 * - **user**: `autocomplete=username|email`, or a text/e-mail/tel field that
 *   stands before a password field in the same form (or, with no form, the
 *   page), or one whose words say user/login/e-mail.
 * - **code**: `autocomplete=one-time-code`, or a short text/number field whose
 *   words say code/OTP/2FA/TOTP/token/verification.
 * Anything else — search boxes, comments, addresses — is no field of ours.
 */

export type FieldKind = "user" | "password" | "code";

const CODE_WORDS = /\b(otp|totp|2fa|mfa|one[-_ ]?time|onetime|verification|verify|auth(entication)?[-_ ]?code|security[-_ ]?code|code|token|pin)\b/i;
const USER_WORDS = /\b(user(name)?|login|e-?mail|account|benutzer(name)?|anmelde(name)?)\b/i;
const NOT_OURS = /\b(search|suche|query|q|comment|message|newsletter|coupon|gutschein|promo|zip|plz|captcha)\b/i;

function words(el: HTMLInputElement): string {
  // `verification_code`, `user-name`, `loginEmail` → separate words, so `\b` finds them.
  return [el.id, el.name, el.placeholder, el.getAttribute("aria-label") ?? "", el.getAttribute("autocomplete") ?? ""]
    .join(" ")
    .replace(/([a-z])([A-Z])/g, "$1 $2")
    .replace(/[_.-]+/g, " ");
}

function visible(el: HTMLElement): boolean {
  const r = el.getBoundingClientRect();
  const cs = getComputedStyle(el);
  return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
}

/** The visible inputs that belong together with `el` — its form, else the page. */
function group(el: HTMLInputElement): HTMLInputElement[] {
  const scope: ParentNode = el.form ?? el.ownerDocument;
  return Array.from(scope.querySelectorAll("input")).filter((i) => !i.disabled && visible(i));
}

function isPasswordField(el: HTMLInputElement): boolean {
  return el.type === "password" && !/new-password/i.test(el.autocomplete);
}

export function fieldKind(el: Element | null): FieldKind | null {
  if (!(el instanceof HTMLInputElement) || el.disabled || el.readOnly) return null;
  const ac = (el.getAttribute("autocomplete") ?? "").toLowerCase();
  if (el.type === "password") return isPasswordField(el) ? "password" : null;
  if (!["text", "email", "tel", "number", ""].includes(el.type)) return null;
  if (/\bone-time-code\b/.test(ac)) return "code";
  if (/\b(username|email)\b/.test(ac)) return "user";
  const w = words(el);
  if (NOT_OURS.test(w)) return null;
  const short = el.maxLength > 0 && el.maxLength <= 10;
  if (CODE_WORDS.test(w) && (short || el.inputMode === "numeric" || el.type === "number" || /\b(otp|totp|2fa|mfa|one[-_ ]?time)\b/i.test(w))) return "code";
  if (el.type === "number") return null;
  const inputs = group(el);
  const pwIndex = inputs.findIndex(isPasswordField);
  if (pwIndex > inputs.indexOf(el) && inputs.indexOf(el) >= 0) return "user";
  if (USER_WORDS.test(w) || el.type === "email") return pwIndex >= 0 || USER_WORDS.test(w) ? "user" : null;
  return null;
}

/** For a login: the user and password field that go together with `el`. */
export function loginPair(el: HTMLInputElement): { user: HTMLInputElement | null; password: HTMLInputElement | null } {
  const inputs = group(el);
  const password = isPasswordField(el) ? el : inputs.find(isPasswordField) ?? null;
  let user: HTMLInputElement | null = fieldKind(el) === "user" ? el : null;
  if (!user) {
    user = inputs.find((i) => /\b(username|email)\b/i.test(i.getAttribute("autocomplete") ?? "")) ?? null;
  }
  if (!user && password) {
    const until = inputs.indexOf(password);
    for (let k = until - 1; k >= 0; k--) {
      if (["text", "email", "tel", ""].includes(inputs[k].type)) {
        user = inputs[k];
        break;
      }
    }
  }
  return { user, password };
}

/** Put a value in as typing would: the native setter, then `input` and `change`. */
export function putValue(el: HTMLInputElement, value: string): void {
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  if (setter) setter.call(el, value);
  else el.value = value;
  el.dispatchEvent(new Event("input", { bubbles: true }));
  el.dispatchEvent(new Event("change", { bubbles: true }));
}
