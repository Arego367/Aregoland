import fs from 'fs';
import { DIR, flatten, deFlatOrdered, setPath, isExtraPluralOf } from './lib.mjs';
const lang = process.argv[2];
const patchPath = process.argv[3] || null;
if(!lang){ console.error('usage: apply.mjs <lang> [patch.json]'); process.exit(1); }
const { keys: deKeys } = deFlatOrdered();
const deKeySet = new Set(deKeys);
const langPath = `${DIR}/${lang}.json`;
const langFlat = flatten(JSON.parse(fs.readFileSync(langPath,'utf8')));
const patch = patchPath ? JSON.parse(fs.readFileSync(patchPath,'utf8')) : {};
// merge: patch overrides existing; only de keys and the extra plural forms of
// a de key survive (dead keys dropped)
const out = {};
let present=0, filledFromPatch=0;
for (const k of deKeys){
  let v;
  if (Object.prototype.hasOwnProperty.call(patch,k)) { v = patch[k]; filledFromPatch++; }
  else if (Object.prototype.hasOwnProperty.call(langFlat,k)) { v = langFlat[k]; }
  else continue; // still missing
  setPath(out,k,v); present++;
}
for (const k of new Set([...Object.keys(langFlat), ...Object.keys(patch)])){
  if (deKeySet.has(k) || !isExtraPluralOf(k, deKeySet)) continue;
  setPath(out,k,Object.prototype.hasOwnProperty.call(patch,k) ? patch[k] : langFlat[k]);
}
const keep = (k)=>deKeySet.has(k)||isExtraPluralOf(k, deKeySet);
const droppedDead = Object.keys(langFlat).filter(k=>!keep(k)).length;
const patchUnknown = Object.keys(patch).filter(k=>!keep(k));
fs.writeFileSync(langPath, JSON.stringify(out,null,2)+'\n');
const missing = deKeys.filter(k=>{ let has=false; try{ let o=out; for(const p of k.split('.')){o=o[p];} has=o!==undefined; }catch{has=false;} return !has; });
console.log(`[${lang}] present=${present}/${deKeys.length} missing=${missing.length} patchApplied=${filledFromPatch} deadDropped=${droppedDead}`);
if(patchUnknown.length) console.log(`  !! patch had ${patchUnknown.length} unknown keys (not in de): ${patchUnknown.slice(0,5).join(', ')}${patchUnknown.length>5?'…':''}`);
