// Weather through our own server (3025n) — signaling-server/weather-proxy.js.
//
// The device asks /weather/<endpoint>, this server asks Open-Meteo. What must
// hold, each checked against a fake Open-Meteo (no network):
//   1. The place reaches Open-Meteo only on the model grid (rounded here even
//      when a client sends it exact), and no header of the device travels on.
//   2. Only the parameters the app sends pass; anything else is 400 and
//      Open-Meteo is never asked.
//   3. One cell, one call: the same request in another order or from another
//      point of the same cell comes from the cache; two at once share a call.
//   4. Open-Meteo's 400/429 reach the app as they are; anything else is 502.
//   5. The brake is ours, not per caller: above the minute budget the app gets
//      429 and Open-Meteo is not asked.
//   6. App and server round alike (COORD_STEP in weather.ts = step here), no
//      Open-Meteo API host is left in the app's code, the route stands before
//      the bundle check (which logs the query), and nginx passes no client
//      address to /weather/.
//
// Run: node signaling-server/weather-proxy.smoke.mjs

import { readFileSync, readdirSync, statSync } from 'fs';
import { dirname, join, resolve } from 'path';
import { fileURLToPath } from 'url';
import { createWeatherProxy, roundCoord, WEATHER_ENDPOINTS } from './weather-proxy.js';

const here = dirname(fileURLToPath(import.meta.url));
const root = resolve(here, '..');
let failed = 0;
function expect(what, actual, wanted) {
  const ok = JSON.stringify(actual) === JSON.stringify(wanted);
  if (!ok) failed++;
  console.log(`${ok ? 'OK  ' : 'FAIL'} ${what}${ok ? '' : ` — got ${JSON.stringify(actual)}, wanted ${JSON.stringify(wanted)}`}`);
}

function fakeOpenMeteo(answer = () => ({ status: 200, body: '{"current":{}}' })) {
  const calls = [];
  const fetchImpl = async (url, init) => {
    calls.push({ url, headers: init?.headers });
    const a = await answer(url);
    if (a.throws) throw new Error('down');
    return { status: a.status, arrayBuffer: async () => new TextEncoder().encode(a.body).buffer };
  };
  return { calls, fetchImpl };
}

async function call(proxy, path, method = 'GET') {
  const req = { method, url: path, headers: { 'x-real-ip': '203.0.113.9', 'x-session-token': 'secret', cookie: 'a=b' } };
  const out = { status: null, headers: null, body: null };
  const res = {
    writeHead: (s, h) => { out.status = s; out.headers = h; },
    end: (b) => { out.body = b === undefined ? '' : String(b); },
  };
  const handled = await proxy.handle(req, res, new URL(path, 'http://localhost'));
  return { handled, ...out };
}

// ── 1. Rounding and headers ──────────────────────────────────────────────────
{
  const om = fakeOpenMeteo();
  const p = createWeatherProxy({ fetchImpl: om.fetchImpl });
  const r = await call(p, '/weather/forecast?latitude=52.524370&longitude=13.410530&current=temperature_2m&timezone=auto');
  expect('forecast answers 200', r.status, 200);
  const up = new URL(om.calls[0].url);
  expect('forecast goes to Open-Meteo forecast', up.origin + up.pathname, 'https://api.open-meteo.com/v1/forecast');
  expect('latitude on the 0.02° grid', up.searchParams.get('latitude'), '52.52');
  expect('longitude on the 0.02° grid', up.searchParams.get('longitude'), '13.42');
  expect('only Accept and User-Agent travel on', Object.keys(om.calls[0].headers).sort(), ['Accept', 'User-Agent']);
  expect('the answer is not cached by the browser', r.headers['Cache-Control'], 'no-store');

  await call(p, '/weather/climate?latitude=48.137&longitude=11.575&start_date=1950-01-01&end_date=2050-12-31&models=EC_Earth3P_HR&daily=temperature_2m_mean');
  const c = new URL(om.calls[1].url);
  expect('climate on the 0.1° grid', [c.searchParams.get('latitude'), c.searchParams.get('longitude')], ['48.1', '11.6']);
  expect('roundCoord prints no float noise', [roundCoord(0.3, 0.1), roundCoord(-0.001, 0.02), roundCoord(-33.87, 0.05), roundCoord(10, 0.1)], ['0.3', '0', '-33.85', '10']);
}

