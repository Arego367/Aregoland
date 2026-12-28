import { scenarioOf } from '@/app/lib/testmode/scenarios';
import { getTestBridge } from '@/app/lib/testmode/app-bridge';
import { TESTHAUS_FOUNDER_ROLE } from '@/app/lib/testmode/roles-api';
import { houseNodeReadersOf } from '@/app/lib/node-sender-keys';
import { houseWebFields } from '@/app/components/house-event-post';
import { checkAnchorAnswerKept } from '@/app/lib/testmode/house-keep-check';
import { buildSitePacket, forgetSiteGiven, giveSiteToNewNodes, noteSiteEvents, pageNodeState, publishSiteToNodes, siteEventsOf } from '@/app/lib/space-site-node';
import { fetchSiteBlocks, publishSiteBlock } from '@/app/lib/space-site-publish';
import { loadSpaces, type SpacePost } from '@/app/lib/spaces-domain';
import { standingTesthaus } from '@/app/lib/testmode/scenario-shared';

/**
 * 6299 (card 6 P67, 6.55 + 6.102): „Auf der Webseite zeigen" puts a house
 * appointment onto the house's public page and its calendar.ics — and only
 * that one. Runs on the Testhaus' founder (edge-laptop) against the test
 * node, which serves the Testhaus page at its own address
 * (https://aregoland.de/testknoten123, `testknoten page on`, card 6.73):
 *  - `page`: a house keeps its AL-H-ID, the page's name (`house-keep-check.ts`,
 *    7027), and this one has a page node with its own address, online
 *    (`pageNodeState`, as „Webseite" reads it);
 *  - `blocks`: the Impressum (§ 5 DDG — without it the node takes no page)
 *    and the block „Termine" stand switched on; what is missing is published
 *    as the founder's sheet does (`publishSiteBlock`), and stays;
 *  - `on`: two probe appointments built with the window's own flag fields
 *    (`houseWebFields`) — „Prüf-Web" with the switch on, „Prüf-Intern"
 *    without — go to the node through the founder's one mapping
 *    (`siteEventsOf`, `publishSiteToNodes`) beside the house's real events;
 *    fetched from the node's address: the page data and calendar.ics carry
 *    „Prüf-Web", never „Prüf-Intern";
 *  - `off`: the switch off on „Prüf-Web" → gone from both; handed over the way
 *    a newly connected node gets the page (`giveSiteToNewNodes`, 7027);
 *  - `tidy`: the page gets the house's real events back (also after a red).
 * The probe appointments are never saved into the house: nothing reaches its
 * members, only the node's page shows them for the length of the run.
 */
const WEB_EVENTS_ID = 'house.web-events';

const WEB_EVENTS_WAIT_MS = 45_000;

