import fs from 'fs';
import { DIR, flatten, deFlatOrdered, tokens, WORK, isExtraPluralOf } from "./lib.mjs";
const { flat: deFlat, keys: deKeys } = deFlatOrdered();
const deKeySet = new Set(deKeys);
const enFlat = flatten(JSON.parse(fs.readFileSync(`${DIR}/en.json`,'utf8')));
const only = process.argv[2]; // optional single lang
const files = fs.readdirSync(DIR).filter(f=>f.endsWith('.json')&&f!=='de.json'&&f!=='en.json').map(f=>f.replace('.json','')).filter(l=>!only||l===only);
console.log('lang | present | missing | dead | tokenMismatch | sameAsDe | sameAsEn');
for(const lang of files){
  const flat = flatten(JSON.parse(fs.readFileSync(`${DIR}/${lang}.json`,'utf8')));
  const keys = new Set(Object.keys(flat));
  const missing = deKeys.filter(k=>!keys.has(k));
  const dead = [...keys].filter(k=>!deKeySet.has(k)&&!isExtraPluralOf(k, deKeySet));
  let tokMis=[], same=[], sameEn=[];
  for(const k of deKeys){
    if(!keys.has(k)) continue;
    const dv=deFlat[k], lv=flat[k], ev=enFlat[k];
    if(typeof dv==='string'&&typeof lv==='string'){
      // A plural form answers to its whole German group: ru/fr `_one` names
      // {{count}} where the German `_one` says „ein" (cover 4093).
      const grp = /^(.*)_(zero|one|two|few|many|other)$/.exec(k)?.[1];
      if(grp){
        const allowed = new Set(Object.keys(deFlat).filter(x=>x===grp||x.startsWith(grp+'_')&&/^(zero|one|two|few|many|other)$/.test(x.slice(grp.length+1))).flatMap(x=>tokens(deFlat[x])));
        if(tokens(lv).some(t=>!allowed.has(t))) tokMis.push(k);
      } else if(JSON.stringify(tokens(dv))!==JSON.stringify(tokens(lv))) tokMis.push(k);
      if(dv===lv && dv.trim()!=='' && /\p{L}/u.test(dv)) same.push(k);
      // English-fallback: value == en AND en differs from de (genuinely English, not a brand shared with de)
      else if(typeof ev==='string' && lv===ev && ev!==dv && ev.trim()!=='' && /\p{L}/u.test(ev)) sameEn.push(k);
    }
  }
  console.log(`${lang.padEnd(4)} | ${String(deKeys.length-missing.length).padStart(6)} | ${String(missing.length).padStart(6)} | ${String(dead.length).padStart(4)} | ${String(tokMis.length).padStart(12)} | ${String(same.length).padStart(8)} | ${sameEn.length}`);
  if(only){
    if(missing.length) fs.writeFileSync(`${WORK}/${lang}.missing.txt`, missing.join('\n'));
    if(tokMis.length) console.log('  tokenMismatch keys:', tokMis.slice(0,20).join(', '));
    if(same.length) fs.writeFileSync(`${WORK}/${lang}.same.txt`, same.join('\n'));
    if(sameEn.length) fs.writeFileSync(`${WORK}/${lang}.sameen.txt`, sameEn.join('\n'));
  }
}
