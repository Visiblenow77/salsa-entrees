'use strict';
const DB='https://salsa-entrees-live-default-rtdb.europe-west1.firebasedatabase.app';
const STORAGE='syd-monitor-pair-v1';
const TYPES=['entry','bar'];
const LABELS={entry:'Entrées',bar:'Bar'};
const METHODS=[['cash','Cash'],['carte','Carte'],['twint','TWINT'],['invite','Invité']];
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const num=v=>typeof v==='number'&&Number.isFinite(v)&&v>=0?v:0;
const count=v=>Math.floor(num(v)).toLocaleString('fr-CH');
const chf=v=>num(v).toFixed(2).replace(/\.00$/,'')+'.–';
const valid=k=>typeof k==='string'&&/^[a-f0-9]{32}$/i.test(k);
const normalize=k=>valid(k)?k.toLowerCase():'';
const normalizeName=s=>String(s??'').trim().normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase().replace(/\s+/g,' ');
let keys={entry:'',bar:''};
try{
  const saved=JSON.parse(localStorage.getItem(STORAGE)||'{}');
  for(const t of TYPES)keys[t]=normalize(saved[t]);
}catch(e){}
function parseLink(value,defaultType='entry'){
  const s=value.trim();
  if(valid(s))return {[defaultType]:normalize(s)};
  // Only fragments are used; never fetch a pasted link directly.
  const hash=s.includes('#')?s.slice(s.indexOf('#')+1):s.replace(/^#/,'');
  if(valid(hash))return {[defaultType]:normalize(hash)};
  const p=new URLSearchParams(hash),out={};
  for(const t of TYPES){const k=normalize(p.get(t));if(k)out[t]=k;}
  return out;
}
const channels={entry:{data:null,failures:0,busy:false,seen:false},bar:{data:null,failures:0,busy:false,seen:false}};
function mergeKeys(incoming){
  for(const t of TYPES){
    if(incoming[t]&&incoming[t]!==keys[t]){
      keys[t]=incoming[t];channels[t]={data:null,failures:0,busy:false,seen:false};
    }
  }
  // A single endpoint must not be counted twice.
  if(keys.entry&&keys.entry===keys.bar){
    if(incoming.bar&&!incoming.entry){keys.entry='';channels.entry={data:null,failures:0,busy:false,seen:false};}
    else {keys.bar='';channels.bar={data:null,failures:0,busy:false,seen:false};}
  }
  persist();
}
function persist(){
  try{localStorage.setItem(STORAGE,JSON.stringify(keys));}catch(e){}
  const p=new URLSearchParams();
  for(const t of TYPES)if(keys[t])p.set(t,keys[t]);
  const hash=p.toString();
  history.replaceState(null,'',location.pathname+location.search+(hash?'#'+hash:''));
  $('forgetEntry').disabled=!keys.entry;$('forgetBar').disabled=!keys.bar;
  $('pairType').value=keys.entry?'bar':'entry';
}
function ago(ts){
  const s=Math.max(0,Math.round((Date.now()-ts)/1000));
  if(s<45)return "à l'instant";if(s<90)return 'il y a 1 min';if(s<3600)return 'il y a '+Math.round(s/60)+' min';
  const h=Math.floor(s/3600);return 'il y a '+h+' h';
}
function status(t){
  const c=channels[t],d=c.data;
  if(!keys[t])return ['off','Non associée'];
  if(c.failures>2)return ['off','Hors ligne'];
  if(!d)return ['stale',c.seen?'En attente':'Connexion…'];
  if(Date.now()-num(d.t)>180000)return ['stale','En attente'];
  return ['live','En direct'];
}
function active(t){const d=channels[t].data;return !!(keys[t]&&d&&typeof d.soiree==='string'&&d.soiree.trim());}
function safeDate(x){return typeof x==='string'&&/^\d{4}-\d\d-\d\d$/.test(x)?x:'';}
function compatible(){
  if(!active('entry')||!active('bar'))return false;
  const e=channels.entry.data,b=channels.bar.data;
  return !!safeDate(e.date)&&safeDate(e.date)===safeDate(b.date)&&normalizeName(e.soiree)===normalizeName(b.soiree);
}
function paymentRows(d,isBar){
  const per=d?.per||{};
  const methods=isBar?[['twint','TWINT'],['carte','Carte'],['cash','Cash'],['invite','Gratuit']]:METHODS;
  const max=Math.max(1,...methods.map(([k])=>num(per[k]?.a)));
  return methods.map(([k,l])=>{
    const n=num(per[k]?.c),a=num(per[k]?.a);
    return '<div class="m"><div class="l"><span class="sw" style="background:var(--'+k+')"></span>'+l+'</div><div class="track"><div class="fill" style="width:'+Math.min(100,Math.round(a/max*100))+'%;background:var(--'+k+')"></div></div><div class="v"><span>'+count(n)+' · </span>'+chf(a)+'</div></div>';
  }).join('');
}
function station(t){
  const d=channels[t].data,[cls,label]=status(t),isBar=t==='bar';
  let detail='';
  if(!keys[t])detail='<div class="empty">Associe la caisse '+(isBar?'du bar':'des entrées')+' avec son lien ou QR code.</div>';
  else if(!d)detail='<div class="empty">'+(channels[t].failures>2?'Connexion impossible, nouvelle tentative automatique.':'En attente des données de la tablette.')+'</div>';
  else{
    detail='<div class="soiree">'+esc(d.soiree||'Aucune soirée sélectionnée')+' · '+esc(safeDate(d.date)||'Date inconnue')+(num(d.t)?' · mis à jour '+ago(d.t):'')+'</div>'+
      '<div class="card-grid"><div class="metric"><span>'+(isBar?'Consommations':'Entrées')+'</span><strong>'+count(d.count)+'</strong></div><div class="metric"><span>Encaissé</span><strong>'+chf(d.amount)+'</strong></div></div>'+
      '<div class="muted">Répartition des paiements</div>'+paymentRows(d,isBar)+
      (isBar?'<p class="note">'+count(d.per?.invite?.c)+' consommation(s) profs et invités (sans encaissement)</p>':num(d.reduced)?'<p class="note">'+count(d.reduced)+' au tarif réduit</p>':'')+
      '<div class="fond">Fond de caisse : <strong>'+chf(d.fond)+'</strong></div>';
  }
  return '<section class="card"><div class="section-head"><h2>'+LABELS[t]+'</h2><div class="status"><span class="dot '+cls+'"></span>'+label+'</div></div>'+detail+'</section>';
}
function render(){
  const e=channels.entry.data,b=channels.bar.data,same=compatible(),a=active('entry'),c=active('bar');
  let global='—',message='Associe les deux caisses pour afficher le total global.';
  if(same){
    global=chf(num(e.amount)+num(b.amount));
    const bothLive=TYPES.every(t=>status(t)[0]==='live');
    message=bothLive?'Les deux caisses sont en direct.':'Total des dernières valeurs reçues : une caisse n’est pas à jour.';
  }else if(a&&c){message='Les noms ou dates des soirées diffèrent. Choisis la même soirée sur les deux caisses pour les additionner.';}
  else if(keys.entry&&keys.bar){message='En attente de la soirée sur les deux caisses.';}
  let overallRows='';
  if(same){
    overallRows='<div class="fond">Cash <strong>'+chf(num(e.per?.cash?.a)+num(b.per?.cash?.a))+'</strong> · Carte <strong>'+chf(num(e.per?.carte?.a)+num(b.per?.carte?.a))+'</strong> · TWINT <strong>'+chf(num(e.per?.twint?.a)+num(b.per?.twint?.a))+'</strong></div>';
  }
  $('app').innerHTML='<section class="hero"><div class="hero-label">Total de la soirée · Entrées + Bar</div><div class="hero-total" id="globalTotal">'+global+'</div><div class="hero-status'+(!same&&(a&&c)?' warning':'')+'">'+esc(message)+'</div><div class="summary"><div class="metric"><span>Entrées</span><strong>'+ (e?chf(e.amount):'—')+'</strong></div><div class="metric"><span>Bar</span><strong>'+(b?chf(b.amount):'—')+'</strong></div></div>'+overallRows+'</section>'+station('entry')+station('bar');
}
async function tickOne(t){
  const k=keys[t],c=channels[t];if(!k||c.busy)return;
  c.busy=true;
  const controller=new AbortController(),timer=setTimeout(()=>controller.abort(),10000);
  try{
    const r=await fetch(DB+'/live/'+k+'.json?_='+Date.now(),{cache:'no-store',signal:controller.signal});
    if(!r.ok)throw Error('HTTP '+r.status);
    const data=await r.json();
    if(keys[t]!==k||channels[t]!==c)return;
    c.data=data&&typeof data==='object'&&!Array.isArray(data)?data:null;c.failures=0;c.seen=true;
  }catch(e){if(keys[t]===k&&channels[t]===c)c.failures++;}
  finally{clearTimeout(timer);c.busy=false;render();}
}
function tick(){for(const t of TYPES)tickOne(t);render();}
function showPair(open){$('pairPanel').classList.toggle('open',open);$('pairToggle').setAttribute('aria-expanded',String(open));}
$('pairToggle').addEventListener('click',()=>showPair(!$('pairPanel').classList.contains('open')));
$('pairForm').addEventListener('submit',ev=>{
  ev.preventDefault();const incoming=parseLink($('pairInput').value,$('pairType').value);
  if(!Object.keys(incoming).length){$('pairError').textContent='Lien de suivi invalide. Copie le lien complet affiché sur la tablette.';return;}
  $('pairError').textContent='';$('pairInput').value='';mergeKeys(incoming);showPair(false);tick();
});
function forget(t){
  if(!keys[t]||!confirm('Oublier cette caisse sur ce téléphone ? Les données de la tablette restent intactes.'))return;
  keys[t]='';channels[t]={data:null,failures:0,busy:false,seen:false};persist();render();
}
$('forgetEntry').addEventListener('click',()=>forget('entry'));$('forgetBar').addEventListener('click',()=>forget('bar'));
window.addEventListener('hashchange',()=>{mergeKeys(parseLink(location.hash));tick();});
document.addEventListener('visibilitychange',()=>{if(!document.hidden)tick();});
mergeKeys(parseLink(location.hash));
showPair(!keys.entry&&!keys.bar);
tick();setInterval(tick,4000);setInterval(render,30000);
