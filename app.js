const $=id=>document.getElementById(id), enc=new TextEncoder(), dec=new TextDecoder();
const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
let db, key, raw, pass, tok, tokEnd=0, notes=[], cur, atts=[];
const say=s=>$('msg').textContent=s;
const run=f=>async e=>{try{say('');await f(e)}catch(err){console.error(err);say('Ошибка: '+(err.message||err.name))}};

const idb=()=>new Promise((res,rej)=>{const r=indexedDB.open('vault',1);
  r.onupgradeneeded=()=>['meta','notes','files'].forEach(s=>r.result.createObjectStore(s,{keyPath:'id'}));
  r.onsuccess=()=>res(r.result);r.onerror=()=>rej(r.error)});
const tx=(s,mode,f)=>new Promise((res,rej)=>{const t=db.transaction(s,mode),r=f(t.objectStore(s));
  t.oncomplete=()=>res(r&&r.result);t.onabort=t.onerror=()=>rej(t.error)});
const get=(s,id)=>tx(s,'readonly',o=>o.get(id)), all=s=>tx(s,'readonly',o=>o.getAll());
const put=(s,v)=>tx(s,'readwrite',o=>o.put(v)), del=(s,id)=>tx(s,'readwrite',o=>o.delete(id));

const seal=async(data,k=key)=>{const iv=rnd(12);return{iv,data:await crypto.subtle.encrypt({name:'AES-GCM',iv},k,data)}};
const unseal=(r,k=key)=>crypto.subtle.decrypt({name:'AES-GCM',iv:r.iv},k,r.data);
const aes=b=>crypto.subtle.importKey('raw',b,'AES-GCM',false,['encrypt','decrypt']);
async function kek(pw,salt){
  const base=await crypto.subtle.importKey('raw',new Uint8Array([...enc.encode(pw),0]),'PBKDF2',false,['deriveKey']);
  return crypto.subtle.deriveKey({name:'PBKDF2',hash:'SHA-256',salt,iterations:600000},base,{name:'AES-GCM',length:256},false,['encrypt','decrypt']);
}
async function wrap(pw){const salt=rnd(16);await put('meta',{id:'meta',salt,...await seal(raw,await kek(pw,salt))})}

$('open').onclick=run(async()=>{
  const pw=$('pw').value,m=await get('meta','meta');
  say('Открываю…');
  if(!m){
    if(pw.length<8)throw Error('для нового сейфа задайте пароль не короче 8 символов');
    if($('pw2').value!==pw)throw Error('пароли не совпали');
    raw=rnd(32);await wrap(pw);['rev','base','dirty'].forEach(x=>localStorage.removeItem(x));
  }else{
    try{raw=new Uint8Array(await unseal(m,await kek(pw,m.salt)))}catch{throw Error('неверный пароль')}
    await del('meta','key');
  }
  key=await aes(raw);
  pass=pw;notes=(await readNotes(await all('notes'),key)).filter(n=>!n.deleted);
  $('pw').value=$('pw2').value='';$('lock').hidden=true;$('main').hidden=false;say('');
  navigator.storage?.persist?.();render();badge();
});
$('see').onchange=e=>$('pw').type=$('pw2').type=e.target.checked?'text':'password';
$('pw2').onkeydown=e=>{if(e.key==='Enter')$('open').click()};
$('pw').onkeydown=e=>{if(e.key==='Enter')$('open').click()};
$('lk').onclick=()=>{if(localStorage.dirty!=='0'&&localStorage.cid&&location.protocol!=='file:'){$('closing').hidden=false;scrollTo(0,0)}else location.reload()};
$('cq').onclick=()=>location.reload();
$('cc').onclick=()=>$('closing').hidden=true;
$('cs').onclick=()=>doSync(true);
let idle;const touch=()=>{clearTimeout(idle);idle=setTimeout(()=>key&&location.reload(),600000)};
['pointerdown','keydown'].forEach(e=>addEventListener(e,touch));

