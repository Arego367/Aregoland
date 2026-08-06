import fs from 'fs';
import { DIR, flatten, deFlatOrdered, setPath } from './lib.mjs';
const lang = process.argv[2];
const patchPath = process.argv[3] || null;
if(!lang){ console.error('usage: apply.mjs <lang> [patch.json]'); process.exit(1); }
const { keys: deKeys } = deFlatOrdered();
const deKeySet = new Set(deKeys);
const langPath = `${DIR}/${lang}.json`;
const langFlat = flatten(JSON.parse(fs.readFileSync(langPath,'utf8')));
const patch = patchPath ? JSON.parse(fs.readFileSync(patchPath,'utf8')) : {};
// merge: patch overrides existing; only de keys survive (dead keys dropped)
const out = {};
let present=0, filledFromPatch=0;
for (const k of deKeys){
  let v;
  if (Object.prototype.hasOwnProperty.call(patch,k)) { v = patch[k]; filledFromPatch++; }
  else if (Object.prototype.hasOwnProperty.call(langFlat,k)) { v = langFlat[k]; }
  else continue; // still missing
  setPath(out,k,v); present++;
}
const droppedDead = Object.keys(langFlat).filter(k=>!deKeySet.has(k)).length;
const patchUnknown = Object.keys(patch).filter(k=>!deKeySet.has(k));
fs.writeFileSync(langPath, JSON.stringify(out,null,2)+'\n');
const missing = deKeys.filter(k=>{ let has=false; try{ let o=out; for(const p of k.split('.')){o=o[p];} has=o!==undefined; }catch{has=false;} return !has; });
console.log(`[${lang}] present=${present}/${deKeys.length} missing=${missing.length} patchApplied=${filledFromPatch} deadDropped=${droppedDead}`);
if(patchUnknown.length) console.log(`  !! patch had ${patchUnknown.length} unknown keys (not in de): ${patchUnknown.slice(0,5).join(', ')}${patchUnknown.length>5?'…':''}`);
