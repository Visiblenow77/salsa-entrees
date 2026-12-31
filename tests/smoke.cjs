const vm=require('node:vm'), fs=require('node:fs'), assert=require('assert/strict');
const {webcrypto,randomUUID}=require('node:crypto');
const data=new Map(), liveDB=new Map(), timers=[];
function makeContext(locationString,storage=new Map()){
  const elements=new Map(),pay=['twint','carte','cash','invite'].map(m=>({dataset:{pay:m},listeners:{},addEventListener(k,f){this.listeners[k]=f;}}));
  function el(id){
    if(!elements.has(id))elements.set(id,{id,textContent:'',innerHTML:'',value:'',hidden:false,disabled:false,dataset:{},listeners:{},className:'',classList:{toggle(){},remove(){},add(){},contains(){return false;}},setAttribute(){},addEventListener(k,f){this.listeners[k]=f;},showModal(){this.open=true;},close(){this.open=false;},querySelector(){return el('dummy');},appendChild(){},remove(){},select(){},focus(){},closest(){return null;}});
    return elements.get(id);
  }
  const loc=new URL(locationString), document={
    getElementById:el,querySelectorAll:s=>s==='[data-pay]'?pay:[],activeElement:null,addEventListener(){},
    createElement:()=>el('new'),body:{appendChild(){}},head:{appendChild(){}},
  };
  const c=vm.createContext({document,location:loc,history:{replaceState(_a,_b,url){const u=new URL(url,loc);loc.hash=u.hash;}},window:{addEventListener(){}},navigator:{},setTimeout:(f)=>{timers.push(f);return timers.length;},clearTimeout(){},setInterval(){},URL,URLSearchParams,AbortController,Blob,console,crypto:{randomUUID,getRandomValues:x=>webcrypto.getRandomValues(x)},localStorage:{getItem:k=>storage.get(k)||null,setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)},confirm:()=>true,
   fetch:async(url,opts={})=>{const key=new URL(url).pathname.split('/').at(-1).replace('.json','');if(opts.method==='PUT')liveDB.set(key,JSON.parse(opts.body));return {ok:true,json:async()=>liveDB.get(key)||null};}});
  return {c,el,pay,run:s=>vm.runInContext(s,c),storage,loc};
}
(async()=>{
  const barSrc=fs.readFileSync('bar.js','utf8'),liveSrc=fs.readFileSync('live.js','utf8'),idx=fs.readFileSync('index.html','utf8');
  const bar=makeContext('http://test.example/bar.html',data);
  bar.run(barSrc);
  assert.equal(bar.run("state.catalog.length"),12);
  assert.equal(bar.run("state.catalog.filter(p=>p.price===1000).length"),8);
  assert.equal(bar.run("state.catalog.find(p=>p.id==='cafe').price"),200);
  assert.equal(bar.run("state.catalog.find(p=>p.id==='shoot').price"),800);
  assert.deepEqual([...bar.el('products').innerHTML.split('secondary-grid')[1].matchAll(/data-product="([^"]+)"/g)].map(m=>m[1]),['corona','shoot','cafe','chewing-gum']);
  bar.el('eventName').value='La Fiesta Mambo';bar.el('eventSave').listeners.click();
  bar.run("openPayment('mojito');addProduct('mojito');addProduct('corona')");
  assert.equal(bar.el('paymentDialog').open,true);
  assert.equal(bar.el('cartTotal').textContent,'26.–');bar.pay[2].listeners.click();assert.equal(bar.el('paymentDialog').open,false);
  assert.equal(bar.el('soldTotal').textContent,'26.–');assert.equal(bar.el('soldCount').textContent,3);
  bar.run("const changed=copyState(); changed.catalog.find(p=>p.id==='mojito').price=800;commit(changed);addProduct('mojito')");
  assert.equal(bar.el('cartTotal').textContent,'8.–');bar.pay[0].listeners.click();
  assert.equal(bar.el('soldTotal').textContent,'34.–');
  bar.run("addProduct('gin-tonic')");bar.pay[1].listeners.click();
  assert.equal(bar.el('soldTotal').textContent,'44.–');bar.el('undoBtn').listeners.click();
  assert.equal(bar.el('soldTotal').textContent,'34.–');
  bar.run("openPayment('corona')");bar.pay[3].listeners.click();
  assert.equal(bar.el('soldTotal').textContent,'34.–');
  assert.equal(bar.run("summary(state.session).per.invite.c"),1);
  assert.equal(bar.run("summary(state.session).products.corona.total"),600);
  assert.equal(bar.run("summary(state.session).products.corona.free"),1);
  assert.equal(bar.run("summary(state.session).products.corona.paid"),1);
  assert.equal(bar.el('freeCount').textContent,1);
  assert.match(bar.el('productStats').innerHTML,/profs\/invités/);
  bar.el('statsBtn').listeners.click();assert.equal(bar.el('statsDialog').open,true);
  bar.el('journalBtn').listeners.click();assert.equal(bar.el('journalDialog').open,true);
  assert.match(bar.el('lastSale').innerHTML,/Gratuit/);
  assert.match(bar.el('journal').innerHTML,/Gratuit/);
  bar.run("openPayment('autre-cocktail')");
  assert.equal(bar.el('cartTotal').textContent,'10.–');assert.equal(bar.el('paymentDialog').open,true);bar.run('closePayment(true)');
  bar.run("openPayment('mojito');closePayment(true)");
  assert.equal(bar.run("cart.length"),0);
  bar.el('cashBtn').listeners.click();
  bar.run("setDenomCount(2000,2);setDenomCount(1000,1)");
  assert.equal(bar.run('cashDraft.opening'),5000);
  bar.el('cashCloseTab').listeners.click();
  bar.run("setDenomCount(5000,1);setDenomCount(2000,1);setDenomCount(500,1);setDenomCount(100,1)");
  assert.equal(bar.run('cashDraft.closing'),7600);
  assert.match(bar.el('cashSummary').innerHTML,/Caisse juste/);
  bar.run("setDenomCount(100,0)");
  assert.match(bar.el('cashSummary').innerHTML,/Manque/);
  bar.run("setDenomCount(100,2)");
  assert.match(bar.el('cashSummary').innerHTML,/Excédent/);
  bar.run("setDenomCount(100,1)");
  bar.el('saveCash').listeners.click();
  assert.equal(bar.run('state.session.opening'),5000);assert.equal(bar.run('state.session.closing'),7600);assert.equal(bar.run('state.session.openingDenoms[2000]'),2);assert.equal(bar.run('state.session.closingDenoms[5000]'),1);
  // Simulate reload on bar device without losing previous transactions.
  const reopened=makeContext('http://test.example/bar.html',data);reopened.run(barSrc);
  assert.equal(reopened.el('soldTotal').textContent,'34.–');
  assert.equal(reopened.run("summary(state.session).count"),5);
  const date=reopened.run("state.session.date");
  const barKey='b'.repeat(32),entryKey='a'.repeat(32);
  data.set('syd-bar-live-key-v1',barKey);
  await reopened.run('sendLive()');
  assert.equal(liveDB.get(barKey).amount,34);assert.equal(liveDB.get(barKey).per.invite.c,1);
  assert.equal(liveDB.get(barKey).per.cash.a,26);
  liveDB.set(entryKey,{t:Date.now(),date,soiree:'La Fiesta Mambo',count:3,amount:36,per:{cash:{c:1,a:18},twint:{c:1,a:18},carte:{c:0,a:0},invite:{c:1,a:0}},fond:50,reduced:0});
  const phoneStorage=new Map();
  const p1=makeContext('http://test.example/live.html#'+entryKey,phoneStorage);p1.run(liveSrc);
  await p1.run("Promise.all(TYPES.map(t=>tickOne(t)))");await new Promise(r=>setImmediate(r));
  assert.equal(p1.run('keys.entry'),entryKey);
  // Opening the second QR on the same phone retains the first QR.
  const p2=makeContext('http://test.example/live.html#bar='+barKey,phoneStorage);p2.run(liveSrc);
  await new Promise(r=>setImmediate(r));
  assert.equal(p2.run("keys.entry"),entryKey);assert.equal(p2.run("keys.bar"),barKey);
  assert.equal(p2.run("compatible()"),true);assert.match(p2.el('app').innerHTML,/Gratuit/);assert.match(p2.el('app').innerHTML,/id="globalTotal">70.–/);
  liveDB.set(barKey,{...liveDB.get(barKey),soiree:'Domingo'});
  await p2.run("tickOne('bar')");
  assert.equal(p2.run('compatible()'),false);assert.match(p2.el('app').innerHTML,/id="globalTotal">—/);
  // Incorrect or duplicate keys cannot double-count.
  p2.run("mergeKeys({bar:keys.entry})");assert.equal(p2.run("keys.entry"),'');
  // Archive after bar sales and verify history remains.
  reopened.el('resetBtn').listeners.click();
  assert.equal(reopened.run("state.session.sales.length"),0);assert.equal(reopened.run("summary(state.history[0]).amount"),3400);
  // Pull the real entry app state functions into a VM, avoiding unrelated DOM.
  const js=idx.match(/<script>\n([\s\S]*?)<\/script>/)[1];
  const load=js.slice(js.indexOf('async function loadState(){'),js.indexOf('function showToast(msg)'));
  const entry=makeContext('http://test.example/index.html',new Map());
  entry.storage.set('syd-current-session',JSON.stringify({date:'2026-12-30',soiree:'mambo',entries:[{method:'cash',amount:18}],fond:{},caisse:{}}));
  entry.run("let currentSession={entries:[]},history=[];function todayISO(){return '2026-12-31'};function showToast(){};"+load);
  await entry.run("loadState()");assert.equal(entry.run("currentSession.entries.length"),1);
  await entry.run("saveSession()");assert.equal(JSON.parse(entry.storage.get('syd-current-session')).date,'2026-12-30');
  for(const m of idx.matchAll(/<script(?:\s[^>]*)?>([\s\S]*?)<\/script>/g)){if(m[1].trim())new vm.Script(m[1]);}
  const markup=fs.readFileSync('bar.html','utf8');
  assert.deepEqual([...markup.matchAll(/data-pay="([^"]+)"/g)].map(m=>m[1]),['twint','carte','cash','invite']);
  console.log('PASS: ouverture paiement, panier, prix historique, 4 modes (gratuit en dernier), annulation, fond de caisse, stockage, double QR, total global, protection soirées différentes et session après minuit. Firebase simulé, aucun appel réseau.');
})().catch(e=>{console.error(e);process.exitCode=1});
