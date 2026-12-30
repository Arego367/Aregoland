/**
 * The points somebody collects for themselves (Vision#124, card 5.64): what
 * was earned comes from the own finished tasks (`task-rewards.ts`, card 5),
 * the rewards, what was redeemed and the expiry from the points (`points.ts`,
 * card 11.77). How they count — points per task, weekly goal, bonus — stands
 * in the reward settings, because a finished week keeps the rule it was
 * closed with; only the expiry lies with the rewards.
 */
import { loadIdentity } from "@/app/auth/identity";
import { toDateStr } from "@/app/lib/calendar-grid";
import {
  pointsPage, redeemPoints, removePointsReward, savePointsReward, setPointsSettings,
  POINTS_EVENT, type PointsDone, type PointsPage, type PointsSettings,
} from "@/app/lib/points";
import {
  changeReward, loadRewardConfig, loadRewardSettings, rewardActivityByDay, rewardEarned, settleRewardWeeks, REWARD_EVENT,
} from "@/app/lib/task-rewards";
import { loadTasks } from "@/app/lib/tasks";
import type { Task } from "@/app/types";

/** What changes the own points; a screen that shows them reads again on each. */
export const OWN_POINTS_EVENTS = [POINTS_EVENT, REWARD_EVENT, "aregoland-tasks-changed", "storage"];

const me = (): string => loadIdentity()?.deviceId ?? "";

/** `tasks`: those the caller already holds. `null`: nobody is signed in here. */
export function ownPoints(tasks: Task[] = loadTasks()): PointsPage | null {
  const mine = me();
  if (!mine) return null;
  const page = pointsPage("own", mine, [mine], rewardEarned(tasks, mine, toDateStr(new Date()), loadRewardConfig()));
  if (!page) return null;
  const { task, goal, bonus } = loadRewardSettings();
  return { ...page, settings: { ...page.settings, task, goal, bonus } };
}

/** What stands to choose; a stored value outside the usual ones stands among them. */
export function ownPointsChoices(): { task: number[]; goal: number[]; bonus: number[] } {
  const { tasks, goals, bonuses } = loadRewardSettings();
  return { task: tasks, goal: goals, bonus: bonuses };
}

/** One setting. The finished weeks are closed first, so they keep the rule they ran under. */
export function setOwnPoints(settings: PointsSettings, change: Partial<PointsSettings>): PointsDone {
  const { expire, ...counting } = change;
  if (Object.keys(counting).length > 0) {
    settleRewardWeeks(rewardActivityByDay(loadTasks(), me()), toDateStr(new Date()));
    changeReward(counting);
  }
  return expire === undefined ? { ok: true, items: [] } : setPointsSettings("own", me(), { ...settings, expire });
}

export const saveOwnReward = (reward: { id?: string; name: string; price: number }): PointsDone => savePointsReward("own", me(), reward);
export const removeOwnReward = (id: string): PointsDone => removePointsReward("own", me(), id);

/** Holds at once: nobody confirms it. */
export function redeemOwn(reward: string): PointsDone {
  const mine = me();
  return redeemPoints("own", mine, reward, rewardEarned(loadTasks(), mine, toDateStr(new Date()), loadRewardConfig()));
}
