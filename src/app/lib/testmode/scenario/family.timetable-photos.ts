import { scenarioOf } from '@/app/lib/testmode/scenarios';
import i18n from '@/i18n/i18n';
import { whenCards } from '@/app/lib/core/app-core';
import { setTimetableEditors as setEditors5017, SUBJECT_PHOTOS_MAX as photosMax5265, timetableSubjects as subjects5265, createTimetablePlan, setTimetableSubject, heutigerTag, loadTimetablePlans, type TimetablePlan, timetableCopyDraft as copyDraft4938 } from '@/app/lib/group-timetable';
import { circleAct } from '@/app/lib/core/circle-core';

/**
 * 5265 (card 11 11.31): photos at a subject — references only (the blob
 * travels apart, 11.20): at most six, each once; a photo taken off is gone
 * from the subject; a member's subject brings its photos along; a copy into
 * another group takes the subjects without their photos. A plan in a test
 * group, dropped locally at the end; no blob is laid, nothing leaves the
 * device.
 */
export default scenarioOf({
  id: 'family.timetable-photos',
  timeoutMs: 10_000,
  async run(ctx) {
    await whenCards();
    const groupId = 'testlauf-stundenplan-foto';
    let plan: TimetablePlan | null = null;
    const ids = (p: TimetablePlan | null) => (p ? subjects5265(p).find((s) => s.id === 'tf-testlauf-de')?.photos.map((ph) => ph.attachmentId) ?? [] : []);
    try {
      await ctx.step('set', async () => {
        plan = createTimetablePlan(groupId, 'Testlauf', { deviceId: 'testlauf-a' });
        if (!plan) throw new Error('the plan was not stored');
        const photos = [0, 1, 2, 3, 4, 5, 6, 7].map((i) => ({ attachmentId: `att-testlauf-${i}`, mime: 'image/jpeg' }));
        plan = setTimetableSubject(plan.id, { id: 'tf-testlauf-de', name: 'Deutsch', photos: [photos[0], ...photos] });
        const got = ids(plan);
        if (got.length !== photosMax5265 || photosMax5265 !== 6) throw new Error(`the subject keeps ${got.length} photos (cap ${photosMax5265})`);
        if (got.join('|') !== photos.slice(0, 6).map((p) => p.attachmentId).join('|')) throw new Error(`the photos read as ${JSON.stringify(got)}`);
      });
      await ctx.step('remove', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        plan = setTimetableSubject(mine.id, { id: 'tf-testlauf-de', name: 'Deutsch', photos: [{ attachmentId: 'att-testlauf-2', mime: 'image/jpeg' }] });
        if (ids(plan).join('|') !== 'att-testlauf-2') throw new Error(`after taking photos off it reads ${JSON.stringify(ids(plan))}`);
      });
      await ctx.step('merge', async () => {
        const open = setEditors5017((plan as TimetablePlan | null)?.id ?? '', 'all', []);
        if (!open) throw new Error('the plan was not opened to every member');
        const later = new Date(Date.now() + 1000).toISOString();
        const theirs = { ...open, subjects: (open.subjects ?? []).map((s) => (s.id === 'tf-testlauf-de' ? { ...s, photos: [{ attachmentId: 'att-testlauf-b', mime: 'image/png' }], updatedAt: later } : s)) };
        circleAct<{ ok: boolean }>('groupTimetable', { op: 'merge', incoming: JSON.stringify(theirs), sender: 'testlauf-b' });
        const got = loadTimetablePlans(groupId).find((p) => p.id === open.id) ?? null;
        if (ids(got).join('|') !== 'att-testlauf-b') throw new Error(`a member's photo was not taken: ${JSON.stringify(ids(got))}`);
        plan = got;
      });
      await ctx.step('copy', async () => {
        const mine = plan as TimetablePlan | null;
        if (!mine) throw new Error('no plan');
        const draft = copyDraft4938(mine, 'testlauf-andere-gruppe', 'Testlauf (Kopie)', 'testlauf-a');
        const de = draft.subjects?.find((s) => s.name === 'Deutsch');
        if (!de) throw new Error('the copy lost the subject');
        if (de.photos) throw new Error('the copy took the photos into another group');
      });
      await ctx.step('words', async () => {
        for (const key of ['kreis.timetableSubjectPhoto', 'kreis.timetableSubjectPhotoTake', 'kreis.timetableSubjectPhotoPick', 'kreis.timetableSubjectPhotoRemove', 'kreis.timetableSubjectPhotoHint', 'kreis.timetableSubjectPhotoShow', 'kreis.timetableSubjectPhotoHide', 'kreis.timetableSubjectPhotoAlt']) {
          const text = i18n.t(key, { subject: 'Deutsch' });
          if (!text || text === key) throw new Error(`kein Text für ${key}`);
        }
      });
    } finally {
      const id = (plan as TimetablePlan | null)?.id;
      if (id) circleAct('groupTimetable', { op: 'drop', id: JSON.stringify(id), day: heutigerTag() });
    }
    await ctx.step('gone', async () => {
      if (loadTimetablePlans(groupId).length !== 0) throw new Error('the test plan is still stored');
    });
  },
});