function el(tag,text,onclick){const e=document.createElement(tag);e.textContent=text;if(onclick)e.onclick=run(onclick);return e}
function download(blob,name){const a=el('a','');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
const blobOf=async f=>new Blob([await unseal(await get('files',f.id))],{type:f.type});

const day=t=>new Date(t).toLocaleDateString('ru-RU');
const dates=n=>{const c=day(n.created||n.time),m=day(n.time);return c===m?c:`создана ${c}, изменена ${m}`};
const warn=()=>$('rep').checked?`\nВСЕ текущие заметки (${notes.length}) будут УДАЛЕНЫ и заменены.`:'';
const oldNotes=()=>$('rep').checked?[...notes]:[];
let remote=false;
const badge=()=>{const need=localStorage.dirty!=='0'||remote,b=$('sy'),s=b.style;
  b.textContent='Синхронизация с Google'+(need?' •':'');s.background=need?'#b3261e':'';s.borderColor=need?'#b3261e':'';s.color=need?'#fff':''};
const listDrive=async()=>(await (await api(`${API}?q=${encodeURIComponent(`name='${NAME}' and trashed=false`)}&orderBy=modifiedTime%20desc&fields=files(id,md5Checksum)`)).json()).files;
async function check(){
  if(!key||!tok||Date.now()>=tokEnd||document.hidden)return;
  try{const f=(await listDrive())[0];remote=!!f&&f.md5Checksum!==localStorage.rev;badge()}catch(e){console.warn(e)}
}
setInterval(check,300000);document.addEventListener('visibilitychange',check);
const mark=()=>{localStorage.dirty='1';badge()};
const tomb=x=>Object.assign(x,{deleted:true,time:Date.now(),title:'',text:'',tags:[],files:[]});
const pack=async(n,k=key)=>({id:n.id,...await seal(enc.encode(JSON.stringify(n)),k)});
const readNotes=(recs,k)=>Promise.all(recs.map(async r=>JSON.parse(dec.decode(await unseal(r,k)))));
async function saveNote(n){await put('notes',await pack(n));mark()}
async function bury(n){const files=n.files;await saveNote(tomb({id:n.id}));for(const f of files)await del('files',f.id)}
async function drop(old){for(const n of old)await bury(n);notes=notes.filter(n=>!old.includes(n));$('rep').checked=false}
function linked(text){
  const p=el('pre','');
  text.split(/((?:https?:\/\/|www\.)[^\s<>"]*[^\s<>".,;:!?)\]])/gi).forEach((part,i)=>{
    if(!(i%2))return p.append(part);
    const a=el('a',part);a.href=/^www\./i.test(part)?'https://'+part:part;a.target='_blank';a.rel='noopener noreferrer';a.style.color='var(--acc)';a.style.textDecoration='underline';p.append(a)});
  return p;
}
function render(){
  const words=$('q').value.toLowerCase().split(/\s+/).filter(Boolean);
  const found=notes.filter(n=>{const hay=[n.title,n.text,...n.tags,...n.files.map(f=>f.name+' '+(f.txt||''))].join('\n').toLowerCase();
    return words.every(w=>w[0]==='#'?n.tags.some(t=>t.toLowerCase().startsWith(w.slice(1))):hay.includes(w))});
  $('list').replaceChildren(...found.sort((a,b)=>b.time-a.time).map(n=>{
    const a=el('article',''),d=el('details','');
    d.append(el('summary',n.title||'Без названия'),linked(n.text),
      el('button','Копировать текст',async()=>{await navigator.clipboard.writeText(n.text);say('Скопировано')}),
      el('button','Изменить',()=>edit(n)),
      el('button','Удалить',async()=>{if(!confirm('Удалить заметку и её файлы?'))return;
        notes=notes.filter(x=>x!==n);await bury(n);render()}));
    n.files.forEach(f=>d.append(el('button','Скачать '+f.name,async()=>download(await blobOf(f),f.name))));
    a.append(d,el('small',[dates(n),...n.tags.map(t=>'#'+t)].join(' ')));return a}));
  if(!found.length)$('list').textContent=notes.length?'Ничего не найдено.':'Пока пусто. Создайте первую заметку.';
}
$('q').oninput=render;

