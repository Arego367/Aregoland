/**
 * 6884: a changed system text size counts as a resize.
 *
 * Android sets a new text size on the open page (`SystemTextSize.kt`). The text
 * grows or shrinks, the window does not, so the browser sends no `resize` and
 * whatever measured its text once kept the old height (the chat's input stayed
 * two lines high). One hidden letter is watched; when its size changes, the
 * window gets the `resize` those places already listen to.
 */
export function watchTextSize(): void {
  if (typeof ResizeObserver === "undefined") return;
  const letter = document.createElement("span");
  letter.textContent = "M";
  letter.setAttribute("aria-hidden", "true");
  letter.style.cssText =
    "position:fixed;top:0;left:0;visibility:hidden;pointer-events:none;font:16px/normal sans-serif";
  document.body.appendChild(letter);
  let known = 0;
  new ResizeObserver(() => {
    const height = letter.getBoundingClientRect().height;
    if (known && height !== known) window.dispatchEvent(new Event("resize"));
    known = height;
  }).observe(letter);
}