// ── 2. Only the app's parameters ─────────────────────────────────────────────
{
  const om = fakeOpenMeteo();
  const p = createWeatherProxy({ fetchImpl: om.fetchImpl });
  expect('unknown parameter → 400', (await call(p, '/weather/forecast?latitude=1&longitude=2&apikey=x')).status, 400);
  expect('field list with a quote → 400', (await call(p, '/weather/forecast?latitude=1&longitude=2&current=a%22b')).status, 400);
  expect('parameter twice → 400', (await call(p, '/weather/forecast?latitude=1&latitude=2&longitude=2')).status, 400);
  expect('no place → 400', (await call(p, '/weather/forecast?current=temperature_2m')).status, 400);
  expect('latitude 91 → 400', (await call(p, '/weather/forecast?latitude=91&longitude=2')).status, 400);
  expect('a place on the place search → 400', (await call(p, '/weather/geocoding?name=Berlin&latitude=1')).status, 400);
  expect('place search without name → 400', (await call(p, '/weather/geocoding?count=10')).status, 400);
  expect('unknown endpoint → 404', (await call(p, '/weather/history?latitude=1&longitude=2')).status, 404);
  expect('POST → 405', (await call(p, '/weather/forecast', 'POST')).status, 405);
  expect('Open-Meteo never asked for any of them', om.calls.length, 0);
  expect('another path is not ours', (await call(p, '/spaces')).handled, false);
  const g = await call(p, '/weather/geocoding?name=M%C3%BCnchen&count=10&language=de&format=json');
  expect('place search passes', [g.status, new URL(om.calls[0].url).searchParams.get('name')], [200, 'München']);
}

// ── 3. One cell, one call ────────────────────────────────────────────────────
{
  let release;
  const om = fakeOpenMeteo(() => new Promise((ok) => { release = () => ok({ status: 200, body: '{"current":{"t":1}}' }); }));
  const p = createWeatherProxy({ fetchImpl: om.fetchImpl });
  const a = call(p, '/weather/marine?latitude=54.1&longitude=8.4&current=wave_height');
  const b = call(p, '/weather/marine?longitude=8.4&current=wave_height&latitude=54.1');
  await new Promise((r) => setTimeout(r, 10));
  release();
  const [ra, rb] = await Promise.all([a, b]);
  expect('two at once share one call', [om.calls.length, ra.body, rb.body], [1, '{"current":{"t":1}}', '{"current":{"t":1}}']);
  const c = await call(p, '/weather/marine?latitude=54.11&longitude=8.39&current=wave_height');
  expect('another point of the same cell comes from the cache', [om.calls.length, c.status], [1, 200]);
}
{
  let t = 0;
  const om = fakeOpenMeteo();
  const p = createWeatherProxy({ fetchImpl: om.fetchImpl, now: () => t });
  await call(p, '/weather/forecast?latitude=50&longitude=8');
  t = WEATHER_ENDPOINTS.forecast.ttlMs + 1;
  await call(p, '/weather/forecast?latitude=50&longitude=8');
  expect('after its time the answer is asked again', om.calls.length, 2);
}

