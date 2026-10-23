/**
 * Runs one vector writer's `build()` in a process of its own and prints its
 * JSON (3642l). For writers that drive app modules with per-run module state:
 * `ownership-proof.ts` makes its session key once per app run, so a second
 * writer in the same process (`account.ts` runs first) would see a key made
 * under another environment. `vectors.ts` calls it through `isolatedBuild`.
 *
 *   tsx scripts/native-shared/vectors/isolated.ts signaling-line
 */
const name = process.argv[2];
if (!name || !/^[a-z-]+$/.test(name)) throw new Error(`isolated: bad writer name ${name}`);
const mod = await import(`./${name}.ts`);
process.stdout.write(JSON.stringify(await mod.build()));
