/**
 * 7218: takes a mail back that a contact's Nest still holds for its owner
 * (`daemon/nest/nest-mail.js` `withdraw`). The frame goes into the Nest's inbox
 * over the mail route, the Nest's answer comes into mine:
 *
 *   {type:'nest_mail_withdraw', v:1, id, from, key}
 *     key = the core's `withdrawKey` of the packet; the Nest kept only its hash
 *
 * `withdrawn` = it was deleted there, `ack` = one of their devices had taken it
 * already, `undeliverable` = it had run out. Each ends the matter. The answer's
 * signature is not checked: a server that forged it could as well keep the
 * question to itself, and nothing here is shown or counted as delivered.
 * No answer (not reached, or a Nest from before 1.106): `false`, asked again.
 */
import { queryCard, whenCards, CoreCard } from "@/app/lib/core/app-core";
import { loadIdentity } from "@/app/auth/identity";
import { getNestMailProbeLine } from "@/app/lib/nest/nest-mail-sink";

const DONE = new Set(["nest_mail_withdrawn", "nest_mail_ack", "nest_mail_undeliverable"]);

/** What takes a packet back, from the packet itself (`inner`). */
export async function withdrawKeyOf(inner: string): Promise<string> {
  await whenCards();
  return queryCard<string>(CoreCard.Cloud, { nestMail: { q: "withdrawKey", inner } });
}

export async function withdrawNestMail(nestId: string, id: string, key: string, waitMs: number): Promise<boolean> {
  await whenCards();
  const from = loadIdentity()?.deviceId;
  if (!from) return false;
  const send = getNestMailProbeLine(); // the route's own door for one frame and what comes back
  if (!send) return false;
  const frame = JSON.parse(queryCard<string>(CoreCard.Cloud, { nestMail: { q: "withdrawFrame", id, from, key } })) as Record<string, unknown>;
  let stop = () => {};
  try {
    return await new Promise<boolean>((resolve) => {
      const timer = setTimeout(() => resolve(false), waitMs);
      void send(nestId, frame, (msg) => {
        if (msg.id !== id || !DONE.has(String(msg.type))) return;
        clearTimeout(timer);
        resolve(true);
      }).then((s) => { stop = s; }, () => { clearTimeout(timer); resolve(false); });
    });
  } finally {
    stop();
  }
}
