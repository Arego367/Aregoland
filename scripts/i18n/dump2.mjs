import fs from 'fs';
import { DIR, flatten, deFlatOrdered, WORK } from "./lib.mjs";
const lang = process.argv[2];
const secs = process.argv[3] ? process.argv[3].split(',') : null;
const { flat: deFlat, keys: deKeys } = deFlatOrdered();
const enFlat = flatten(JSON.parse(fs.readFileSync(`${DIR}/en.json`,'utf8')));
const cur = flatten(JSON.parse(fs.readFileSync(`${DIR}/${lang}.json`,'utf8')));
const curKeys = new Set(Object.keys(cur));
// A key needs (re)translation if it is ABSENT (runtime falls back to de) OR present-but-stuck-on-English
// (value === en AND en !== de, so it is genuinely English, not a brand shared with de).
function needs(k){
  if(secs && !secs.includes(k.split('.')[0])) return false;
  if(!curKeys.has(k)) return true;                       // absent = untranslated (de-fallback)
  const ev=enFlat[k], dv=deFlat[k], lv=cur[k];
  return typeof ev==='string' && typeof lv==='string' && lv===ev && ev!==dv && ev.trim()!=='';
}
const missing = deKeys.filter(needs);
const enFb = missing.filter(k=>curKeys.has(k)).length;
const lines = missing.map(k=>{
  const v = deFlat[k];
  return k + '\t' + (Array.isArray(v)?('[ARR] '+JSON.stringify(v)):JSON.stringify(v));
});
fs.writeFileSync(`${WORK}/${lang}.tsv`, lines.join('\n')+'\n');
console.log(`[${lang}] ${missing.length} keys (${missing.length-enFb} de-fallback + ${enFb} en-fallback)${secs?' ['+secs.join(',')+']':''} -> ${WORK}/${lang}.tsv (${Buffer.byteLength(lines.join('\n'))} bytes)`);
