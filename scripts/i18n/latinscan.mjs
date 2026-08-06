// Catches English/German leftovers that exact-match tools (dump2/verify sameAsDe/sameAsEn) MISS
// because the stale text differs slightly from the CURRENT de.json/en.json.
// Usage: node latinscan.mjs <lang>   (only meaningful for non-Latin-script langs: bg/ru/uk/el/ar)
import fs from "fs";
import { DIR, flatten } from "./lib.mjs";
const lang = process.argv[2];
const cur = flatten(JSON.parse(fs.readFileSync(`${DIR}/${lang}.json`,"utf8")));
// Latin tokens that are LEGITIMATE (brands / technical / units / example values). Extend as needed.
const WL=/^(AL-ID|FSK|EUDI|P2P|PIN|IBAN|QR|S3|WebDAV|CORS|Hetzner|NextCloud|MLS|LiveKit|coturn|RFC|Nginx|Open-Meteo|WebRTC|AES|AES-256-GCM|ECDH|ECDSA|GCM|P-256|IV|localStorage|Google|Play|Store|GDPR|DSGVO|Nest|Petrol|Premium|Bucket|Access|Secret|Key|Shortcode|OGS|Hort|GB|MB|KB|TB|km|kmh|hPa|mm|cm|Aregoland|Aregoland-Desktop|Connect|Co-Host|Cert-Pinning|Play-Integrity|Android|Android-Keystore|Channel|Endpoint|Region|Wallet|Windows|Linux|macOS|Touch|Face|Hello|ID|SDP|ICE|CMIP6|SSP5-8\.5|UV|PM2,5|PM10|ARD|ZDF|CalDAV|ICS|SFU|URL|API|Billing|Pegasus|WEBP|PNG|PDF|SVG|CSV|JSON|GiroCode|AKIA|http|https|min|max|OK|E2E|NAT|CGNAT|TURN|STUN|VPN|DNS|GPS|Microsoft|Apple|Outlook|Drive|OneDrive|Raspberry|Pi|NAS|Desktop|Petroleum|logo|dav|daten|medien|fehlende|txt|zip|example|com|ru|de|eu-central|moy-bucket|alice|info|Forgejo|Issue|Object|Storage|Push|Art)$/i;
let mostly=[], eng=[];
const FW=/(^|[^A-Za-z])(the|and|with|will|your|you|for|are|this|that|from|enabled|history|saved|backup|export|their|scan|under|open|device|please|when|automatically|manual|recovery|removed|private|keys|reload|apply|changes|space|create|delete|search|found|folder|file)([^A-Za-z]|$)/i;
for(const [k,v] of Object.entries(cur)){
  if(typeof v!=="string"||!v.trim()) continue;
  const noTok=v.replace(/\{\{[^}]+\}\}/g,"").replace(/<[^>]+>/g,"");
  const cyr=(noTok.match(/[А-Яа-яЁёΑ-Ωα-ωΆ-Ώά-ώ]/g)||[]).length;
  const lat=(noTok.match(/[A-Za-zÄÖÜäöüß]/g)||[]).length;
  if(lat>=8 && lat>cyr*1.2) mostly.push([k,v]);
  // whole-word English/leftover markers, but only flag if the value has cyrillic script elsewhere (mixed) or is prose
  if(FW.test(noTok) && /[A-Za-z]{3,}\s+[A-Za-z]{3,}/.test(noTok) && !mostly.find(m=>m[0]===k)) eng.push([k,v]);
  // stray Latin words not in whitelist (single-word leaks like "Space")
}
// stray non-whitelist Latin words
let stray={};
for(const [k,v] of Object.entries(cur)){
  if(typeof v!=="string") continue;
  const noTok=v.replace(/\{\{[^}]+\}\}/g,"").replace(/<[^>]+>/g,"").replace(/https?:\/\/\S+/g,"").replace(/\S+@\S+/g,"");
  for(const w of (noTok.match(/[A-Za-z]{3,}(?:-[A-Za-z]+)*/g)||[])){
    if(!WL.test(w) && !/^[A-Z]{2,}$/.test(w)) (stray[w]=stray[w]||new Set()).add(k);
  }
}
console.log(`[${lang}] mostly-Latin: ${mostly.length} | english-prose: ${eng.length} | stray-latin-words: ${Object.keys(stray).length}`);
if(mostly.length){ console.log("--- MOSTLY-LATIN ---"); mostly.forEach(([k,v])=>console.log("  "+k+" = "+JSON.stringify(v).slice(0,90))); }
if(eng.length){ console.log("--- ENGLISH-PROSE (mixed) ---"); eng.forEach(([k,v])=>console.log("  "+k+" = "+JSON.stringify(v).slice(0,90))); }
const strayE=Object.entries(stray).sort((a,b)=>b[1].size-a[1].size);
if(strayE.length){ console.log("--- STRAY LATIN WORDS (top 30, check for leftovers) ---"); strayE.slice(0,30).forEach(([w,ks])=>console.log("  «"+w+"» ×"+ks.size+"  "+[...ks].slice(0,2).join(", "))); }
