/**
 * 7185: the one-time clean-ups of the stored data, run by `main-app.tsx` before
 * the first render — the one place where the core surely stands.
 *
 * Never call the core while a module is loading. In the built app the core's
 * chunk is made of parts that stand on the foundation chunk, so the foundation
 * runs first: a call at import throws. Caught, it goes unnoticed (these three
 * never ran), and the browser reads the whole chunk a second time for the
 * error's position, which was a second of the first start on a slow phone.
 */
import { migrateLegacyStorage } from "@/app/lib/legacy-storage-migration";
import { migrateErbfolgeRausV1, migrateSpaceFeaturesV1 } from "@/app/lib/spaces-domain";

/** One that fails is named and stops neither the others nor the start. */
export function runStartMigrations(): void {
  for (const run of [migrateLegacyStorage, migrateSpaceFeaturesV1, migrateErbfolgeRausV1]) {
    try {
      run();
    } catch (err) {
      console.warn("[boot] a clean-up of the stored data failed", err);
    }
  }
}