// ── 4. Open-Meteo's answers ──────────────────────────────────────────────────
for (const [upstream, wanted] of [[{ status: 429, body: '{"reason":"limit"}' }, 429], [{ status: 400, body: '{"reason":"bad"}' }, 400], [{ status: 503, body: 'x' }, 502], [{ throws: true }, 502]]) {
  const om = fakeOpenMeteo(() => upstream);
  const p = createWeatherProxy({ fetchImpl: om.fetchImpl });
  const r = await call(p, '/weather/forecast?latitude=50&longitude=8');
  expect(`Open-Meteo ${upstream.status ?? 'unreachable'} → ${wanted}`, r.status, wanted);
  await call(p, '/weather/forecast?latitude=50&longitude=8');
  expect(`  … and is not cached`, om.calls.length, 2);
}

// ── 5. Our brake ─────────────────────────────────────────────────────────────
{
  const om = fakeOpenMeteo();
  const p = createWeatherProxy({ fetchImpl: om.fetchImpl, now: () => 1000 });
  let last;
  for (let i = 0; i < 501; i++) last = await call(p, `/weather/forecast?latitude=${(i * 0.02).toFixed(2)}&longitude=8`);
  expect('the 501st distinct call in a minute → 429 without asking', [last.status, om.calls.length], [429, 500]);
  expect('a cached cell still answers', (await call(p, '/weather/forecast?latitude=0&longitude=8')).status, 200);
}

// ── 6. Wiring ────────────────────────────────────────────────────────────────
{
  const weatherTs = readFileSync(join(root, 'src/app/lib/weather.ts'), 'utf8');
  const block = weatherTs.match(/COORD_STEP[^=]*=\s*\{([^}]*)\}/)?.[1] ?? '';
  const appSteps = Object.fromEntries([...block.matchAll(/'?([a-z-]+)'?:\s*([0-9.]+)/g)].map((m) => [m[1], Number(m[2])]));
  const serverSteps = Object.fromEntries(Object.entries(WEATHER_ENDPOINTS).filter(([, d]) => d.step !== null).map(([k, d]) => [k, d.step]));
  expect('app and server round to the same grid', appSteps, serverSteps);

  const hits = [];
  const walk = (dir) => {
    for (const name of readdirSync(dir)) {
      const f = join(dir, name);
      if (statSync(f).isDirectory()) walk(f);
      else if (/\.(ts|tsx|js|mjs)$/.test(name) && /https?:\/\/[a-z-]*\.?open-meteo\.com\/v1/.test(readFileSync(f, 'utf8'))) hits.push(f.slice(root.length + 1));
    }
  };
  walk(join(root, 'src'));
  expect('no Open-Meteo API host left in the app code', hits, []);
  const widget = readFileSync(join(root, 'desktop/tauri-plugin-aregolandnative/android/src/main/java/eu/aregoland/plugin/nativebridge/weather/WeatherWidgetProvider.kt'), 'utf8');
  expect('the Android widget asks our server', [/open-meteo\.com\/v1/.test(widget), widget.includes('/weather/forecast')], [false, true]);

  const server = readFileSync(join(here, 'server.js'), 'utf8');
  const route = server.indexOf("startsWith('/weather/')");
  const bundleCheck = server.indexOf('inspectBundleCommitHeader(req);');
  expect('the weather route stands before the bundle check', route > 0 && route < bundleCheck, true);
  expect('the module is in the image', /COPY[^\n]*weather-proxy\.js/.test(readFileSync(join(here, 'Dockerfile'), 'utf8')), true);
  const nginx = readFileSync(join(root, 'deploy/nginx/snippets/aregoland-api-locations.conf'), 'utf8');
  const loc = nginx.match(/location \/weather\/ \{([^}]*)\}/)?.[1] ?? '';
  expect('nginx routes /weather/ without a client address', [loc.includes('proxy_pass'), /X-Real-IP\s+""/.test(loc), /X-Forwarded-For\s+""/.test(loc), loc.includes('$remote_addr')], [true, true, true, false]);
}

console.log(failed ? `\nweather-proxy smoke: ${failed} FAILED` : '\nweather-proxy smoke: green');
process.exit(failed ? 1 : 0);
