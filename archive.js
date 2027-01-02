(() => {
'use strict';
const $=id=>document.getElementById(id);
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const METHODS=[['twint','TWINT'],['carte','Carte'],['cash','Cash'],['invite','Gratuit']];
const MAX_FILE=8*1024*1024, MAX_ROWS=100000, MAX_SESSIONS=2000;
const emptyPer=()=>Object.fromEntries(METHODS.map(([k])=>[k,{count:0,cents:0}]));
const emptyModel=()=>({version:1,entry:null,bar:null});
const plain=s=>String(s??'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').trim().toLowerCase();
const name=v=>typeof v==='string'?v.trim().slice(0,120)||'Soirée':'Soirée';
function int(v,label,max=1e10){if(!Number.isSafeInteger(v)||v<0||v>max)throw Error(label+' invalide.');return v;}
function amount(v,label){if(typeof v!=='number'||!Number.isFinite(v)||v<0||v>1e8)throw Error(label+' invalide.');return Math.round(v*100);}
function csvAmount(v,label){if(!/^\d+(?:[.,]\d{1,2})?$/.test(v.trim()))throw Error(label+' invalide.');return amount(Number(v.replace(',','.')),label);}
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T12:00:00Z'))||new Date(v+'T12:00:00Z').toISOString().slice(0,10)!==v)throw Error('Date de soirée invalide.');return v;}
function year(v){const d=date(v);return Number(d.slice(0,4))+(d.slice(5)==='12-31'?1:0);}
function today(){const d=new Date();return [d.getFullYear(),String(d.getMonth()+1).padStart(2,'0'),String(d.getDate()).padStart(2,'0')].join('-');}
function method(v){const k=plain(v);if(k==='twint'||k==='carte'||k==='cash')return k;if(k==='invite'||k==='gratuit')return 'invite';throw Error('Moyen de paiement inconnu.');}
const chf=c=>(c/100).toLocaleString('fr-CH',{minimumFractionDigits:2,maximumFractionDigits:2})+' CHF';
const n=v=>v.toLocaleString('fr-CH');
const optionalAmount=(v,cents=false)=>v===null||v===undefined?null:(cents?int(v,'Montant'):amount(v,'Montant'));
const optionalCount=v=>v===null||v===undefined?null:int(v,'Nombre');
function timeBuckets(entries,step=15){
 const bins=new Map();
 for(const e of entries||[]){
  if(!e||!Number.isFinite(e.ts)||e.ts<=0||!Number.isFinite(new Date(e.ts).getTime()))continue;
  const t=Math.floor(e.ts/(step*60000))*step*60000;
  bins.set(t,(bins.get(t)||0)+1);
 }
 return [...bins.entries()].sort((a,b)=>a[0]-b[0]).map(([t,count])=>({t,count}));
}
function entrySession(h){
 if(!h||typeof h!=='object')throw Error('Soirée entrées invalide.');
 const s={date:date(h.date),name:name(h.soireeName),count:int(h.totalCount,'Nombre d’entrées'),cents:amount(h.totalAmount,'Total entrées'),per:emptyPer(),reduced:optionalCount(h.reducedCount),cash:{opening:optionalAmount(h.fondTotal),counted:optionalAmount(h.caisseTotal),gap:h.ecart===null||h.ecart===undefined?null:Math.round(Number(h.ecart)*100)},hours:[]};
 for(const [k] of METHODS){
  const p=h.perMethod?.[k];if(p)s.per[k]={count:int(p.count,'Nombre de paiements'),cents:amount(p.amount,'Montant paiement')};
 }
 if(Array.isArray(h.entries)){
  if(h.entries.length>MAX_ROWS)throw Error('Journal trop volumineux.');
  s.hours=timeBuckets(h.entries);
 }
 return s;
}
function entryBackup(o){
 if(o?.format!=='syd-entrees-backup-v1'||!Array.isArray(o.history)||o.history.length>MAX_SESSIONS)throw Error('Sauvegarde JSON des entrées non reconnue.');
 return {type:'entry',source:'JSON entrées',sessions:o.history.map(entrySession),currentExcluded:true};
}
function barSession(d,label){
 return {date:date(d),name:name(label),count:0,cents:0,per:emptyPer(),products:[],cash:null};
}
function drinkAdd(s,products,product,k,qty,cents){
 const key=name(product);let p=products.get(key);
 if(!p){p={name:key,count:0,cents:0,per:emptyPer()};products.set(key,p);s.products.push(p);}
 p.count+=qty;p.cents+=cents;p.per[k].count+=qty;p.per[k].cents+=cents;
 s.count+=qty;s.cents+=cents;s.per[k].count+=qty;s.per[k].cents+=cents;
}
function barJsonSession(h){
 const s=barSession(h.date,h.name),products=new Map();
 if(!Array.isArray(h.sales)||h.sales.length>MAX_ROWS)throw Error('Journal du bar invalide.');
 for(const sale of h.sales){
  if(sale.voidedAt)continue;
  const k=method(sale.method);
  if(!Array.isArray(sale.items)||sale.items.length>1000)throw Error('Commande du bar invalide.');
  let total=0;
  for(const item of sale.items){
   const qty=int(item.qty,'Quantité',100000);
   const cents=k==='invite'?0:int(item.price,'Prix')*qty;
   if(!Number.isSafeInteger(cents)||cents>1e10)throw Error('Montant de vente invalide.');
   total+=cents;drinkAdd(s,products,item.name,k,qty,cents);
  }
  if(total!==int(sale.total,'Total vente'))throw Error('Une commande du bar présente un total incohérent.');
 }
 const opening=optionalAmount(h.opening,true),counted=optionalAmount(h.closing,true);
 s.cash={opening,counted,gap:opening===null||counted===null?null:counted-opening-s.per.cash.cents};
 return s;
}
function barBackup(o){
 if(o?.format!=='syd-bar-backup-v1'||!Array.isArray(o.history)||o.history.length>MAX_SESSIONS)throw Error('Sauvegarde JSON du bar non reconnue.');
 return {type:'bar',source:'JSON bar',sessions:o.history.map(barJsonSession),currentExcluded:true};
}
function parseCSV(text){
 text=text.replace(/^\uFEFF/,'');
 // Les exports SyD utilisent ;. Accepter aussi les séparateurs de Numbers/Excel.
 const firstLine=text.split(/\r?\n/,1)[0],delimiter=firstLine.includes(';')?';':firstLine.includes('\t')?'\t':',';
 const rows=[];let row=[],field='',inQuotes=false,afterQuote=false;
 function endField(){row.push(field);field='';afterQuote=false;}
 function endRow(){endField();if(row.some(x=>x!==''))rows.push(row);row=[];if(rows.length>MAX_ROWS+1)throw Error('CSV trop volumineux.');}
 for(let i=0;i<text.length;i++){
  const c=text[i];
  if(inQuotes){if(c==='"'){if(text[i+1]==='"'){field+='"';i++;}else{inQuotes=false;afterQuote=true;}}else field+=c;continue;}
  if(c===delimiter){endField();continue;}
  if(c==='\n'||c==='\r'){if(c==='\r'&&text[i+1]==='\n')i++;endRow();continue;}
  if(afterQuote)throw Error('CSV mal formé.');
  if(c==='"'){if(field)throw Error('CSV mal formé.');inQuotes=true;}
  else field+=c;
 }
 if(inQuotes)throw Error('CSV incomplet.');
 if(field||row.length||afterQuote)endRow();
 return rows;
}
function csvHeader(v){return plain(v).replace(/\s+/g,' ');}
function csvColumns(header,required){
 const normalized=header.map(csvHeader);
 return Object.fromEntries(required.map(k=>[k,normalized.indexOf(csvHeader(k))]));
}
function csvCount(v,label){
 const s=String(v).trim();
 if(!/^\d+$/.test(s))throw Error(label+' invalide.');
 return int(Number(s),label);
}
function csvDate(v){
 const d=String(v).trim();
 const local=/^(\d{1,2})[./](\d{1,2})[./](\d{4})$/.exec(d);
 return date(local?local[3]+'-'+local[2].padStart(2,'0')+'-'+local[1].padStart(2,'0'):d);
}
// L'export des statistiques des entrées comporte une ligne récapitulative par soirée.
function entryCSV(text){
 const rows=parseCSV(text),header=rows.shift()||[];
 const required=['Date','Soiree','Entrees','Cash (nb)','Cash (CHF)','Carte (nb)','Carte (CHF)','TWINT (nb)','TWINT (CHF)','Invites (nb)','Total (CHF)'];
 const columns=csvColumns(header,required);
 if(required.some(k=>columns[k]<0))throw Error('Le CSV des entrées est incomplet.');
 if(rows.length>MAX_SESSIONS)throw Error('Trop de soirées dans le CSV.');
 const at=(r,k)=>r[columns[k]];
 const sessions=rows.map(r=>{
  if(r.length!==header.length)throw Error('Une ligne du CSV des entrées est incomplète.');
  const per=emptyPer();
  for(const [k,label] of [['cash','Cash'],['carte','Carte'],['twint','TWINT']]){
   per[k]={count:csvCount(at(r,label+' (nb)'),'Nombre '+label),cents:csvAmount(at(r,label+' (CHF)'),'Montant '+label)};
  }
  per.invite.count=csvCount(at(r,'Invites (nb)'),'Nombre invités');
  const count=csvCount(at(r,'Entrees'),'Nombre entrées'),cents=csvAmount(at(r,'Total (CHF)'),'Total entrées');
  // Les anciens exports peuvent avoir une répartition incomplète : conserver les totaux d'origine.
  return {date:csvDate(at(r,'Date')),name:name(at(r,'Soiree')),count,cents,per,reduced:null,cash:null,hours:[]};
 });
 return {type:'entry',source:'CSV entrées',sessions,currentExcluded:true};
}
function barCSV(text){
 const rows=parseCSV(text),header=rows.shift()||[];
 const required=['Date soirée','Soirée','N° vente','Produit','Quantité','Total ligne (CHF)','Paiement','Statut'];
 const columns=csvColumns(header,required);
 if(required.some(k=>columns[k]<0))throw Error('Ce fichier CSV n’est pas un export détaillé du bar SyD.');
 const at=(r,k)=>r[columns[k]];
 const sessions=new Map(),seen=new Set();
 for(const r of rows){
  if(r.length!==header.length)throw Error('Une ligne du CSV est incomplète.');
  const d=csvDate(at(r,'Date soirée')),label=name(at(r,'Soirée')),key=JSON.stringify([d,label]);
  let record=sessions.get(key);
  if(!record){record={s:barSession(d,label),products:new Map()};sessions.set(key,record);if(sessions.size>MAX_SESSIONS)throw Error('Trop de soirées dans le CSV.');}
  const status=plain(at(r,'Statut'));if(status==='annulee')continue;
  if(status!=='enregistree')throw Error('Statut de vente inconnu.');
  const dedup=JSON.stringify(r);if(seen.has(dedup))continue;seen.add(dedup);
  const k=method(at(r,'Paiement')),qtyText=at(r,'Quantité').trim();
  if(!/^\d+$/.test(qtyText))throw Error('Quantité invalide.');
  const qty=int(Number(qtyText),'Quantité',100000),cents=csvAmount(at(r,'Total ligne (CHF)'),'Total ligne');
  if(k==='invite'&&cents!==0)throw Error('Une consommation gratuite a un montant non nul.');
  drinkAdd(record.s,record.products,at(r,'Produit'),k,qty,cents);
 }
 return {type:'bar',source:'CSV bar',sessions:[...sessions.values()].map(r=>r.s),currentExcluded:false};
}
function parseImport(text){
 const start=text.replace(/^\uFEFF/,'').trimStart();
 if(start[0]==='{'){
  let o;try{o=JSON.parse(start);}catch(_){throw Error('Fichier JSON illisible.');}
  if(o?.format==='syd-entrees-backup-v1')return entryBackup(o);
  if(o?.format==='syd-bar-backup-v1')return barBackup(o);
  throw Error('Format de sauvegarde SyD non reconnu.');
 }
 const first=parseCSV(text)[0]||[],headers=first.map(csvHeader);
 if(headers.includes('date')&&headers.includes('entrees')&&headers.includes('total (chf)'))return entryCSV(text);
 if(headers.includes('date soiree')&&headers.includes('produit')&&headers.includes('paiement'))return barCSV(text);
 throw Error('Format CSV non reconnu. Choisis un export des statistiques des entrées ou un export détaillé du bar SyD.');
}
function filtered(source,y){return (source?.sessions||[]).filter(s=>y==='all'||year(s.date)===Number(y)).sort((a,b)=>b.date.localeCompare(a.date));}
function sum(rows){return rows.reduce((a,s)=>({count:a.count+s.count,cents:a.cents+s.cents}),{count:0,cents:0});}
function possibleYears(model){const current=year(today());return [...new Set([current,current-1,...['entry','bar'].flatMap(k=>(model[k]?.sessions||[]).map(s=>year(s.date)))])].sort((a,b)=>b-a);}
function paymentTable(p){return '<div class="arch-pay-table"><div class="arch-table-head"><span>Paiement</span><span>Qté</span><span>Montant</span></div>'+METHODS.map(([k,l])=>'<div><span>'+l+'</span><span>'+n(p[k].count)+'</span><strong>'+chf(p[k].cents)+'</strong></div>').join('')+'</div>';}
function hourChart(hours){
 if(!hours?.length)return '<p class="note">Heures d’arrivée non disponibles dans ce fichier.</p>';
 const max=Math.max(1,...hours.map(x=>x.count)),total=hours.reduce((a,h)=>a+h.count,0);
 const peak=hours.reduce((a,b)=>b.count>a.count?b:a,hours[0]),label=t=>new Date(t).toLocaleTimeString('fr-CH',{hour:'2-digit',minute:'2-digit'});
 const start=hours[0].t,end=hours[hours.length-1].t,span=(end-start)/900000+1;
 const slots=span<=120?Array.from({length:span},(_,i)=>({t:start+i*900000,count:0})):hours.slice();
 if(span<=120){const mapped=new Map(hours.map(h=>[h.t,h.count]));slots.forEach(s=>s.count=mapped.get(s.t)||0);}
 const W=Math.max(300,slots.length*24+20),H=125,slot=(W-20)/slots.length;
 return '<p class="note">Pic : '+esc(label(peak.t))+' · '+n(peak.count)+' entrées ('+n(total)+' horodatées).'+(span>120?' Tranches non vides uniquement.':'')+'</p><div class="arch-chart-scroll" tabindex="0"><svg viewBox="0 0 '+W+' '+H+'" style="min-width:'+W+'px" role="img" aria-label="Entrées par quart d’heure">'+slots.map((x,i)=>{
  const cx=10+(i+.5)*slot,barHeight=85*x.count/max;
  return '<g><title>'+esc(label(x.t)+' : '+x.count+' entrées')+'</title>'+(x.count?'<rect x="'+(cx-slot*.34)+'" y="'+(94-barHeight)+'" width="'+slot*.68+'" height="'+barHeight+'" rx="3" fill="#D6A34D"/><text x="'+cx+'" y="'+(90-barHeight)+'" fill="#F3E9DC" text-anchor="middle" font-size="9">'+x.count+'</text>':'')+
  ((i===0||new Date(x.t).getMinutes()===0&&i>1)&&i%2===0?'<text x="'+cx+'" y="111" fill="#C7AFBE" text-anchor="middle" font-size="9">'+esc(label(x.t))+'</text>':'')+'</g>';
 }).join('')+'</svg></div>';
}
function productTable(rows){
 if(!rows?.length)return '<p class="note">Aucune consommation enregistrée.</p>';
 return '<div class="arch-products">'+rows.slice().sort((a,b)=>b.count-a.count).map(p=>'<div class="arch-product"><div class="arch-product-top"><strong>'+esc(p.name)+'</strong><strong>'+n(p.count)+' · '+chf(p.cents)+'</strong></div><div class="arch-product-methods">'+METHODS.map(([k,l])=>'<span>'+l+' '+n(p.per[k].count)+' · '+chf(p.per[k].cents)+'</span>').join('')+'</div></div>').join('')+'</div>';
}
function cashDetail(s,type){
 if(!s.cash)return '<p class="note">Contrôle de caisse non inclus dans ce CSV.</p>';
 const {opening,counted,gap}=s.cash;
 return '<div class="arch-cash"><span>Fond : '+(opening===null?'—':chf(opening))+'</span><span>Cash encaissé : '+chf(s.per.cash.cents)+'</span><span>Compté : '+(counted===null?'—':chf(counted)+(type==='entry'&&counted===0?' (non confirmé)':''))+'</span><span>Écart : '+(gap===null||!Number.isFinite(gap)?'—':chf(gap))+'</span></div>';
}
function sessionCard(s,type){
 return '<details class="arch-session"><summary><div><strong>'+esc(s.name)+'</strong><small>'+esc(s.date)+' · '+n(s.count)+(type==='entry'?' entrées':' conso.')+'</small></div><strong>'+chf(s.cents)+'</strong></summary><div class="arch-session-body">'+
 paymentTable(s.per)+(type==='entry'?'<p class="note">'+n(s.per.invite.count)+' invité(s)'+(s.reduced===null?'':' · '+n(s.reduced)+' tarif(s) réduit(s)')+'</p><h4>Entrées par quart d’heure</h4>'+hourChart(s.hours):'<h4>Détail par boisson</h4>'+productTable(s.products))+
 '<h4>Contrôle de caisse</h4>'+cashDetail(s,type)+'</div></details>';
}

// Données chiffrées uniquement : une entrée IndexedDB, aucune donnée d’archive dans localStorage.
const DBNAME='syd-encrypted-archives-v1', STORE='vault', KEY='archives';
const ITERATIONS=600000,AAD=new TextEncoder().encode('syd-archives-v1');
async function derive(password,salt){
 const material=await crypto.subtle.importKey('raw',new TextEncoder().encode(password),'PBKDF2',false,['deriveKey']);
 return crypto.subtle.deriveKey({name:'PBKDF2',salt,iterations:ITERATIONS,hash:'SHA-256'},material,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function seal(model,key,salt){
 const iv=crypto.getRandomValues(new Uint8Array(12));
 const ciphertext=await crypto.subtle.encrypt({name:'AES-GCM',iv,additionalData:AAD},key,new TextEncoder().encode(JSON.stringify(model)));
 return {version:1,salt,iv,ciphertext};
}
async function unseal(rec,password){
 if(!rec||rec.version!==1||!(rec.salt instanceof Uint8Array)||rec.salt.length!==16||!(rec.iv instanceof Uint8Array)||rec.iv.length!==12||!(rec.ciphertext instanceof ArrayBuffer))throw Error('Coffre invalide.');
 const key=await derive(password,rec.salt);
 const decrypted=await crypto.subtle.decrypt({name:'AES-GCM',iv:rec.iv,additionalData:AAD},key,rec.ciphertext);
 const model=JSON.parse(new TextDecoder().decode(decrypted));
 if(model?.version!==1||!['entry','bar'].every(k=>model[k]===null||Array.isArray(model[k]?.sessions)))throw Error('Format interne inconnu.');
 return {model,key};
}
function dbOpen(){return new Promise((resolve,reject)=>{
 const req=indexedDB.open(DBNAME,1);
 req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(STORE))req.result.createObjectStore(STORE);};
 req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||Error('Stockage indisponible.'));req.onblocked=()=>reject(Error('Stockage occupé.'));
});}
async function dbGet(){
 const db=await dbOpen();try{return await new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readonly'),req=tx.objectStore(STORE).get(KEY);
  req.onsuccess=()=>resolve(req.result||null);req.onerror=()=>reject(req.error);
 });}finally{db.close();}
}
async function dbPut(rec,expected){
 const db=await dbOpen();try{await new Promise((resolve,reject)=>{
  const tx=db.transaction(STORE,'readwrite'),store=tx.objectStore(STORE),read=store.get(KEY);
  let conflict=false;
  read.onsuccess=()=>{
   const current=read.result||null;
   const matches=expected===null?current===null:!!current&&current.version===expected.version&&current.iv?.length===expected.iv.length&&expected.iv.every((v,i)=>current.iv[i]===v);
   if(!matches){conflict=true;tx.abort();return;}
   store.put(rec,KEY);
  };
  tx.oncomplete=resolve;tx.onerror=()=>reject(tx.error||Error('Stockage indisponible.'));
  tx.onabort=()=>reject(conflict?Error('Le coffre a changé dans un autre onglet. Verrouille puis rouvre la page avant de réimporter.'):tx.error||Error('Sauvegarde interrompue.'));
 });}finally{db.close();}
}

