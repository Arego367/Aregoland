import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { dropLocal, readLocal, writeLocal } from '@/app/lib/local-store';
import { receivedGroupId } from '@/app/lib/received-group';
import { calendarEventToHouseInput, houseEventToCalendarEvent, houseWebFields } from '@/app/components/house-event-post';
import { eventShownInAlltag, groupEventPlace, groupTaskPlace, loadTaskPlaces, setGroupEventPlace, TASK_PLACES_EVENT, TASK_PLACES_KEY } from '@/app/lib/task-places';
import { canSeeContent, isEventOnWeb } from '@/app/lib/spaces-domain';

/**
 * 4699 (card 0.1.121): group appointments. A group's appointment reaches
 * Alltag only by the stage set for that group („Nur meine" = I attend it,
 * the default since 5004 · „Keine" · „Alle"); one without a group stands as before (an
 * appointment only for the others stays out); the group card's number is its
 * own, beside the tasks'; the window's new texts are there and the dropped
 * ones gone. With a made-up group; the stored value is put back at the end.
 */
export default scenarioOf({
  id: 'calendar.event-places',
  timeoutMs: 10_000,
  async run(ctx) {
    const before = readLocal(TASK_PLACES_KEY);
    const G = 'tm-event-places-gruppe';
    try {
      await ctx.step('defaults', async () => {
        const g = groupEventPlace(G);
        if (g.stage !== 'mine' || g.atOnce !== 3) throw new Error(`a new group starts at ${JSON.stringify(g)}`);
        let places = loadTaskPlaces();
        // 5004: without a chosen stage a group's appointment reads as „Nur meine".
        if (!eventShownInAlltag({ groupId: G }, places)) throw new Error('a group appointment I attend stays out of Alltag without a stage');
        if (eventShownInAlltag({ groupId: G, organizerAttending: false }, places)) throw new Error('a group appointment I do not attend came into Alltag without a stage');
        setGroupEventPlace(G, { stage: 'none' });
        places = loadTaskPlaces();
        if (eventShownInAlltag({ groupId: G }, places)) throw new Error('a chosen „Keine" was not kept');
        if (!eventShownInAlltag({}, places)) throw new Error('an own appointment left Alltag');
        if (eventShownInAlltag({ organizerAttending: false }, places)) throw new Error('an appointment only for the others came into Alltag');
      });
      await ctx.step('stage', async () => {
        setGroupEventPlace(G, { stage: 'mine' });
        let places = loadTaskPlaces();
        if (!eventShownInAlltag({ groupId: G }, places)) throw new Error('„Nur meine" hid one I attend');
        if (eventShownInAlltag({ groupId: G, organizerAttending: false }, places)) throw new Error('„Nur meine" showed one I do not attend');
        setGroupEventPlace(G, { stage: 'all' });
        places = loadTaskPlaces();
        if (!eventShownInAlltag({ groupId: G, organizerAttending: false }, places)) throw new Error('„Alle" hid one of the group');
        // 5004: another group without a stage reads as „Nur meine" — one there I
        // do not attend must stay out, even with „Alle" set here.
        if (eventShownInAlltag({ groupId: 'tm-event-places-andere', organizerAttending: false }, places)) throw new Error('the stage of one group opened another');
      });
      await ctx.step('beside', async () => {
        setGroupEventPlace(G, { atOnce: 5 });
        if (groupEventPlace(G).atOnce !== 5) throw new Error('the number was not kept');
        if (groupTaskPlace(G).atOnce !== 3 || groupTaskPlace(G).stage !== 'none') throw new Error('the appointments changed the tasks of the group');
        setGroupEventPlace(G, { atOnce: 9 });
        if (groupEventPlace(G).atOnce !== 3) throw new Error('a number outside 2–5 was kept');
      });
      // 4699n: a received item keeps its group only where it means something
      // here; one I only look at is not „Nur meine".
      // 4699y: a house appointment in the one window and back — an older post
      // without a duration (time = one hour, none = all day), its people with
      // me = I attend, every field a group appointment holds kept.
      await ctx.step('house', async () => {
        const me = new Set(['tm-house-ich']);
        const name = () => undefined;
        const timed = houseEventToCalendarEvent({ id: 'p1', authorId: 'tm-house-ich', authorName: 'Ich', authorRole: 'founder', title: 'Fest', text: '', badge: 'event', pinned: false, upvotes: [], comments: [], createdAt: '', eventDate: '2026-12-24', eventTime: '18:00' }, me, name);
        if (timed.duration !== '1h' || timed.startTime !== '18:00' || timed.organizerAttending === false) throw new Error(`an older timed post read as ${JSON.stringify(timed)}`);
        const allday = houseEventToCalendarEvent({ id: 'p2', authorId: 'x', authorName: 'X', authorRole: 'admin', title: 'Tag', text: '', badge: 'event', pinned: false, upvotes: [], comments: [], createdAt: '', eventDate: '2026-12-25', people: ['tm-house-du'] }, me, name);
        if (allday.duration !== 'allday' || allday.organizerAttending !== false || allday.invitees?.[0]?.deviceId !== 'tm-house-du') throw new Error(`an all-day post for somebody else read as ${JSON.stringify(allday)}`);
        const back = calendarEventToHouseInput({ ...timed, duration: 'custom', customDurationMinutes: 90, endDate: '2026-12-26', rrule: 'FREQ=WEEKLY', color: 'teal', invitees: [{ deviceId: 'tm-house-du', displayName: allday.invitees![0].displayName, status: 'accepted' }] }, 'tm-house-ich', false);
        if (back.eventTime !== '18:00' || back.customDurationMinutes !== 90 || back.endDate !== '2026-12-26' || back.rrule !== 'FREQ=WEEKLY' || back.color !== 'teal') throw new Error(`fields lost on the way back: ${JSON.stringify(back)}`);
        if (back.people.join() !== 'tm-house-ich,tm-house-du' || back.visibleToAll !== false) throw new Error(`people or the switch lost: ${JSON.stringify(back)}`);
        if (calendarEventToHouseInput({ ...allday }, 'tm-house-ich', true).people.includes('tm-house-ich')) throw new Error('one I do not attend named me');
      });
      // 4009bl: „Auf der Webseite zeigen" — on puts the appointment onto the
      // house page and feed, never for the guests of the app; off takes it off;
      // without the switch (no page) nothing changes.
      await ctx.step('house-web', async () => {
        const on = { badge: 'event', ...houseWebFields(true) };
        if (!isEventOnWeb(on as never)) throw new Error(`switched on, not on the web: ${JSON.stringify(on)}`);
        if (canSeeContent('guest', on as never)) throw new Error('switched on, a guest of the app sees it');
        const off = { ...on, ...houseWebFields(false) };
        if (isEventOnWeb(off as never)) throw new Error(`switched off, still on the web: ${JSON.stringify(off)}`);
        if (Object.keys(houseWebFields(undefined)).length !== 0) throw new Error('without a page the window changed the flag');
        for (const key of ['calendar.form.webTitle', 'calendar.form.webOn', 'calendar.form.webOff']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
      });
      await ctx.step('received', async () => {
        if (receivedGroupId(G, 'tm-event-places-fremd') !== undefined) throw new Error('a group not on this device was kept');
        if (receivedGroupId(42, 'tm-event-places-fremd') !== undefined) throw new Error('a group id that is none was kept');
        setGroupEventPlace(G, { stage: 'mine' });
        if (eventShownInAlltag({ groupId: G, viewOnly: true }, loadTaskPlaces())) throw new Error('„Nur meine" showed one I only look at');
        if (!eventShownInAlltag({ groupId: G }, loadTaskPlaces())) throw new Error('„Nur meine" hid an invitation I got');
      });
      await ctx.step('texts', async () => {
        for (const key of ['kreis.areaGroupEvents', 'kreis.eventsPageComing', 'kreis.eventsPagePast', 'kreis.eventsVisibleInGroup', 'kreis.eventsNoneComing', 'kreis.eventsNonePast', 'calendar.form.groupWhereWhat', 'calendar.form.visibleOn', 'calendar.form.visibleOff', 'day.ownEventsHeading', 'day.taskGroupFor', 'day.taskVisibleGroup']) {
          if (!i18n.exists(key)) throw new Error(`text ${key} is missing`);
        }
        for (const key of ['calendar.form.viewersTitle', 'calendar.form.groupWhoWhere', 'calendar.inviteeRemove', 'kreis.assignKind_event', 'calendar.includeSelf']) {
          if (i18n.exists(key)) throw new Error(`text ${key} is still there`);
        }
      });
    } finally {
      if (before === null) dropLocal(TASK_PLACES_KEY);
      else writeLocal(TASK_PLACES_KEY, before);
      window.dispatchEvent(new Event(TASK_PLACES_EVENT));
    }
  },
});