export default scenarioOf({
  id: WEB_EVENTS_ID,
  texts: {
    title: 'Nur Termine mit Webseiten-Schalter stehen auf der Haus-Seite',
    steps: {
      page: 'Das Testhaus hat einen Seiten-Knoten mit eigener Adresse, online',
      blocks: 'Impressum und Baustein „Termine“ sind eingeschaltet',
      on: 'Seite und calendar.ics zeigen „Prüf-Web“, nie „Prüf-Intern“',
      off: 'Schalter aus: „Prüf-Web“ verschwindet von Seite und Kalender',
      tidy: 'Die Seite trägt wieder nur die echten Termine des Hauses',
    },
  },
  timeoutMs: 180_000,
  async run(ctx) {
    const steps = ['page', 'blocks', 'on', 'off', 'tidy'];
    if (ctx.role !== TESTHAUS_FOUNDER_ROLE) {
      for (const step of steps) ctx.skip(step, `only the Testhaus' founder (${TESTHAUS_FOUNDER_ROLE}) gives its page`);
      return;
    }
    const { identity } = getTestBridge();
    const house = standingTesthaus(identity.deviceId);
    if (!house) {
      for (const step of steps) ctx.skip(step, 'no Testhaus on this device yet — house.testhaus founds it');
      return;
    }
    const realEvents = () => siteEventsOf(loadSpaces().find((sp) => sp.id === house.id)?.posts ?? []);
    const give = async (events: ReturnType<typeof siteEventsOf>) => {
      noteSiteEvents(house.id, events);
      // 6299s: say which of the three it was — no page to give, or no node took it.
      if (!(await buildSitePacket(house.id).catch(() => null))) {
        throw new Error(`das Gründer-Gerät hat keine Seite zu geben (keine Bausteine oder kein Kurzname — AL-H-ID des Testhauses: ${loadSpaces().find((sp) => sp.id === house.id)?.alId ?? 'keine'})`);
      }
      const n = await publishSiteToNodes(house.id);
      if (n < 1) throw new Error('die Seite ging an keinen Knoten des Testhauses (kein hausweiter Knoten mit lesbarem Schlüssel, oder er nahm sie nicht)');
    };
    // 7027: as a node gets it that just took the house state for the first time.
    const giveAsNew = async (events: ReturnType<typeof siteEventsOf>) => {
      noteSiteEvents(house.id, events);
      forgetSiteGiven(house.id);
      const nodes = houseNodeReadersOf(house.id);
      const n = await giveSiteToNewNodes(house.id, nodes);
      if (n < 1) throw new Error(`ein neu verbundener Knoten bekäme die Seite nicht (${nodes.length} Knoten lesen das Haus)`);
      if (await giveSiteToNewNodes(house.id, nodes)) throw new Error('derselbe Knoten bekam die Seite beim nächsten Hausstand noch einmal');
    };
    const base = await ctx.step('page', async () => {
      await checkAnchorAnswerKept(identity.deviceId);
      const st = await pageNodeState(house.id);
      if (!st) throw new Error('die Knotenliste des Testhauses war nicht lesbar');
      if (st.kind !== 'domain') throw new Error(`das Testhaus hat keinen Knoten mit eigener Adresse (${st.kind}) — testknoten page on (Karte 6.73)`);
      if (!st.online) throw new Error(`der Seiten-Knoten ${st.name} ist nicht online`);
      return st.url.replace(/\/+$/, '');
    });
    let published = 0;
    await ctx.step('blocks', async () => {
      const { blocks, impressumSnapshot } = await fetchSiteBlocks(house.id);
      const imp = blocks.impressum?.enabled ? blocks.impressum.payload : impressumSnapshot;
      if (!imp?.name?.trim() || !imp?.address?.trim() || !imp?.contact?.trim()) {
        const r = await publishSiteBlock(house.id, 'impressum', true, {
          name: 'Testhaus der Testgeräte (dev)', address: 'Testgerät, nur dev.aregoland.de', contact: 'test@aregoland.de',
        });
        if (!r.ok) throw new Error(`das Impressum wurde nicht genommen (${r.code})`);
        published++;
      }
      if (!blocks.termine?.enabled) {
        const r = await publishSiteBlock(house.id, 'termine', true, {});
        if (!r.ok) throw new Error(`der Baustein „Termine" wurde nicht eingeschaltet (${r.code})`);
        published++;
      }
    });
    const nonce = Date.now().toString(36);
    const day = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
    const probe = (id: string, title: string, web: boolean) => ({
      id, title, text: '', badge: 'event', eventDate: day, eventTime: '18:00',
      authorId: identity.deviceId, authorName: 'Test', authorRole: 'founder', pinned: false, upvotes: [], comments: [], createdAt: new Date().toISOString(),
      ...houseWebFields(web),
    }) as unknown as SpacePost;
    const webTitle = `Prüf-Web ${nonce}`;
    const internTitle = `Prüf-Intern ${nonce}`;
    const intern = probe(`post-i${nonce}`, internTitle, false);
    // What the node shows now: the page data's event titles and the calendar's text.
    const read = async () => {
      const root = await fetch(`${base}/public-root`, { cache: 'no-store', signal: ctx.signal }).then((r) => r.json()).catch(() => null) as { slug?: string } | null;
      const slug = root?.slug ?? '';
      const data = slug
        ? await fetch(`${base}/public-space/${encodeURIComponent(slug)}`, { cache: 'no-store', signal: ctx.signal }).then((r) => (r.ok ? r.json() : null)).catch(() => null) as { events?: Array<{ title?: string }> } | null
        : null;
      const ics = await fetch(`${base}/calendar.ics`, { cache: 'no-store', signal: ctx.signal }).then((r) => (r.ok ? r.text() : '')).catch(() => '');
      return { slug, titles: (data?.events ?? []).map((e) => e.title ?? ''), ics, page: !!data };
    };
    const until = async (want: (r: Awaited<ReturnType<typeof read>>) => boolean, what: string) => {
      const end = Date.now() + WEB_EVENTS_WAIT_MS;
      let last = await read();
      while (!want(last)) {
        if (Date.now() > end) {
          throw new Error(`${what} (${WEB_EVENTS_WAIT_MS / 1000} s gewartet; Seite ${last.page ? `„${last.slug}" mit ${last.titles.length} Terminen` : 'nicht lesbar'}, calendar.ics ${last.ics ? `${last.ics.length} Zeichen` : 'leer'})`);
        }
        await new Promise((r) => setTimeout(r, 2_000));
        if (ctx.signal.aborted) throw new Error('abgebrochen');
        last = await read();
      }
      return last;
    };
    try {
      await ctx.step('on', async () => {
        await give([...realEvents(), ...siteEventsOf([probe(`post-w${nonce}`, webTitle, true), intern])]);
        const r = await until((x) => x.titles.includes(webTitle) && x.ics.includes(webTitle), `„${webTitle}" kam nicht auf die Seite und in calendar.ics`);
        if (r.titles.includes(internTitle)) throw new Error(`„${internTitle}" ohne Webseiten-Schalter steht auf der Seite`);
        if (r.ics.includes(internTitle)) throw new Error(`„${internTitle}" ohne Webseiten-Schalter steht in calendar.ics`);
      });
      await ctx.step('off', async () => {
        await giveAsNew([...realEvents(), ...siteEventsOf([probe(`post-w${nonce}`, webTitle, false), intern])]);
        await until((x) => x.page && !x.titles.includes(webTitle) && !x.ics.includes(webTitle), `„${webTitle}" blieb nach dem Ausschalten auf der Seite oder in calendar.ics`);
      });
    } finally {
      await ctx.step('tidy', async () => {
        await give(realEvents());
        await until((x) => !x.titles.some((t) => t.endsWith(nonce)) && !x.ics.includes(nonce), 'die Prüf-Termine blieben nach dem Aufräumen auf der Seite');
      });
    }
    ctx.figures?.({ published });
  },
});
