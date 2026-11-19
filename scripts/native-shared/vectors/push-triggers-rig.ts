/**
 * The push-triggers writer's stand-in for the six modules `push-triggers.ts`
 * asks (4460c): the child lock (`isChildAccount`), the foreground gate
 * (`decideNotif`), the preview level (`effectiveChatPreviewLevel`), the app's
 * visibility and notification (`appIsVisible`, `postAppNotification`), the
 * Android shell's wake notice (`nativeEnrichWakeup`) and the words (`i18n`).
 * Each records what it was asked and answers what the step gives
 * (`__pushRig`). Only the writer `push-triggers.ts` loads it (through a
 * resolve hook); the app never.
 */
type Rig = { calls: unknown[]; child: unknown; decision: unknown; level: unknown; visible: unknown };
const rig = (): Rig => {
  const g = (globalThis as { __pushRig?: Rig }).__pushRig;
  if (!g) throw new Error('push-triggers-rig: no writer');
  return g;
};
const u = (v: unknown) => (v === undefined ? '(undefined)' : v);

export function isChildAccount(): unknown {
  const g = rig();
  g.calls.push(['child']);
  return g.child;
}

export function decideNotif(category: unknown, opts: unknown): unknown {
  const g = rig();
  g.calls.push(['gate', u(category), JSON.stringify(opts, (_k, v) => u(v))]);
  return g.decision;
}

export function effectiveChatPreviewLevel(): unknown {
  const g = rig();
  g.calls.push(['level']);
  return g.level;
}

export function appIsVisible(): unknown {
  const g = rig();
  g.calls.push(['visible']);
  return g.visible;
}

export function postAppNotification(title: unknown, opts: unknown, target: unknown): void {
  rig().calls.push(['post', u(title), JSON.stringify(opts, (_k, v) => u(v)), JSON.stringify(target, (_k, v) => u(v))]);
}

export function nativeEnrichWakeup(kind: unknown, title: unknown, body: unknown, target: unknown): void {
  rig().calls.push(['wake', u(kind), u(title), u(body), u(target)]);
}

/** `i18n.t`: the key and its values, as one text. */
const i18n = {
  t: (key: string, vars?: Record<string, unknown>) => (vars === undefined ? `T(${key})` : `T(${key}|${JSON.stringify(vars)})`),
};
export default i18n;