let vaultRecord,storageReady=false,storageError='',archiveModel=null,archiveKey=null,archiveYear=String(year(today())),busy=false,epoch=0,lastTouch=0;
const status=message=>{$('archiveMessage').textContent=message||'';};
function setBusy(value){busy=value;$('archiveUnlock').disabled=value;$('archiveImport').disabled=value;$('archiveLock').disabled=value;}
function showMode(){
 const unlocked=!!archiveModel;
 $('archiveAccess').hidden=unlocked;$('archiveContent').hidden=!unlocked;
 $('archiveCreateFields').hidden=!!vaultRecord;
 $('archiveAccessTitle').textContent=vaultRecord?'Déverrouiller les archives':'Créer ton mot de passe d’archives';
 $('archiveAccessNote').textContent=vaultRecord?'Entre ton mot de passe personnel pour consulter tes archives sur ce téléphone.':'Choisis au moins 12 caractères. Le mot de passe n’est pas conservé et ne peut pas être récupéré. Garde aussi les sauvegardes originales.';
 $('archiveConfirm').required=!vaultRecord;
 $('archiveUnlock').textContent=vaultRecord?'Déverrouiller':'Créer le coffre chiffré';
 $('archiveUnlock').disabled=busy||!storageReady||!!storageError;
 $('archivePassword').autocomplete=vaultRecord?'current-password':'new-password';
 if(storageError)status(storageError);
}
async function prepare(){
 if(storageReady||storageError)return;
 if(!window.crypto?.subtle||!window.indexedDB){storageError='Le coffre chiffré exige un navigateur HTTPS compatible. Aucun historique n’a été enregistré.';showMode();return;}
 try{vaultRecord=await dbGet();storageReady=true;showMode();}catch(_){storageError='Le stockage sécurisé est inaccessible. Aucun historique n’a été modifié.';showMode();}
}
function render(){
 if(!archiveModel)return;
 const years=possibleYears(archiveModel);
 if(archiveYear!=='all'&&!years.includes(Number(archiveYear)))archiveYear=String(year(today()));
 $('archiveYear').innerHTML=years.map(y=>'<option value="'+y+'">'+y+'</option>').join('')+'<option value="all">Toutes les années</option>';
 $('archiveYear').value=archiveYear;
 const e=filtered(archiveModel.entry,archiveYear),b=filtered(archiveModel.bar,archiveYear),es=sum(e),bs=sum(b);
 const metric=(label,val,sub='')=>'<div class="metric"><span>'+label+'</span><strong>'+val+'</strong>'+(sub?'<span>'+sub+'</span>':'')+'</div>';
 $('archiveTotals').innerHTML=archiveModel.entry||archiveModel.bar?'<div class="hero-label">Total des fichiers importés</div><div class="hero-total">'+chf(es.cents+bs.cents)+'</div><div class="summary">'+metric('Entrées',archiveModel.entry?chf(es.cents):'—',archiveModel.entry?n(es.count)+' entrées · '+e.length+' soirées':'Non importé')+metric('Bar',archiveModel.bar?chf(bs.cents):'—',archiveModel.bar?n(bs.count)+' consommations · '+b.length+' soirées':'Non importé')+'</div><p class="note">Les fichiers peuvent couvrir des périodes différentes. Les montants du direct ne sont pas ajoutés.</p>':'<div class="empty">Importe la sauvegarde JSON des entrées et le CSV ou JSON du bar.</div>';
 function section(type,source,rows,label){
  if(!source)return '<section class="card"><h2>'+label+'</h2><p class="note">Aucun fichier importé.</p></section>';
  const warning=source.source==='CSV entrées'?'Soirées archivées uniquement. Le CSV contient les totaux, pas les heures ni le comptage de caisse. Pour le détail complet, importe le JSON.':source.currentExcluded?'Soirées archivées uniquement.':'Le CSV peut inclure une soirée en cours et regroupe les lignes par date et nom.';
  return '<section class="card"><div class="section-head"><h2>'+label+'</h2><span class="muted">'+rows.length+' soirée(s)</span></div><p class="note">'+esc(source.source)+' · importé le '+esc(new Date(source.loadedAt).toLocaleDateString('fr-CH'))+'. '+warning+'</p>'+
    (rows.map(s=>sessionCard(s,type)).join('')||'<p class="note">Aucune soirée pour cette sélection.</p>')+'</section>';
 }
 $('archiveHistory').innerHTML=section('entry',archiveModel.entry,e,'Entrées')+section('bar',archiveModel.bar,b,'Bar');
}
function clearSecrets(){
 epoch++;archiveModel=null;archiveKey=null;$('archiveTotals').innerHTML='';$('archiveHistory').innerHTML='';
 $('archivePassword').value='';$('archiveConfirm').value='';$('archiveImport').value='';showMode();
}
function lock(){if(!archiveModel||busy)return;clearSecrets();status('Archives verrouillées.');}
function touch(){if(archiveModel)lastTouch=Date.now();}
$('archiveAccessForm').addEventListener('submit',async e=>{
 e.preventDefault();if(busy||!storageReady||storageError)return;
 const password=$('archivePassword').value,confirmation=$('archiveConfirm').value;
 $('archivePassword').value='';$('archiveConfirm').value='';
 if(!vaultRecord&&(password.length<12||password!==confirmation)){status('Utilise au moins 12 caractères et confirme le même mot de passe.');return;}
 setBusy(true);status('Ouverture du coffre…');const token=epoch;
 try{
  if(vaultRecord){
   const opened=await unseal(vaultRecord,password);if(token!==epoch)return;
   archiveModel=opened.model;archiveKey=opened.key;
  }else{
   const salt=crypto.getRandomValues(new Uint8Array(16)),key=await derive(password,salt),model=emptyModel(),rec=await seal(model,key,salt);
   await dbPut(rec,null);vaultRecord=rec;if(token!==epoch)return;
   archiveModel=model;archiveKey=key;
  }
  lastTouch=Date.now();status('');showMode();render();
 }catch(_){status(vaultRecord?'Mot de passe incorrect ou coffre inaccessible. Aucune donnée modifiée.':'Impossible de créer le coffre. Aucun historique enregistré.');}
 finally{setBusy(false);showMode();}
});
$('archiveImport').addEventListener('change',async e=>{
 const file=e.target.files?.[0];e.target.value='';
 if(!file||!archiveModel||!archiveKey||busy)return;
 if(file.size>MAX_FILE){status('Fichier trop volumineux (8 Mo maximum).');return;}
 const token=epoch;setBusy(true);status('Lecture du fichier sur ton téléphone…');
 try{
  const parsed=parseImport(await file.text());
  if(token!==epoch||!archiveModel)return;
  const old=archiveModel[parsed.type];
  if(old){
    const label=parsed.type==='entry'?'entrées':'bar';
    const lessDetail=old.source.startsWith('JSON')&&parsed.source.startsWith('CSV')?' Attention : le CSV ne contient pas tous les détails du JSON.':'';
    if(!confirm('Remplacer l’import '+label+' sur ce téléphone ? '+old.sessions.length+' soirée(s) existante(s), '+parsed.sessions.length+' dans le nouveau fichier. Les données des tablettes restent intactes.'+lessDetail)){status('Import annulé.');return;}
  }
  const next={...archiveModel,[parsed.type]:{source:parsed.source,sessions:parsed.sessions,currentExcluded:parsed.currentExcluded,loadedAt:Date.now()}};
  const rec=await seal(next,archiveKey,vaultRecord.salt);
  await dbPut(rec,vaultRecord);vaultRecord=rec;
  if(token!==epoch)return;
  archiveModel=next;touch();render();status('Import réussi : '+parsed.sessions.length+' soirée(s). Copie chiffrée sur ce téléphone.');
 }catch(error){status('Import impossible : '+(error instanceof Error?error.message:'fichier invalide.')+' Aucun historique importé n’a été effacé.');}
 finally{setBusy(false);showMode();}
});
$('archiveYear').addEventListener('change',e=>{archiveYear=e.target.value;touch();render();});
$('archiveLock').addEventListener('click',lock);
function selectTab(next){
 const archive=next==='archive';$('archivePanel').hidden=!archive;$('app').hidden=archive;$('pairPanel').hidden=archive;$('pairToggle').hidden=archive;
 $('tabDirect').setAttribute('aria-pressed',String(!archive));$('tabArchives').setAttribute('aria-pressed',String(archive));
 if(archive){prepare();touch();showMode();if(archiveModel)render();}
 else if(archiveModel||busy){clearSecrets();status('Archives verrouillées.');}
}
$('tabDirect').addEventListener('click',()=>selectTab('direct'));
$('tabArchives').addEventListener('click',()=>selectTab('archive'));
$('archivePanel').addEventListener('pointerdown',touch);$('archivePanel').addEventListener('keydown',touch);
setInterval(()=>{if(archiveModel&&!busy&&Date.now()-lastTouch>5*60000)lock();},15000);
document.addEventListener('visibilitychange',()=>{if(!document.hidden&&archiveModel&&!busy&&Date.now()-lastTouch>5*60000)lock();});
window.addEventListener('pagehide',()=>{if(archiveModel||busy)clearSecrets();});
showMode();
})();
