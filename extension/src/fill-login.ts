/**
 * The window's „Ausfüllen" (597aw): runs INSIDE the open page through
 * `chrome.scripting.executeScript`, so it is serialized and must not use
 * anything from outside its own body.
 *
 * Fields, as the Android autofill finds them (597j) in its plain form: the
 * password field is the first visible `type=password` that is not a
 * new-password field; the user field is one marked `autocomplete=username` or
 * `email`, else the last visible text/e-mail/tel field before the password.
 * Values are set through the native setter and announced with `input` and
 * `change`, so the page's own scripts (React and the like) see them. Only the
 * top frame; nothing is submitted.
 */
export function fillLogin(username: string, password: string): "filled" | "no_field" {
  const visible = (el: HTMLElement): boolean => {
    const r = el.getBoundingClientRect();
    const cs = getComputedStyle(el);
    return r.width > 0 && r.height > 0 && cs.visibility !== "hidden" && cs.display !== "none";
  };
  const inputs = Array.from(document.querySelectorAll("input")).filter((i) => !i.disabled && !i.readOnly && visible(i));
  const pw = inputs.find((i) => i.type === "password" && !/new-password/i.test(i.autocomplete));
  let user = inputs.find((i) => /\b(username|email)\b/i.test(i.autocomplete) && i.type !== "password");
  if (!user) {
    const until = pw ? inputs.indexOf(pw) : inputs.length;
    for (let k = until - 1; k >= 0; k--) {
      if (["text", "email", "tel", ""].includes(inputs[k].type)) {
        user = inputs[k];
        break;
      }
    }
  }
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
  const put = (el: HTMLInputElement, value: string) => {
    if (setter) setter.call(el, value);
    else el.value = value;
    el.dispatchEvent(new Event("input", { bubbles: true }));
    el.dispatchEvent(new Event("change", { bubbles: true }));
  };
  let done = false;
  if (user && username) {
    put(user, username);
    done = true;
  }
  if (pw && password) {
    put(pw, password);
    done = true;
  }
  if (!done) return "no_field";
  (pw ?? user)?.focus();
  return "filled";
}
