import { chromium } from 'playwright';
import fs from 'fs';
const SHOTS='/tmp/tester56'; fs.mkdirSync(SHOTS,{recursive:true});
const BASE='https://dev.aregoland.eu/';
const SPACE_ID='space-tcall56-'+process.pid.toString(36);
const browser=await chromium.launch({headless:true,args:['--no-sandbox','--ignore-certificate-errors','--use-fake-device-for-media-stream','--use-fake-ui-for-media-stream']});
async function mkPage(tag){
  const ctx=await browser.newContext({ignoreHTTPSErrors:true,permissions:['camera','microphone']});
  const p=await ctx.newPage();
  p.on('console',m=>{const t=m.text();if(/SpaceCall|Auth-|4001|4002|Sender|E2EE|decrypt|reconnect|FEHLER|Fehler/i.test(t))console.log(`[${tag}]`,t.slice(0,180));});
  return p;
}
async function boot(p){
  await p.goto(BASE,{waitUntil:'domcontentloaded'}); await p.waitForTimeout(2500);
  const v=p.locator('button:has-text("Verstanden")').first(); if(await v.count())await v.click().catch(()=>{});
  return await p.evaluate(async()=>{
    const i=JSON.parse(localStorage.getItem('aregoland_identity')??'{}');
    if(i.aregolandId){
      await fetch('/eudi/register',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({aregoland_id:i.aregolandId,eudi_hash:'t56-'+i.aregolandId.slice(-7)})});
      await fetch('/fsk/eudi-upgrade',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({aregoland_id:i.aregolandId,verified_age:40})});
      localStorage.setItem('aregoland_fsk',JSON.stringify({level:18,verified:true,verifiedAt:new Date().toISOString(),method:'eudi'}));
    }
    return {aregolandId:i.aregolandId,displayName:i.displayName,hasPub:!!i.publicKeyJwk,hasPriv:!!i.privateKeyJwk};
  });
}
const pA=await mkPage('A'), pB=await mkPage('B');
const A=await boot(pA), B=await boot(pB);
console.log('A id:',A.aregolandId,'keys:',A.hasPub,A.hasPriv);
console.log('B id:',B.aregolandId,'keys:',B.hasPub,B.hasPriv);
function spaceObj(){
  const now=new Date().toISOString();
  const members=[
    {aregolandId:A.aregolandId,displayName:A.displayName||'A',role:'founder',joinedAt:now},
    {aregolandId:B.aregolandId,displayName:B.displayName||'B',role:'admin',joinedAt:now},
  ];
  return {id:SPACE_ID,name:'Test56 Haus',description:'call test',template:'community',
    color:'from-blue-600 to-cyan-500',identityRule:'flexible',founderId:A.aregolandId,members,posts:[],
    channels:[{id:`ch-global-${SPACE_ID}`,spaceId:SPACE_ID,name:'Global',isGlobal:true,readRoles:['founder','admin','guest'],writeRoles:['founder','admin'],membersVisible:true,public:true,createdAt:now,unreadCount:0}],
    rooms:[],customRoles:[],tags:[],createdAt:now,visibility:'private',fsk:18,
    paidUntil:new Date(Date.now()+7*864e5).toISOString(),autoRenew:false,payStatus:'trial',
    features:{chat:true,calls:true,posts:true},founderLastSeen:now,heirOrder:[],inactivitySuccessionDays:90};
}
async function inject(p){
  await p.evaluate((s)=>{localStorage.setItem('aregoland_spaces',JSON.stringify([s]));},spaceObj());
  await p.reload({waitUntil:'domcontentloaded'}); await p.waitForTimeout(3000);
  const v=p.locator('button:has-text("Verstanden")').first(); if(await v.count())await v.click().catch(()=>{});
}
await inject(pA); await inject(pB);
async function openSpaceAndCall(p,tag){
  await p.locator('button:has-text("Haus")').first().click(); await p.waitForTimeout(1500);
  const tile=p.locator('button:has-text("Test56 Haus")').first();
  if(await tile.count()){await tile.click();await p.waitForTimeout(2000);} else console.log(`[${tag}] tile NOT found`);
  const chats=p.locator('button:has-text("Chats")').first();
  if(await chats.count()){await chats.click();await p.waitForTimeout(1500);} else console.log(`[${tag}] Chats NOT found`);
  const glob=p.locator('button:has-text("Global")').first();
  if(await glob.count()){await glob.click();await p.waitForTimeout(1800);} else console.log(`[${tag}] Global NOT found`);
  await p.screenshot({path:`${SHOTS}/${tag}-channel.png`,fullPage:true});
  const btn=p.locator('[title="Anruf starten"]'); const n=await btn.count();
  console.log(`[${tag}] call buttons found:`,n);
  if(n>=2)await btn.nth(1).click();
  else if(n===1)await btn.first().click();
  else {const all=await p.$$eval('button',els=>els.map(e=>(e.innerText||e.getAttribute('title')||e.getAttribute('aria-label')||'').replace(/\n/g,' ').trim()).filter(Boolean).slice(0,60));console.log(`[${tag}] buttons:`,JSON.stringify(all));}
  await p.waitForTimeout(1000);
}
await openSpaceAndCall(pA,'A');
await pA.waitForTimeout(1500);
await openSpaceAndCall(pB,'B');
await pA.waitForTimeout(14000);
async function probeMedia(p,tag){
  const r=await p.evaluate(async()=>{
    const vids=[...document.querySelectorAll('video')]; const out=[];
    for(const v of vids){try{await v.play()}catch{}; out.push({w:v.videoWidth,h:v.videoHeight,t0:v.currentTime,muted:v.muted});}
    await new Promise(r=>setTimeout(r,1200));
    for(let i=0;i<out.length;i++)out[i].t1=vids[i].currentTime;
    return out;
  });
  console.log(`[${tag}] videos:`,JSON.stringify(r));
  await p.screenshot({path:`${SHOTS}/${tag}-incall.png`,fullPage:true});
  return r.filter(v=>v.w>0 && v.t1>v.t0);
}
const decA=await probeMedia(pA,'A'); const decB=await probeMedia(pB,'B');
console.log('A decoding videos:',decA.length,JSON.stringify(decA));
console.log('B decoding videos:',decB.length,JSON.stringify(decB));
const ok=decA.length>0&&decB.length>0;
console.log(ok?'CALL-OK: beide Seiten dekodieren Video':'CALL-INCOMPLETE');
await browser.close(); process.exit(ok?0:1);
