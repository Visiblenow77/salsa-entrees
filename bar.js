'use strict';
const DB = 'https://salsa-entrees-live-default-rtdb.europe-west1.firebasedatabase.app';
const STATE_KEY = 'syd-bar-state-v1';
const LIVE_KEY = 'syd-bar-live-key-v1';
const METHODS = [{k:'twint',l:'TWINT'},{k:'carte',l:'Carte'},{k:'cash',l:'Cash'},{k:'invite',l:'Gratuit'}];
const DEFAULT_CATALOG = [
  {id:'mojito',name:'Mojito',price:1000,active:true},
  {id:'rhum-coca',name:'Rhum coca',price:1000,active:true},
  {id:'whisky-coca',name:'Whisky coca',price:1000,active:true},
  {id:'gin-tonic',name:'Gin tonic',price:1000,active:true},
  {id:'malibu-ananas',name:'Malibu ananas',price:1000,active:true},
  {id:'vodka-pomme',name:'Vodka pomme',price:1000,active:true},
  {id:'passoa-orange',name:'Passoa orange',price:1000,active:true},
  {id:'autre-cocktail',name:'Autre',price:1000,active:true},
  {id:'corona',name:'Corona',price:600,active:true},
  {id:'shoot',name:'Shoot',price:800,active:true},
  {id:'cafe',name:'Café',price:200,active:true},
  {id:'chewing-gum',name:'Chewing-gum',price:200,active:true}
];
const $ = id => document.getElementById(id);
const esc = v => String(v ?? '').replace(/[&<>"']/g,ch=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[ch]));
const money = cents => (cents/100).toFixed(2).replace(/\.00$/,'') + '.–';
const asCHF = cents => (cents/100).toFixed(2);
const uuid = () => crypto.randomUUID ? crypto.randomUUID() : Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
function day(){
  const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');
}
function archiveYear(date){
  const match=/^(\d{4})-(\d{2})-(\d{2})(?:$|T)/.exec(String(date??''));
  if(!match)return null;
  return Number(match[1])+(match[2]==='12'&&match[3]==='31'?1:0);
}
function archiveYears(sessions,currentDate){
  const current=archiveYear(currentDate)||new Date().getFullYear();
  return [...new Set([current,current-1,...sessions.map(s=>archiveYear(s?.date)).filter(y=>y!==null)])].sort((a,b)=>b-a);
}
function isInArchiveYear(session,year){
  return year==='all'||archiveYear(session?.date)===Number(year);
}
let historyYear=String(archiveYear(day())||new Date().getFullYear());
function newSession(){return {id:uuid(),date:day(),name:'',opening:0,closing:null,openingDenoms:{},closingDenoms:null,sales:[]};}
function initialState(){return {catalog:DEFAULT_CATALOG.map(p=>({...p})),session:newSession(),history:[]};}
let storageBroken=false, state;
try{
  const raw=localStorage.getItem(STATE_KEY);
  state=raw ? JSON.parse(raw) : initialState();
  if(!state || !Array.isArray(state.catalog) || !Array.isArray(state.history) || !Array.isArray(state.session?.sales)) throw Error('Invalid data');
}catch(e){storageBroken=true;state=initialState();}
let cart=[], editCatalog=[], toastTimer, liveTimer, liveBusy=false, liveRetry, liveStatus='off';
function toast(message){
  $('toast').textContent=message;$('toast').hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>$('toast').hidden=true,3200);
}
function commit(next){
  if(storageBroken){toast('Sauvegarde inaccessible. Ne compte pas de ventes sur cette caisse.');return false;}
  try{localStorage.setItem(STATE_KEY,JSON.stringify(next));}
  catch(e){toast('Sauvegarde impossible : vente non enregistrée. Réessaie.');return false;}
  state=next;queueLive();return true;
}
function copyState(){return JSON.parse(JSON.stringify(state));}
function emptyMethods(){return Object.fromEntries(METHODS.map(m=>[m.k,{c:0,a:0}]));}
function summary(session){
  const per=emptyMethods();
  let count=0,amount=0,transactions=0;
  const products={};
  for(const sale of session.sales){
    if(sale.voidedAt)continue;
    transactions++;amount+=sale.total;
    const qty=sale.items.reduce((a,i)=>a+i.qty,0);count+=qty;
    if(per[sale.method]){per[sale.method].c+=qty;per[sale.method].a+=sale.total;}
    for(const line of sale.items){
      const k=line.id;
      const p=products[k] ||= {name:line.name,qty:0,free:0,paid:0,total:0,per:emptyMethods()};
      const free=sale.method==='invite', value=free?0:line.price*line.qty;
      p.qty+=line.qty;p.total+=value;
      if(free)p.free+=line.qty;else p.paid+=line.qty;
      if(p.per[sale.method]){p.per[sale.method].c+=line.qty;p.per[sale.method].a+=value;}
    }
  }
  return {count,amount,transactions,per,products};
}
// Historique calculé à la lecture, à partir des ventes archivées (prix d'origine).
function paymentBreakdown(t){
  return '<div class="history-methods">'+METHODS.map(m=>{
    const p=t.per[m.k];
    return '<div class="history-method"><span>'+m.l+'</span><strong>'+money(p.a)+'</strong><small>'+p.c+' conso.</small></div>';
  }).join('')+'</div>';
}
function productBreakdown(t){
  const rows=Object.values(t.products).sort((a,b)=>b.qty-a.qty||a.name.localeCompare(b.name,'fr'));
  if(!rows.length)return '<p class="muted">Aucune consommation enregistrée.</p>';
  function cell(p){
    return '<span class="breakdown-qty">'+p.c+'</span><small>'+money(p.a)+'</small>';
  }
  function totalCell(qty,amount){return '<span class="breakdown-qty">'+qty+'</span><small>'+money(amount)+'</small>';}
  return '<p class="breakdown-legend">Quantités et montants encaissés (CHF)</p><div class="breakdown-scroll" tabindex="0" role="region" aria-label="Détail des boissons par paiement"><table class="breakdown-table"><thead><tr><th scope="col">Boisson</th>'+METHODS.map(m=>'<th scope="col">'+m.l+'</th>').join('')+'<th scope="col">Total</th></tr></thead><tbody>'+
    rows.map(p=>'<tr><th scope="row">'+esc(p.name)+'</th>'+METHODS.map(m=>'<td>'+cell(p.per[m.k])+'</td>').join('')+'<td>'+totalCell(p.qty,p.total)+'</td></tr>').join('')+
    '</tbody><tfoot><tr><th scope="row">Total</th>'+METHODS.map(m=>'<td>'+cell(t.per[m.k])+'</td>').join('')+'<td>'+totalCell(t.count,t.amount)+'</td></tr></tfoot></table></div>';
}
function historyCard(s,index){
  const t=summary(s),c=cashControl(s);
  return '<details class="history-item"><summary class="history-heading"><div><strong>'+esc(s.name||'Soirée')+'</strong><small>'+esc(s.date)+' · '+(archiveYear(s.date)!==null?'Année '+archiveYear(s.date)+' · ':'')+t.count+' conso.</small></div><div class="history-heading-total"><strong>'+money(t.amount)+'</strong><span class="history-arrow" aria-hidden="true">⌄</span></div></summary><div class="history-content">'+
    '<h3>Paiements</h3>'+paymentBreakdown(t)+'<h3>Détail par boisson</h3>'+productBreakdown(t)+
    '<h3>Contrôle de caisse</h3><div class="cash-summary"><div class="cash-line"><span>Fond de caisse</span><strong>'+money(c.opening)+'</strong></div><div class="cash-line"><span>Ventes cash</span><strong>'+money(c.cash)+'</strong></div><div class="cash-line sum"><span>Attendu</span><strong>'+money(c.expected)+'</strong></div><div class="cash-line"><span>Compté</span><strong>'+(c.closing===null?'Non compté':money(c.closing))+'</strong></div><div class="cash-status '+(c.gap===null?'wait':c.gap===0?'ok':'bad')+'"><span>Écart</span><span>'+gapText(c.gap)+'</span></div></div>'+
    '<div class="dialog-actions"><button type="button" class="btn secondary" data-export-session="'+index+'">Exporter cette soirée en CSV</button></div></div></details>';
}
function basketTotal(){return cart.reduce((a,i)=>a+i.price*i.qty,0);}
function render(){
  const session=state.session, stats=summary(session);
  if(document.activeElement!==$('eventName'))$('eventName').value=session.name;
  $('eventName').disabled=session.sales.length>0;$('eventSave').disabled=session.sales.length>0;
  $('eventDate').textContent=new Date(session.date+'T12:00:00').toLocaleDateString('fr-CH',{weekday:'long',day:'2-digit',month:'long',year:'numeric'});
  const productTile=p=>'<button class="product" data-product="'+esc(p.id)+'" '+(!session.name||storageBroken?'disabled':'')+'><strong>'+esc(p.name)+'</strong><span>'+money(p.price)+'</span><b>'+((cart.find(i=>i.id===p.id)||{}).qty||'')+'</b></button>';
  const secondaryOrder=['corona','shoot','cafe','chewing-gum'];
  const activeProducts=state.catalog.filter(p=>p.active);
  const mainProducts=activeProducts.filter(p=>!secondaryOrder.includes(p.id));
  const secondaryProducts=secondaryOrder.map(id=>activeProducts.find(p=>p.id===id)).filter(Boolean);
  $('products').innerHTML=(mainProducts.length?'<div class="product-grid cocktail-grid">'+mainProducts.map(productTile).join('')+'</div>':'')+
    (secondaryProducts.length?'<div class="product-grid secondary-grid">'+secondaryProducts.map(productTile).join('')+'</div>':'')||
    '<div class="muted">Aucun produit actif. Ajoute des produits dans les réglages.</div>';
  $('productsHint').textContent=session.name?'Choisis une boisson pour afficher les modes de paiement.':'Choisis et valide la soirée avant d’enregistrer des consommations.';
  $('cart').innerHTML=cart.length?cart.map(i=>'<div class="line"><div><strong>'+esc(i.name)+'</strong><div class="muted">'+money(i.price)+'/ unité</div></div><div class="qty"><button data-minus="'+esc(i.id)+'" aria-label="Retirer une unité">−</button><span>'+i.qty+'</span><button data-plus="'+esc(i.id)+'" aria-label="Ajouter une unité">+</button></div><strong>'+money(i.qty*i.price)+'</strong></div>').join(''):'<div class="muted">Tape sur les produits pour préparer une commande.</div>';
  $('cartTotal').textContent=money(basketTotal());
  $('pendingTotal').textContent=money(basketTotal());
  $('resumeOrder').hidden=!cart.length;
  $('payTitle').textContent=cart.length===1?cart[0].name:'Paiement de la commande';
  for(const badge of document.querySelectorAll('[data-pay-amount]'))badge.textContent=money(badge.dataset.payAmount==='invite'?0:basketTotal());
  for(const b of document.querySelectorAll('[data-pay]'))b.disabled=!cart.length||!session.name||storageBroken;
  $('clearBtn').disabled=!cart.length;
  $('soldCount').textContent=stats.count;$('soldTotal').textContent=money(stats.amount);$('freeCount').textContent=stats.per.invite.c;
  $('methods').innerHTML=METHODS.map(m=>'<div class="method-row"><span>'+m.l+' <small class="muted">'+stats.per[m.k].c+' conso.</small></span><strong>'+money(stats.per[m.k].a)+'</strong></div>').join('');
  $('productStats').innerHTML=productBreakdown(stats);
  const saleRow=s=>{
    const time=new Date(s.ts).toLocaleTimeString('fr-CH',{hour:'2-digit',minute:'2-digit'});
    const label=METHODS.find(m=>m.k===s.method)?.l||s.method;
    return '<div class="sale'+(s.voidedAt?' void':'')+'"><div>'+esc(s.items.map(i=>i.qty+'× '+i.name).join(', '))+'<small>'+time+' · '+esc(label)+(s.voidedAt?' · Annulée':'')+'</small></div><strong>'+money(s.total)+'</strong></div>';
  };
  const newest=session.sales.slice().reverse();
  $('journal').innerHTML=newest.map(saleRow).join('')||'<div class="muted">Aucune vente enregistrée.</div>';
  $('lastSale').innerHTML=newest.length?saleRow(newest[0]):'<span class="muted">Aucune vente enregistrée.</span>';
  $('undoBtn').disabled=!session.sales.some(s=>!s.voidedAt)||storageBroken;
  $('exportBtn').disabled=!session.sales.length;
  $('resetBtn').disabled=storageBroken;
}
function addProduct(id){
  if(!state.session.name||storageBroken)return;
  const current=cart.find(i=>i.id===id);
  if(current){if(current.qty<99)current.qty++;}
  else {const p=state.catalog.find(p=>p.id===id&&p.active);if(p)cart.push({id:p.id,name:p.name,price:p.price,qty:1});}
  render();
}
function openPayment(id){
  if(id)addProduct(id);
  if(cart.length&&!$('paymentDialog').open)$('paymentDialog').showModal();
}
function closePayment(clear=false){
  if(clear)cart=[];
  if($('paymentDialog').open)$('paymentDialog').close();
  render();
}
$('products').addEventListener('click',e=>{const b=e.target.closest('[data-product]');if(b)openPayment(b.dataset.product);});
$('resumeOrder').addEventListener('click',()=>openPayment());
$('addAnother').addEventListener('click',()=>closePayment());
$('cancelPay').addEventListener('click',()=>closePayment(true));
$('paymentDialog').addEventListener('cancel',e=>{e.preventDefault();closePayment(true);});
$('cart').addEventListener('click',e=>{
  const plus=e.target.closest('[data-plus]'),minus=e.target.closest('[data-minus]');
  if(plus)addProduct(plus.dataset.plus);
  if(minus){
    const line=cart.find(i=>i.id===minus.dataset.minus);
    if(line&&--line.qty===0)cart=cart.filter(i=>i.qty>0);
    if(!cart.length)closePayment(true);else render();
  }
});
$('clearBtn').addEventListener('click',()=>closePayment(true));
function setEvent(){
  if(state.session.sales.length)return;
  const name=$('eventName').value.trim();if(!name){toast('Indique le nom de la soirée.');return;}
  const next=copyState();next.session.name=name;
  if(commit(next)){render();toast('Soirée sélectionnée');}
}
$('eventSave').addEventListener('click',setEvent);
$('eventName').addEventListener('keydown',e=>{if(e.key==='Enter'){e.preventDefault();setEvent();}});
for(const b of document.querySelectorAll('[data-pay]'))b.addEventListener('click',()=>{
  if(!cart.length||!state.session.name||storageBroken)return;
  const method=b.dataset.pay;
  if(!METHODS.some(m=>m.k===method))return;
  const free=method==='invite', total=free?0:basketTotal();
  // Garder le prix catalogue pour référence, mais aucune recette pour les consommations des professeurs et invités.
  const lineItems=cart.map(i=>free?({...i,listPrice:i.price,price:0}):({...i}));
  const next=copyState();next.session.sales.push({id:uuid(),ts:Date.now(),method,items:lineItems,total});
  if(commit(next)){closePayment(true);toast(free?'Consommation prof/invité enregistrée (0 CHF)':'Vente enregistrée · '+money(total));}
});
$('journalBtn').addEventListener('click',()=>$('journalDialog').showModal());
$('statsBtn').addEventListener('click',()=>$('statsDialog').showModal());
$('undoBtn').addEventListener('click',()=>{
  if(cart.length){toast('Termine ou efface la commande en cours.');return;}
  const next=copyState(),sale=next.session.sales.slice().reverse().find(s=>!s.voidedAt);
  if(!sale||!confirm('Annuler la dernière vente de '+money(sale.total)+' ? Le remboursement éventuel reste à faire sur le moyen de paiement.'))return;
  sale.voidedAt=Date.now();if(commit(next)){render();toast('Vente annulée');}
});
$('resetBtn').addEventListener('click',()=>{
  if(cart.length){toast('Termine ou efface la commande en cours avant de clôturer.');return;}
  if(!confirm('Archiver le bar de cette soirée et ouvrir une nouvelle soirée ?'))return;
  const next=copyState();
  if(next.session.name||next.session.sales.length||next.session.opening||next.session.closing!==null){
    next.history.push({...next.session,closedAt:Date.now()});
  }
  next.session=newSession();
  if(commit(next)){$('eventName').value='';render();toast('Nouvelle soirée prête');}
});
for(const b of document.querySelectorAll('[data-close]'))b.addEventListener('click',()=>$(b.dataset.close).close());
function renderCatalog(){
  $('catalogRows').innerHTML=editCatalog.map((p,i)=>'<div class="catalog-row" data-row="'+i+'"><input aria-label="Nom du produit" data-field="name" value="'+esc(p.name)+'" maxlength="60"><input aria-label="Prix en CHF" data-field="price" type="number" min="0.05" max="999" step=".05" value="'+asCHF(p.price)+'"><label><input data-field="active" type="checkbox" '+(p.active?'checked':'')+'> Actif</label></div>').join('');
}
$('configBtn').addEventListener('click',()=>{
  if(cart.length){toast('Efface ou termine la commande avant de modifier les prix.');return;}
  editCatalog=state.catalog.map(p=>({...p}));renderCatalog();$('configDialog').showModal();
});
$('catalogRows').addEventListener('input',e=>{
  const row=e.target.closest('[data-row]');if(!row)return;const p=editCatalog[Number(row.dataset.row)],f=e.target.dataset.field;
  if(f==='active')p.active=e.target.checked;
  else if(f==='name')p.name=e.target.value;
  else if(f==='price')p.price=e.target.value===''?NaN:Math.round(Number(e.target.value)*100);
});
$('addProduct').addEventListener('click',()=>{
  if(editCatalog.length>=60){toast('Limite de 60 produits.');return;}
  editCatalog.push({id:uuid(),name:'',price:500,active:true});renderCatalog();
  $('catalogRows').lastElementChild.querySelector('input').focus();
});
$('saveCatalog').addEventListener('click',()=>{
  if(editCatalog.some(p=>!p.name.trim()||!Number.isInteger(p.price)||p.price<5||p.price>99900||p.price%5!==0)){toast('Vérifie les noms et les prix (multiple de 0.05 CHF).');return;}
  const next=copyState();next.catalog=editCatalog.map(p=>({...p,name:p.name.trim()}));
  if(commit(next)){$('configDialog').close();render();toast('Produits enregistrés');}
});
// Same denominations as the entrance register; amounts in integer centimes.
const CASH_COINS=[5,10,20,50,100,200,500],CASH_NOTES=[1000,2000,5000,10000,20000,100000];
const CASH_DENOMS=[...CASH_COINS,...CASH_NOTES];
let cashTab='opening',cashDraft=null;
function cashCount(map){
  return CASH_DENOMS.reduce((sum,v)=>sum+v*(Number.isInteger(map?.[v])&&map[v]>=0?map[v]:0),0);
}
function cashControl(session){
  const opening=session.opening||0,cash=summary(session).per.cash.a,expected=opening+cash,closing=session.closing??null;
  return {opening,cash,expected,closing,gap:closing===null?null:closing-expected};
}
function gapText(gap){return gap===null?'—':(gap>0?'+':'')+money(gap);}
function renderCashSummary(){
  if(!cashDraft)return;
  const {opening,cash,expected,closing,gap}=cashControl({...state.session,...cashDraft});
  $('cashCountLabel').textContent=cashTab==='opening'?"Fond d'ouverture":"Total compté après service";
  $('cashCountCurrent').textContent=cashDraft[cashTab]===null?'—':money(cashDraft[cashTab]);
  $('cashSummary').innerHTML='<div class="cash-line"><span>Fond de caisse</span><strong>'+money(opening)+'</strong></div>'+
    '<div class="cash-line"><span>Encaissements cash du bar</span><strong>'+money(cash)+'</strong></div>'+
    '<div class="cash-line sum"><span>Caisse attendue</span><strong>'+money(expected)+'</strong></div>'+
    '<div class="cash-line"><span>Caisse réellement comptée</span><strong>'+(closing===null?'—':money(closing))+'</strong></div>'+
    '<div class="cash-status '+(gap===null?'wait':gap===0?'ok':'bad')+'"><span>'+(gap===null?'Comptage après service non validé':gap===0?'Caisse juste':gap>0?'Excédent':'Manque')+'</span><span>'+gapText(gap)+'</span></div>';
}
function renderCash(){
  const map=cashDraft[cashTab+'Denoms']||{};
  $('cashOpenTab').setAttribute('aria-selected',String(cashTab==='opening'));
  $('cashCloseTab').setAttribute('aria-selected',String(cashTab==='closing'));
  const legacy=cashDraft[cashTab+'Denoms']==null&&cashDraft[cashTab]!==null&&cashDraft[cashTab]!==0;
  $('cashHint').textContent=(cashTab==='opening'?'Compte les pièces et billets avant le service.':'Compte la caisse réelle après le service.')+(legacy?' Le montant précédent est conservé jusqu’au nouveau comptage.':'');
  const row=(v)=>'<div class="denom-row" data-denom="'+v+'"><strong>'+(v<100?v+' cts':v/100+' CHF')+'</strong>'+
    '<div class="denom-stepper"><button type="button" data-denom-step="-1" aria-label="Retirer une unité">−</button><input type="number" min="0" max="9999" step="1" value="'+(map[v]||0)+'" inputmode="numeric" aria-label="Nombre de '+v/100+' CHF"><button type="button" data-denom-step="1" aria-label="Ajouter une unité">+</button></div>'+
    '<span class="denom-total">'+money(v*(map[v]||0))+'</span></div>';
  $('cashRows').innerHTML='<div class="denom-group"><h3>Pièces</h3>'+CASH_COINS.map(row).join('')+'</div><div class="denom-group"><h3>Billets</h3>'+CASH_NOTES.map(row).join('')+'</div>';
  renderCashSummary();
}
function setDenomCount(denom,qty){
  if(!cashDraft||!CASH_DENOMS.includes(denom))return false;
  const n=Math.min(9999,Math.max(0,Math.trunc(Number(qty)||0)));
  const map={...(cashDraft[cashTab+'Denoms']||{}),[denom]:n};
  cashDraft[cashTab+'Denoms']=map;cashDraft[cashTab]=cashCount(map);
  renderCashSummary();
  return n;
}
function selectCashTab(tab){
  cashTab=tab;renderCash();
}
$('cashBtn').addEventListener('click',()=>{
  const s=state.session;
  cashDraft={opening:s.opening||0,closing:s.closing??null,openingDenoms:s.openingDenoms?{...s.openingDenoms}:null,closingDenoms:s.closingDenoms?{...s.closingDenoms}:null};
  selectCashTab('opening');$('cashDialog').showModal();
});
$('cashOpenTab').addEventListener('click',()=>selectCashTab('opening'));
$('cashCloseTab').addEventListener('click',()=>selectCashTab('closing'));
$('cashRows').addEventListener('click',e=>{
  const step=e.target.closest('[data-denom-step]');if(!step)return;
  const row=step.closest('[data-denom]'),input=row.querySelector('input');
  const n=setDenomCount(Number(row.dataset.denom),Number(input.value)+Number(step.dataset.denomStep));
  input.value=n;row.querySelector('.denom-total').textContent=money(Number(row.dataset.denom)*n);
});
$('cashRows').addEventListener('input',e=>{
  const row=e.target.closest('[data-denom]');if(!row||e.target.tagName!=='INPUT')return;
  const n=setDenomCount(Number(row.dataset.denom),e.target.value);
  row.querySelector('.denom-total').textContent=money(Number(row.dataset.denom)*n);
});
$('cashRows').addEventListener('change',e=>{
  const row=e.target.closest('[data-denom]');if(row&&e.target.tagName==='INPUT')e.target.value=setDenomCount(Number(row.dataset.denom),e.target.value);
});
$('saveCash').addEventListener('click',()=>{
  if(!cashDraft)return;
  if(cashTab==='closing'&&cashDraft.closing===null){
    if(!confirm('Confirmer une caisse réellement comptée à 0 CHF ?'))return;
    cashDraft.closing=0;cashDraft.closingDenoms={};
  }
  const valid=n=>Number.isSafeInteger(n)&&n>=0&&n%5===0;
  if(!valid(cashDraft.opening)||(cashDraft.closing!==null&&!valid(cashDraft.closing))){toast('Montants invalides.');return;}
  const next=copyState();Object.assign(next.session,cashDraft);
  if(commit(next)){$('cashDialog').close();render();toast('Contrôle de caisse enregistré');cashDraft=null;}
});
function renderBarHistory(){
  const years=archiveYears(state.history,day());
  const select=$('historyYear');
  select.innerHTML=years.map(y=>'<option value="'+y+'">'+y+'</option>').join('')+'<option value="all">Toutes les années</option>';
  if(historyYear!=='all'&&!years.includes(Number(historyYear)))historyYear=String(archiveYear(day())||new Date().getFullYear());
  select.value=historyYear;
  const filtered=state.history.map((s,index)=>({s,index})).filter(({s})=>isInArchiveYear(s,historyYear)).reverse();
  $('historyList').innerHTML=filtered.map(({s,index})=>historyCard(s,index)).join('')||'<div class="muted">Aucune soirée archivée pour cette année.</div>';
  $('exportHistorySelection').disabled=!filtered.some(({s})=>s.sales.length);
}
$('historyBtn').addEventListener('click',()=>{
  renderBarHistory();
  $('historyDialog').showModal();
});
$('historyYear').addEventListener('change',e=>{historyYear=e.target.value;renderBarHistory();});
$('exportHistorySelection').addEventListener('click',()=>exportCSV(state.history.filter(s=>isInArchiveYear(s,historyYear))));
$('historyList').addEventListener('click',e=>{
  const b=e.target.closest('[data-export-session]');
  if(!b)return;
  const s=state.history[Number(b.dataset.exportSession)];
  if(s)exportCSV([s]);
});
function csvCell(v){
  let s=String(v??'');if(/^[=+@-]/.test(s))s="'"+s;return '"'+s.replace(/"/g,'""')+'"';
}
function exportCSV(sessions){
  const rows=[['Date soirée','Soirée','Heure','N° vente','Produit','Quantité','Prix unitaire (CHF)','Total ligne (CHF)','Paiement','Statut']];
  for(const session of sessions)for(const sale of session.sales)for(const line of sale.items)rows.push([session.date,session.name,new Date(sale.ts).toISOString(),sale.id,line.name,line.qty,asCHF(line.price),asCHF(line.price*line.qty),METHODS.find(m=>m.k===sale.method)?.l||sale.method,sale.voidedAt?'Annulée':'Enregistrée']);
  if(rows.length===1){toast('Aucune vente à exporter');return;}
  const blob=new Blob(['\uFEFF'+rows.map(r=>r.map(csvCell).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download='syd-bar-'+day()+'.csv';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
}
$('exportBtn').addEventListener('click',()=>exportCSV([state.session]));
$('exportHistory').addEventListener('click',()=>exportCSV([...state.history,state.session]));
// Sauvegarde en lecture seule : inclut les comptages de caisse et les ventes annulées.
$('barBackup').addEventListener('click',()=>{
  const backup={format:'syd-bar-backup-v1',savedAt:new Date().toISOString(),catalog:state.catalog,currentSession:state.session,history:state.history};
  const blob=new Blob([JSON.stringify(backup,null,2)],{type:'application/json'});
  const url=URL.createObjectURL(blob),a=document.createElement('a');
  a.href=url;a.download='syd-bar-sauvegarde-complete-'+day()+'.json';document.body.appendChild(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(url),3000);
  toast('Sauvegarde complète créée');
});
function liveKey(){try{return localStorage.getItem(LIVE_KEY)||'';}catch(e){return '';}}
function liveURL(){const url=new URL('./live.html',location.href);url.hash='bar='+liveKey();return url.href;}
function setLiveStatus(s){liveStatus=s;$('liveDot').className='dot '+s;$('liveDot').title={off:'Suivi désactivé',pending:'Envoi en cours',ok:'En direct',error:'En attente de réseau'}[s]||s;}
function queueLive(now=false){
  if(!liveKey())return;clearTimeout(liveTimer);liveTimer=setTimeout(sendLive,now?0:500);
}
function livePayload(){
  const s=state.session,t=summary(s);
  return {t:Date.now(),date:s.date,soiree:s.name||null,count:t.count,amount:t.amount/100,per:Object.fromEntries(Object.entries(t.per).map(([k,v])=>[k,{c:v.c,a:v.a/100}])),fond:s.opening/100,reduced:0,labels:METHODS};
}
async function sendLive(){
  const key=liveKey();if(!key)return;if(liveBusy){queueLive();return;}
  liveBusy=true;setLiveStatus('pending');const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
  try{
    const response=await fetch(DB+'/live/'+key+'.json',{method:'PUT',headers:{'Content-Type':'application/json'},body:JSON.stringify(livePayload()),signal:controller.signal});
    if(!response.ok)throw Error('HTTP '+response.status);
    if(liveKey()===key)setLiveStatus('ok');clearTimeout(liveRetry);
  }catch(e){if(liveKey()===key){setLiveStatus('error');clearTimeout(liveRetry);liveRetry=setTimeout(()=>queueLive(true),15000);}}
  finally{clearTimeout(timeout);liveBusy=false;}
}
async function drawQR(url){
  const target=$('liveQR');if(!target)return;
  try{
    if(!window.QRCode){
      await new Promise((resolve,reject)=>{const sc=document.createElement('script');sc.src='https://cdnjs.cloudflare.com/ajax/libs/qrcodejs/1.0.0/qrcode.min.js';sc.onload=resolve;sc.onerror=reject;document.head.appendChild(sc);});
    }
    if(!target.isConnected)return;target.textContent='';
    new QRCode(target,{text:url,width:164,height:164,colorDark:'#000000',colorLight:'#ffffff',correctLevel:QRCode.CorrectLevel.M});
  }catch(e){target.textContent='QR indisponible. Copie le lien.';}
}
function renderLiveDialog(){
  const active=!!liveKey();
  $('liveContent').innerHTML=active?'<p class="sub">Scanne ce QR code avec le téléphone qui suit déjà les entrées. Le suivi associera les deux caisses. Ne partage pas ce lien avec le public.</p><div id="liveQR" class="qr">Chargement…</div><input id="viewLink" class="live-link" readonly><div class="dialog-actions"><button id="copyLink" class="btn">Copier le lien</button><button id="disableLive" class="btn danger">Désactiver le suivi</button></div>':'<p class="sub">Active un lien unique pour transmettre le bilan du bar en direct sur ton téléphone.</p><button class="btn" id="enableLive">Activer le suivi</button>';
  if(active){
    const url=liveURL();$('viewLink').value=url;drawQR(url);
    $('copyLink').addEventListener('click',async()=>{try{await navigator.clipboard.writeText(url);toast('Lien copié');}catch(e){$('viewLink').select();toast('Copie le lien sélectionné');}});
    $('disableLive').addEventListener('click',async()=>{
      if(!confirm('Désactiver le suivi du bar ?'))return;
      const key=liveKey();clearTimeout(liveTimer);clearTimeout(liveRetry);
      try{localStorage.removeItem(LIVE_KEY);setLiveStatus('off');}catch(e){toast('Impossible de désactiver le suivi');return;}
      renderLiveDialog();
      // Attendre une éventuelle écriture en vol avant d'invalider le lien.
      while(liveBusy)await new Promise(resolve=>setTimeout(resolve,100));
      const controller=new AbortController(),timeout=setTimeout(()=>controller.abort(),10000);
      try{
        const r=await fetch(DB+'/live/'+key+'.json',{method:'DELETE',signal:controller.signal});
        if(!r.ok)throw Error('HTTP '+r.status);
        toast('Suivi désactivé');
      }catch(e){toast('Suivi arrêté, mais l’ancien lien peut montrer les dernières données hors ligne.');}
      finally{clearTimeout(timeout);}
    });
  }else $('enableLive').addEventListener('click',()=>{
    try{const key=Array.from(crypto.getRandomValues(new Uint8Array(16)),x=>x.toString(16).padStart(2,'0')).join('');localStorage.setItem(LIVE_KEY,key);queueLive(true);renderLiveDialog();}
    catch(e){toast('Impossible de créer le lien de suivi');}
  });
}
$('liveBtn').addEventListener('click',()=>{renderLiveDialog();$('liveDialog').showModal();});
window.addEventListener('online',()=>queueLive(true));
if(liveKey()){setLiveStatus('pending');queueLive(true);}
setInterval(()=>queueLive(true),60000);
render();
if(storageBroken)toast('Stockage indisponible. Ne pas utiliser la caisse pour des ventes.');
if('serviceWorker' in navigator)window.addEventListener('load',()=>navigator.serviceWorker.register('./sw.js').catch(()=>{}));
