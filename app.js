const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const KEY='shuangfa_payment_v52_rc',BACKUP_KEY='shuangfa_payment_v52_rc_snaps',SETTINGS_KEY='shuangfa_payment_v52_rc_settings';
const MASTER_VENDORS=[];
const defaults={vendors:structuredClone(MASTER_VENDORS),vendorCatalogCleared:false,banks:['彰化銀行','板信銀行'],methods:['現金','支票','郵寄支票','轉帳','匯款'],checks:{'彰化銀行':[],'板信銀行':[]},payments:[]};
let db=load(),settings=loadSettings(),draft={},invoicePhotos=[],checkPhoto='',signatureData='',drawing=false,lastPoint=null,history=['home'],lastId='',currentDetailId='',isSaving=false,hasSignature=false;
let storageMode='local';
let mailBatchSession={ids:[],stickerNumber:'',mailDate:'',expectedCount:0};
function load(){try{const n=JSON.parse(localStorage.getItem(KEY)||'null');if(n)return migrate(n)}catch{}return structuredClone(defaults)}
const IDB_NAME='shuangfa_payment_media_v1_rc',IDB_STORE='database',IDB_DATA_KEY='db',IDB_BACKUP_KEY='latest-full-backup',IDB_VERIFY_PREFIX='verify-payment:',INTERNAL_BACKUP_FALLBACK_KEY='shuangfa_latest_full_backup';
const LOCAL_SAFE_BYTES=Math.floor(1.5*1024*1024); // 預留 Safari localStorage 空間；影像資料偏大就提前切換 IndexedDB。
function openAppDB(){return new Promise((resolve,reject)=>{if(!('indexedDB' in window))return reject(new Error('此瀏覽器不支援 IndexedDB'));const req=indexedDB.open(IDB_NAME,1);req.onupgradeneeded=()=>{if(!req.result.objectStoreNames.contains(IDB_STORE))req.result.createObjectStore(IDB_STORE)};req.onsuccess=()=>resolve(req.result);req.onerror=()=>reject(req.error||new Error('IndexedDB 開啟失敗'));req.onblocked=()=>reject(new Error('IndexedDB 目前被其他分頁占用，請關閉其他系統分頁後再試'))})}
function closeAppDB(idb){try{idb?.close()}catch{}}
function idbTransactionError(tx,fallback){return tx?.error||new Error(fallback)}
async function readIndexedDBEntry(key=IDB_DATA_KEY){const idb=await openAppDB();return new Promise((resolve,reject)=>{let settled=false;const finish=(fn,value)=>{if(settled)return;settled=true;clearTimeout(timer);closeAppDB(idb);fn(value)};const timer=setTimeout(()=>finish(reject,new Error('IndexedDB 讀取逾時，請重新整理後再試')),10000);try{const tx=idb.transaction(IDB_STORE,'readonly'),req=tx.objectStore(IDB_STORE).get(key);req.onsuccess=()=>finish(resolve,req.result||null);req.onerror=()=>finish(reject,req.error||new Error('IndexedDB 讀取失敗'));tx.onerror=()=>finish(reject,idbTransactionError(tx,'IndexedDB 讀取交易失敗'));tx.onabort=()=>finish(reject,idbTransactionError(tx,'IndexedDB 讀取交易已中止'))}catch(error){finish(reject,error)}})}
function unwrapIndexedDBEntry(entry){if(entry&&entry.schemaVersion===2&&entry.data&&typeof entry.data==='object')return{data:entry.data,savedAt:entry.savedAt||''};return{data:entry,savedAt:entry?.updatedAt||''}}
async function readFromIndexedDB(key=IDB_DATA_KEY){const entry=unwrapIndexedDBEntry(await readIndexedDBEntry(key));return entry.data||null}
function paymentEvidenceMarker(payment){
  if(!payment)return null;
  return {
    id:String(payment.id||''),
    clientSaveToken:String(payment.clientSaveToken||''),
    vendorCode:String(payment.vendorCode||''),
    amountPaid:Number(payment.amountPaid||0),
    invoiceCount:(payment.invoicePhotos||[]).length,
    invoiceBytes:(payment.invoicePhotos||[]).reduce((sum,item)=>sum+String(item||'').length,0),
    checkPhotoBytes:String(payment.checkPhoto||'').length,
    signatureBytes:String(payment.signatureData||'').length
  };
}
function samePaymentEvidenceMarker(a,b){
  if(!a||!b)return false;
  return ['id','clientSaveToken','vendorCode','amountPaid','invoiceCount','invoiceBytes','checkPhotoBytes','signatureBytes'].every(key=>String(a[key]??'')===String(b[key]??''));
}
async function writeToIndexedDB(value,key=IDB_DATA_KEY,verifyPaymentId=''){const idb=await openAppDB();return new Promise((resolve,reject)=>{let settled=false;const finish=(fn,value)=>{if(settled)return;settled=true;clearTimeout(timer);closeAppDB(idb);fn(value)};const timer=setTimeout(()=>finish(reject,new Error('IndexedDB 儲存逾時，請確認手機儲存空間後再試')),30000);try{const tx=idb.transaction(IDB_STORE,'readwrite'),store=tx.objectStore(IDB_STORE);tx.oncomplete=()=>finish(resolve,true);tx.onerror=()=>finish(reject,idbTransactionError(tx,'IndexedDB 儲存失敗'));tx.onabort=()=>finish(reject,idbTransactionError(tx,'IndexedDB 儲存交易已中止'));
  // 不再先 structuredClone 整個資料庫；IndexedDB 自己會複製，避免兩張照片時記憶體瞬間變成兩倍。
  store.put({schemaVersion:2,savedAt:new Date().toISOString(),data:value},key);
  if(verifyPaymentId){const payment=(value?.payments||[]).find(item=>item.id===verifyPaymentId);const marker=paymentEvidenceMarker(payment);if(marker)store.put({...marker,savedAt:new Date().toISOString()},IDB_VERIFY_PREFIX+verifyPaymentId)}
}catch(error){finish(reject,error)}})}
async function hydrateFromIndexedDB(){try{const entry=unwrapIndexedDBEntry(await readIndexedDBEntry(IDB_DATA_KEY)),stored=entry.data;if(!stored||!Array.isArray(stored.payments))return false;let localRaw=null;try{localRaw=JSON.parse(localStorage.getItem(KEY)||'null')}catch{}const localDb=localRaw?migrate(localRaw):null;const localAt=Date.parse(localDb?.updatedAt||'')||0,idbAt=Date.parse(entry.savedAt||stored.updatedAt||'')||0;const useIndexed=!localDb||(idbAt&&idbAt>localAt)||(!localAt&&stored.payments.length>localDb.payments.length);if(!useIndexed)return false;db=migrate(stored);storageMode='indexeddb';renderLists?.();renderDue?.();runSearch?.();renderStorageStatus?.();return true}catch(error){console.warn('IndexedDB 還原略過',error)}return false}
function isCheckMethod(method){return ['支票','郵寄支票'].includes(String(method||''))}
function isPartCheckType(type){return ['支票','郵寄支票','客票','雙發支票'].includes(String(type||''))}
function normalizePaymentPart(raw,index=0){
  const part=raw&&typeof raw==='object'?raw:{};
  const type=String(part.type||part.method||'現金');
  return {
    ...part,
    id:String(part.id||`part-${index+1}`),
    type,
    amount:Math.max(0,numericOr(part.amount??part.amountPaid,0)),
    bank:String(part.bank||''),
    checkNumber:isPartCheckType(type)?formatCheckNo(part.checkNumber||''):'',
    checkDueDate:String(part.checkDueDate||''),
    transferDate:String(part.transferDate||''),
    mailTotalCount:Math.max(1,Math.floor(numericOr(part.mailTotalCount,1))),
    mailStickerNumber:String(part.mailStickerNumber||''),
    mailDate:String(part.mailDate||'')
  };
}
function paymentPartsOf(p){
  if(Array.isArray(p?.paymentParts)&&p.paymentParts.length)return p.paymentParts;
  if(!p)return [];
  return [normalizePaymentPart({type:p.method||'現金',amount:p.amountPaid,bank:p.bank,checkNumber:p.checkNumber,checkDueDate:p.checkDueDate,transferDate:p.transferDate,mailTotalCount:p.mailTotalCount,mailStickerNumber:p.mailStickerNumber,mailDate:p.mailDate})];
}
function paymentPartLabel(part,includeAmount=true){
  const p=normalizePaymentPart(part),detail=[];
  if(p.bank)detail.push(p.bank);
  if(p.checkNumber)detail.push(formatCheckNo(p.checkNumber));
  if(includeAmount&&p.checkDueDate)detail.push(`到期 ${p.checkDueDate}`);
  if(includeAmount&&p.transferDate)detail.push(`日期 ${p.transferDate}`);
  const base=[p.type,...detail].filter(Boolean).join('｜');
  return includeAmount?`${base} $${money(p.amount)}`:base;
}
function paymentMethodSummary(p){
  if(p?.method==='混合付款')return paymentPartsOf(p).map(part=>paymentPartLabel(part,true)).join(' ＋ ')||'多種付款';
  return p?.method||'付款方式未設定';
}
function hasCheckInstrument(p){return isCheckMethod(p?.method)||paymentPartsOf(p).some(part=>isPartCheckType(part.type))}
function parseStoredMonths(value){
  const text=String(value||''),found=[];
  for(const match of text.matchAll(/(20\d{2})\s*年\s*(\d{1,2})\s*月/g)){const m=`${match[1]}-${String(Number(match[2])).padStart(2,'0')}`;if(/^20\d{2}-\d{2}$/.test(m)&&!found.includes(m))found.push(m)}
  for(const match of text.matchAll(/(20\d{2})-(\d{1,2})/g)){const m=`${match[1]}-${String(Number(match[2])).padStart(2,'0')}`;if(!found.includes(m))found.push(m)}
  return found.sort();
}
function localDate(value=new Date()){const d=value instanceof Date?value:new Date(value);if(Number.isNaN(d.getTime()))return '';const z=n=>String(n).padStart(2,'0');return `${d.getFullYear()}-${z(d.getMonth()+1)}-${z(d.getDate())}`}
function numericOr(value,fallback=0){const n=Number(value);return Number.isFinite(n)?n:fallback}
function paymentDate(p){return localDate(p?.createdAt||p?.date||'')||String(p?.date||'').slice(0,10)||'—'}
function normalizePayment(raw,index){
  const p=raw&&typeof raw==='object'?raw:{};
  const amountDue=Math.max(0,numericOr(p.amountDue??p.gross??p.paymentAmount,0));
  const paymentParts=Array.isArray(p.paymentParts)?p.paymentParts.map(normalizePaymentPart):[];
  const amountPaid=Math.max(0,numericOr(p.amountPaid??p.net??p.paymentAmount,paymentParts.reduce((sum,part)=>sum+part.amount,0)));
  const taxPaid=Math.max(0,numericOr(p.taxPaid??p.taxAmount,0));
  const method=String(p.method||'現金');
  const months=Array.isArray(p.months)&&p.months.length?p.months.map(normalizeMonthValue).filter(Boolean):parseStoredMonths(p.month);
  const createdAt=p.createdAt||p.created_at||new Date().toISOString();
  return {
    ...p,
    id:String(p.id||`legacy-${index+1}`),
    serial:String(p.serial||`LEGACY-${String(index+1).padStart(4,'0')}`),
    vendorCode:String(p.vendorCode||''),
    vendor:String(p.vendor||''),
    method,
    month:months.length?formatMonthsLabel(months):String(p.month||''),
    months,
    paymentParts,
    amountDue,
    rate:numericOr(p.rate,100),
    rate2:numericOr(p.rate2,100),
    rate3:numericOr(p.rate3,100),
    taxPaid,
    amountPaid,
    calculatedPaid:numericOr(p.calculatedPaid,amountPaid),
    deductionAmount:Math.max(0,numericOr(p.deductionAmount??p.deductionTotal,Math.max(0,amountDue-Math.max(0,amountPaid-taxPaid)))),
    deductionNote:String(p.deductionNote||''),
    checkNumber:isCheckMethod(method)?formatCheckNo(p.checkNumber||''):'',
    checkAmount:Math.max(0,numericOr(p.checkAmount,amountPaid)),
    invoicePhotos:Array.isArray(p.invoicePhotos)?p.invoicePhotos.filter(Boolean):[],
    checkPhoto:String(p.checkPhoto||''),
    signatureData:String(p.signatureData||p.signature||''),
    mailTotalCount:Math.max(1,Math.floor(numericOr(p.mailTotalCount,1))),
    mailStickerNumber:String(p.mailStickerNumber||''),
    mailDate:String(p.mailDate||''),
    transferDate:String(p.transferDate||''),
    status:String(p.status||statusFor({...p,method})),
    createdAt
  };
}
function migrate(input){
  const base=structuredClone(defaults),source=input&&typeof input==='object'?input:{};
  const n={...base,...source,checks:{...base.checks,...(source.checks||{})}};
  if(n.vendors?.length&&typeof n.vendors[0]==='string')n.vendors=n.vendors.map((name,i)=>({code:String(3000+i),name}));
  const existing=Array.isArray(n.vendors)?n.vendors:[];
  const vendorMap=new Map(source.vendorCatalogCleared===true?[]:MASTER_VENDORS.map(v=>[String(v.code),{...v}]));
  existing.forEach(v=>{if(v&&v.code&&v.name)vendorMap.set(String(v.code),{code:String(v.code),name:String(v.name)})});
  n.vendors=[...vendorMap.values()].sort((a,b)=>String(a.code).localeCompare(String(b.code),'zh-Hant',{numeric:true}));
  n.vendorCatalogCleared=source.vendorCatalogCleared===true;
  n.methods=[...new Set(['現金','支票','郵寄支票','轉帳','匯款',...(Array.isArray(n.methods)?n.methods:[])])];
  Object.keys(n.checks||{}).forEach(bank=>{n.checks[bank]=Array.isArray(n.checks[bank])?n.checks[bank].filter(Boolean).map(x=>({...x,number:formatCheckNo(x.number)})):[]});
  n.payments=Array.isArray(n.payments)?n.payments.map(normalizePayment):[];
  n.auditLogs=Array.isArray(n.auditLogs)?n.auditLogs:[];
  n.correctionLogs=Array.isArray(n.correctionLogs)?n.correctionLogs:[];
  n.payments.forEach(p=>{
    const companyParts=p.method==='混合付款'?paymentPartsOf(p).filter(part=>part.type==='雙發支票'):(isCheckMethod(p.method)?[normalizePaymentPart(p)]:[]);
    companyParts.forEach(part=>{if(!part.checkNumber||!part.bank)return;n.checks[part.bank]??=[];const number=formatCheckNo(part.checkNumber);let item=n.checks[part.bank].find(x=>formatCheckNo(x.number)===number);if(p.status!=='作廢'){if(!item){item={number,status:'已使用',dueDate:part.checkDueDate||'',paymentId:p.id};n.checks[part.bank].push(item)}else Object.assign(item,{number,status:'已使用',dueDate:part.checkDueDate||item.dueDate||'',paymentId:p.id})}});
  });
  return n;
}
function loadSettings(){const base={autoBackup:true,systemName:'雙發付款管理系統',homeLabels:{payment:'新增付款',settlement:'查詢付款資料',reminder:'支票管理',report:'報表中心'}};try{let current=JSON.parse(localStorage.getItem(SETTINGS_KEY)||'null');if(!current||typeof current!=='object')current={};const migrationMark='shuangfa_payment_v52_rc_settings_migrated';try{const old=JSON.parse(localStorage.getItem('shuangfa_payment_v52_settings')||'null');const carry=['systemName','homeLabels','autoBackup','voiceEnabled','voiceErrors','voiceSuccess','voiceBackup','voiceDue','voiceVolume','voiceRate','loginSoundEnabled','loginWelcomeText','loginPlayMode','loginMusicData','loginMusicName','logoutSoundEnabled','logoutSoundMode','logoutFarewellText','logoutPlayMode','logoutMusicData','logoutMusicName'];let copied=false;if(old&&typeof old==='object')carry.forEach(key=>{if(current[key]===undefined&&old[key]!==undefined){current[key]=old[key];copied=true}});if(copied||!localStorage.getItem(migrationMark))localStorage.setItem(SETTINGS_KEY,JSON.stringify(current));localStorage.setItem(migrationMark,'1')}catch(error){console.warn('RC 語音設定移轉略過',error)}return {...base,...current,homeLabels:{...base.homeLabels,...(current.homeLabels||{})}}}catch{return base}}
function save(){
  db.updatedAt=new Date().toISOString();
  if(storageMode==='indexeddb'){const pending=writeToIndexedDB(db);pending.catch(error=>console.error('IndexedDB 儲存失敗',error));return pending}
  const payload=JSON.stringify(db);
  try{
    localStorage.setItem(KEY,payload);
    // 寫入後立刻讀回驗證，避免 Safari 看似成功但實際未保存完整資料。
    const verified=JSON.parse(localStorage.getItem(KEY)||'null');
    if(!verified||!Array.isArray(verified.payments)||verified.payments.length!==db.payments.length){
      throw new Error('付款資料驗證失敗，請重新儲存');
    }
  }catch(err){
    if(err?.name==='QuotaExceededError'||err?.code===22)throw Object.assign(new Error('STORAGE_QUOTA'),{code:'STORAGE_QUOTA'});
    throw err;
  }
  // 只保留兩份精簡快照，避免照片與簽名反覆複製造成 Safari 儲存空間爆滿。
  try{
    const a=JSON.parse(localStorage.getItem(BACKUP_KEY)||'[]');
    const slim=structuredClone(db);
    slim.payments=(slim.payments||[]).map(x=>({...x,invoicePhotos:[],checkPhoto:'',signatureData:''}));
    a.unshift({at:new Date().toISOString(),data:slim});
    localStorage.setItem(BACKUP_KEY,JSON.stringify(a.slice(0,2)));
  }catch{}
  return true;
}
function saveSettings(){localStorage.setItem(SETTINGS_KEY,JSON.stringify(settings))}
function getSystemName(){return String(settings.systemName||'雙發付款管理系統').trim()||'雙發付款管理系統'}
function applySystemName(){const name=getSystemName();const h=$('#systemNameHeader');if(h)h.textContent=name;document.title=`${name} V8.3 Build 0331・報表配色及支票金額統計版・測試免授權版`;const loginTitle=document.querySelector('#loginSystemName');if(loginTitle)loginTitle.textContent=name;const apple=document.querySelector('meta[name="apple-mobile-web-app-title"]');if(apple)apple.setAttribute('content',name.slice(0,12))}
function applyHomeLabels(){const d={payment:'新增付款',settlement:'查詢付款資料',reminder:'支票管理',report:'報表中心'},x={...d,...(settings.homeLabels||{})};$$('[data-home-label]').forEach(el=>el.textContent=x[el.dataset.homeLabel]||d[el.dataset.homeLabel]);const hero=$('#homeHeroTitle');if(hero)hero.textContent=[x.payment,x.settlement,x.reminder,x.report].join('、')}
function esc(s){return String(s??'').replace(/[&<>"']/g,m=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[m]))}
function formatCheckNo(v){const raw=String(v||'').trim().toUpperCase().replace(/[－–—]/g,'-').replace(/\s+/g,'');const m=raw.match(/^([A-Z]+)-?(\d+)$/);return m?`${m[1]}-${m[2]}`:raw}
function money(n){return Number(n||0).toLocaleString('zh-TW')}
function toast(m){const t=$('#toast');t.textContent=m;t.classList.add('show');setTimeout(()=>t.classList.remove('show'),2200)}
function speak(text){try{if(!('speechSynthesis'in window))return;window.speechSynthesis.cancel();const u=new SpeechSynthesisUtterance(text);u.lang='zh-TW';u.rate=.92;u.volume=1;window.speechSynthesis.speak(u)}catch(e){console.warn('語音提醒失敗',e)}}
function dataBytes(v){return new Blob([String(v||'')]).size}
function dbSizeBytes(){try{return dataBytes(JSON.stringify(db))}catch{return 0}}
function fmtSize(n){if(n<1024)return n+' B';if(n<1048576)return (n/1024).toFixed(1)+' KB';return (n/1048576).toFixed(1)+' MB'}
function imageToCompressed(data,max=1100,quality=.68){return new Promise(resolve=>{if(!data||!String(data).startsWith('data:image'))return resolve(data||'');const im=new Image();im.onload=()=>{try{const scale=Math.min(1,max/Math.max(im.width,im.height)),cv=document.createElement('canvas');cv.width=Math.max(1,Math.round(im.width*scale));cv.height=Math.max(1,Math.round(im.height*scale));const c=cv.getContext('2d');if(!c)throw 0;c.fillStyle='#fff';c.fillRect(0,0,cv.width,cv.height);c.imageSmoothingEnabled=true;c.imageSmoothingQuality='medium';c.drawImage(im,0,0,cv.width,cv.height);let out='';try{out=cv.toDataURL('image/webp',quality)}catch{}if(!out||out==='data:,')out=cv.toDataURL('image/jpeg',quality);resolve(out&&out!=='data:,'?out:data)}catch{resolve(data)}};im.onerror=()=>resolve(data);im.src=data})}
async function optimizeStoredPhotos(){let changed=0;for(const p of db.payments||[]){const old=[...(p.invoicePhotos||[])];const newer=[];for(const x of old){const y=await imageToCompressed(x,1000,.62);if(y&&y.length<x.length)changed++;newer.push(y)}p.invoicePhotos=newer;if(p.checkPhoto){const y=await imageToCompressed(p.checkPhoto,1100,.64);if(y.length<p.checkPhoto.length)changed++;p.checkPhoto=y}if(p.signatureData){const y=await imageToCompressed(p.signatureData,800,.68);if(y.length<p.signatureData.length)changed++;p.signatureData=y}}return changed}
async function saveWithStorageRecovery(currentId){
  // Build 0324：有兩張照片＋簽名時直接走 IndexedDB，並避免整個資料庫重複複製／讀回造成卡住。
  db.updatedAt=new Date().toISOString();
  const newest=currentId?(db.payments||[]).find(item=>item.id===currentId):(db.payments?.[0]||null);
  const newestEvidenceCount=(newest?.invoicePhotos?.length||0)+(newest?.checkPhoto?1:0)+(newest?.signatureData?1:0);
  if(storageMode==='indexeddb')return writeToIndexedDB(db,IDB_DATA_KEY,currentId||'');
  if(storageMode==='local'&&(newestEvidenceCount>=2||dbSizeBytes()>=LOCAL_SAFE_BYTES)){
    try{
      await writeToIndexedDB(db,IDB_DATA_KEY,currentId||'');
      storageMode='indexeddb';
      renderStorageStatus();
      return true;
    }catch(idbEarlyError){
      console.warn('提前切換 IndexedDB 失敗，改走一般保存流程',idbEarlyError);
    }
  }
  try{
    return await save();
  }catch(err){
    if(err?.code!=='STORAGE_QUOTA'&&err?.message!=='STORAGE_QUOTA')throw err;
    try{
      await writeToIndexedDB(db,IDB_DATA_KEY,currentId||'');
      storageMode='indexeddb';
      renderStorageStatus();
      toast('照片較多，已改用安全資料庫保存');
      return true;
    }catch(idbError){
      console.warn('IndexedDB 首次保存失敗，縮小影像後再試',idbError);
      const changed=await optimizeStoredPhotos();
      try{
        await writeToIndexedDB(db,IDB_DATA_KEY,currentId||'');
        storageMode='indexeddb';
        renderStorageStatus();
        if(changed)toast(`已縮小 ${changed} 份照片或簽名並完成儲存`);
        return true;
      }catch(finalError){
        console.error('IndexedDB 儲存失敗',finalError);
        alert('照片與簽名尚未存入。請不要重複按儲存，先回上一頁確認照片後再試；原有付款資料不會被刪除。');
        throw new Error('照片與簽名儲存失敗，原資料已保留。');
      }
    }
  }
}
async function readPersistedDatabase(){const raw=storageMode==='indexeddb'?await readFromIndexedDB(IDB_DATA_KEY):JSON.parse(localStorage.getItem(KEY)||'null');if(!raw||!Array.isArray(raw.payments))throw new Error('找不到已保存的付款資料');return migrate(raw)}
async function saveAndVerifyDatabase(){await saveWithStorageRecovery();const expected=fullDatabaseEvidenceShape(db),saved=await readPersistedDatabase();if(fullDatabaseEvidenceShape(saved)!==expected)throw new Error('資料保存完整性驗證失敗');return saved}
async function restoreDatabaseSnapshot(snapshot){db=snapshot;try{if(storageMode==='indexeddb')await writeToIndexedDB(db);else localStorage.setItem(KEY,JSON.stringify(db))}catch(error){console.error('資料回復失敗',error)}}
async function persistDatabaseSafely(snapshot,message='資料保存失敗，原資料已保留。'){try{db=await saveAndVerifyDatabase();return true}catch(error){await restoreDatabaseSnapshot(snapshot);console.error(message,error);toast(message);return false}}
async function compressAllPhotosSafely(){if(!confirm('系統只會壓縮照片容量，不會刪除任何請款單、支票照片或簽名。確定開始？'))return;const before=dbSizeBytes();try{const changed=await optimizeStoredPhotos();await saveAndVerifyDatabase();const after=dbSizeBytes();renderStorageStatus();const saved=Math.max(0,before-after);toast(`已壓縮 ${changed} 份照片，沒有刪除資料`);window.shuangfaSpeak?window.shuangfaSpeak('照片壓縮完成，所有照片均已保留。','success'):speak('照片壓縮完成，所有照片均已保留。');alert(`壓縮完成。\n處理照片：${changed} 份\n節省空間：約 ${fmtSize(saved)}\n所有照片與簽名均完整保留。`)}catch(e){console.error('照片壓縮保存失敗',e);alert('照片壓縮後保存失敗，原有資料仍保留。請先完整備份，再清理手機空間後重試。')}}
function renderStorageStatus(){const el=$('#storageStatus');if(!el||!$('#settings')?.classList.contains('active'))return;const bytes=dbSizeBytes();let photos=0;(db.payments||[]).forEach(p=>photos+=(p.invoicePhotos||[]).length+(p.checkPhoto?1:0)+(p.signatureData?1:0));el.innerHTML=`目前資料量：<b>${fmtSize(bytes)}</b><br>手機內照片與簽名：<b>${photos} 份</b><br><small>所有照片永久保留。空間不足時只會壓縮，不會自動刪除。</small>`}
const titles={home:'首頁',vendor:'新增付款',payment:'付款資料',method:'付款方式',bank:'選擇銀行',check:'支票／轉帳資料',photos:'拍照存證',signature:'廠商簽名',confirm:'確認資料',done:'完成',search:'查詢付款',detail:'付款明細',checks:'支票管理',report:'報表中心',vendors:'廠商基本資料',settings:'系統設定',todayMail:'本日郵寄清單'};
function show(id,push=true){const previous=$('.page.active')?.id||'';if(previous==='signature'&&id!=='signature')leaveSignaturePage();$$('.page').forEach(p=>p.classList.toggle('active',p.id===id));$('#pageTitle').textContent=titles[id]||'';$('#backBtn').classList.toggle('hidden',id==='home');$('#homeBtn').classList.toggle('hidden',id==='home');if(push&&history.at(-1)!==id)history.push(id);scrollTo(0,0);if(id==='signature')setTimeout(sizeCanvas,80);if(id==='payment')updatePaymentVendorInfo();if(id==='search')runSearch();if(id==='checks')renderChecks();if(id==='report')renderReportControls();if(id==='settings')renderSettings();if(id==='vendors')renderVendorManager();if(id==='vendor')renderLists()}
$('#backBtn').onclick=()=>{history.pop();show(history.at(-1)||'home',false)};$('#homeBtn').onclick=()=>{history=['home'];show('home',false)};$$('[data-go]').forEach(b=>b.onclick=()=>{const id=b.dataset.go;if(id==='vendor')start();show(id)});
function vendorLabel(v){return `${v.code}－${v.name}`}
function findVendor(code){return db.vendors.find(v=>String(v.code)===String(code))}
function renderLists(){const el=$('#vendorOptions');if(el)el.innerHTML=db.vendors.slice().sort((a,b)=>String(a.code).localeCompare(String(b.code),'zh-Hant',{numeric:true})).map(v=>`<option value="${esc(vendorLabel(v))}"></option>`).join('')}
function resolveVendorInput(raw){const q=String(raw||'').trim();if(!q)return null;const normalized=q.replace(/[－–—-]/g,' ').replace(/\s+/g,' ').trim().toLowerCase();let v=db.vendors.find(v=>vendorLabel(v).toLowerCase()===q.toLowerCase()||String(v.code).toLowerCase()===q.toLowerCase()||String(v.name).toLowerCase()===q.toLowerCase());if(v)return v;const matches=db.vendors.filter(v=>`${v.code} ${v.name}`.toLowerCase().includes(normalized));return matches.length===1?matches[0]:null}
let selectedPayMonths=[];
function normalizeMonthValue(v){return /^\d{4}-\d{2}$/.test(String(v||''))?String(v):''}
function formatMonthLabel(v){const m=normalizeMonthValue(v);if(!m)return String(v||'');const [y,mo]=m.split('-');return `${y}年${Number(mo)}月`}
function monthIndex(v){const m=normalizeMonthValue(v);if(!m)return -1;const [y,mo]=m.split('-').map(Number);return y*12+mo-1}
function monthFromIndex(index){const y=Math.floor(index/12),mo=(index%12)+1;return `${y}-${String(mo).padStart(2,'0')}`}
function monthsInRange(start,end=start){const a=monthIndex(start),b=monthIndex(end);if(a<0||b<0||b<a)return [];return Array.from({length:b-a+1},(_,i)=>monthFromIndex(a+i))}
function formatMonthsLabel(values){
  const months=[...new Set((values||[]).map(normalizeMonthValue).filter(Boolean))].sort();
  if(!months.length)return '';
  const groups=[];let start=months[0],previous=months[0];
  for(const current of months.slice(1)){
    if(monthIndex(current)!==monthIndex(previous)+1){groups.push([start,previous]);start=current}
    previous=current;
  }
  groups.push([start,previous]);
  return groups.map(([a,b])=>{
    const [ay,am]=a.split('-').map(Number),[by,bm]=b.split('-').map(Number);
    if(a===b)return formatMonthLabel(a);
    if(ay===by)return `${ay}年${am}-${bm}月`;
    return `${ay}年${am}月-${by}年${bm}月`;
  }).join('、');
}
function renderSelectedPayMonths(){
  const box=$('#selectedPayMonths');if(!box)return;
  box.innerHTML=selectedPayMonths.length?selectedPayMonths.map((m,i)=>`<button type="button" class="month-chip" data-remove-month="${i}">${esc(formatMonthLabel(m))}<span>×</span></button>`).join(''):'<span class="month-empty">尚未選擇月份</span>';
  $$('[data-remove-month]').forEach(b=>b.onclick=()=>{selectedPayMonths.splice(Number(b.dataset.removeMonth),1);renderSelectedPayMonths()});
}
function addSelectedPayMonth(value,showMessage=true){
  const m=normalizeMonthValue(value);if(!m){if(showMessage)toast('請先選擇收款月份');return false}
  if(!selectedPayMonths.includes(m))selectedPayMonths.push(m);
  selectedPayMonths.sort();renderSelectedPayMonths();return true;
}
function addSelectedPayMonthRange(start,end=start,showMessage=true){
  const first=normalizeMonthValue(start),last=normalizeMonthValue(end||start);
  if(!first||!last){if(showMessage)toast('請選擇起始月份');return false}
  if(monthIndex(last)<monthIndex(first)){if(showMessage)toast('結束月份不可早於起始月份');return false}
  monthsInRange(first,last).forEach(m=>addSelectedPayMonth(m,false));
  renderSelectedPayMonths();return true;
}
$('#addPayMonth')?.addEventListener('click',()=>{if(addSelectedPayMonthRange($('#payMonth').value,$('#payMonthEnd')?.value||$('#payMonth').value)){$('#payMonth').value='';if($('#payMonthEnd'))$('#payMonthEnd').value=''}});
function start(){draft={clientSaveToken:(crypto.randomUUID?crypto.randomUUID():`${Date.now()}-${Math.random()}`)};invoicePhotos=[];checkPhoto='';signatureData='';hasSignature=false;isSaving=false;selectedPayMonths=[];resetSignatureStep();const saveBtn=$('#saveBtn');if(saveBtn){saveBtn.disabled=false;saveBtn.textContent='確認存檔'}$('#vendorInput').value='';if($('#manualCheckNumber'))$('#manualCheckNumber').value='';$('#payMonth').value=localDate().slice(0,7);if($('#payMonthEnd'))$('#payMonthEnd').value='';renderSelectedPayMonths();$('#amountDue').value='';renderBillItems([{amount:0,priceType:'discountable',taxType:'included'}]);$('#rate').value='100';if($('#rate2'))$('#rate2').value='100';if($('#rate3'))$('#rate3').value='100';if($('#taxPaid'))$('#taxPaid').value='0';$('#roundMode').value='none';$('#amountPaid').dataset.manual='';$('#amountPaid').value='';$('#deductionAmount').value='0';$('#deductionNote').value='';renderPhotos();updateCalculation()}
function updatePaymentVendorInfo(){const el=$('#paymentVendorName');if(!el)return;const vendor=[draft.vendorCode||'',draft.vendor||''].filter(Boolean).join(' ');el.textContent=vendor||'尚未選擇廠商'}
$('#vendorNext').onclick=()=>{const raw=$('#vendorInput').value;const v=resolveVendorInput(raw);if(!v)return toast('找不到唯一廠商，請輸入完整代號、名稱，或從建議清單點選');$('#vendorInput').value=vendorLabel(v);draft.vendorCode=v.code;draft.vendor=v.name;updatePaymentVendorInfo();show('payment')};$('#quickAddVendor').onclick=()=>show('vendors');
function calculateDiscountBase(due,rate1,rate2=100,rate3=100){return Math.max(0,Number(due||0)*(Number(rate1||0)/100)*(Number(rate2||0)/100)*(Number(rate3||0)/100))}
function billItems(){return [...document.querySelectorAll('.bill-item')].map(el=>({amount:Math.max(0,Number(el.querySelector('[data-bill="amount"]').value||0)),priceType:el.querySelector('[data-bill="priceType"]').value,taxType:el.querySelector('[data-bill="taxType"]').value}))}
function renderBillItems(items=[{amount:0,priceType:'discountable',taxType:'included'}]){const box=$('#billItems');if(!box)return;box.innerHTML=items.map((item,i)=>`<div class="bill-item"><div class="bill-item-title">商品 ${i+1}<button type="button" class="bill-remove" data-remove-bill="${i}">移除</button></div><label>金額<input data-bill="amount" type="number" min="0" step="1" inputmode="numeric" value="${item.amount||''}" placeholder="輸入帳單金額"></label><label>價格類型<select data-bill="priceType"><option value="discountable" ${item.priceType!=='cash'?'selected':''}>可折扣價</option><option value="cash" ${item.priceType==='cash'?'selected':''}>現金價（不折扣）</option></select></label><label>稅別<select data-bill="taxType"><option value="included" ${item.taxType!=='exclusive'?'selected':''}>含稅</option><option value="exclusive" ${item.taxType==='exclusive'?'selected':''}>未稅（加 5%）</option><option value="noinvoice" ${item.taxType==='noinvoice'?'selected':''}>不開發票（不加稅）</option></select></label></div>`).join('');updateCalculation()}
function billTotals(){const rates=[Number($('#rate').value||100),Number($('#rate2')?.value||100),Number($('#rate3')?.value||100)];let due=0,calculated=0;for(const item of billItems()){due+=item.amount;let net=item.amount;if(item.priceType!=='cash')for(const rate of rates)net*=rate/100;calculated+=net*(item.taxType==='exclusive'?1.05:1)}return{due,calculated}}
$('#addBillItem')?.addEventListener('click',()=>renderBillItems([...billItems(),{amount:0,priceType:'discountable',taxType:'included'}]));
$('#billItems')?.addEventListener('input',()=>{if($('#amountPaid'))$('#amountPaid').dataset.manual='';updateCalculation()});
$('#billItems')?.addEventListener('change',()=>{if($('#amountPaid'))$('#amountPaid').dataset.manual='';updateCalculation()});
$('#billItems')?.addEventListener('click',e=>{const i=e.target.closest('[data-remove-bill]')?.dataset.removeBill;if(i==null)return;const all=billItems();if(all.length>1)all.splice(Number(i),1);renderBillItems(all)});
renderBillItems();

function calcPaid(){const {calculated}=billTotals(),tax=Math.max(0,Number($('#taxPaid')?.value||0)),raw=calculated+tax,mode=$('#roundMode').value;let val=raw;if(mode==='ones')val=Math.floor(raw/10)*10;if(mode==='tens')val=Math.floor(raw/100)*100;if(mode==='hundreds')val=Math.floor(raw/1000)*1000;if(mode==='round')val=Math.round(raw);return Math.max(0,val)}
function currentDeduction(){const due=Number($('#amountDue').value||0),paid=Number($('#amountPaid').value||0),tax=Math.max(0,Number($('#taxPaid')?.value||0));return Math.max(0,due-Math.max(0,paid-tax))}
function updateCalculation(){const totals=billTotals();$('#amountDue').value=totals.due||'';const v=calcPaid();$('#calculatedPaid').textContent='$'+money(v);const formula=$('#calculationFormula'),tax=Math.max(0,Number($('#taxPaid')?.value||0));if(formula)formula.textContent='各明細依價格類型套用折扣，未稅項目加 5%'+(tax?' ＋ 其他稅金 '+money(tax):'');if(!$('#amountPaid').dataset.manual)$('#amountPaid').value=v||'';$('#deductionAmount').value=currentDeduction()}
['amountDue','rate','rate2','rate3','taxPaid','roundMode'].forEach(id=>$('#'+id)?.addEventListener('input',()=>{$('#amountPaid').dataset.manual='';updateCalculation()}));$('#amountPaid').addEventListener('input',()=>{$('#amountPaid').dataset.manual='1';$('#deductionAmount').value=currentDeduction()});
$('#paymentNext').onclick=()=>{const current=$('#payMonth').value,end=$('#payMonthEnd')?.value||current;if(current&&!addSelectedPayMonthRange(current,end))return;const due=Number($('#amountDue').value),paid=Number($('#amountPaid').value),rate=Number($('#rate').value),rate2=Number($('#rate2')?.value||100),rate3=Number($('#rate3')?.value||100),taxPaid=Number($('#taxPaid')?.value||0),deduction=Number($('#deductionAmount').value);if(!selectedPayMonths.length)return toast('請先選擇收款月份');if(!Number.isFinite(due)||due<=0)return toast('應付金額必須大於 0');if(!Number.isFinite(paid)||paid<0)return toast('實付金額格式不正確');for(const [label,value] of [['折扣 1',rate],['折扣 2',rate2],['折扣 3',rate3]])if(!Number.isFinite(value)||value<0||value>100)return toast(`${label} 請輸入 0 到 100`);if(!Number.isFinite(taxPaid)||taxPaid<0)return toast('付稅金格式不正確');if(!Number.isFinite(deduction)||deduction<0)return toast('扣款／差額格式不正確');const monthText=formatMonthsLabel(selectedPayMonths);Object.assign(draft,{months:[...selectedPayMonths],month:monthText,amountDue:due,billItems:billItems(),rate,rate2,rate3,taxPaid,roundMode:$('#roundMode').value,calculatedPaid:calcPaid(),amountPaid:paid,deductionAmount:deduction,deductionNote:$('#deductionNote').value.trim()});renderMethods();show('method')};
const MIXED_PART_TYPES=['客票','雙發支票','現金'];
function blankPaymentPart(type='現金'){return normalizePaymentPart({id:`part-${Date.now()}-${Math.random()}`,type,amount:0})}
function mixedPartOptions(selected){return MIXED_PART_TYPES.map(type=>`<option value="${esc(type)}" ${type===selected?'selected':''}>${esc(type==='雙發支票'?'雙發支票（公司開票）':type)}</option>`).join('')}
function mixedPartFields(part,index){
  const type=part.type;
  if(type==='客票')return `<div class="mixed-part-fields"><label>客票銀行／開票行<input data-part-index="${index}" data-part-field="bank" value="${esc(part.bank)}" placeholder="例如：彰化銀行"></label><label>客票號碼<input data-part-index="${index}" data-part-field="checkNumber" value="${esc(part.checkNumber)}" inputmode="text" placeholder="請輸入客票號碼"></label><label>客票到期日<input type="date" data-part-index="${index}" data-part-field="checkDueDate" value="${esc(part.checkDueDate)}"></label></div>`;
  if(type==='雙發支票'){
    const banks=db.banks.map(bank=>`<option value="${esc(bank)}" ${bank===part.bank?'selected':''}>${esc(bank)}</option>`).join('');
    const checks=(db.checks[part.bank]||[]).filter(x=>x.status!=='已使用'||formatCheckNo(x.number)===formatCheckNo(part.checkNumber));
    return `<div class="mixed-part-fields"><label>雙發支票銀行<select data-part-index="${index}" data-part-field="bank"><option value="">請選擇銀行</option>${banks}</select></label><label>雙發支票號碼<input list="mixed-checks-${index}" data-part-index="${index}" data-part-field="checkNumber" value="${esc(part.checkNumber)}" inputmode="text" placeholder="可選清單或手動輸入"><datalist id="mixed-checks-${index}">${checks.map(x=>`<option value="${esc(x.number)}"></option>`).join('')}</datalist></label><label>雙發支票到期日<input type="date" data-part-index="${index}" data-part-field="checkDueDate" value="${esc(part.checkDueDate)}"></label><p class="hint mixed-part-hint">雙發支票會自動鎖定，避免同一張票重複付款。</p></div>`;
  }
  return '<p class="hint mixed-part-hint">現金不需要填寫票號。</p>';
}
function mixedPartHtml(part,index){return `<div class="mixed-part" data-mixed-part="${index}"><div class="mixed-part-head"><b>第 ${index+1} 筆付款</b>${draft.paymentParts.length>1?`<button type="button" class="text-danger" data-remove-part="${index}">移除</button>`:''}</div><div class="mixed-part-basic"><label>付款方式<select data-part-index="${index}" data-part-field="type">${mixedPartOptions(part.type)}</select></label><label>本筆金額<input type="number" min="0" step="1" inputmode="numeric" data-part-index="${index}" data-part-field="amount" value="${part.amount>0?esc(part.amount):''}" placeholder="請輸入金額"></label></div>${mixedPartFields(part,index)}</div>`}
function updateMixedPaymentTotal(){const total=(draft.paymentParts||[]).reduce((sum,part)=>sum+numericOr(part.amount,0),0),paid=numericOr(draft.amountPaid,0),difference=total-paid;const totalEl=$('#mixedPaymentTotal'),diffEl=$('#mixedPaymentDifference');if(totalEl)totalEl.textContent=`NT$ ${money(total)}`;if(diffEl){diffEl.textContent=difference===0?'合計正確':`尚差 NT$ ${money(Math.abs(difference))}${difference>0?'（超過實付）':'（未達實付）'}`;diffEl.classList.toggle('is-ok',difference===0);diffEl.classList.toggle('is-bad',difference!==0)}}
function renderMixedPaymentEditor(){
  if(!Array.isArray(draft.paymentParts)||!draft.paymentParts.length)draft.paymentParts=[blankPaymentPart('客票'),blankPaymentPart('雙發支票'),blankPaymentPart('現金')];
  draft.paymentParts=draft.paymentParts.map(normalizePaymentPart);
  $('#methodChoices').innerHTML=`<div class="mixed-payment-editor"><div class="card mixed-intro"><h3>多種付款明細</h3><p>同一筆付款可拆成客票、雙發支票與現金。請填每一筆金額，合計必須等於實付金額 NT$ ${money(draft.amountPaid)}。</p></div><div id="mixedPaymentParts">${draft.paymentParts.map(mixedPartHtml).join('')}</div><button type="button" id="addMixedPart" class="secondary full">＋新增一筆付款方式</button><div class="mixed-total"><span>付款方式合計</span><b id="mixedPaymentTotal">NT$ 0</b><strong id="mixedPaymentDifference"></strong></div><button type="button" id="mixedPaymentNext" class="primary full">確認付款明細</button><button type="button" id="mixedPaymentBack" class="secondary full">返回選擇單一方式</button></div>`;
  const editor=$('#methodChoices');
  editor.oninput=mixedPaymentFieldChanged;
  editor.onchange=mixedPaymentFieldChanged;
  editor.onfocusout=mixedPaymentFieldBlur;
  $('#addMixedPart').onclick=()=>{draft.paymentParts.push(blankPaymentPart('現金'));renderMixedPaymentEditor()};
  $('#mixedPaymentParts').onclick=e=>{const button=e.target.closest('[data-remove-part]');if(!button)return;draft.paymentParts.splice(Number(button.dataset.removePart),1);if(!draft.paymentParts.length)draft.paymentParts=[blankPaymentPart('現金')];renderMixedPaymentEditor()};
  $('#mixedPaymentNext').onclick=validateMixedPayment;
  $('#mixedPaymentBack').onclick=()=>{draft.paymentParts=[];draft.method='';renderMethods()};
  updateMixedPaymentTotal();
}
function mixedPaymentFieldChanged(event){const target=event.target,index=Number(target.dataset.partIndex),field=target.dataset.partField;if(!Number.isInteger(index)||!field||!draft.paymentParts[index])return;const part=draft.paymentParts[index];if(field==='type'){draft.paymentParts[index]=normalizePaymentPart({...part,type:target.value,bank:'',checkNumber:'',checkDueDate:''});renderMixedPaymentEditor();return}part[field]=field==='amount'?numericOr(target.value,0):String(target.value||'');if(field==='checkNumber')part.checkNumber=formatCheckNo(part.checkNumber);if(field==='bank'&&part.type==='雙發支票'&&event.type==='change'){renderMixedPaymentEditor();return}updateMixedPaymentTotal()}
function mixedPaymentFieldBlur(event){const target=event.target;if(target.dataset?.partField!=='checkNumber')return;const index=Number(target.dataset.partIndex);if(draft.paymentParts[index]){draft.paymentParts[index].checkNumber=formatCheckNo(target.value);target.value=draft.paymentParts[index].checkNumber}}
function validateMixedPayment(){
  const parts=(draft.paymentParts||[]).map(normalizePaymentPart),paid=numericOr(draft.amountPaid,0),total=parts.reduce((sum,part)=>sum+part.amount,0);
  if(parts.some(part=>part.amount<=0))return toast('請刪除未使用的付款方式，或填入本筆金額');
  if(Math.abs(total-paid)>0.01)return toast(`付款方式合計 NT$ ${money(total)}，必須等於實付 NT$ ${money(paid)}`);
  const usedCompanyChecks=new Set();
  for(const part of parts){
    if(part.type==='客票'&&!part.bank.trim())return toast('請填寫客票銀行／開票行');
    if(part.type==='客票'&&(!part.checkNumber||!part.checkDueDate))return toast('客票請填票號與到期日');
    if(part.type==='雙發支票'){
      if(!part.bank)return toast('請選擇雙發支票銀行');
      if(!part.checkNumber||!part.checkDueDate)return toast('雙發支票請填票號與到期日');
      if(!validCheckNo(part.checkNumber))return toast('雙發支票號碼格式不正確，例如 AB-00000862');
      const key=`${part.bank}|${formatCheckNo(part.checkNumber)}`;if(usedCompanyChecks.has(key))return toast('同一張雙發支票不可重複加入');usedCompanyChecks.add(key);
      db.checks[part.bank]??=[];const existing=db.checks[part.bank].find(x=>formatCheckNo(x.number)===formatCheckNo(part.checkNumber));
      if(existing?.status==='已使用')return toast(`雙發支票 ${part.checkNumber} 已使用`);
      if(!existing)db.checks[part.bank].push({number:formatCheckNo(part.checkNumber),status:'未使用'});
    }
  }
  draft.paymentParts=parts;draft.method='混合付款';draft.bank='';draft.checkNumber='';draft.checkDueDate='';draft.transferDate='';draft.checkAmount=total;showPhotosPage();
}
function renderMethods(){$('#methodChoices').innerHTML=[...new Set([...db.methods,'混合付款'])].map(m=>`<button class="choice" data-m="${esc(m)}">${m==='混合付款'?'多種付款<br><small>客票／雙發支票／現金</small>':esc(m)}</button>`).join('');$$('[data-m]').forEach(b=>b.onclick=()=>{draft.method=b.dataset.m;if(draft.method==='混合付款')return renderMixedPaymentEditor();draft.paymentParts=[];if(['支票','郵寄支票','轉帳','匯款'].includes(draft.method)){renderBanks();show('bank')}else showPhotosPage()})}
function renderBanks(){$('#bankChoices').innerHTML=db.banks.map(b=>`<button class="choice" data-b="${esc(b)}">${esc(b)}</button>`).join('');$$('[data-b]').forEach(b=>b.onclick=()=>{draft.bank=b.dataset.b;$('#selectedBank').value=draft.bank;const isCheck=isCheckMethod(draft.method);const isMail=draft.method==='郵寄支票';$('#checkFields').classList.toggle('hidden',!isCheck);$('#transferFields').classList.toggle('hidden',isCheck);$('#mailFields')?.classList.toggle('hidden',!isMail);const a=(db.checks[draft.bank]||[]).filter(x=>x.status!=='已使用');$('#checkNumber').innerHTML='<option value="">請選擇支票號碼</option>'+a.map(x=>`<option>${esc(x.number)}</option>`).join('');$('#checkAmount').value=draft.amountPaid||'';
  if(isMail&&mailBatchSession.ids.length){
  if($('#mailStickerNumber'))$('#mailStickerNumber').value=mailBatchSession.stickerNumber||'';
  if($('#mailDate'))$('#mailDate').value=mailBatchSession.mailDate||localDate();
  if($('#mailTotalCount'))$('#mailTotalCount').value=mailBatchSession.expectedCount||mailBatchSession.ids.length;
}
show('check')})}
$('#manualCheckNumber')?.addEventListener('input',e=>e.target.value=formatCheckNo(e.target.value));$('#manualCheckNumber')?.addEventListener('blur',e=>e.target.value=formatCheckNo(e.target.value));$('#checkNext').onclick=()=>{const manual=formatCheckNo($('#manualCheckNumber')?.value||'');const selected=formatCheckNo($('#checkNumber').value);const number=manual||selected;const checkAmount=Number($('#checkAmount').value);const mailCount=Number($('#mailTotalCount')?.value||1);const mailSticker=($('#mailStickerNumber')?.value||'').trim();const mailDate=$('#mailDate')?.value||'';const transferDate=$('#transferDate').value||'';if(!Number.isFinite(checkAmount)||checkAmount<0)return toast('金額格式不正確');if(isCheckMethod(draft.method)&&(!number||!$('#checkDueDate').value))return toast('請輸入或選擇票號，並填到期日');if(draft.method==='郵寄支票'&&(!Number.isInteger(mailCount)||mailCount<1))return toast('本次郵寄筆數請輸入正整數');if(draft.method==='郵寄支票'&&!mailSticker)return toast('請填寫郵局郵寄貼紙號碼');if(isCheckMethod(draft.method)&&manual){db.checks[draft.bank]??=[];if(!db.checks[draft.bank].some(x=>formatCheckNo(x.number)===manual))db.checks[draft.bank].push({number:manual,status:'未使用'})}if(!isCheckMethod(draft.method)&&!transferDate)return toast('請填預定轉帳日');Object.assign(draft,{checkNumber:number,checkDueDate:$('#checkDueDate').value,transferDate,checkAmount,mailTotalCount:Math.max(1,Math.floor(mailCount)),mailStickerNumber:mailSticker,mailDate});showPhotosPage()};
function showPhotosPage(){$('#checkPhotoBlock').classList.toggle('hidden',!hasCheckInstrument(draft));show('photos')}
function updateSignaturePaymentInfo(){
  const vendor=[draft.vendorCode||'',draft.vendor||''].filter(Boolean).join(' ');
  const method=paymentMethodSummary(draft);
  const amount=Number(draft.amountPaid||0);
  const vendorEl=$('#signatureVendor'),methodEl=$('#signatureMethod'),amountEl=$('#signatureAmount');
  if(vendorEl)vendorEl.textContent=vendor||'廠商';
  if(methodEl)methodEl.textContent=`付款方式：${method}`;
  if(amountEl)amountEl.textContent=`NT$ ${money(amount)}`;
}
let signatureReminderTimer=null,signatureConfirmed=false;
function isSignaturePageActive(){return !!$('#signature')?.classList.contains('active')}
function stopSignatureReminder(){clearTimeout(signatureReminderTimer);signatureReminderTimer=null}
function stopCurrentSpeech(){try{if(window.shuangfaCancelVoice)window.shuangfaCancelVoice();else if('speechSynthesis' in window)window.speechSynthesis.cancel()}catch{}}
function speakSignature(text){if(isSignaturePageActive())return;try{if(window.shuangfaSpeak)window.shuangfaSpeak(text,'success');else speak(text)}catch(error){console.warn('簽名語音播放失敗',error)}}
function leaveSignaturePage(){
  stopSignatureReminder();
  signatureConfirmed=true;
  stopCurrentSpeech();
}
window.shuangfaStopSignatureVoice=leaveSignaturePage;
function startSignatureReminder(){
  stopSignatureReminder();signatureConfirmed=false;
  // 簽名頁完全靜音，避免延遲完成提示或閒置提醒在簽名時插入語音。
}
window.addEventListener('pagehide',()=>{if(isSignaturePageActive())leaveSignaturePage()});
document.addEventListener('visibilitychange',()=>{if(document.hidden&&isSignaturePageActive())leaveSignaturePage()});
function chineseSection(value){
  const digits='零一二三四五六七八九',units=['千','百','十',''],divisors=[1000,100,10,1];
  let text='',pendingZero=false;
  divisors.forEach((divisor,index)=>{const digit=Math.floor(value/divisor)%10;if(digit===0){if(text)pendingZero=true;return}if(pendingZero)text+='零';text+=digits[digit]+units[index];pendingZero=false});
  return text.startsWith('一十')?text.slice(1):text;
}
function chineseMoney(value){
  let amountNumber=Math.max(0,Math.round(Number(value)||0));
  if(amountNumber===0)return '零';
  const groupUnits=['','萬','億','兆'],groups=[];
  while(amountNumber>0){groups.unshift(amountNumber%10000);amountNumber=Math.floor(amountNumber/10000)}
  let result='',pendingZero=false;
  groups.forEach((group,index)=>{const unit=groupUnits[groups.length-1-index]||'';if(group===0){if(result)pendingZero=true;return}if(result&&(pendingZero||group<1000)&&!result.endsWith('零'))result+='零';result+=chineseSection(group)+unit;pendingZero=false});
  return result.replace(/零+/g,'零').replace(/零$/,'');
}
function speakCollectedAmount(payment){
  try{
    const exactAmount=Math.max(0,Math.round(Number(payment?.amountPaid)||0));
    const spokenAmount=chineseMoney(exactAmount);
    let message='';
    if(payment?.method==='現金')message=`您好，您已收取現金新台幣${spokenAmount}元，謝謝。`;
    else if(payment?.method==='混合付款')message=`您好，已確認多種付款，合計新台幣${spokenAmount}元，謝謝。`;
    else if(isCheckMethod(payment?.method))message=`您好，您已收取支票一張，金額新台幣${spokenAmount}元，謝謝。`;
    else message=`您好，您已確認收取新台幣${spokenAmount}元，謝謝。`;
    // 先取消前一筆「儲存中」或延遲語音，再立即念本筆已實際保存的實付金額，避免下一家廠商聽到上一筆金額。
    try{if(window.shuangfaCancelVoice)window.shuangfaCancelVoice();else if('speechSynthesis' in window)window.speechSynthesis.cancel()}catch{}
    if(window.shuangfaSpeakAfterSignature)window.shuangfaSpeakAfterSignature(message,'success');
    else if(window.shuangfaSpeak)window.shuangfaSpeak(message,'success',true);
    else speak(message);
  }catch(error){console.warn('收款金額語音處理失敗',error)}
}

function fileData(f){return new Promise((resolve,reject)=>{if(!f)return reject(new Error('沒有選擇圖片'));if(f.type&&!String(f.type).startsWith('image/'))return reject(new Error('請選擇圖片檔'));if(f.size>15*1024*1024)return reject(new Error('單張照片請小於 15MB'));const reader=new FileReader();reader.onload=()=>{const image=new Image();image.onload=()=>{try{const max=1050,scale=Math.min(1,max/Math.max(image.width,image.height)),canvas=document.createElement('canvas');canvas.width=Math.max(1,Math.round(image.width*scale));canvas.height=Math.max(1,Math.round(image.height*scale));const context=canvas.getContext('2d');if(!context)throw new Error('照片處理元件無法啟動');context.imageSmoothingEnabled=true;context.imageSmoothingQuality='medium';context.fillStyle='#fff';context.fillRect(0,0,canvas.width,canvas.height);context.drawImage(image,0,0,canvas.width,canvas.height);let output='';try{output=canvas.toDataURL('image/webp',.62)}catch{}if(!output||output==='data:,')output=canvas.toDataURL('image/jpeg',.62);if(!output||output==='data:,')throw new Error('照片轉檔失敗');resolve(output)}catch(error){reject(error)}};image.onerror=()=>reject(new Error('照片讀取失敗，請重新拍攝'));image.src=String(reader.result||'')};reader.onerror=()=>reject(new Error('照片檔案讀取失敗'));reader.readAsDataURL(f)})}
let pendingPhotoData='',pendingPhotoResolve=null;
function confirmPhotoPreview(data){return new Promise(resolve=>{pendingPhotoData=data;pendingPhotoResolve=resolve;$('#capturePreviewImage').src=data;$('#capturePreviewModal').classList.remove('hidden')})}
function closeCapturePreview(usePhoto){$('#capturePreviewModal').classList.add('hidden');$('#capturePreviewImage').src='';const resolve=pendingPhotoResolve;const data=pendingPhotoData;pendingPhotoResolve=null;pendingPhotoData='';if(resolve)resolve(usePhoto?data:'')}
$('#useCapturePhoto').onclick=()=>closeCapturePreview(true);$('#retakeCapturePhoto').onclick=()=>closeCapturePreview(false);
$('#invoicePhoto').onchange=async e=>{const files=[...e.target.files];try{for(const f of files){const data=await fileData(f);const accepted=await confirmPhotoPreview(data);if(accepted)invoicePhotos.push(accepted)}}catch(error){console.error('請款單照片處理失敗',error);toast(error.message||'請款單照片讀取失敗，請重新拍攝')}finally{e.target.value='';renderPhotos()}};
$('#checkPhoto').onchange=async e=>{try{if(e.target.files[0]){const data=await fileData(e.target.files[0]);const accepted=await confirmPhotoPreview(data);if(accepted)checkPhoto=accepted}}catch(error){console.error('支票照片處理失敗',error);toast(error.message||'支票照片讀取失敗，請重新拍攝')}finally{e.target.value='';renderPhotos()}};
function renderPhotos(){
  $('#invoicePreview').innerHTML=invoicePhotos.map((x,i)=>`<div class="photo-thumb-wrap"><img src="${x}" data-preview-photo="${i}" alt="請款單照片 ${i+1}"><button type="button" class="photo-remove" data-remove-invoice="${i}" aria-label="刪除第 ${i+1} 張請款單照片">×</button></div>`).join('');
  $('#checkPreview').innerHTML=checkPhoto?`<div class="photo-thumb-wrap"><img src="${checkPhoto}" alt="支票照片"><button type="button" class="photo-remove" id="removeCheckPhoto" aria-label="刪除支票照片">×</button></div>`:'';
  const all=[...invoicePhotos,checkPhoto].filter(Boolean),bytes=all.reduce((sum,item)=>sum+String(item).length,0),status=$('#photoStorageStatus');
  if(status)status.innerHTML=all.length?`目前已加入 <b>${invoicePhotos.length}</b> 張請款單／貨單照片${checkPhoto?'、<b>1</b> 張支票照片':''}。<br><small>本次待儲存影像約 ${fmtSize(bytes)}。${all.length>=2?'兩張以上照片會自動使用安全儲存模式。':'按下一頁後會與簽名一起保存。'}</small>`:'尚未加入照片。若沒有照片，仍可繼續，但建議至少拍攝請款單或貨單。';
  $$('[data-remove-invoice]').forEach(b=>b.onclick=()=>{invoicePhotos.splice(Number(b.dataset.removeInvoice),1);renderPhotos()});
  $('#removeCheckPhoto')?.addEventListener('click',()=>{checkPhoto='';renderPhotos()})
}
$('#photosNext').onclick=()=>{resetSignatureStep();updateSignaturePaymentInfo();show('signature')};
const c=$('#signatureCanvas'),ctx=c.getContext('2d');
function resetSignatureStep(){stopSignatureReminder();stopCurrentSpeech();signatureConfirmed=false;drawing=false;lastPoint=null;signatureData='';hasSignature=false;const btn=$('#signatureNext');if(btn){btn.disabled=false;btn.textContent='確認收款';btn.removeAttribute('aria-busy')}const clearBtn=$('#clearSignature');if(clearBtn)clearBtn.disabled=false;try{fillSignatureWhite()}catch{}}
function fillSignatureWhite(){ctx.save();ctx.setTransform(1,0,0,1,0,0);ctx.fillStyle='#fff';ctx.fillRect(0,0,c.width,c.height);ctx.restore()}
function exportSignatureImage(){const out=document.createElement('canvas');const max=900,scale=Math.min(1,max/Math.max(c.width,c.height));out.width=Math.max(1,Math.round(c.width*scale));out.height=Math.max(1,Math.round(c.height*scale));const o=out.getContext('2d');o.fillStyle='#fff';o.fillRect(0,0,out.width,out.height);o.imageSmoothingEnabled=true;o.imageSmoothingQuality='medium';o.drawImage(c,0,0,out.width,out.height);let data='';try{data=out.toDataURL('image/webp',.70)}catch{}return data&&data!=='data:,'?data:out.toDataURL('image/jpeg',.70)}
function sizeCanvas(){
  const old=hasSignature?exportSignatureImage():'';
  const r=c.getBoundingClientRect(),ratio=Math.min(devicePixelRatio||1,2);
  c.width=Math.max(1,Math.round(r.width*ratio));c.height=Math.max(1,Math.round(r.height*ratio));
  ctx.setTransform(ratio,0,0,ratio,0,0);ctx.lineWidth=3;ctx.lineCap='round';ctx.lineJoin='round';ctx.strokeStyle='#111';
  fillSignatureWhite();
  if(old){const im=new Image();im.onload=()=>ctx.drawImage(im,0,0,r.width,r.height);im.src=old}
}
function canvasHasInk(){
  try{
    const pixels=ctx.getImageData(0,0,c.width,c.height).data;
    for(let i=0;i<pixels.length;i+=4){if(pixels[i]<238||pixels[i+1]<238||pixels[i+2]<238)return true}
  }catch(error){console.warn('簽名畫布檢查失敗',error);return hasSignature}
  return false
}
function pos(e){const r=c.getBoundingClientRect();return{x:e.clientX-r.left,y:e.clientY-r.top}}
function begin(e){e.preventDefault();drawing=true;hasSignature=false;signatureData='';signatureConfirmed=false;stopSignatureReminder();stopCurrentSpeech();lastPoint=pos(e);try{c.setPointerCapture(e.pointerId)}catch{}}
function move(e){if(!drawing)return;e.preventDefault();const q=pos(e);ctx.beginPath();ctx.moveTo(lastPoint.x,lastPoint.y);ctx.lineTo(q.x,q.y);ctx.stroke();lastPoint=q}
function end(e){if(!drawing)return;drawing=false;try{c.releasePointerCapture(e.pointerId)}catch{};hasSignature=canvasHasInk();signatureData=hasSignature?exportSignatureImage():'';if(hasSignature)startSignatureReminder();else stopSignatureReminder()}
c.addEventListener('pointerdown',begin,{passive:false});c.addEventListener('pointermove',move,{passive:false});c.addEventListener('pointerup',end,{passive:false});c.addEventListener('pointercancel',end,{passive:false});
$('#clearSignature').onclick=()=>{stopSignatureReminder();stopCurrentSpeech();signatureConfirmed=false;fillSignatureWhite();signatureData='';hasSignature=false};
$('#signatureNext').onclick=async()=>{
  if(drawing)end({pointerId:-1});
  if(!hasSignature||!signatureData)return toast('請先完成廠商簽名');
  signatureConfirmed=true;
  stopSignatureReminder();
  stopCurrentSpeech();
  // 必須在「確認收款」這次觸碰中先啟用 iPhone 播放權限；簽名書寫期間仍完全靜音。
  try{
    if(window.shuangfaSpeakAfterSignature)window.shuangfaSpeakAfterSignature('簽名已完成，正在儲存付款資料，請稍候。','success');
  }catch(voiceError){console.warn('簽名完成提示音略過',voiceError)}
  await savePayment(true,$('#signatureNext'))
};
let resizeSignatureTimer=null;
window.addEventListener('resize',()=>{if(!isSignaturePageActive())return;clearTimeout(resizeSignatureTimer);resizeSignatureTimer=setTimeout(()=>{if(isSignaturePageActive())sizeCanvas()},100)});
function voucher(p){if(p?.method==='混合付款')return paymentPartsOf(p).map(part=>paymentPartLabel(part,false)).join(' ＋ ')||'多種付款';if(isCheckMethod(p?.method))return `${p.bank||''} ${formatCheckNo(p.checkNumber||'')}`.trim()||p.method||'';return p?.method||''}
function statusFor(p){if(p?.method==='混合付款'){const parts=paymentPartsOf(p);if(parts.some(part=>part.type==='雙發支票'||part.type==='客票'))return '已開支票';if(parts.some(part=>['轉帳','匯款'].includes(part.type)))return '待轉帳';return '已銷帳'}if(p?.method==='現金')return '已銷帳';if(p?.method==='郵寄支票')return '待寄出';if(p?.method==='支票')return '已開支票';return '待轉帳'}
function dueEntries(p){return paymentPartsOf(p).flatMap(part=>{if(isPartCheckType(part.type)&&part.checkDueDate)return [{date:part.checkDueDate,label:part.type}];if(['轉帳','匯款'].includes(part.type)&&part.transferDate)return [{date:part.transferDate,label:part.type}];return []})}
function addToMailBatch(p){
  if(p.method!=='郵寄支票')return;
  if(mailBatchSession.stickerNumber&&mailBatchSession.stickerNumber!==p.mailStickerNumber){mailBatchSession={ids:[],stickerNumber:'',mailDate:'',expectedCount:0}}
  if(!mailBatchSession.ids.includes(p.id))mailBatchSession.ids.push(p.id);
  mailBatchSession.stickerNumber=p.mailStickerNumber||mailBatchSession.stickerNumber;
  mailBatchSession.mailDate=p.mailDate||mailBatchSession.mailDate||localDate();
  mailBatchSession.expectedCount=Math.max(Number(p.mailTotalCount||0),mailBatchSession.ids.length);
}
function mailPdfAscii(text){return new TextEncoder().encode(text)}
function makeMailPdf(items,totalCount,date){
  const perPage=10,pages=[];
  for(let i=0;i<items.length;i+=perPage)pages.push(items.slice(i,i+perPage));
  if(!pages.length)pages.push([]);
  const colWidths=[38,54,155,78,124,116,88,105],pageW=842,pageH=595,scale=2;
  const jpegPages=pages.map((rows,pageIndex)=>{
    const canvas=document.createElement('canvas');canvas.width=pageW*scale;canvas.height=pageH*scale;
    const ctx=canvas.getContext('2d');ctx.scale(scale,scale);ctx.fillStyle='#fff';ctx.fillRect(0,0,pageW,pageH);ctx.fillStyle='#111';ctx.textBaseline='middle';
    ctx.textAlign='center';ctx.font='bold 25px -apple-system,BlinkMacSystemFont,"PingFang TC","Microsoft JhengHei",sans-serif';ctx.fillText('郵寄支票寄件清單',pageW/2,34);
    ctx.textAlign='left';ctx.font='15px -apple-system,BlinkMacSystemFont,"PingFang TC","Microsoft JhengHei",sans-serif';ctx.fillText('寄件日期：'+(date||'—')+'　確認共幾筆：'+totalCount+' 筆　系統已登錄：'+items.length+' 筆',40,76);
    const headers=['項次','代號','廠商','銀行','支票號碼','郵局貼紙號碼','到期日','金額'];let x=41,y=116,rowH=33;
    ctx.font='bold 12px -apple-system,BlinkMacSystemFont,"PingFang TC","Microsoft JhengHei",sans-serif';
    for(let c=0;c<headers.length;c++){ctx.fillStyle='#e8eeee';ctx.fillRect(x,y,colWidths[c],rowH);ctx.strokeStyle='#444';ctx.strokeRect(x,y,colWidths[c],rowH);ctx.fillStyle='#111';ctx.textAlign='center';ctx.fillText(headers[c],x+colWidths[c]/2,y+rowH/2,colWidths[c]-4);x+=colWidths[c]}
    rows.forEach((p,index)=>{x=41;y+=rowH;const values=[String(pageIndex*perPage+index+1),p.vendorCode||'',p.vendor||'',p.bank||'',formatCheckNo(p.checkNumber||''),p.mailStickerNumber||'—',p.checkDueDate||'',money(p.amountPaid)];for(let c=0;c<values.length;c++){ctx.fillStyle='#fff';ctx.fillRect(x,y,colWidths[c],rowH);ctx.strokeStyle='#444';ctx.strokeRect(x,y,colWidths[c],rowH);ctx.fillStyle='#111';ctx.textAlign='center';ctx.font=(c===2?'12px':'12px')+' -apple-system,BlinkMacSystemFont,"PingFang TC","Microsoft JhengHei",sans-serif';ctx.fillText(String(values[c]),x+colWidths[c]/2,y+rowH/2,colWidths[c]-6);x+=colWidths[c]}});
    if(pageIndex===pages.length-1){const bottom=116+(rows.length+1)*rowH;ctx.textAlign='right';ctx.font='bold 16px -apple-system,BlinkMacSystemFont,"PingFang TC","Microsoft JhengHei",sans-serif';const sum=items.reduce((n,p)=>n+Number(p.amountPaid||0),0);ctx.fillText('合計：$'+money(sum),pageW-41,Math.min(bottom+25,pageH-55));ctx.textAlign='left';ctx.font='14px -apple-system,BlinkMacSystemFont,"PingFang TC","Microsoft JhengHei",sans-serif';const signY=Math.min(bottom+58,pageH-22);ctx.fillText('整理人：________________',41,signY);ctx.textAlign='right';ctx.fillText('寄件確認：________________',pageW-41,signY)}
    const url=canvas.toDataURL('image/jpeg',.92);return Uint8Array.from(atob(url.split(',')[1]),ch=>ch.charCodeAt(0));
  });
  const objects=new Array(3+jpegPages.length*3);
  const pageIds=jpegPages.map((_,i)=>3+i*3);
  objects[1]=mailPdfAscii('1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n');
  objects[2]=mailPdfAscii('2 0 obj\n<< /Type /Pages /Count '+pageIds.length+' /Kids ['+pageIds.map(id=>id+' 0 R').join(' ')+'] >>\nendobj\n');
  jpegPages.forEach((jpeg,i)=>{const pageId=3+i*3,imageId=pageId+1,contentId=pageId+2;objects[pageId]=mailPdfAscii(pageId+' 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Im0 '+imageId+' 0 R >> >> /Contents '+contentId+' 0 R >>\nendobj\n');const imageHead=mailPdfAscii(imageId+' 0 obj\n<< /Type /XObject /Subtype /Image /Width '+(pageW*scale)+' /Height '+(pageH*scale)+' /ColorSpace /DeviceRGB /BitsPerComponent 8 /Filter /DCTDecode /Length '+jpeg.length+' >>\nstream\n'),imageTail=mailPdfAscii('\nendstream\nendobj\n');objects[imageId]=new Uint8Array(imageHead.length+jpeg.length+imageTail.length);objects[imageId].set(imageHead);objects[imageId].set(jpeg,imageHead.length);objects[imageId].set(imageTail,imageHead.length+jpeg.length);const stream=mailPdfAscii('q\n842 0 0 595 0 0 cm\n/Im0 Do\nQ\n');objects[contentId]=mailPdfAscii(contentId+' 0 obj\n<< /Length '+stream.length+' >>\nstream\n'+new TextDecoder().decode(stream)+'endstream\nendobj\n')});
  const parts=[mailPdfAscii('%PDF-1.4\n')],offsets=[0];let offset=parts[0].length;
  for(let i=1;i<objects.length;i++){offsets[i]=offset;parts.push(objects[i]);offset+=objects[i].length}
  const xrefOffset=offset;let xref='xref\n0 '+objects.length+'\n0000000000 65535 f \n';for(let i=1;i<objects.length;i++)xref+=String(offsets[i]).padStart(10,'0')+' 00000 n \n';
  parts.push(mailPdfAscii(xref+'trailer\n<< /Size '+objects.length+' /Root 1 0 R >>\nstartxref\n'+xrefOffset+'\n%%EOF'));
  return new Blob(parts,{type:'application/pdf'});
}
function openMailPdf(items,totalCount,date){
  try{const url=URL.createObjectURL(makeMailPdf(items,totalCount,date));const opened=window.open(url,'_blank');if(!opened)window.location.assign(url);setTimeout(()=>URL.revokeObjectURL(url),120000)}
  catch(error){console.error('郵寄支票 PDF 製作失敗',error);alert('PDF 製作失敗，請重新整理頁面後再試。')}
}
function closeMailPrintView(){document.body.classList.remove('mail-print-preview');document.getElementById('mailPrintView')?.remove()}
function printMailBatch(items,totalCount,sticker,date){
  const sum=items.reduce((a,p)=>a+Number(p.amountPaid||0),0);
  const body=items.map((p,i)=>`<tr><td>${i+1}</td><td>${esc(p.vendorCode||'')}</td><td>${esc(p.vendor||'')}</td><td>${esc(p.bank||'')}</td><td>${esc(formatCheckNo(p.checkNumber||''))}</td><td>${esc(p.mailStickerNumber||'—')}</td><td>${esc(p.checkDueDate||'')}</td><td class="num">${money(p.amountPaid)}</td></tr>`).join('');
  let view=document.getElementById('mailPrintView');
  if(!view){view=document.createElement('section');view.id='mailPrintView';view.className='mail-print-view';document.body.appendChild(view)}
  view.innerHTML=`<div class="mail-print-actions"><button type="button" id="mailPrintButton" class="primary">開啟 PDF 列印</button><span class="mail-print-help">開啟 PDF 後，可使用預覽頁的列印功能</span><button type="button" id="mailPrintBackButton" class="secondary">← 返回</button></div><article class="mail-print-document"><h1>郵寄支票寄件清單</h1><div class="mail-print-info">寄件日期：${esc(date||'—')}<br>確認共幾筆：<b>${totalCount} 筆</b>　系統已登錄：${items.length} 筆</div><table><thead><tr><th>項次</th><th>代號</th><th>廠商</th><th>銀行</th><th>支票號碼</th><th>郵局貼紙號碼</th><th>到期日</th><th>金額</th></tr></thead><tbody>${body}</tbody></table><div class="mail-print-total">合計：$${money(sum)}</div><div class="mail-print-sign"><span>整理人：________________</span><span>寄件確認：________________</span></div></article>`;
  document.body.classList.add('mail-print-preview');
  $('#mailPrintButton').onclick=()=>openMailPdf(items,totalCount,date);
  $('#mailPrintBackButton').onclick=closeMailPrintView;
}async function finishMailBatch(){
  const items=mailBatchSession.ids.map(id=>db.payments.find(p=>p.id===id)).filter(Boolean);
  if(!items.length)return;
  const actual=items.length;
  const input=prompt(`本次郵寄支票已輸入 ${actual} 筆。\n\n請確認本次郵寄共幾筆：`,String(mailBatchSession.expectedCount||actual));
  if(input===null)return;
  const totalCount=Math.max(1,parseInt(input,10)||actual);
  const before=structuredClone(db);
  const beforeSession=structuredClone(mailBatchSession);
  const stickerNumber=mailBatchSession.stickerNumber||'';
  const mailDate=mailBatchSession.mailDate||localDate();
  items.forEach(p=>p.mailTotalCount=totalCount);
  mailBatchSession.expectedCount=totalCount;
  try{
    db=await saveAndVerifyDatabase();
  }catch(error){
    db=before;
    mailBatchSession=beforeSession;
    try{await saveWithStorageRecovery()}catch(rollbackError){console.error('郵寄批次回復失敗',rollbackError)}
    console.error('郵寄批次保存失敗',error);
    toast('郵寄筆數保存失敗，原資料已保留');
    return;
  }
  const savedItems=mailBatchSession.ids.map(id=>db.payments.find(p=>p.id===id)).filter(Boolean);
  const ok=confirm(`本次郵寄支票確認共 ${totalCount} 筆。\n郵寄貼紙號碼：${stickerNumber||'未填'}\n\n是否列印郵寄支票清單？`);
  if(ok)printMailBatch(savedItems,totalCount,stickerNumber,mailDate);
  if(window.shuangfaSpeak)window.shuangfaSpeak(`本次郵寄支票共 ${totalCount} 筆，確認完成。`,'success');
  mailBatchSession={ids:[],stickerNumber:'',mailDate:'',expectedCount:0};
}

function rows(p){
  const vendorText=[p.vendorCode||'',p.vendor||''].filter(Boolean).join(' ');
  const r=[
    ['序號',p.serial||'尚未產生'],['廠商',vendorText],['收款月份',p.month||'—'],
    ['應付金額','$'+money(p.amountDue)],['折扣 1',(p.rate??100)+'%'],['折扣 2',(p.rate2??100)+'%'],['折扣 3',(p.rate3??100)+'%'],
    ['付稅金','$'+money(p.taxPaid||0)],['自動計算實付','$'+money(p.calculatedPaid)],['實付金額','$'+money(p.amountPaid)],
    ['扣款／差額','$'+money(p.deductionAmount)],['扣款內容',p.deductionNote||'—'],
    ['付款憑證',voucher(p)],['狀態',p.status||statusFor(p)],
    ['請款單／貨單照片',`${(p.invoicePhotos||[]).length} 張`],['支票／客票照片',p.checkPhoto?'已保存':'未拍攝'],['廠商簽名',p.signatureData?'已保存':'未簽名']
  ];
  if(p.method==='混合付款'){
    const parts=paymentPartsOf(p);
    r.push(['付款方式明細',parts.map(part=>paymentPartLabel(part,true)).join('；')||'—']);
    parts.forEach((part,index)=>r.push([`第 ${index+1} 筆付款`,paymentPartLabel(part,true)]));
  }else if(isCheckMethod(p.method)){
    if(p.bank)r.push(['銀行',p.bank]);
    r.push(['支票號碼',p.checkNumber||'—'],['支票金額','$'+money(p.checkAmount??p.amountPaid)],['到期日',p.checkDueDate||'—']);
  }
  if(p.method==='郵寄支票'){
    r.push(['本次郵寄共幾筆',(p.mailTotalCount||1)+' 筆'],['郵局郵寄貼紙號碼',p.mailStickerNumber||'—'],['寄件日期',p.mailDate||'—']);if(p.mailedAt)r.push(['實際寄出時間',new Date(p.mailedAt).toLocaleString('zh-TW')],['寄出操作人',p.mailedBy||'—']);
  }
  if(['轉帳','匯款'].includes(p.method))r.push(['預定轉帳日',p.transferDate||'—']);
  if(p.settledAt)r.push(['銷帳時間',new Date(p.settledAt).toLocaleString('zh-TW')]);
  return r;
}
function htmlRows(r){return r.map(([k,v])=>`<div class="row"><div class="key">${esc(k)}</div><div class="val">${esc(v)}</div></div>`).join('')}
function renderSummary(){$('#summary').innerHTML=htmlRows([...rows(draft),['請款單照片',invoicePhotos.length+' 張'],['支票照片',checkPhoto?'1 張':'0 張'],['廠商簽名','已完成']])}
function nextSerial(){const d=new Date(),z=n=>String(n).padStart(2,'0'),prefix=`FK${d.getFullYear()}${z(d.getMonth()+1)}${z(d.getDate())}`;const nums=db.payments.filter(p=>p.serial?.startsWith(prefix)).map(p=>Number(p.serial.slice(-4))).filter(Number.isFinite);return prefix+String((nums.length?Math.max(...nums):0)+1).padStart(4,'0')}
$('#editBtn').onclick=()=>show('payment');
async function savePayment(skipConfirm=false,sourceBtn=null){
  if(isSaving)return;
  if(!signatureData)return toast('簽名資料尚未完成，請返回重新簽名');
  if(!skipConfirm&&!confirm('確定要儲存這筆付款資料嗎？'))return;
  isSaving=true;const btn=sourceBtn||$('#saveBtn');const originalBtnText=btn.textContent||'確認收款';btn.disabled=true;btn.setAttribute('aria-busy','true');btn.textContent='儲存中…';const slowSaveTimer=setTimeout(()=>{if(isSaving)btn.textContent='照片與簽名儲存中…';},1600);
  const rollbackChecks=structuredClone(db.checks||{}),rollbackUpdatedAt=db.updatedAt||'';
  const id=crypto.randomUUID?crypto.randomUUID():String(Date.now());
  // 先建立唯一儲存識別碼，再檢查重複，避免連按或瀏覽器重送。
  draft.clientSaveToken=draft.clientSaveToken||id;
  const duplicate=db.payments.find(x=>x.clientSaveToken===draft.clientSaveToken);
  if(duplicate){toast('這筆資料已經儲存');history=['home','search','detail'];openDetail(duplicate.id);clearTimeout(slowSaveTimer);isSaving=false;btn.disabled=false;btn.removeAttribute('aria-busy');btn.textContent=originalBtnText;try{
    const duplicateMessage=`這筆付款資料已經儲存，金額新台幣${chineseMoney(duplicate.amountPaid)}元。`;
    if(window.shuangfaSpeakAfterSignature)window.shuangfaSpeakAfterSignature(duplicateMessage,'success');
  }catch(voiceError){console.warn('重複資料提示音略過',voiceError)}return}
  const p={id,serial:nextSerial(),...draft,clientSaveToken:draft.clientSaveToken,status:statusFor(draft),invoicePhotos:[...invoicePhotos],checkPhoto,signatureData,createdAt:new Date().toISOString()};
  db.payments.unshift(p);
  const companyParts=p.method==='混合付款'?paymentPartsOf(p).filter(part=>part.type==='雙發支票'):(isCheckMethod(p.method)?[normalizePaymentPart(p)]:[]);
  companyParts.forEach(part=>{const item=(db.checks[part.bank]||[]).find(x=>formatCheckNo(x.number)===formatCheckNo(part.checkNumber));if(item)Object.assign(item,{status:'已使用',dueDate:part.checkDueDate||item.dueDate||'',paymentId:id})});
  try{
    const expectedCount=db.payments.length;
    await saveWithStorageRecovery(id);
    let savedPayment=p;
    if(storageMode==='indexeddb'){
      // 兩張照片時不要再把整個資料庫讀回一次；同一個 IndexedDB 交易會同步寫入小型驗證標記。
      const storedMarker=await readIndexedDBEntry(IDB_VERIFY_PREFIX+id),expectedMarker=paymentEvidenceMarker(p);
      if(!samePaymentEvidenceMarker(storedMarker,expectedMarker))throw new Error('本筆照片或簽名保存驗證失敗，請重新儲存');
      if(db.payments.length!==expectedCount||!db.payments.some(x=>x.id===id))throw new Error('本筆資料沒有完整寫入，請重新儲存');
    }else{
      db=await readPersistedDatabase();
      savedPayment=db.payments.find(x=>x.id===id);
      if(db.payments.length!==expectedCount||!savedPayment)throw new Error('本筆資料沒有完整寫入，請重新儲存');
      if((savedPayment.invoicePhotos||[]).length!==invoicePhotos.length||(savedPayment.invoicePhotos||[]).some(item=>!item))throw new Error('請款單照片沒有完整寫入，請重新儲存');
      if(signatureData&&!savedPayment.signatureData)throw new Error('廠商簽名沒有完整寫入，請重新儲存');
      if(checkPhoto&&!savedPayment.checkPhoto)throw new Error('支票照片沒有完整寫入，請重新儲存');
    }
    lastId=id;renderDue();
    addToMailBatch(p);
    $('#searchInput').value='';$('#statusFilter').value='';runSearch();
    // 儲存完成立即跳到本筆明細，避免使用者再次按儲存。
    history=['home','search','detail'];openDetail(id);toast('付款資料已儲存，照片與簽名已確認保存');clearTimeout(slowSaveTimer);isSaving=false;btn.disabled=false;btn.removeAttribute('aria-busy');btn.textContent=originalBtnText;try{speakCollectedAmount(savedPayment)}catch(voiceError){console.warn('收款語音略過',voiceError)};
    if(p.method==='郵寄支票'){
      const repeatDefaults={months:[...(p.months||[])],month:p.month,rate:p.rate??'95',rate2:p.rate2??'100',rate3:p.rate3??'100',taxPaid:p.taxPaid??'0',roundMode:p.roundMode||'none'};
      setTimeout(()=>{
        const again=confirm('本筆郵寄支票已儲存完成。\n\n要再新增一筆郵寄支票嗎？\n\n按「確定」繼續新增；按「取消」確認總筆數並列印。');
        if(!again){finishMailBatch();return;}
        start();
        selectedPayMonths=[...repeatDefaults.months];$('#payMonth').value=selectedPayMonths.length?'':localDate().slice(0,7);if($('#payMonthEnd'))$('#payMonthEnd').value='';renderSelectedPayMonths();
        $('#rate').value=repeatDefaults.rate;
        if($('#rate2'))$('#rate2').value=repeatDefaults.rate2;
        if($('#rate3'))$('#rate3').value=repeatDefaults.rate3;
        if($('#taxPaid'))$('#taxPaid').value=repeatDefaults.taxPaid;
        $('#roundMode').value=repeatDefaults.roundMode;
        updateCalculation();
        history=['home','vendor'];show('vendor',false);
        toast('請輸入下一家廠商代號');
        setTimeout(()=>$('#vendorInput')?.focus(),120);
      },350);
    }
  }catch(err){
    // 只回復本次新增的付款與支票狀態，不再預先複製整個含照片資料庫，降低手機記憶體壓力。
    db.payments=(db.payments||[]).filter(item=>item.id!==id);
    db.checks=rollbackChecks;
    if(rollbackUpdatedAt)db.updatedAt=rollbackUpdatedAt;else delete db.updatedAt;
    try{if(storageMode==='indexeddb')await writeToIndexedDB(db);else localStorage.setItem(KEY,JSON.stringify(db))}catch(rollbackError){console.error('儲存失敗後回復資料失敗',rollbackError)}
    console.error(err);alert(err.message||'儲存失敗，請稍後再試');
    try{
      if(window.shuangfaSpeakAfterSignature)window.shuangfaSpeakAfterSignature('付款資料儲存失敗，請重新確認後再試。','error');
    }catch(voiceError){console.warn('儲存失敗提示音略過',voiceError)}
    clearTimeout(slowSaveTimer);isSaving=false;btn.disabled=false;btn.removeAttribute('aria-busy');btn.textContent=originalBtnText;
  }
}
$('#saveBtn').onclick=()=>savePayment(false,$('#saveBtn'));$('#newAgain').onclick=()=>{start();history=['home','vendor'];show('vendor',false)};$('#viewLast').onclick=()=>openDetail(lastId);
$('#searchInput').oninput=runSearch;$('#statusFilter').onchange=runSearch;function runSearch(){const statusSelect=$('#statusFilter');if(statusSelect&&!Array.from(statusSelect.options).some(o=>o.value==='待寄出'))statusSelect.insertAdjacentHTML('beforeend','<option value="待寄出">待寄出</option>');const q=($('#searchInput').value||'').trim().toLowerCase(),st=statusSelect?.value||'',a=db.payments.filter(p=>{const status=p.status||statusFor(p);const partsText=paymentPartsOf(p).flatMap(part=>[part.type,part.bank,part.checkNumber,part.checkDueDate]).join(' ');const monthValues=Array.isArray(p.months)?p.months.join(' '):'';const haystack=[p.vendor,p.vendorCode,p.serial,p.checkNumber,p.bank,p.mailStickerNumber,p.month,monthValues,partsText].map(x=>String(x||'')).join(' ').toLowerCase();return(!q||haystack.includes(q))&&(!st||status===st)});a.sort((x,y)=>{const d=paymentDate(x).localeCompare(paymentDate(y));return ($('#paymentSortOrder')?.value==='asc'?d:-d)||String(x.serial||'').localeCompare(String(y.serial||''),'zh-Hant',{numeric:true})});const counter=$('#paymentCount');if(counter)counter.textContent=`全部 ${db.payments.length} 筆｜目前顯示 ${a.length} 筆`;$('#paymentList').innerHTML=a.length?a.map(p=>{const status=p.status||statusFor(p);return `<div class="record"><h3>${esc(p.serial||'尚未產生')}｜${esc(p.vendorCode||'')} ${esc(p.vendor||'')}</h3><div class="meta">${esc(p.month||'—')}｜實付 $${money(p.amountPaid)}<br>付款憑證：${esc(voucher(p))}　<span class="status-pill">${esc(status)}</span></div><button class="secondary full" data-detail="${esc(p.id)}">查看明細</button></div>`}).join(''):'<p class="hint">尚無符合資料。</p>';$$('[data-detail]').forEach(b=>b.onclick=()=>openDetail(b.dataset.detail))}
function openDetail(id){const p=db.payments.find(x=>x.id===id);if(!p)return;currentDetailId=id;$('#detailBody').innerHTML=htmlRows([...rows(p),['建立時間',p.createdAt?new Date(p.createdAt).toLocaleString('zh-TW'):'—']]);const status=p.status||statusFor(p);$('#settleBtn').classList.toggle('hidden',status==='已銷帳'||status==='作廢');$('#undoSettleBtn').classList.toggle('hidden',status!=='已銷帳');const mailSentBtn=$('#mailSentBtn');if(mailSentBtn)mailSentBtn.classList.toggle('hidden',p.method!=='郵寄支票'||status!=='待寄出');const evidence=[...(p.invoicePhotos||[]).map((src,i)=>({src,label:`請款單／貨單照片 ${i+1}`})),...(p.checkPhoto?[{src:p.checkPhoto,label:'支票／客票照片'}]:[]),...(p.signatureData?[{src:p.signatureData,label:'廠商簽名'}]:[])];$('#detailImages').innerHTML=evidence.map(item=>`<figure class="evidence-item"><figcaption>${esc(item.label)}</figcaption><img src="${item.src}" alt="${esc(item.label)}"></figure>`).join('');show('detail')}
async function deleteCurrentPayment(){const p=db.payments.find(x=>x.id===currentDetailId);if(!p)return toast('找不到這筆付款資料');if(!confirm(`確定要刪除這筆付款資料嗎？\n\n廠商：${p.vendor||''}\n實付金額：$${money(p.amountPaid)}\n\n付款、照片、支票照片與廠商簽名都會一併移除。`))return;const typed=prompt('為避免誤刪，請輸入「刪除」兩個字：','');if(typed!=='刪除')return toast('未輸入正確文字，已取消刪除');const id=p.id,before=structuredClone(db);db.payments=db.payments.filter(x=>x.id!==id);db.correctionLogs=(db.correctionLogs||[]).filter(x=>x.paymentId!==id);Object.values(db.checks||{}).forEach(list=>list.forEach(item=>{if(item.paymentId===id){item.status='未使用';delete item.paymentId;delete item.dueDate}}));try{const saved=await saveAndVerifyDatabase();if(saved.payments.some(x=>x.id===id))throw new Error('刪除結果驗證失敗');db=saved;currentDetailId='';lastId='';runSearch();renderDue();toast('本筆付款資料已刪除');history=['home','search'];show('search',false)}catch(error){db=before;try{if(storageMode==='indexeddb')await writeToIndexedDB(db);else localStorage.setItem(KEY,JSON.stringify(db))}catch(rollbackError){console.error('刪除回復失敗',rollbackError)}console.error('刪除付款失敗',error);alert('刪除未完成，原付款資料已保留。')}}
function printDocument(title,body){
  const w=window.open('','_blank','width=900,height=900');
  if(!w)return toast('瀏覽器阻擋列印視窗，請允許彈出式視窗');
  const backUrl=location.href.split('#')[0];
  const ua=navigator.userAgent||'';
  const appleTablet=/Macintosh/i.test(ua)&&Number(navigator.maxTouchPoints||0)>1;
  const mobilePrint=/Android|iPhone|iPad|iPod/i.test(ua)||appleTablet;
  const printHint=mobilePrint?'<div class="print-hint">手機／平板請先確認預覽，再按「列印／另存PDF」</div>':'';
  const printOnLoad=mobilePrint?'':`<script>window.onload=()=>setTimeout(()=>window.print(),300)<\/script>`;
  w.document.open();w.document.write(`<!doctype html><html lang="zh-Hant"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>
  @page{size:A4;margin:10mm}*{box-sizing:border-box}body{font-family:-apple-system,BlinkMacSystemFont,"Segoe UI","Microsoft JhengHei",sans-serif;color:#111;margin:0;font-size:14px}.print-toolbar{position:sticky;top:0;z-index:99;display:flex;gap:10px;padding:10px;background:#0f4c5c}.print-toolbar button{flex:1;border:0;border-radius:10px;padding:12px 8px;font-weight:800;font-size:16px}.print-toolbar .primary{background:#fff;color:#0f4c5c}.print-toolbar .secondary{background:#dfeff2;color:#123}.print-hint{margin:0;padding:8px 12px;background:#fff3dc;color:#744b13;text-align:center;font-size:13px;font-weight:700}h1{text-align:center;font-size:22px;margin:8px 0 4px}.sub{text-align:center;color:#555;margin-bottom:12px}.info{width:100%;border-collapse:collapse;margin:8px 0 12px}.info th,.info td{border:1px solid #777;padding:6px 7px;vertical-align:top}.info th{width:24%;background:#f2f2f2;text-align:left}.photos{display:grid;grid-template-columns:1fr 1fr;gap:10px}.photos img{width:100%;max-height:220px;object-fit:contain;border:1px solid #aaa}.signature{margin-top:10px;border-top:1px solid #555;padding-top:6px}.signature img{display:block;max-width:420px;max-height:170px;object-fit:contain;background:white;border:1px solid #ddd}.foot{margin-top:12px;font-size:11px;color:#666;text-align:right}.report-table{width:100%;border-collapse:collapse;font-size:11px}.report-table th,.report-table td{border:1px solid #777;padding:5px;word-break:break-word}.report-table th{background:#eee}.summaryline{margin:8px 0 12px;font-weight:700}@media print{.print-toolbar,.print-hint{display:none!important}body{font-size:12px}h1{font-size:20px;margin-top:0}.signature img{max-height:150px}.photos img{max-height:200px}}
  </style></head><body><div class="print-toolbar"><button class="primary" onclick="try{window.close()}catch(e){};setTimeout(()=>{location.href='${backUrl}'},120)">返回系統</button><button class="secondary" onclick="window.print()">列印 / 另存PDF</button></div>${printHint}${body}${printOnLoad}</body></html>`);w.document.close();
}
function receiptPrintHtml(p){
  const dataRows=rows(p).filter(([k])=>!['自動計算實付'].includes(k));
  const table=`<table class="info">${dataRows.map(([k,v])=>`<tr><th>${esc(k)}</th><td>${esc(v)}</td></tr>`).join('')}</table>`;
  const invoices=(p.invoicePhotos||[]).map((x,i)=>`<div><b>請款單照片 ${i+1}</b><img src="${x}"></div>`).join('');
  const check=p.checkPhoto?`<div><b>支票照片</b><img src="${p.checkPhoto}"></div>`:'';
  const sig=p.signatureData?`<div class="signature"><b>廠商簽名</b><img src="${p.signatureData}"></div>`:'';
  return `<h1>${esc(getSystemName())}－廠商付款簽收單</h1><div class="sub">付款序號：${esc(p.serial)}</div>${table}<div class="photos">${invoices}${check}</div>${sig}<div class="foot">列印時間：${new Date().toLocaleString('zh-TW')}</div>`;
}
$('#mailSentBtn')?.addEventListener('click',async()=>{const p=db.payments.find(x=>x.id===currentDetailId);if(!p)return toast('找不到這筆付款資料');if(p.method!=='郵寄支票'||(p.status||statusFor(p))!=='待寄出')return toast('這筆不是待寄出的郵寄支票');if(!confirm(`確定這筆支票已經寄出？\n\n廠商：${p.vendor||''}\n支票號碼：${p.checkNumber||''}\n郵寄貼紙號碼：${p.mailStickerNumber||'—'}`))return;const before=structuredClone(db);p.status='已寄出';p.mailedAt=new Date().toISOString();p.mailedBy=(typeof currentUser!=='undefined'&&(currentUser?.name||currentUser?.username))||'徐鵬雙';p.updatedAt=p.mailedAt;try{db=await saveAndVerifyDatabase();toast('已標記為已寄出');openDetail(p.id);runSearch();renderDue()}catch(error){db=before;try{if(storageMode==='indexeddb')await writeToIndexedDB(db);else localStorage.setItem(KEY,JSON.stringify(db))}catch(rollbackError){console.error('寄出狀態回復失敗',rollbackError)}console.error('寄出狀態保存失敗',error);alert('寄出狀態未保存，原資料已保留。')}});
$('#settleBtn').onclick=async()=>{const p=db.payments.find(x=>x.id===currentDetailId);if(!p)return;const before=structuredClone(db);p.previousStatus=p.status||statusFor(p);p.status='已銷帳';p.settledAt=new Date().toISOString();try{db=await saveAndVerifyDatabase();toast('已完成銷帳並停止提醒');openDetail(p.id);renderDue()}catch(error){db=before;try{if(storageMode==='indexeddb')await writeToIndexedDB(db);else localStorage.setItem(KEY,JSON.stringify(db))}catch(rollbackError){console.error('銷帳回復失敗',rollbackError)}console.error('銷帳保存失敗',error);alert('銷帳未完成，原付款資料已保留。')}};
$('#undoSettleBtn').onclick=async()=>{const p=db.payments.find(x=>x.id===currentDetailId);if(!p||p.status!=='已銷帳')return;const inferredStatus=p.method==='郵寄支票'?((p.mailSentAt||p.mailedAt)?'已寄出':'待寄出'):statusFor(p);const target=p.previousStatus&&p.previousStatus!=='已銷帳'?p.previousStatus:(inferredStatus!=='已銷帳'?inferredStatus:null);if(!target){alert('無法確定原銷帳狀態，請先檢查付款紀錄。');return}if(!confirm('確定撤銷這筆銷帳，恢復為「'+target+'」嗎？\\n原始付款、支票及照片資料會保留。'))return;const before=structuredClone(db);p.status=target;p.unsettledAt=new Date().toISOString();p.unsettledBy=settings?.userName||'';delete p.settledAt;delete p.previousStatus;try{db=await saveAndVerifyDatabase();toast('已撤銷銷帳，恢復'+target);openDetail(p.id);runSearch();renderDue()}catch(error){db=before;console.error('撤銷銷帳失敗',error);alert('撤銷未保存，請重新整理確認狀態')}};
$('#deletePaymentBtn').onclick=deleteCurrentPayment;
$('#editPaymentBtn').onclick=async()=>{const p=db.payments.find(x=>x.id===currentDetailId);if(!p)return toast('找不到付款資料');const due=prompt('應付金額',p.amountDue??'');if(due===null)return;const paid=prompt('實付金額',p.amountPaid??'');if(paid===null)return;const note=prompt('扣款內容',p.deductionNote??'');if(note===null)return;const status=prompt('狀態：待轉帳／已開支票／已銷帳／作廢',p.status??'');if(status===null)return;if(!/^\d+(\.\d+)?$/.test(String(due).trim())||!/^(\d+(\.\d+)?)$/.test(String(paid).trim()))return toast('金額格式不正確');const before=structuredClone(db);p.amountDue=Number(due);p.amountPaid=Number(paid);p.deductionAmount=Math.max(0,p.amountDue-p.amountPaid);p.deductionNote=String(note).trim();if(['待轉帳','已開支票','已銷帳','作廢'].includes(String(status).trim()))p.status=String(status).trim();p.updatedAt=new Date().toISOString();try{db=await saveAndVerifyDatabase();toast('付款資料已修改並確認保存');openDetail(p.id);runSearch();renderDue()}catch(error){db=before;try{if(storageMode==='indexeddb')await writeToIndexedDB(db);else localStorage.setItem(KEY,JSON.stringify(db))}catch(rollbackError){console.error('修改回復失敗',rollbackError)}console.error('付款修改保存失敗',error);alert('修改未完成，原付款資料已保留。')}};
$('#printReceiptBtn').onclick=()=>{const p=db.payments.find(x=>x.id===currentDetailId);if(!p)return toast('找不到付款資料');printDocument(getSystemName()+' 付款簽收單 '+p.serial,receiptPrintHtml(p))};
function renderChecks(){
  $('#manageBank').innerHTML=db.banks.map(b=>`<option>${esc(b)}</option>`).join('');
  $('#manageBank').onchange=renderCheckList;
  renderCheckList();
}
let checkListDisplayBank='';
function checkIsReferenced(number,bank=''){
  const scopedBank=bank||checkListDisplayBank;
  const target=formatCheckNo(number||'');
  return db.payments.some(p=>p.status!=='作廢'&&paymentPartsOf(p).some(part=>formatCheckNo(part.checkNumber||'')===target&&(!scopedBank||part.bank===scopedBank)));
}
function checkPaymentReference(number,bank='',paymentId=''){
  const scopedBank=bank||checkListDisplayBank;
  const target=formatCheckNo(number||'');
  const direct=paymentId?db.payments.find(p=>p.id===paymentId&&p.status!=='作廢'):null;
  if(direct&&paymentPartsOf(direct).some(part=>formatCheckNo(part.checkNumber||'')===target&&(!scopedBank||part.bank===scopedBank)))return direct;
  return db.payments.find(p=>p.status!=='作廢'&&paymentPartsOf(p).some(part=>formatCheckNo(part.checkNumber||'')===target&&(!scopedBank||part.bank===scopedBank)))||null;
}
function checkVendorDisplay(payment){
  if(!payment)return '';
  return [String(payment.vendorCode||'').trim(),String(payment.vendor||'').trim()].filter(Boolean).join(' ');
}
async function removeUnusedCheck(bank,number){
  const list=db.checks[bank]||[];
  const item=list.find(x=>x.number===number);
  if(!item)return toast('找不到這張支票');
  if((item.status||'未使用')!=='未使用'||checkIsReferenced(number,bank))return toast('這張支票已使用，不能刪除');
  if(!confirm(`確定刪除測試支票 ${number}？`))return;
  const before=structuredClone(db);
  db.checks[bank]=list.filter(x=>x.number!==number);
  if(!await persistDatabaseSafely(before,'測試支票刪除保存失敗，原資料已保留'))return;
  toast('測試支票已刪除');
  renderCheckList();
}
async function clearUnusedChecksForBank(){
  const bank=$('#manageBank').value||db.banks[0];
  const list=db.checks[bank]||[];
  const removable=list.filter(x=>(x.status||'未使用')==='未使用'&&!checkIsReferenced(x.number,bank));
  if(!removable.length)return toast('沒有可清除的未使用支票');
  if(!confirm(`確定清除「${bank}」共 ${removable.length} 張未使用支票？\n已使用及付款紀錄中的支票都會保留。`))return;
  const word=prompt('為避免誤刪，請輸入「清除」');
  if(word!=='清除')return toast('未清除支票');
  const removeSet=new Set(removable.map(x=>x.number));
  const before=structuredClone(db);
  db.checks[bank]=list.filter(x=>!removeSet.has(x.number));
  if(!await persistDatabaseSafely(before,'未使用支票清除保存失敗，原資料已保留'))return;
  toast(`已清除 ${removable.length} 張未使用支票`);
  renderCheckList();
}
function renderCheckList(){
  const b=$('#manageBank').value||db.banks[0],a=db.checks[b]||[];
  checkListDisplayBank=b;
  const unused=a.filter(x=>(x.status||'未使用')==='未使用'&&!checkIsReferenced(x.number,b)).length;
  $('#checkList').innerHTML=`<div class="card"><h3>${esc(b)} 支票</h3><p class="hint">共 ${a.length} 張，可刪除的未使用支票 ${unused} 張。已使用支票會顯示付款廠商，且不可刪除。</p>${unused?'<button id="clearUnusedChecks" class="secondary danger full">清除本銀行未使用的測試支票</button>':''}</div>`+(a.length?a.map(x=>{const payment=checkPaymentReference(x.number,b,x.paymentId||'');const referenced=Boolean(payment)||checkIsReferenced(x.number,b);const canDelete=(x.status||'未使用')==='未使用'&&!referenced;const vendor=checkVendorDisplay(payment);const dueDate=x.dueDate||(payment?paymentPartsOf(payment).find(part=>formatCheckNo(part.checkNumber||'')===formatCheckNo(x.number)&&(!b||part.bank===b))?.checkDueDate:'')||'';return `<div class="record"><b>${esc(x.number)}</b><div class="meta">${esc(x.status||'未使用')}${vendor?`｜廠商：<b>${esc(vendor)}</b>`:''}${dueDate?'｜到期 '+esc(dueDate):''}${referenced?'｜已有付款紀錄':''}</div>${canDelete?`<button class="secondary danger" data-delete-check="${esc(x.number)}">刪除</button>`:''}</div>`}).join(''):'<p class="hint">尚未建立支票號碼。</p>');
  $('#clearUnusedChecks')?.addEventListener('click',clearUnusedChecksForBank);
  $$('[data-delete-check]').forEach(btn=>btn.onclick=()=>removeUnusedCheck(b,btn.dataset.deleteCheck));
}
function normalizeCheckNo(v){return formatCheckNo(v)}
function validCheckNo(v){return /^(?:[A-Z]+-\d+|\d+)$/.test(v)}
$('#newCheckNo').addEventListener('input',e=>e.target.value=normalizeCheckNo(e.target.value));
$('#checkPrefix').addEventListener('input',e=>e.target.value=e.target.value.toUpperCase().replace(/[^A-Z]/g,'').slice(0,2));
$('#addCheck').onclick=async()=>{const b=$('#manageBank').value,n=normalizeCheckNo($('#newCheckNo').value);if(!validCheckNo(n))return toast('票號請輸入英文與數字，例如 AB-00000862；系統會自動加入 -');const before=structuredClone(db);db.checks[b]??=[];if(db.checks[b].some(x=>x.number===n))return toast('票號已存在');db.checks[b].push({number:n,status:'未使用'});if(!await persistDatabaseSafely(before,'新增支票保存失敗，原資料已保留'))return;$('#newCheckNo').value='';renderCheckList()};
$('#addRange').onclick=async()=>{const b=$('#manageBank').value,prefix=$('#checkPrefix').value.trim().toUpperCase(),a=$('#rangeStart').value.trim(),z=$('#rangeEnd').value.trim();if(!/^[A-Z]{2}$/.test(prefix))return toast('請輸入兩位英文字母，例如 AB');if(!/^\d+$/.test(a)||!/^\d+$/.test(z))return toast('起始與結束號碼請輸入純數字');const startNo=+a,endNo=+z;if(endNo<startNo||endNo-startNo>500)return toast('範圍不正確');const w=Math.max(a.length,z.length),before=structuredClone(db);db.checks[b]??=[];for(let n=startNo;n<=endNo;n++){const no=`${prefix}-${String(n).padStart(w,'0')}`;if(!db.checks[b].some(x=>x.number===no))db.checks[b].push({number:no,status:'未使用'})}if(!await persistDatabaseSafely(before,'支票範圍保存失敗，原資料已保留'))return;renderCheckList()};
function normalizeReportVendorQuery(value){return String(value||'').trim().toLowerCase().replace(/[－–—-]/g,' ').replace(/\s+/g,' ').trim()}
function reportVendorQueryState(){const raw=String($('#reportVendorSearch')?.value||'').trim();if(!raw)return {raw:'',normalized:'',code:'',display:'全部廠商',matches:[]};const exact=resolveVendorInput(raw);if(exact)return {raw,normalized:normalizeReportVendorQuery(raw),code:String(exact.code),display:vendorLabel(exact),matches:[exact]};const normalized=normalizeReportVendorQuery(raw),matches=db.vendors.filter(v=>normalizeReportVendorQuery(`${v.code} ${v.name}`).includes(normalized));return {raw,normalized,code:null,display:matches.length===1?vendorLabel(matches[0]):`搜尋「${raw}」${matches.length?`（${matches.length} 家）`:''}`,matches}}
function reportVendorDisplayName(){return reportVendorQueryState().display}
function renderReportControls(){const options=$('#reportVendorOptions');if(options)options.innerHTML=db.vendors.slice().sort((a,b)=>String(a.code).localeCompare(String(b.code),'zh-Hant',{numeric:true})).map(v=>`<option value="${esc(vendorLabel(v))}"></option>`).join('');if(!$('#reportStart').value){const y=new Date().getFullYear();$('#reportStart').value=`${y}-01-01`;$('#reportEnd').value=`${y}-12-31`}const search=$('#reportVendorSearch');if(search&&!search.dataset.reportSearchBound){search.dataset.reportSearchBound='1';search.addEventListener('change',buildReport);search.addEventListener('keydown',event=>{if(event.key==='Enter'){event.preventDefault();buildReport()}})}buildReport()}
function reportData(){const vendorState=reportVendorQueryState(),s=$('#reportStart').value,e=$('#reportEnd').value;if(s&&e&&s>e){toast('報表起始日期不能晚於結束日期');return []}return db.payments.filter(p=>{let vendorMatch=true;if(vendorState.raw){if(vendorState.code!==null)vendorMatch=String(p.vendorCode||'')===vendorState.code;else vendorMatch=normalizeReportVendorQuery(`${p.vendorCode||''} ${p.vendor||''}`).includes(vendorState.normalized)}return vendorMatch&&(!s||paymentDate(p)>=s)&&(!e||paymentDate(p)<=e)}).slice().sort((a,b)=>{const d=paymentDate(a).localeCompare(paymentDate(b));return ($('#reportSortOrder')?.value==='asc'?d:-d)||String(a.serial||'').localeCompare(String(b.serial||''),'zh-Hant',{numeric:true})})}
function buildReport(){const a=reportData(),total=a.reduce((x,p)=>x+Number(p.amountPaid||0),0),ded=a.reduce((x,p)=>x+Number(p.deductionAmount||0),0),name=reportVendorDisplayName();$('#reportOutput').innerHTML=`<div class="card"><h2>${esc(getSystemName())}付款報表</h2><p>廠商：${esc(name)}<br>期間：${esc($('#reportStart').value)} ～ ${esc($('#reportEnd').value)}</p><p><b>付款筆數：${a.length} 筆　實付合計：$${money(total)}　扣款合計：$${money(ded)}</b></p><table class="report-table"><thead><tr><th>序號</th><th>日期</th><th>廠商</th><th>應付</th><th>實付</th><th>付款憑證</th><th>狀態</th></tr></thead><tbody>${a.map(p=>`<tr><td data-label="序號">${esc(p.serial||'')}</td><td data-label="日期">${esc(paymentDate(p))}</td><td data-label="廠商">${esc(`${p.vendorCode||''} ${p.vendor||''}`.trim())}</td><td data-label="應付">${money(p.amountDue)}</td><td data-label="實付">${money(p.amountPaid)}</td><td data-label="付款憑證">${esc(voucher(p))}</td><td data-label="狀態">${esc(p.status||statusFor(p))}</td></tr>`).join('')}</tbody></table></div>`}
$('#buildReport').onclick=buildReport;$('#printReport').onclick=()=>{const a=reportData(),total=a.reduce((x,p)=>x+Number(p.amountPaid||0),0),ded=a.reduce((x,p)=>x+Number(p.deductionAmount||0),0),name=reportVendorDisplayName();const body=`<h1>${esc(getSystemName())}－廠商付款報表</h1><div class="sub">廠商：${esc(name)}　期間：${esc($('#reportStart').value)} ～ ${esc($('#reportEnd').value)}</div><div class="summaryline">付款筆數：${a.length} 筆　實付合計：NT$ ${money(total)}　扣款合計：NT$ ${money(ded)}</div><table class="report-table"><thead><tr><th>序號</th><th>日期</th><th>廠商</th><th>應付</th><th>實付</th><th>付款憑證</th><th>狀態</th></tr></thead><tbody>${a.map(p=>`<tr><td data-label="序號">${esc(p.serial||'')}</td><td data-label="日期">${esc(paymentDate(p))}</td><td data-label="廠商">${esc(`${p.vendorCode||''} ${p.vendor||''}`.trim())}</td><td data-label="應付">${money(p.amountDue)}</td><td data-label="實付">${money(p.amountPaid)}</td><td data-label="付款憑證">${esc(voucher(p))}</td><td data-label="狀態">${esc(p.status||statusFor(p))}</td></tr>`).join('')}</tbody></table><div class="foot">列印時間：${new Date().toLocaleString('zh-TW')}</div>`;printDocument(getSystemName()+' 廠商付款報表',body)};$('#exportCsv').onclick=()=>{const a=reportData(),rows=[['序號','日期','廠商代號','廠商名稱','應付金額','折扣1','折扣2','折扣3','付稅金','實付金額','扣款','付款憑證','狀態'],...a.map(p=>[p.serial,paymentDate(p),p.vendorCode,p.vendor,p.amountDue,p.rate??100,p.rate2??100,p.rate3??100,p.taxPaid||0,p.amountPaid,p.deductionAmount,voucher(p),p.status||statusFor(p)])],csv='\ufeff'+rows.map(r=>r.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\n'),blob=new Blob([csv],{type:'text/csv'}),x=document.createElement('a');x.href=URL.createObjectURL(blob);x.download=getSystemName()+'_付款報表.csv';x.click();URL.revokeObjectURL(x.href)};
const legacyReportControls=renderReportControls;
function reportPaymentSummary(p){const parts=paymentPartsOf(p);return parts.length?parts.map(part=>paymentPartLabel(part,true)).join(' ＋ '):paymentMethodSummary(p)}
function reportEvidenceSummary(p){const invoice=(p.invoicePhotos||[]).length,ticket=p.checkPhoto?1:0,signature=p.signatureData?'簽名已存':'未簽名';return `請款${invoice} 張／票據${ticket} 張／${signature}`}
function reportPaymentSummaryHtml(p){const parts=paymentPartsOf(p);if(!parts.length)return esc(paymentMethodSummary(p));return parts.map(raw=>{const part=normalizePaymentPart(raw),details=[];if(part.bank)details.push(esc(part.bank));if(part.checkNumber)details.push(esc(formatCheckNo(part.checkNumber)));if(isPartCheckType(part.type)&&part.checkDueDate)details.push(`到期 <span class="report-due-date" style="color:#c62828;font-weight:900;-webkit-print-color-adjust:exact;print-color-adjust:exact">${esc(part.checkDueDate)}</span>`);if(part.transferDate)details.push(`日期 ${esc(part.transferDate)}`);const base=[esc(part.type),...details].filter(Boolean).join('｜');return `${base} $<span class="report-paid-amount" style="color:#c62828;background:#fff0ed;border-radius:7px;padding:2px 5px;font-weight:950;-webkit-print-color-adjust:exact;print-color-adjust:exact">${money(part.amount)}</span>`}).join(' ＋ ')}
function reportTableHtml(list){return `<table class="report-table" style="width:100%;table-layout:fixed;border-collapse:collapse;word-break:break-word;overflow-wrap:anywhere"><thead><tr><th>序號</th><th>收款月份</th><th>日期</th><th>廠商</th><th>應付</th><th>付稅金</th><th>實付</th><th>付款明細</th><th>存證</th><th>狀態</th></tr></thead><tbody>${list.map(p=>`<tr><td data-label="序號">${esc(p.serial||'')}</td><td data-label="收款月份">${esc(p.month||'—')}</td><td data-label="日期">${esc(paymentDate(p))}</td><td data-label="廠商"><span class="report-vendor-name" style="color:#007f8c;background:#e4f8fa;border-radius:7px;padding:2px 5px;font-weight:950;-webkit-print-color-adjust:exact;print-color-adjust:exact">${esc(`${p.vendorCode||''} ${p.vendor||''}`.trim())}</span></td><td data-label="應付">${money(p.amountDue)}</td><td data-label="付稅金">${money(p.taxPaid||0)}</td><td data-label="實付">$<span class="report-paid-amount" style="color:#c62828;background:#fff0ed;border-radius:7px;padding:2px 5px;font-weight:950;-webkit-print-color-adjust:exact;print-color-adjust:exact">${money(p.amountPaid)}</span></td><td data-label="付款明細">${reportPaymentSummaryHtml(p)}</td><td data-label="存證">${esc(reportEvidenceSummary(p))}</td><td data-label="狀態">${esc(p.status||statusFor(p))}</td></tr>`).join('')}</tbody></table>`}
function setReportAllPeriod(){const dates=db.payments.map(paymentDate).filter(x=>/^\d{4}-\d{2}-\d{2}$/.test(x)).sort();const y=new Date().getFullYear();$('#reportStart').value=dates[0]||`${y}-01-01`,$('#reportEnd').value=dates.at(-1)||`${y}-12-31`;buildReport();toast('已顯示全部付款期間')}
function ensureReportAllPeriodButton(){const actions=$('#printReport')?.parentElement;if(!actions||$('#reportAllPeriod'))return;const button=document.createElement('button');button.id='reportAllPeriod';button.type='button';button.className='secondary';button.textContent='全部期間';button.onclick=setReportAllPeriod;actions.insertBefore(button,actions.firstChild)}
buildReport=function(){const a=reportData(),total=a.reduce((x,p)=>x+Number(p.amountPaid||0),0),tax=a.reduce((x,p)=>x+Number(p.taxPaid||0),0),ded=a.reduce((x,p)=>x+Number(p.deductionAmount||0),0),name=reportVendorDisplayName();$('#reportOutput').innerHTML=`<div class="card"><h2>${esc(getSystemName())}付款報表</h2><p>廠商：${esc(name)}<br>期間：${esc($('#reportStart').value)} ～ ${esc($('#reportEnd').value)}</p><p><b>付款筆數：${a.length} 筆　<span class="report-paid-total" style="color:#c62828;background:#fff0ed;border-radius:7px;padding:2px 5px;font-weight:950;-webkit-print-color-adjust:exact;print-color-adjust:exact">實付合計：${money(total)}</span>　付稅金合計：${money(tax)}　扣款合計：${money(ded)}</b></p>${reportTableHtml(a)}</div>`};
renderReportControls=function(){legacyReportControls();ensureReportAllPeriodButton();$('#buildReport').onclick=buildReport;$('#printReport').onclick=()=>{const a=reportData(),total=a.reduce((x,p)=>x+Number(p.amountPaid||0),0),tax=a.reduce((x,p)=>x+Number(p.taxPaid||0),0),ded=a.reduce((x,p)=>x+Number(p.deductionAmount||0),0),name=reportVendorDisplayName();const body=`<h1>${esc(getSystemName())}－廠商付款報表</h1><div class="sub">廠商：${esc(name)}　期間：${esc($('#reportStart').value)} ～ ${esc($('#reportEnd').value)}</div><div class="summaryline">付款筆數：${a.length} 筆　<span style="color:#c62828;font-weight:950">實付合計：NT$ ${money(total)}</span>　付稅金合計：NT$ ${money(tax)}　扣款合計：NT$ ${money(ded)}</div>${reportTableHtml(a)}<div class="foot">列印時間：${new Date().toLocaleString('zh-TW')}</div>`;printDocument(getSystemName()+' 廠商付款報表',body)};$('#exportCsv').onclick=()=>{const a=reportData(),csvRows=[['序號','收款月份','建立日期','廠商代號','廠商名稱','應付金額','折扣1','折扣2','折扣3','付稅金','實付金額','付款明細','請款單照片','票據照片','廠商簽名','狀態'],...a.map(p=>[p.serial,p.month,paymentDate(p),p.vendorCode,p.vendor,p.amountDue,p.rate??100,p.rate2??100,p.rate3??100,p.taxPaid||0,p.amountPaid,reportPaymentSummary(p),(p.invoicePhotos||[]).length,p.checkPhoto?'1':'0',p.signatureData?'已保存':'未簽名',p.status||statusFor(p)])],csv='\ufeff'+csvRows.map(row=>row.map(v=>`"${String(v??'').replace(/"/g,'""')}"`).join(',')).join('\n'),blob=new Blob([csv],{type:'text/csv'}),x=document.createElement('a');x.href=URL.createObjectURL(blob);x.download=getSystemName()+'_付款報表.csv';x.click();setTimeout(()=>URL.revokeObjectURL(x.href),1500)};};
let editingVendorCode='';
function renderVendorManager(){
  const q=($('#vendorSearchManage')?.value||'').trim().toLowerCase();
  const list=db.vendors.filter(v=>!q||`${v.code} ${v.name}`.toLowerCase().includes(q));
  $('#vendorManageRows').innerHTML=list.length?list.map(v=>`<div class="vendor-row"><b>${esc(v.code)}</b><span>${esc(v.name)}</span><div><button class="secondary" data-ev="${esc(v.code)}">修改</button> <button class="secondary danger" data-dvm="${esc(v.code)}">停用</button></div></div>`).join(''):'<p class="hint">尚無符合的廠商。</p>';
  $$('[data-ev]').forEach(b=>b.onclick=()=>{const v=db.vendors.find(x=>x.code===b.dataset.ev);if(!v)return;editingVendorCode=v.code;$('#vendorCodeManage').value=v.code;$('#vendorNameManage').value=v.name;$('#saveVendorManage').textContent='儲存修改';window.scrollTo({top:0,behavior:'smooth'})});
  $$('[data-dvm]').forEach(b=>b.onclick=async()=>{const code=b.dataset.dvm;if(confirm('停用這個廠商？舊付款資料會保留。')){const before=structuredClone(db);db.vendors=db.vendors.filter(v=>v.code!==code);if(!await persistDatabaseSafely(before,'廠商停用保存失敗，原資料已保留'))return;renderVendorManager();renderLists()}});
}
async function clearAllVendorsSafely(){
  const count=db.vendors.length;
  if(!count)return toast('目前沒有廠商資料可以清除');
  if(!confirm(`確定要清除全部 ${count} 家廠商嗎？\n\n只會移除廠商基本資料與新增付款下拉清單。\n歷史付款中的廠商代號、名稱、付款、照片與簽名都會保留。\n系統會先建立完整內部備份。`))return;
  try{if(typeof window.shuangfaInternalBackup==='function')await window.shuangfaInternalBackup('清除全部廠商前完整備份');else throw new Error('完整內部備份功能尚未就緒')}catch(error){console.error('清除廠商前備份失敗',error);return alert('完整內部備份失敗，系統沒有清除任何廠商資料。')}
  const typed=prompt('為避免誤刪，請輸入「清除廠商」四個字：','');
  if(typed!=='清除廠商')return toast('輸入不正確，已取消清除廠商');
  const before=structuredClone(db);
  db.vendors=[];
  db.vendorCatalogCleared=true;
  if(!await persistDatabaseSafely(before,'廠商清除保存失敗，原資料已保留'))return;
  editingVendorCode='';$('#vendorCodeManage').value='';$('#vendorNameManage').value='';$('#saveVendorManage').textContent='新增';
  renderLists();renderVendorManager();
  toast(`已清除 ${count} 家廠商，歷史付款資料已保留`);
  alert(`清除完成。\n\n已清除：廠商基本資料與新增付款下拉清單。\n已保留：歷史付款、照片、簽名與完整內部備份。`);
}
$('#vendorSearchManage').oninput=renderVendorManager;
$('#saveVendorManage').onclick=async()=>{const code=$('#vendorCodeManage').value.trim(),name=$('#vendorNameManage').value.trim();if(!code||!name)return toast('請填廠商代號與名稱');const before=structuredClone(db),wasEditing=Boolean(editingVendorCode),beforeEditingCode=editingVendorCode;if(wasEditing){if(code!==editingVendorCode&&db.vendors.some(v=>v.code===code))return toast('廠商代號不可重複');const v=db.vendors.find(v=>v.code===editingVendorCode);if(v){v.code=code;v.name=name;db.payments.forEach(p=>{if(p.vendorCode===editingVendorCode){p.vendorCode=code;p.vendor=name}})}editingVendorCode='';$('#saveVendorManage').textContent='新增'}else{if(db.vendors.some(v=>v.code===code))return toast('廠商代號不可重複');db.vendors.push({code,name})}db.vendors.sort((a,b)=>a.code.localeCompare(b.code,'zh-Hant',{numeric:true}));if(!await persistDatabaseSafely(before,'廠商資料保存失敗，原資料已保留')){editingVendorCode=beforeEditingCode;$('#vendorCodeManage').value=code;$('#vendorNameManage').value=name;$('#saveVendorManage').textContent=wasEditing?'儲存修改':'新增';return}$('#vendorCodeManage').value='';$('#vendorNameManage').value='';renderVendorManager();renderLists();toast(wasEditing?'廠商資料已修改':'廠商已新增')};
$('#clearAllVendorsBtn').onclick=clearAllVendorsSafely;
function renderSettings(){$('#systemNameInput').value=getSystemName();const hl={payment:'新增付款',settlement:'查詢付款資料',reminder:'支票管理',report:'報表中心',...(settings.homeLabels||{})};$('#homeLabelPayment').value=hl.payment;$('#homeLabelSettlement').value=hl.settlement;$('#homeLabelReminder').value=hl.reminder;$('#homeLabelReport').value=hl.report;$('#autoBackupToggle').checked=settings.autoBackup;renderBackupStatus();renderInternalBackupStatus();renderStorageStatus();$('#bankChips').innerHTML=db.banks.map((v,i)=>`<button class="chip" data-db="${i}">${esc(v)} ×</button>`).join('');$('#methodChips').innerHTML=db.methods.map((v,i)=>`<button class="chip" data-dm="${i}">${esc(v)} ×</button>`).join('');$$('[data-db]').forEach(x=>x.onclick=async()=>{const n=db.banks[+x.dataset.db];if(db.payments.some(p=>paymentPartsOf(p).some(part=>part.bank===n)))return toast('這家銀行已有付款紀錄，不能刪除');const before=structuredClone(db);db.banks.splice(+x.dataset.db,1);delete db.checks[n];if(!await persistDatabaseSafely(before,'銀行刪除保存失敗，原資料已保留'))return;renderSettings()});$$('[data-dm]').forEach(x=>x.onclick=async()=>{const v=db.methods[+x.dataset.dm];if(['現金','支票','郵寄支票','轉帳','匯款'].includes(v))return toast('基本付款方式不可刪除');const before=structuredClone(db);db.methods.splice(+x.dataset.dm,1);if(!await persistDatabaseSafely(before,'付款方式刪除保存失敗，原資料已保留'))return;renderSettings()})}

$('#saveSystemName').onclick=()=>{const name=$('#systemNameInput').value.trim();if(!name)return toast('請輸入系統名稱');settings.systemName=name.slice(0,30);saveSettings();applySystemName();buildReport();toast('系統名稱已更新')};
$('#resetSystemName').onclick=()=>{if(!confirm('確定恢復成「雙發付款管理系統」？'))return;settings.systemName='雙發付款管理系統';saveSettings();applySystemName();renderSettings();buildReport();toast('已恢復預設名稱')};
$('#saveHomeLabels').onclick=()=>{settings.homeLabels={payment:$('#homeLabelPayment').value.trim()||'新增付款',settlement:$('#homeLabelSettlement').value.trim()||'查詢付款資料',reminder:$('#homeLabelReminder').value.trim()||'支票管理',report:$('#homeLabelReport').value.trim()||'報表中心'};saveSettings();applyHomeLabels();toast('首頁文字已更新')};$('#resetHomeLabels').onclick=()=>{if(!confirm('確定恢復首頁預設文字？'))return;settings.homeLabels={payment:'新增付款',settlement:'查詢付款資料',reminder:'支票管理',report:'報表中心'};saveSettings();applyHomeLabels();renderSettings();toast('已恢復預設文字')};
$('#addBank').onclick=async()=>{const v=$('#newBank').value.trim();if(!v)return;if(db.banks.includes(v))return toast('銀行已存在');const before=structuredClone(db);db.banks.push(v);db.checks[v]??=[];if(!await persistDatabaseSafely(before,'新增銀行保存失敗，原資料已保留'))return;$('#newBank').value='';renderSettings()};$('#addMethod').onclick=async()=>{const v=$('#newMethod').value.trim();if(!v)return;if(db.methods.includes(v))return toast('付款方式已存在');const before=structuredClone(db);db.methods.push(v);if(!await persistDatabaseSafely(before,'新增付款方式保存失敗，原資料已保留'))return;$('#newMethod').value='';renderSettings()};
$('#autoBackupToggle').onchange=e=>{settings.autoBackup=e.target.checked;saveSettings();renderBackupStatus()};function renderBackupStatus(){const snaps=JSON.parse(localStorage.getItem(BACKUP_KEY)||'[]'),last=localStorage.getItem('shuangfa_last_backup');$('#backupStatus').innerHTML=`自動備份：<b>${settings.autoBackup?'開啟':'關閉'}</b><br>手機內備份：${snaps.length} 份<br>最近完整備份：${last?new Date(last).toLocaleString('zh-TW'):'尚未備份'}`}
function backupFileName(){const d=new Date(),z=n=>String(n).padStart(2,'0');return `雙發付款完整備份_${d.getFullYear()}-${z(d.getMonth()+1)}-${z(d.getDate())}_${z(d.getHours())}-${z(d.getMinutes())}.json`}
function downloadBackup(msg=true){const payload={app:getSystemName(),version:'V8.3 Build 0331・報表配色及支票金額統計版・測試免授權版',backupAt:new Date().toISOString(),data:db,settings},blob=new Blob([JSON.stringify(payload,null,2)],{type:'application/json'}),a=document.createElement('a');a.href=URL.createObjectURL(blob);a.download=backupFileName();a.click();setTimeout(()=>URL.revokeObjectURL(a.href),1500);localStorage.setItem('shuangfa_last_backup',new Date().toISOString());renderBackupStatus();renderInternalBackupStatus();renderStorageStatus();if(msg){toast('完整備份檔已產生');if(window.shuangfaSpeak)window.shuangfaSpeak('資料已備份完成。','backup',true)}}
async function importBackupFile(event){const file=event.target.files?.[0];event.target.value='';if(!file)return;const before=structuredClone(db),beforeSettings=structuredClone(settings);try{const raw=JSON.parse(await file.text()),x=raw.data||raw;if(!x||!Array.isArray(x.payments)||!Array.isArray(x.vendors))throw new Error('備份檔格式不正確');const imported=migrate(x);const importedSettings=raw.settings&&typeof raw.settings==='object'?raw.settings:null;db=imported;if(importedSettings){const base=loadSettings();settings={...base,...importedSettings,homeLabels:{...base.homeLabels,...(importedSettings.homeLabels||{})}}}await saveAndVerifyDatabase();const saved=await readPersistedDatabase();if(fullDatabaseEvidenceShape(saved)!==fullDatabaseEvidenceShape(imported))throw new Error('備份還原結果驗證失敗');saveSettings();db=saved;renderLists();renderSettings();renderDue();toast(`完整備份已還原並驗證（${saved.payments.length} 筆）`);if(window.shuangfaSpeak)window.shuangfaSpeak('備份資料已還原完成。','backup',true)}catch(error){db=before;settings=beforeSettings;try{await saveWithStorageRecovery()}catch(rollbackError){console.error('備份還原回復失敗',rollbackError)}console.error('備份匯入失敗',error);alert('備份還原失敗，原付款資料已保留。請確認備份檔完整後再試。')}}
async function readLatestInternalBackup(){const source=localStorage.getItem('shuangfa_latest_full_backup_source');if(source!=='local'){try{if(typeof readFromIndexedDB==='function'){const backup=await readFromIndexedDB(IDB_BACKUP_KEY);if(backup?.data&&Array.isArray(backup.data.payments))return backup}}catch(error){console.warn('讀取 IndexedDB 內部備份失敗，改讀本機備援',error)}}try{const raw=localStorage.getItem(INTERNAL_BACKUP_FALLBACK_KEY);const backup=raw?JSON.parse(raw):null;return backup?.data&&Array.isArray(backup.data.payments)?backup:null}catch(error){console.warn('讀取本機完整備援失敗',error);return null}}
async function renderInternalBackupStatus(){const el=$('#internalBackupStatus');if(!el)return;try{const backup=await readLatestInternalBackup();if(!backup?.data){el.textContent='最近內部備份：尚未建立';return}const at=backup.backupAt?new Date(backup.backupAt).toLocaleString('zh-TW'):'時間不明';el.innerHTML=`最近內部備份：<b>${esc(at)}</b><br>備份原因：${esc(backup.reason||'系統自動備份')}｜付款：<b>${(backup.data.payments||[]).length} 筆</b>`}catch(error){el.textContent='最近內部備份：目前無法讀取';console.warn('內部備份狀態讀取失敗',error)}}
async function restoreLatestInternalBackup(){let backup;try{backup=await readLatestInternalBackup()}catch(error){console.error('讀取最近內部備份失敗',error)}if(!backup?.data||!Array.isArray(backup.data.payments)||!Array.isArray(backup.data.vendors))return alert('目前沒有可還原的內部完整備份。');const count=backup.data.payments.length,at=backup.backupAt?new Date(backup.backupAt).toLocaleString('zh-TW'):'時間不明';if(!confirm(`確定從最近一次內部備份還原嗎？\n\n備份時間：${at}\n付款筆數：${count} 筆\n原因：${backup.reason||'系統自動備份'}\n\n目前資料會被備份內容取代；系統會先保留目前資料。`))return;const before=structuredClone(db),beforeSettings=structuredClone(settings);try{db=migrate(backup.data);if(backup.settings&&typeof backup.settings==='object'){const base=loadSettings();settings={...base,...backup.settings,homeLabels:{...base.homeLabels,...(backup.settings.homeLabels||{})}}}await saveAndVerifyDatabase();const saved=await readPersistedDatabase();if(fullDatabaseEvidenceShape(saved)!==fullDatabaseEvidenceShape(backup.data))throw new Error('最近內部備份還原驗證失敗');saveSettings();db=saved;renderLists();renderSettings();renderDue();toast(`最近內部備份已還原並驗證（${saved.payments.length} 筆）`);if(window.shuangfaSpeak)window.shuangfaSpeak('最近內部備份已還原完成。','backup',true)}catch(error){db=before;settings=beforeSettings;try{await saveWithStorageRecovery()}catch(rollbackError){console.error('內部備份還原回復失敗',rollbackError)}console.error('內部備份還原失敗',error);alert('內部備份還原失敗，原付款資料已保留。')}}
$('#exportBtn').onclick=()=>downloadBackup(true);$('#compressPhotosBtn')?.addEventListener('click',compressAllPhotosSafely);$('#restoreInternalBackupBtn')?.addEventListener('click',restoreLatestInternalBackup);$('#importInput').onchange=importBackupFile;
async function createOpeningBackup(){if(!settings.autoBackup)return;const day=localDate();if(localStorage.getItem('shuangfa_full_open_backup_day')===day)return;try{if(typeof window.shuangfaInternalBackup==='function'){await window.shuangfaInternalBackup('開啟系統自動完整備份');localStorage.setItem('shuangfa_full_open_backup_day',day);localStorage.setItem('shuangfa_last_auto_backup',new Date().toISOString());return}const tag='open-'+day,a=JSON.parse(localStorage.getItem(BACKUP_KEY)||'[]');if(a.some(x=>x.tag===tag))return;const slim=structuredClone(db);slim.payments=(slim.payments||[]).map(x=>({...x,invoicePhotos:[],checkPhoto:'',signatureData:''}));a.unshift({at:new Date().toISOString(),tag,reason:'開啟系統精簡快照（完整備份尚未就緒）',data:slim});localStorage.setItem(BACKUP_KEY,JSON.stringify(a.slice(0,7)));localStorage.setItem('shuangfa_last_auto_backup',new Date().toISOString())}catch(e){console.error('開啟自動完整備份失敗',e)}}
function pendingCheckReminderRows(){
  const today=new Date();today.setHours(0,0,0,0);
  return (db.payments||[]).flatMap(p=>{
    const status=p.status||statusFor(p);
    if(['已銷帳','作廢'].includes(status))return [];
    return paymentPartsOf(p).map(normalizePaymentPart).filter(part=>isPartCheckType(part.type)).map(part=>{
      const dueDate=part.checkDueDate||'';
      const due=dueDate?new Date(`${dueDate}T00:00:00`):null;
      let dueLabel='未填到期日',dueRank=Number.MAX_SAFE_INTEGER;
      if(due&&!Number.isNaN(due.getTime())){
        dueRank=due.getTime();
        if(due<today)dueLabel='已逾期';
        else if(due.getTime()===today.getTime())dueLabel='今天到期';
        else dueLabel='未到期';
      }
      return {payment:p,part,dueDate,dueLabel,dueRank,status};
    });
  }).sort((a,b)=>a.dueRank-b.dueRank||String(a.payment.vendorCode||'').localeCompare(String(b.payment.vendorCode||''),'zh-Hant',{numeric:true}));
}
function renderDue(){
  const box=$('#dueNotice');if(!box)return;
  const rows=pendingCheckReminderRows();
  box.classList.toggle('hidden',!rows.length);
  if(!rows.length){box.innerHTML='';return}
  const amountOf=row=>Number(row.part.amount??row.payment.amountPaid??0);
  const unpaidTotal=rows.reduce((sum,row)=>sum+amountOf(row),0);
  const overdueTotal=rows.filter(row=>row.dueLabel==='已逾期').reduce((sum,row)=>sum+amountOf(row),0);
  box.innerHTML=`<div class="pending-check-head"><b>🧾 尚未銷帳支票</b><div class="pending-check-head-meta"><span>共 ${rows.length} 張</span><strong class="pending-check-total">未付款總額 $${money(unpaidTotal)}</strong><strong class="pending-check-overdue-total">已逾期總額 $${money(overdueTotal)}</strong></div></div><p class="pending-check-note">逾期金額包含在未付款總額內；支票完成銷帳後會自動移除。</p><div class="pending-check-list">${rows.map(({payment:p,part,dueDate,dueLabel,status})=>`<button type="button" class="pending-check-row" data-pending-check-detail="${esc(p.id)}"><span class="pending-check-date">${esc(dueDate||'未填日期')}</span><span class="pending-check-main"><b>${esc(`${p.vendorCode||''} ${p.vendor||''}`.trim())}</b><small>${esc([part.type,part.bank,formatCheckNo(part.checkNumber||'')].filter(Boolean).join('｜')||'支票')}</small></span><span class="pending-check-amount">${money(amountOf({payment:p,part}))}</span><span class="pending-check-state ${dueLabel==='已逾期'?'is-overdue':dueLabel==='今天到期'?'is-today':''}">${esc(dueLabel)}｜${esc(status)}</span></button>`).join('')}</div>`;
  $$('[data-pending-check-detail]').forEach(button=>button.onclick=()=>openDetail(button.dataset.pendingCheckDetail));
}


// ===== AI 照片辨識（測試版） =====
function normalizeDigits(s=''){return s.replace(/[OoＯ]/g,'0').replace(/[Il｜]/g,'1').replace(/[,，\s]/g,'')}
function parseOcrText(text){
  const raw=text||'', compact=raw.replace(/\s+/g,' ');
  const result={raw};
  const vendor=db.vendors.find(v=>compact.includes(v.code)||compact.includes(v.name));
  if(vendor){result.vendorCode=vendor.code;result.vendor=vendor.name}
  const bankMap=[['彰化銀行','彰化銀行'],['彰銀','彰化銀行'],['板信銀行','板信銀行'],['板信','板信銀行'],['臺灣銀行','臺灣銀行'],['台灣銀行','臺灣銀行'],['合作金庫','合作金庫'],['第一銀行','第一銀行'],['華南銀行','華南銀行'],['國泰世華','國泰世華'],['中國信託','中國信託']];
  for(const [k,v] of bankMap){if(compact.includes(k)){result.bank=v;break}}
  const dates=[...compact.matchAll(/(20\d{2}|1\d{2})[\/\.\-年](\d{1,2})[\/\.\-月](\d{1,2})日?/g)];
  if(dates.length){let [,y,m,d]=dates[0];if(+y<1911)y=String(+y+1911);result.date=`${y}-${String(+m).padStart(2,'0')}-${String(+d).padStart(2,'0')}`}
  const moneyMatches=[...compact.matchAll(/(?:NT\$|NTD|新臺幣|新台幣|金額|合計|實付)?\s*[$＄]?\s*([0-9０-９][0-9０-９,，]{2,})(?:\s*元)?/g)].map(m=>Number(normalizeDigits(m[1]).replace(/[０-９]/g,c=>String('０１２３４５６７８９'.indexOf(c))))).filter(n=>Number.isFinite(n)&&n>=100&&n<100000000);
  if(moneyMatches.length)result.amount=Math.max(...moneyMatches);
  const checkMatch=compact.match(/(?:票號|支票號碼|號碼)[:：\s]*([0-9０-９Oo]{5,12})/i)||compact.match(/\b([0-9０-９]{7,10})\b/);
  if(checkMatch)result.checkNumber=formatCheckNo(normalizeDigits(checkMatch[1]).replace(/[０-９]/g,c=>String('０１２３４５６７８９'.indexOf(c))));
  return result;
}
function renderOcrResult(r){
  const lines=[];
  if(r.vendor)lines.push(`廠商：${r.vendorCode}－${r.vendor}`);
  if(r.bank)lines.push(`銀行：${r.bank}`);
  if(r.checkNumber)lines.push(`支票號碼：${r.checkNumber}`);
  if(r.date)lines.push(`日期：${r.date}`);
  if(r.amount)lines.push(`辨識金額：$${money(r.amount)}`);
  if(!lines.length)lines.push('目前沒有辨識出可自動帶入的欄位，請查看原始文字並手動輸入。');
  const el=$('#ocrResult');el.classList.remove('hidden');
  el.innerHTML=`<b>辨識結果（請人工確認）</b><br>${lines.map(esc).join('<br>')}<button id="applyOcr" class="primary full">確認並帶入資料</button><details><summary>查看辨識原始文字</summary><div class="mini">${esc((r.raw||'').slice(0,3000))}</div></details>`;
  $('#applyOcr').onclick=()=>{
    if(r.vendor){draft.vendorCode=r.vendorCode;draft.vendor=r.vendor;$('#vendorInput').value=`${r.vendorCode}－${r.vendor}`}
    if(r.amount){$('#amountDue').value=r.amount;updateCalculation()}
    if(r.bank){draft.bank=r.bank;$('#selectedBank').value=r.bank}
    if(r.checkNumber)draft.checkNumber=r.checkNumber;
    if(r.date){if(draft.method==='支票')$('#checkDueDate').value=r.date;else if(draft.method==='轉帳')$('#transferDate').value=r.date}
    toast('AI 辨識資料已帶入，請再檢查一次');
  }
}
$('#runOcr').onclick=async()=>{
  const imgs=[...invoicePhotos,checkPhoto].filter(Boolean);
  if(!imgs.length)return toast('請先拍攝請款單或支票');
  if(!window.Tesseract)return toast('AI 辨識元件尚未載入，請確認網路連線');
  const btn=$('#runOcr'),progress=$('#ocrProgress');btn.disabled=true;btn.textContent='辨識中…';progress.textContent='準備辨識模型…';
  try{
    let all='';
    for(let i=0;i<imgs.length;i++){
      const res=await Tesseract.recognize(imgs[i],'chi_tra+eng',{logger:m=>{if(m.status==='recognizing text')progress.textContent=`辨識第 ${i+1}/${imgs.length} 張：${Math.round((m.progress||0)*100)}%`;else progress.textContent=`第 ${i+1}/${imgs.length} 張：${m.status||'處理中'}`}});
      all+='\n'+(res.data?.text||'');
    }
    renderOcrResult(parseOcrText(all));progress.textContent='辨識完成。請確認結果後再帶入。';
  }catch(err){console.error(err);progress.textContent='辨識失敗，請確認網路，或換一張光線較亮、文字較清楚的照片。';toast('AI 辨識失敗')}
  finally{btn.disabled=false;btn.textContent='✨ 重新 AI 辨識'}
};

applySystemName();applyHomeLabels();renderLists();renderDue();renderStorageStatus();



// ===== Build 009：付款照片點選放大 =====
function openPhotoViewer(src){
  if(!src)return;
  const viewer=$('#photoViewer'), img=$('#photoViewerImage');
  if(!viewer||!img)return;
  img.src=src;
  viewer.classList.remove('hidden');
  viewer.setAttribute('aria-hidden','false');
  document.body.style.overflow='hidden';
}
function closePhotoViewer(){
  const viewer=$('#photoViewer'), img=$('#photoViewerImage');
  if(!viewer)return;
  viewer.classList.add('hidden');
  viewer.setAttribute('aria-hidden','true');
  if(img)img.src='';
  document.body.style.overflow='';
}
document.addEventListener('click',e=>{
  const photo=e.target.closest('#detailImages img');
  if(photo){e.preventDefault();openPhotoViewer(photo.src);return;}
  if(e.target.id==='closePhotoViewer'||e.target.id==='photoViewer')closePhotoViewer();
});
document.addEventListener('keydown',e=>{if(e.key==='Escape')closePhotoViewer()});

// ===== V8.3 DEV Build 010・登入語音完整修正版：PWA 安裝與更新 =====
function updateOfflineStatus(){
  const el=document.querySelector('#offlineStatus');
  if(!el)return;
  el.innerHTML=navigator.onLine
    ? '目前：<b>已連線</b>。目前版本 V8.3 Build 0331，可檢查新版；付款資料仍保存在本機。'
    : '目前：<b>離線使用中</b>。目前版本 V8.3 Build 0331；新增、查詢、簽名、列印與備份仍可操作。';
}
window.addEventListener('online',updateOfflineStatus);
window.addEventListener('offline',updateOfflineStatus);
updateOfflineStatus();

function activateWaitingWorker(registration){
  const waiting=registration?.waiting;
  if(!waiting)return false;
  waiting.postMessage({type:'SKIP_WAITING'});
  return true;
}
function watchInstallingWorker(registration){
  const installing=registration?.installing;
  if(!installing)return false;
  installing.addEventListener('statechange',()=>{
    if(installing.state==='installed')activateWaitingWorker(registration);
  });
  return true;
}

let swRegistration=null;
if('serviceWorker' in navigator){
  window.addEventListener('load',async()=>{
    try{
      swRegistration=await navigator.serviceWorker.register('./sw.js?v=83423',{scope:'./',updateViaCache:'none'});
      activateWaitingWorker(swRegistration);
      watchInstallingWorker(swRegistration);
      updateOfflineStatus();
    }catch(err){
      console.error('離線功能安裝失敗',err);
      const el=document.querySelector('#offlineStatus');
      if(el)el.textContent='離線功能尚未安裝成功，請連網重新開啟一次。';
    }
  });
  let refreshing=false;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{
    if(refreshing)return;
    refreshing=true;
    location.reload();
  });
}
const updateBtn=document.querySelector('#checkUpdateBtn');
if(updateBtn)updateBtn.onclick=async()=>{
  if(!navigator.onLine)return toast('目前沒有網路，無法檢查更新');
  updateBtn.disabled=true;
  updateBtn.textContent='正在檢查更新…';
  try{
    if(!swRegistration)swRegistration=await navigator.serviceWorker.getRegistration('./');
    if(swRegistration){
      await swRegistration.update();
      if(activateWaitingWorker(swRegistration)){
        toast('找到新版，正在更新並重新開啟');
      }else if(watchInstallingWorker(swRegistration)){
        toast('找到新版，正在下載更新檔');
      }else{
        toast('目前已是最新版本');
      }
    }else{
      toast('離線功能尚未安裝，請重新整理頁面');
    }
  }catch(err){
    console.error(err);
    toast('檢查更新失敗，請稍後再試');
  }finally{
    updateBtn.disabled=false;
    updateBtn.textContent='連網時檢查更新';
  }
};


// ===== V8.3 DEV Build 014：清除付款資料與本日郵寄清單 =====
function todayMailItems(dateValue){
  const d=dateValue||localDate();
  const numericTail=value=>{const m=String(value||'').match(/(\d+)(?!.*\d)/);return m?Number(m[1]):Number.MAX_SAFE_INTEGER};
  return db.payments
    .filter(p=>p.method==='郵寄支票'&&((p.mailDate||'')===d||(!p.mailDate&&paymentDate(p)===d)))
    .sort((a,b)=>numericTail(a.checkNumber)-numericTail(b.checkNumber)||String(a.checkNumber||'').localeCompare(String(b.checkNumber||''),'zh-Hant',{numeric:true})||numericTail(a.mailStickerNumber)-numericTail(b.mailStickerNumber));
}
function renderTodayMail(){
  const input=$('#todayMailDate');if(!input)return;
  if(!input.value)input.value=localDate();
  const a=todayMailItems(input.value),total=a.reduce((s,p)=>s+Number(p.amountPaid||0),0);
  const stickers=[...new Set(a.map(p=>p.mailStickerNumber).filter(Boolean))].sort((x,y)=>String(x).localeCompare(String(y),'zh-Hant',{numeric:true}));
  $('#todayMailSummary').innerHTML=`寄件日期：<b>${esc(input.value)}</b><br>共 <b>${a.length}</b> 筆｜合計 <b>NT$ ${money(total)}</b><br>郵寄貼紙號碼：${stickers.length?stickers.map(esc).join('、'):'尚未填寫'}`;
  $('#todayMailList').innerHTML=a.length?a.map((p,i)=>`<div class="record"><h3>${i+1}. ${esc(p.vendorCode||'')} ${esc(p.vendor||'')}</h3><div class="meta">支票號碼：${esc(p.checkNumber||'—')}<br>到期日：${esc(p.checkDueDate||'—')}｜金額：NT$ ${money(p.amountPaid)}<br>貼紙號碼：${esc(p.mailStickerNumber||'—')}</div><button class="secondary full" data-mail-detail="${p.id}">查看明細</button></div>`).join(''):'<p class="hint">這一天沒有郵寄支票資料。</p>';
  $$('[data-mail-detail]').forEach(b=>b.onclick=()=>openDetail(b.dataset.mailDetail));
}
async function markAllTodayMailSent(){
  const date=$('#todayMailDate')?.value||localDate(),items=todayMailItems(date),pending=items.filter(p=>(p.status||statusFor(p))==='待寄出');
  if(!items.length)return toast('這一天沒有郵寄支票資料');
  if(!pending.length)return toast('這一天的郵寄支票都已經確認寄出');
  const total=pending.reduce((s,p)=>s+Number(p.amountPaid||0),0);
  if(!confirm(`確定將 ${date} 的 ${pending.length} 筆郵寄支票一次標記為「已寄出」？\n\n合計：NT$ ${money(total)}\n\n確認後可直接列印本日郵寄清單。`))return;
  const before=structuredClone(db),now=new Date().toISOString(),operator=(typeof currentUser!=='undefined'&&(currentUser?.name||currentUser?.username))||'徐鵬雙';
  pending.forEach(p=>{p.status='已寄出';p.mailedAt=now;p.mailedBy=operator;p.updatedAt=now});
  try{db=await saveAndVerifyDatabase();renderTodayMail();runSearch();renderDue();toast(`已確認 ${pending.length} 筆全部寄出`);if(confirm(`已完成 ${pending.length} 筆「已寄出」。\n\n現在要列印本日郵寄清單嗎？`))printTodayMailList()}catch(error){db=before;try{if(storageMode==='indexeddb')await writeToIndexedDB(db);else localStorage.setItem(KEY,JSON.stringify(db))}catch(e){console.error(e)}console.error(error);alert('批次寄出狀態未保存，原資料已保留。')}
}
function printTodayMailList(){
  const date=$('#todayMailDate')?.value||localDate(),a=todayMailItems(date);
  if(!a.length)return toast('這一天沒有郵寄支票資料');
  const stickers=[...new Set(a.map(p=>p.mailStickerNumber).filter(Boolean))].sort((x,y)=>String(x).localeCompare(String(y),'zh-Hant',{numeric:true})).join('、');
  printMailBatch(a,a.length,stickers,date);
}
async function clearPaymentDataSafely(){
  if(!db.payments.length&&!db.auditLogs?.length&&!db.correctionLogs?.length)return toast('目前沒有付款資料可以清除');
  if(!confirm('系統會先自動保存完整內部備份，再清除所有付款紀錄、照片、簽名及修改紀錄。\n\n廠商、銀行、登入帳號與密碼都會保留。\n\n確定繼續嗎？'))return;
  try{if(typeof window.shuangfaInternalBackup==='function')await window.shuangfaInternalBackup('清除付款資料前完整備份');else throw new Error('完整內部備份功能尚未就緒')}catch(error){console.error('清除前備份失敗',error);return alert('完整內部備份失敗，系統沒有清除任何付款資料。')}
  const typed=prompt('為避免誤刪，請輸入「清除」兩個字：','');
  if(typed!=='清除')return toast('輸入不正確，已取消清除資料');
  const before=structuredClone(db);
  db.payments=[];
  db.auditLogs=[];
  db.correctionLogs=[];
  Object.keys(db.checks||{}).forEach(bank=>db.checks[bank]=(db.checks[bank]||[]).map(x=>{const copy={...x,status:'未使用'};delete copy.paymentId;delete copy.dueDate;return copy}));
  mailBatchSession={ids:[],stickerNumber:'',mailDate:'',expectedCount:0};
  try{db=await saveAndVerifyDatabase();if(db.payments.length)throw new Error('清除結果驗證失敗')}catch(error){db=before;try{if(storageMode==='indexeddb')await writeToIndexedDB(db);else localStorage.setItem(KEY,JSON.stringify(db))}catch(rollbackError){console.error('清除回復失敗',rollbackError)}console.error('清除付款資料失敗',error);return alert('清除未完成，原付款資料已保留。')}renderLists();renderStorageStatus();renderTodayMail();
  toast('付款資料已清除，廠商、設定及登入資料均已保留');
  if(window.shuangfaSpeak)window.shuangfaSpeak('付款資料已清除，備份已經完成。','success');
  alert('清除完成。\n\n已清除：付款紀錄、照片、簽名、修改紀錄。\n已保留：廠商、銀行、系統設定、登入帳號與密碼。');
  show('home');
}
document.addEventListener('DOMContentLoaded',()=>{
  const d=$('#todayMailDate');if(d)d.value=localDate();
  $('#refreshTodayMail')?.addEventListener('click',renderTodayMail);
  $('#todayMailDate')?.addEventListener('change',renderTodayMail);
  $('#markAllMailSent')?.addEventListener('click',markAllTodayMailSent);
  $('#printTodayMail')?.addEventListener('click',printTodayMailList);
  $('#clearPaymentDataBtn')?.addEventListener('click',clearPaymentDataSafely);
});
const _showBuild014=show;
show=function(id,push=true){_showBuild014(id,push);if(id==='todayMail')renderTodayMail();};

function fullBackupEvidenceShape(data){return (data?.payments||[]).map(p=>{const parts=(Array.isArray(p.paymentParts)?p.paymentParts:[]).map(part=>[part.type||part.method||'',part.bank||'',part.checkNumber||'',part.checkDueDate||'',part.transferDate||'',Number(part.amount??part.amountPaid??0),Number(part.mailTotalCount||1),part.mailStickerNumber||'',part.mailDate||'']);parts.sort((a,b)=>JSON.stringify(a).localeCompare(JSON.stringify(b)));return JSON.stringify([p.id||'',p.serial||'',p.vendorCode||'',p.vendor||'',p.method||'',p.month||'',Array.isArray(p.months)?p.months:[],Number(p.amountDue||0),Number(p.rate??100),Number(p.rate2??100),Number(p.rate3??100),Number(p.taxPaid||0),Number(p.amountPaid||0),Number(p.deductionAmount||0),p.deductionNote||'',p.status||'',p.bank||'',p.checkNumber||'',p.checkDueDate||'',Number(p.checkAmount||0),p.transferDate||'',p.settledAt||'',Math.max(1,Math.floor(Number(p.mailTotalCount)||1)),p.mailStickerNumber||'',p.mailDate||'',parts,(p.invoicePhotos||[]).filter(Boolean).map(item=>String(item).length),p.checkPhoto?String(p.checkPhoto).length:0,p.signatureData?String(p.signatureData).length:0])}).sort().join('||')}

function stableEvidenceValue(value){if(Array.isArray(value))return value.map(stableEvidenceValue);if(value&&typeof value==='object')return Object.keys(value).sort().reduce((out,key)=>{if(key!=='updatedAt')out[key]=stableEvidenceValue(value[key]);return out},{});return value}
function fullDatabaseEvidenceShape(data){return JSON.stringify({payments:fullBackupEvidenceShape(data),vendors:stableEvidenceValue(data?.vendors||[]),vendorCatalogCleared:Boolean(data?.vendorCatalogCleared),banks:stableEvidenceValue(data?.banks||[]),methods:stableEvidenceValue(data?.methods||[]),checks:stableEvidenceValue(data?.checks||{}),auditLogs:stableEvidenceValue(data?.auditLogs||[]),correctionLogs:stableEvidenceValue(data?.correctionLogs||[])})}
function fullInternalBackupEvidenceShape(payload){return JSON.stringify({data:fullDatabaseEvidenceShape(payload?.data),settings:stableEvidenceValue(payload?.settings||{})})}

// 登出與閒置登出使用的內部完整備份：不開啟下載預覽頁，直接保存到本機 IndexedDB。
window.shuangfaInternalBackup=async function(reason='系統自動備份'){
  const backupAt=new Date().toISOString();
  const payload={app:getSystemName(),version:'V8.3 Build 0331・報表配色及支票金額統計版・內部自動備份版',backupAt,reason,data:structuredClone(db),settings:structuredClone(settings)};
  let saved=false;
  try{
    if(typeof writeToIndexedDB==='function'){
      await writeToIndexedDB(payload,IDB_BACKUP_KEY);
      const verified=typeof readFromIndexedDB==='function'?await readFromIndexedDB(IDB_BACKUP_KEY):null;
      if(!verified?.data||fullInternalBackupEvidenceShape(verified)!==fullInternalBackupEvidenceShape(payload))throw new Error('內部備份讀回驗證失敗');
      localStorage.setItem('shuangfa_latest_full_backup_source','indexeddb');
      saved=true;
    }
  }catch(error){
    console.warn('IndexedDB 完整備份失敗，改用本機備援',error);
  }
  if(!saved){
    try{
      localStorage.setItem(INTERNAL_BACKUP_FALLBACK_KEY,JSON.stringify(payload));
      const verified=JSON.parse(localStorage.getItem(INTERNAL_BACKUP_FALLBACK_KEY)||'null');
      if(!verified?.data||fullInternalBackupEvidenceShape(verified)!==fullInternalBackupEvidenceShape(payload))throw new Error('本機完整備援讀回驗證失敗');
      localStorage.setItem('shuangfa_latest_full_backup_source','local');
      saved=true;
    }catch(error){
      throw new Error(`完整內部備份失敗，系統尚未登出：${error.message||'手機儲存空間不足'}`);
    }
  }
  localStorage.setItem('shuangfa_last_internal_backup',backupAt);
  localStorage.setItem('shuangfa_last_internal_backup_reason',String(reason||'系統自動備份'));
  return {backupAt,reason};
};

// 日期排序控制
$('#paymentSortOrder')?.addEventListener('change',runSearch);
$('#reportSortOrder')?.addEventListener('change',buildReport);
