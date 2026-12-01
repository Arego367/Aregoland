/*
 * Boot watchdog of the test world (task 5681, card 0.130).
 *
 * THE CASE (5678, firefox-laptop 1.12): after a build reload the test page
 * stood on the boot splash with its spinner for 80 min — without the 15 s
 * „Der Start ist nicht fertig geworden.“ notice, so the start hung before
 * main.tsx had armed any deadline (the main module never ran, or the instance
 * lock never answered). Same picture as 4989, 5090, 5374. And where a deadline
 * does fire, its notice waits for a tap that never comes on a test device.
 *
 * SO THIS SCRIPT brings a test page back by itself. It does not depend on the
 * main module: a classic same-origin script in <head> (the CSP forbids inline
 * scripts, like boot-theme.js). It runs only in the test world (dev's host —
 * the same rule as isPlaygroundHost in src/app/lib/playground-host.ts; who
 * changes one changes both). A person's app never carries it out.
 *
 * WHAT IT DOES. After WATCH_MS it looks at the boot splash: is it still
 * standing (the spinner, or the stuck notice nobody taps), the app has not
 * rendered, and the page reloads. Not while another window holds the app
 * (`data-boot-stand-back`, app-instance.ts) — that is a wait for a person,
 * not a hang. THE BRAKE: at most one reload per GAP_MS in this tab
 * (sessionStorage stamp); no session storage or offline = no reload, rather
 * than a reload without a brake. The reload leaves a mark the started app
 * writes into its speed probe (main-app.tsx).
 */
(function () {
  var WATCH_MS = 3 * 60 * 1000;
  var GAP_MS = 10 * 60 * 1000;
  var STAMP = 'aregoland_boot_watchdog';
  try {
    if (!/^dev\.aregoland\.(eu|de|com)$/.test(location.hostname)) return;
  } catch (e) { return; }
  setTimeout(function () {
    try {
      var splash = document.getElementById('boot-splash');
      if (!splash || splash.classList.contains('boot-hide')) return;
      if (document.documentElement.hasAttribute('data-boot-stand-back')) return;
      if (navigator.onLine === false) return;
      var now = Date.now();
      var last = Number((sessionStorage.getItem(STAMP) || '').split(' ')[0] || '0');
      if (isFinite(last) && now - last < GAP_MS) return;
      sessionStorage.setItem(STAMP, now + ' fired');
      location.reload();
    } catch (e) { /* no session storage: no reload without a brake */ }
  }, WATCH_MS);
})();
