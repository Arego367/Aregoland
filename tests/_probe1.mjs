const store = new Map();
globalThis.localStorage = { getItem:(k)=>store.has(k)?store.get(k):null, setItem:(k,v)=>store.set(k,String(v)), removeItem:(k)=>store.delete(k), clear:()=>store.clear(), key:(i)=>Array.from(store.keys())[i]??null, get length(){return store.size;} };
globalThis.window = globalThis;
globalThis.location = { protocol:'https:', host:'localhost', hostname:'localhost', href:'https://localhost/', origin:'https://localhost' };
globalThis.document = { addEventListener(){}, removeEventListener(){}, createElement(){return {style:{}};}, documentElement:{style:{}}, body:{} };
try { Object.defineProperty(globalThis,'navigator',{value:{userAgent:'node',language:'de',onLine:true},configurable:true}); } catch {}
globalThis.addEventListener = () => {};
globalThis.matchMedia = () => ({ matches:false, addEventListener(){}, removeEventListener(){} });
const m = await import('../src/app/lib/space-cloud-folder-key-sync.ts');
console.log('OK folder-key-sync:', Object.keys(m).join(','));
const c = await import('../src/app/lib/space-cloud-folder-key-cache.ts');
console.log('OK cache:', Object.keys(c).join(','));
