/**
 * Uploads the vault extension to Microsoft Edge Add-ons — 6785p. Our own client
 * of the Update REST API v1.1 (API key), two calls, each answered with an
 * operation that is asked until it has ended:
 *
 *   1. the package:    POST …/submissions/draft/package (the raw zip)
 *   2. the submission: POST …/submissions (notes for Microsoft's reviewer)
 *
 * The API only updates an add-on that already exists; the store texts stay as
 * they stand in Partner Center. The notes come from extension/store/listing.json,
 * the same as Firefox gets. The key comes from the environment only
 * (EDGE_CLIENT_ID, EDGE_API_KEY, EDGE_PRODUCT_ID — on the build server
 * /root/Aregoland/secrets/edge-addons.env, read by
 * desktop/extension-edge-release.sh); it is never printed.
 *
 * Run: npx tsx scripts/edge-upload.ts <chromium.zip>
 * Env: optional EDGE_API (default the live API).
 */
import { readFileSync } from "node:fs";
import { basename, join, resolve } from "node:path";

const POLL_MS = Number(process.env.EDGE_POLL_MS) || 5000;
const POLLS = 60;

function fail(msg: string, detail?: unknown): never {
  console.error(`[edge] ${msg}${detail ? `\n${JSON.stringify(detail, null, 2).slice(0, 4000)}` : ""}`);
  process.exit(1);
}

interface Operation {
  status?: string;
  message?: string | null;
  errorCode?: string | null;
  errors?: unknown;
}

async function main(): Promise<void> {
  const [zip] = process.argv.slice(2);
  if (!zip) {
    console.error("usage: npx tsx scripts/edge-upload.ts <chromium.zip>");
    process.exit(2);
  }
  const clientId = process.env.EDGE_CLIENT_ID ?? "";
  const key = process.env.EDGE_API_KEY ?? "";
  const product = process.env.EDGE_PRODUCT_ID ?? "";
  if (!clientId || !key || !product) fail("EDGE_CLIENT_ID / EDGE_API_KEY / EDGE_PRODUCT_ID missing");
  const api = (process.env.EDGE_API || "https://api.addons.microsoftedge.microsoft.com").replace(/\/$/, "");
  const submissions = `${api}/v1/products/${encodeURIComponent(product)}/submissions`;
  const auth = { Authorization: `ApiKey ${key}`, "X-ClientID": clientId };
  const listing = JSON.parse(readFileSync(join(resolve(import.meta.dirname, ".."), "extension/store/listing.json"), "utf8")) as { certificationNotes: string };

  /** Asks an operation until it has ended; anything but „Succeeded" ends the run. */
  const finish = async (res: Response, operations: string, what: string): Promise<void> => {
    if (res.status !== 202) fail(`${what} refused (HTTP ${res.status})`, (await res.text()).slice(0, 2000));
    // The header carries the operation's id; take its last part, should it ever be a whole address.
    const id = (res.headers.get("location") ?? "").split("/").filter(Boolean).pop();
    if (!id) fail(`${what}: Microsoft named no operation`);
    for (let i = 0; i < POLLS; i++) {
      const asked = await fetch(`${operations}/${encodeURIComponent(id)}`, { headers: auth });
      const text = await asked.text();
      if (!asked.ok) fail(`${what}: asking for the result failed (HTTP ${asked.status})`, text.slice(0, 2000));
      const op = JSON.parse(text) as Operation;
      if (op.status === "Succeeded") return;
      if (op.status !== "InProgress") fail(`${what} failed: ${op.errorCode || "no code"} — ${op.message ?? ""}`, op.errors);
      await new Promise((r) => setTimeout(r, POLL_MS));
    }
    fail(`${what}: no result within ${Math.round((POLLS * POLL_MS) / 60_000)} minutes — look in Partner Center before pressing again`);
  };

  const upload = await fetch(`${submissions}/draft/package`, {
    method: "POST",
    headers: { ...auth, "Content-Type": "application/zip" },
    body: new Uint8Array(readFileSync(zip)),
  });
  await finish(upload, `${submissions}/draft/package/operations`, "package");
  console.log(`[edge] ${basename(zip)} uploaded and accepted`);

  // Microsoft's reference calls the body plain text, its examples send {"notes": …}:
  // the examples' form first, the reference's when that one is refused as malformed.
  const publish = (type: string, body: string) => fetch(submissions, { method: "POST", headers: { ...auth, "Content-Type": type }, body });
  let sent = await publish("application/json", JSON.stringify({ notes: listing.certificationNotes }));
  if (sent.status === 400 || sent.status === 415) sent = await publish("text/plain; charset=utf-8", listing.certificationNotes);
  await finish(sent, `${submissions}/operations`, "submission");
  console.log("[edge] submitted — the version waits for Microsoft's review");
}

main().catch((e: unknown) => fail(e instanceof Error ? e.message : String(e)));