function drawAtt(){$('att').replaceChildren(...atts.map(f=>el('button','Убрать '+f.name,()=>{atts=atts.filter(x=>x!==f);drawAtt()})))}
function edit(n){cur=n;atts=[...(n?.files||[])];$('t').value=n?.title||'';$('tg').value=n?.tags.join(' ')||'';$('x').value=n?.text||'';$('fs').value='';drawAtt();$('edit').hidden=false;scrollTo(0,0)}
$('new').onclick=()=>edit();
$('no').onclick=()=>$('edit').hidden=true;
$('ok').onclick=run(async()=>{
  $('ok').disabled=true;
  try{
    for(const f of $('fs').files){
      const id=crypto.randomUUID(),buf=await f.arrayBuffer();
      await put('files',{id,...await seal(buf)});
      const isText=f.size<1e6&&(f.type.startsWith('text/')||/\.(txt|md|csv|json|pem|key|pub|xml|log)$/i.test(f.name));
      atts.push({id,name:f.name,type:f.type,txt:isText?dec.decode(buf):''});
    }
    const n={id:cur?.id||crypto.randomUUID(),title:$('t').value,text:$('x').value,tags:$('tg').value.split(/[\s,#]+/).filter(Boolean),files:atts,created:cur?.created||cur?.time||Date.now(),time:Date.now()};
    await saveNote(n);
    for(const f of cur?.files||[])if(!atts.some(a=>a.id===f.id))await del('files',f.id);
    notes=notes.filter(x=>x.id!==n.id).concat(n);$('edit').hidden=true;$('fs').value='';render();
  }finally{$('ok').disabled=false}
});

$('set').onclick=()=>$('settings').hidden=!$('settings').hidden;
$('chg').onclick=()=>{
  if($('chgbox'))return;
  const box=el('div',''),p=el('input',''),p2=el('input',''),l=el('label',' Показать пароль'),c=el('input','');
  box.id='chgbox';p.type=p2.type='password';p.placeholder='Новый пароль';p2.placeholder='Повторите';
  c.type='checkbox';c.style.width='auto';c.onchange=()=>p.type=p2.type=c.checked?'text':'password';l.prepend(c);
  box.append(p,p2,l,el('br',''),el('button','Применить',async()=>{
    if(p.value.length<8||p.value!==p2.value)throw Error('минимум 8 символов, оба поля одинаковые');
    say('Перешифровываю…');
    const newRaw=rnd(32),nk=await aes(newRaw),salt=rnd(16),data={};
    const meta={id:'meta',salt,changed:Date.now(),...await seal(newRaw,await kek(p.value,salt))};
    const p0=await get('meta','prev'),oldRaw=p0?new Uint8Array(await unseal(p0)):raw;
    const prev={id:'prev',...await seal(oldRaw,nk)};
    for(const s of ['notes','files']){data[s]=[];for(const r of await all(s))data[s].push({id:r.id,...await seal(await unseal(r),nk)})}
    await new Promise((res,rej)=>{const t=db.transaction(['meta','notes','files'],'readwrite');
      t.objectStore('meta').put(meta);t.objectStore('meta').put(prev);
      for(const s in data)data[s].forEach(r=>t.objectStore(s).put(r));
      t.oncomplete=res;t.onabort=()=>rej(t.error)});
    raw=newRaw;key=nk;pass=p.value;box.remove();mark();
    say('Пароль изменён. Синхронизируйте и сохраните новый бэкап: старые открываются только старым паролем.');
    if(confirm('Пароль изменён. Сохранить новый бэкап сейчас?'))$('bk').click()}));
  $('settings').append(box)};

// Бэкап: 4 байта длины + JSON-оглавление + зашифрованные блоки
async function backup(){
  const parts=[],index=[];
  for(const s of ['meta','notes','files'])for(const r of await all(s)){
    if(s==='meta'&&r.id!=='meta')continue;
    index.push({s,id:r.id,iv:[...r.iv],salt:r.salt&&[...r.salt],changed:r.changed,len:r.data.byteLength});parts.push(r.data)}
  const head=enc.encode(JSON.stringify(index));
  return new Blob([new Uint32Array([head.length]),head,...parts]);
}
async function parse(b){
  const len=new Uint32Array(await b.slice(0,4).arrayBuffer())[0];
  const index=JSON.parse(await b.slice(4,4+len).text());let pos=4+len;const out={meta:null,notes:[],files:[]};
  for(const r of index){
    const rec={id:r.id,iv:new Uint8Array(r.iv),data:await b.slice(pos,pos+=r.len).arrayBuffer()};
    if(r.salt)rec.salt=new Uint8Array(r.salt);if(r.changed)rec.changed=r.changed;
    if(r.s==='meta'){if(r.id==='meta')out.meta=rec}else out[r.s].push(rec)}
  if(pos!==b.size||!out.meta)throw Error('файл бэкапа повреждён');
  return out;
}
const stamp=(p='seif',ext='vlt')=>{const d=new Date(),z=n=>String(n).padStart(2,'0');
  return `${p}-${d.getFullYear()}-${z(d.getMonth()+1)}-${z(d.getDate())}_${z(d.getHours())}-${z(d.getMinutes())}-${z(d.getSeconds())}.${ext}`};
$('bk').onclick=run(async()=>{download(await backup(),stamp());localStorage.last=Date.now();due()});
function due(){const late=!(Date.now()-localStorage.last<864e5),s=$('bk').style;
  s.background=late?'#b3261e':'';s.color=late?'#fff':'';s.borderColor=late?'#b3261e':''}
due();setInterval(due,60000);document.addEventListener('visibilitychange',due);
const write=(meta,noteRecs,fileRecs,wipe)=>new Promise((res,rej)=>{const t=db.transaction(['meta','notes','files'],'readwrite');
  if(wipe)t.objectStore('meta').clear();t.objectStore('meta').put(meta);
  for(const [s,list] of [['notes',noteRecs],['files',fileRecs]]){const o=t.objectStore(s);o.clear();list.forEach(r=>o.put(r))}
  t.oncomplete=res;t.onabort=()=>rej(t.error)});
$('rs').onchange=run(async()=>{
  const b=$('rs').files[0];if(!b||!confirm('Заменить всё содержимое сейфа данными из бэкапа?'))return;
  const x=await parse(b);await write(x.meta,x.notes,x.files,true);localStorage.dirty='1';localStorage.removeItem('rev');localStorage.removeItem('base');
  say('Восстановлено. Введите пароль от этого бэкапа.');
});

// Дубликаты: совпадают название, текст, теги и вложения. Остаётся самая свежая.
async function dups(list,files,k){
  const seen=new Set();let count=0;
  for(const x of list.filter(n=>!n.deleted).sort((a,b)=>b.time-a.time||a.id.localeCompare(b.id))){
    const parts=[];
    for(const f of x.files){const r=files.get(f.id);
      parts.push(f.name+':'+(r?new Uint8Array(await crypto.subtle.digest('SHA-256',await unseal(r,k))).join('.'):f.id))}
    const sig=JSON.stringify([x.title,x.text,[...x.tags].sort(),parts.sort()]);
    if(seen.has(sig)){tomb(x);count++}else seen.add(sig)
  }
  return count;
}
async function apply(meta,list,files,k){
  const used=new Set(list.filter(n=>!n.deleted).flatMap(n=>n.files.map(f=>f.id)));
  await write(meta,await Promise.all(list.map(n=>pack(n,k))),[...files.values()].filter(r=>used.has(r.id)));
  notes=list.filter(n=>!n.deleted);render();
}
$('dd').onclick=run(async()=>{
  if(!confirm('Удалить полные дубликаты? Из одинаковых заметок останется самая свежая.'))return;
  const list=await readNotes(await all('notes'),key),files=new Map((await all('files')).map(r=>[r.id,r]));
  const count=await dups(list,files,key);
  if(count){await apply(await get('meta','meta'),list,files,key);mark()}
  say('Удалено дубликатов: '+count);
});

$('cid').value=localStorage.cid||'';
$('cid').onchange=()=>{localStorage.cid=$('cid').value.trim();tok=null;loadGoogle()};
function loadGoogle(){if(!localStorage.cid||window.google||location.protocol==='file:')return;const s=el('script','');s.src='https://accounts.google.com/gsi/client';document.head.append(s)}
const token=()=>new Promise((res,rej)=>{
  if(tok&&Date.now()<tokEnd)return res();
  if(!window.google){loadGoogle();return rej(Error('укажите Client ID в настройках, проверьте интернет и нажмите ещё раз'))}
  google.accounts.oauth2.initTokenClient({client_id:localStorage.cid,scope:'https://www.googleapis.com/auth/drive.file',
    callback:r=>{if(!r.access_token)return rej(Error(r.error));tok=r.access_token;tokEnd=Date.now()+3300000;res()},
    error_callback:e=>rej(Error(e.type))}).requestAccessToken({prompt:''});
  setTimeout(()=>rej(Error('окно Google не ответило, попробуйте ещё раз')),90000)});
function panel(text,b1,f1,b2,f2){
  $('status').hidden=false;$('st').textContent=text;
  for(const [id,label,fn] of [['s1',b1,f1],['s2',b2,f2]]){$(id).hidden=!label;$(id).textContent=label||'';$(id).onclick=fn||null}
}
const hide=()=>$('status').hidden=true;
const leave=()=>{sessionStorage.left='1';location.reload()};
async function doSync(closing){
  try{
    panel('Подключаюсь к Google…\nЕсли появится окно Google, подтвердите доступ.','Отмена',leaveCancel);
    const result=await sync();
    $('closing').hidden=true;
    panel('✓ Успешно синхронизировано\n'+result,closing?'Выйти':'Продолжить',closing?leave:hide,closing?'Остаться в сейфе':'Выйти',closing?hide:leave);
  }catch(e){
    console.error(e);
    panel('Синхронизация не выполнена: '+(e.name==='TimeoutError'?'нет ответа от Google':e.message||e.name)+'\nЗаписи остались на этом устройстве.','Вернуться',hide,'Выйти без синхронизации',leave);
  }
}
const leaveCancel=()=>location.reload();
const API='https://www.googleapis.com/drive/v3/files',UP='https://www.googleapis.com/upload/drive/v3/files',NAME='seif-sync.vlt';
async function api(url,opt={}){
  const r=await fetch(url,{signal:AbortSignal.timeout(180000),...opt,headers:{Authorization:'Bearer '+tok,...opt.headers}});
  if(!r.ok){if(r.status===401)tok=null;throw Error('Google Drive: '+r.status)}return r;
}
const unwrap=async(m,pw)=>new Uint8Array(await unseal(m,await kek(pw,m.salt)));

async function sync(){
  await token();
  $('main').inert=true;
  try{
    panel('Синхронизация: скачиваю базу с Google Drive…\nНе закрывайте приложение.');
    const who=(await (await api('https://www.googleapis.com/drive/v3/about?fields=user(emailAddress)')).json()).user?.emailAddress||'неизвестен';
    const found=await listDrive();
    const same=!!found[0]?.md5Checksum&&found[0].md5Checksum===localStorage.rev;
    if(same&&localStorage.dirty==='0'){remote=false;badge();return `Изменений нет, база не передавалась.\nАккаунт: ${who}`}
    let meta=await get('meta','meta'),newRaw=raw,k=key,ckey=key,newPass=pass,cloud=null;
    if(found.length&&!same){
      cloud=await parse(await (await api(`${API}/${found[0].id}?alt=media`)).blob());
      const cm=cloud.meta;
      if(cm.salt.join()!==meta.salt.join()){
        let other=null;
        const newer=(meta.changed||0)>(cm.changed||0),prev=await get('meta','prev');
        if(newer&&prev)other=new Uint8Array(await unseal(prev));
        else try{other=await unwrap(cm,pass)}catch{}
        if(!other){
          const p=prompt('Пароль общей базы на Google Drive отличается (возможно, изменён на другом устройстве). Введите его:');
          if(!p)throw Error('синхронизация отменена');
          try{other=await unwrap(cm,p)}catch{throw Error('неверный пароль общей базы')}
          newPass=p;
        }
        ckey=await aes(other);
        if(!newer){newRaw=other;k=ckey;meta=cm}
      }
    }
    const mine=await readNotes(await all('notes'),key),theirs=cloud?await readNotes(cloud.notes,ckey):[];
    const map=new Map(),base=JSON.parse(localStorage.base||'{}'),alias=new Map(),copies=[];
    for(const n of theirs)map.set(n.id,n);
    const look=n=>JSON.stringify([!!n.deleted,n.title,n.text,n.tags,n.files.map(f=>f.name)]);
    for(const n of mine){
      const o=map.get(n.id);if(!o){map.set(n.id,n);continue}
      const [win,lose]=n.time>=o.time?[n,o]:[o,n],b=base[n.id];
      map.set(n.id,win);
      // изменена на обоих устройствах после последней синхронизации: сохраняем обе версии
      if(b&&n.time!==b&&o.time!==b&&!lose.deleted&&look(n)!==look(o))
        copies.push({...lose,id:crypto.randomUUID(),tags:[...new Set([...lose.tags,'конфликт'])],
          files:lose.files.map(f=>{const id=crypto.randomUUID();alias.set(id,f.id);return{...f,id}})});
    }
    const list=[...map.values(),...copies],files=new Map();
    const local=new Map((await all('files')).map(r=>[r.id,r])),cloudFiles=new Map((cloud?.files||[]).map(r=>[r.id,r]));
    for(const n of list)for(const f of n.files){
      const src=alias.get(f.id)||f.id;
      const [r,from]=local.has(src)?[local.get(src),key]:[cloudFiles.get(src),ckey];
      if(r)files.set(f.id,from===k?{...r,id:f.id}:{id:f.id,...await seal(await unseal(r,from),k)});
    }
    const removed=await dups(list,files,k);
    await apply(meta,list,files,k);
    raw=newRaw;key=k;pass=newPass;
    panel('Синхронизация: отправляю базу на Google Drive…\nНе закрывайте приложение.');
    const start=await api((found.length?`${UP}/${found[0].id}`:UP)+'?uploadType=resumable&fields=id,md5Checksum',
      {method:found.length?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(found.length?{}:{name:NAME})});
    const done=await (await api(start.headers.get('Location'),{method:'PUT',body:await backup()})).json();
    localStorage.rev=done.md5Checksum||'';localStorage.base=JSON.stringify(Object.fromEntries(list.map(n=>[n.id,n.time])));remote=false;
    await del('meta','prev');localStorage.dirty='0';badge();
    return `Заметок: ${notes.length}`+(removed?`, удалено дубликатов: ${removed}`:'')+(copies.length?`\nИзменены на двух устройствах: ${copies.length}, вторые версии сохранены с тегом #конфликт`:'')+`\nАккаунт: ${who}\n${new Date().toLocaleString('ru-RU')}`;
  }finally{$('main').inert=false}
}
$('sy').onclick=()=>doSync(false);

$('imp').onchange=run(async()=>{
  const f=$('imp').files[0];if(!f)return;
  if(f.name.toLowerCase().endsWith('.json')){
    const list=JSON.parse(await f.text()).notes;$('imp').value='';
    if(!Array.isArray(list)||!list.length||!confirm('Будет создано заметок: '+list.length+'.'+warn()+' Продолжить?'))return;
    const old=oldNotes();
    let count=0;
    for(const x of list){
      const files=[];
      for(const a of x.files||[]){
        const bytes=Uint8Array.from(atob(a.base64),c=>c.charCodeAt(0)),id=crypto.randomUUID();
        await put('files',{id,...await seal(bytes)});
        files.push({id,name:a.name,type:a.type||'',txt:''});
      }
      const n={id:crypto.randomUUID(),title:String(x.title||''),text:String(x.text||''),tags:hash(String(x.text||''),(x.tags||[]).map(String)),files,time:Date.parse(x.date)||Date.now()};
      await saveNote(n);notes.push(n);
      say('Импорт: '+(++count)+' из '+list.length);
    }
    await drop(old);render();say('Импортировано: '+count+'. Проверьте записи и удалите файл импорта.');return;
  }
  const buf=await f.arrayBuffer();let s;
  try{s=new TextDecoder('utf-8',{fatal:true}).decode(buf)}catch{s=new TextDecoder('windows-1251').decode(buf)}
  const blocks=s.replace(/\r\n?/g,'\n').split(/\n\s*\n/).map(b=>b.trim()).filter(Boolean);
  $('imp').value='';
  if(!blocks.length||!confirm('Будет создано заметок: '+blocks.length+'.'+warn()+' Продолжить?'))return;
  const old=oldNotes();
  for(const text of blocks){
    const n={id:crypto.randomUUID(),title:text.split('\n')[0].slice(0,80),text,tags:hash(text,['импорт']),files:[],time:Date.now()};
    await saveNote(n);notes.push(n);
  }
  await drop(old);render();say('Импортировано: '+blocks.length+'. Проверьте записи и удалите исходный текстовый файл.');
});
$('tga').onchange=run(async()=>{
  const map=new Map([...$('tga').files].map(f=>[f.webkitRelativePath.split('/').slice(1).join('/'),f]));
  const pages=[...map.keys()].filter(k=>/^messages\d*\.html$/.test(k)).sort((a,b)=>a.localeCompare(b,'en',{numeric:true}));
  $('tga').value='';
  if(!pages.length)throw Error('в папке нет messages.html');
  const list=[];let missing=0;
  for(const page of pages){
    const doc=new DOMParser().parseFromString(await map.get(page).text(),'text/html');
    for(const m of doc.querySelectorAll('div.message.default')){
      const text=[...m.querySelectorAll('.text')].map(t=>{const c=t.cloneNode(true);
        c.querySelectorAll('br').forEach(b=>b.replaceWith('\n'));
        c.querySelectorAll('a[href^="http"]').forEach(a=>{if(!a.textContent.includes('.'))a.append(' '+a.getAttribute('href'))});
        return c.textContent.trim()}).join('\n').trim();
      const d=(m.querySelector('.date[title]')?.title||'').match(/(\d\d)\.(\d\d)\.(\d{4}) (\d\d:\d\d:\d\d)/);
      const time=d?Date.parse(`${d[3]}-${d[2]}-${d[1]}T${d[4]}`):Date.now();
      const found=[];
      for(const w of m.querySelectorAll('.media_wrap')){
        for(const a of w.querySelectorAll('a[href]')){
          let p=a.getAttribute('href');if(/^([a-z]+:|#)/i.test(p))continue;
          try{p=decodeURIComponent(p)}catch{}
          map.has(p)?found.push(map.get(p)):missing++;
        }
        if(/not included|exceeds/i.test(w.textContent))missing++;
      }
      const prev=list[list.length-1];
      if(prev&&!text&&m.classList.contains('joined')&&time-prev.last<=60000){prev.src.push(...found);prev.last=time}
      else if(text||found.length)list.push({text,time,last:time,src:found});
    }
  }
  const total=list.reduce((s,x)=>s+x.src.length,0);
  if(!list.length)throw Error('сообщения не найдены');
  if(!confirm(`Заметок: ${list.length}, файлов: ${total}, не найдено файлов: ${missing}.${warn()} Импортировать?`))return;
  const old=oldNotes();
  let count=0;
  for(const x of list){
    const files=[];
    for(const f of x.src){const id=crypto.randomUUID();await put('files',{id,...await seal(await f.arrayBuffer())});files.push({id,name:f.name,type:f.type,txt:''})}
    const date=new Date(x.time);
    const n={id:crypto.randomUUID(),title:(x.text.split('\n')[0]||files[0].name+' '+date.toLocaleDateString('ru')).slice(0,80),text:x.text,tags:hash(x.text,['импорт',String(date.getFullYear())]),files,time:x.time};
    await saveNote(n);notes.push(n);
    say('Импорт: '+(++count)+' из '+list.length);
  }
  await drop(old);render();say(`Импортировано заметок: ${count}, файлов: ${total}, не найдено: ${missing}. Проверьте записи.`);
});
const hash=(text,base)=>[...new Set([...base,...($('ht').checked?[...text.matchAll(/(?:^|\s)#([\p{L}\p{N}_-]+)/gu)].map(m=>m[1]):[])])];
const esc=s=>s.replace(/[&<>"]/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;'}[c]));
const uri=b=>new Promise(r=>{const f=new FileReader();f.onload=()=>r(f.result);f.readAsDataURL(b)});
$('html').onclick=run(async()=>{
  if(!confirm('Файл будет содержать все пароли в открытом виде. Продолжить?'))return;
  const out=['<!doctype html><meta charset="utf-8"><title>Сейф</title>'];
  for(const n of notes){out.push(`<h2>${esc(n.title)}</h2><p>${esc(n.tags.join(' '))}</p><pre>${esc(n.text)}</pre>`);
    for(const f of n.files)out.push(`<p><a download="${esc(f.name)}" href="${await uri(await blobOf(f))}">${esc(f.name)}</a></p>`)}
  download(new Blob(out,{type:'text/html'}),stamp('seif-открытый','html'));
});

run(async()=>{$('nojs').remove();if(sessionStorage.left){delete sessionStorage.left;say('Вы вышли из сейфа. Он закрыт.')}$('see').checked=false;db=await idb();$('pw2').hidden=!!await get('meta','meta');$('pw').focus();if(location.protocol==='file:')$('sy').hidden=true;else{loadGoogle();navigator.serviceWorker?.register('sw.js')}})();
