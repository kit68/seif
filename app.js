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
  const auto=localStorage.cid&&location.protocol!=='file:';if(auto)token().catch(()=>{});
  const pw=$('pw').value,m=await get('meta','meta');
  say('Открываю…');
  if(!m){
    if(pw.length<8)throw Error('для нового сейфа задайте пароль не короче 8 символов');
    if($('pw2').value!==pw)throw Error('пароли не совпали');
    raw=rnd(32);await wrap(pw);['idx','base','dirty'].forEach(x=>localStorage.removeItem(x));
  }else{
    try{raw=new Uint8Array(await unseal(m,await kek(pw,m.salt)))}catch{throw Error('неверный пароль')}
    await del('meta','key');
  }
  key=await aes(raw);
  pass=pw;notes=(await readNotes(await all('notes'),key)).filter(n=>!n.deleted);
  $('pw').value=$('pw2').value='';$('lock').hidden=true;$('main').hidden=false;say('');
  navigator.storage?.persist?.();render();badge();
  if(auto)doSync(false,true);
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
function download(blob,name){const a=el('a','');a.href=URL.createObjectURL(blob);a.download=name;document.body.append(a);a.click();a.remove();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
const blobOf=async f=>new Blob([await unseal(await get('files',f.id))],{type:f.type});

const day=t=>new Date(t).toLocaleDateString('ru-RU');
const dates=n=>{const c=day(n.created||n.time),m=day(n.time);return c===m?c:`создана ${c}, изменена ${m}`};
const warn=()=>$('rep').checked?`\nВСЕ текущие заметки (${notes.length}) будут УДАЛЕНЫ и заменены.`:'';
const oldNotes=()=>$('rep').checked?[...notes]:[];
let remote=false,tokP=null;
const badge=()=>{const local=localStorage.dirty!=='0',need=local||remote,b=$('sy'),s=b.style;
  b.title=local?'Сохранить изменения в базе':remote?'Обновить из Google':'Синхронизация с Google';b.setAttribute('aria-label',b.title);
  s.background=s.borderColor=need?'#b3261e':'';s.color=need?'#fff':''};
async function check(){
  if(!key||!tok||Date.now()>=tokEnd||document.hidden||$('main').inert)return;
  try{const c=await current(),st=state();remote=!!c&&(c.folder!==st.folder||(await listFolder(c.folder)).some(f=>st.md[f.name]!==f.md5Checksum));badge()}catch(e){console.warn(e)}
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
$('new').onclick=()=>{view(false);edit()};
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

const view=on=>{$('settings').hidden=!on;$('nls').hidden=!on;$('nl').open=!on;$('q').hidden=on;if(on)$('edit').hidden=true};
$('set').onclick=()=>view($('settings').hidden);
$('back').onclick=()=>view(false);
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
const saved=()=>{localStorage.last=Date.now();due()};
$('bk').onclick=run(async()=>{
  const name=stamp(),blob=new Blob([await backup()],{type:'application/octet-stream'});
  const toFile=()=>{download(blob,name);saved()};
  const file=new File([blob],name,{type:blob.type});
  if(!(matchMedia('(pointer:coarse)').matches&&navigator.canShare?.({files:[file]})))return toFile();
  panel('Копия готова: '+name,'Сохранить или отправить',async()=>{
    try{await navigator.share({files:[file]});saved();hide()}
    catch(e){if(e.name!=='AbortError'){hide();say('Ошибка: '+e.name+'. Попробуйте «Сохранить» ещё раз и выберите «Скачать».')}}},
    'Скачать',()=>{toFile();hide()});
});
function due(){const late=!(Date.now()-localStorage.last<864e5),s=$('bk').style;
  s.background=late?'#b3261e':'';s.color=late?'#fff':'';s.borderColor=late?'#b3261e':'';
  const g=$('set');g.style.background=s.background;g.style.color=s.color;g.style.borderColor=s.borderColor;g.title=late?'Настройки: пора сохранить копию на устройство':'Настройки'}
due();setInterval(due,60000);document.addEventListener('visibilitychange',due);
const write=(meta,noteRecs,fileRecs,wipe)=>new Promise((res,rej)=>{const t=db.transaction(['meta','notes','files'],'readwrite');
  if(wipe)t.objectStore('meta').clear();t.objectStore('meta').put(meta);
  for(const [s,list] of [['notes',noteRecs],['files',fileRecs]]){const o=t.objectStore(s);o.clear();list.forEach(r=>o.put(r))}
  t.oncomplete=res;t.onabort=()=>rej(t.error)});
$('rs').onchange=run(async()=>{
  const b=$('rs').files[0];if(!b||!confirm('Заменить всё содержимое сейфа данными из бэкапа?'))return;
  const x=await parse(b);await write(x.meta,x.notes,x.files,true);localStorage.dirty='1';localStorage.removeItem('idx');localStorage.removeItem('base');
  say('Восстановлено. Введите пароль от этого бэкапа.');
});

$('gf').onchange=run(async()=>{
  const map=new Map([...$('gf').files].map(f=>[f.name.replace(/\.[^.]*$/,''),f]));$('gf').value='';
  const m=map.get('sf-meta');if(!m)throw Error('в папке нет файла sf-meta: выберите папку notes(no delete)');
  const x=JSON.parse(await m.text()),meta={id:'meta',salt:unb64(x.salt),iv:unb64(x.iv),data:unb64(x.data),changed:x.changed};
  const read=p=>Promise.all([...map].filter(([n])=>n.startsWith(p)).map(([n,f])=>fromBlob(n.slice(5),f)));
  const noteRecs=await read('sf-n-'),fileRecs=await read('sf-f-');
  if(!confirm(`Заменить всё содержимое сейфа базой из папки? Заметок (с отметками об удалении): ${noteRecs.length}, вложений: ${fileRecs.length}`))return;
  await write(meta,noteRecs,fileRecs,true);localStorage.dirty='1';localStorage.removeItem('idx');localStorage.removeItem('base');$('pw2').hidden=true;
  say('База загружена. Введите пароль от общей базы.');
});
// Дубликаты: совпадают название, текст, теги и вложения. Остаётся самая свежая.
async function dups(list,files,k){
  const seen=new Map();let count=0;
  const hash=async x=>{const p=[];for(const f of x.files){const r=files.get(f.id);p.push(r?new Uint8Array(await crypto.subtle.digest('SHA-256',await unseal(r,k))).join('.'):f.id)}return p.sort().join()};
  for(const x of list.filter(n=>!n.deleted).sort((a,b)=>b.time-a.time||a.id.localeCompare(b.id))){
    const sig=JSON.stringify([x.title,x.text,[...x.tags].sort(),x.files.map(f=>f.name).sort()]),group=seen.get(sig)||[];
    let twin=false;
    if(group.length){const h=await hash(x);for(const y of group)if(await hash(y)===h){twin=true;break}}
    if(twin){tomb(x);count++}else seen.set(sig,[...group,x])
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
function token(){
  if(tok&&Date.now()<tokEnd)return Promise.resolve();
  if(!tokP)tokP=new Promise((res,rej)=>{
    if(!window.google){loadGoogle();return rej(Error('Google ещё не загрузился: проверьте интернет и Client ID, затем повторите'))}
    google.accounts.oauth2.initTokenClient({client_id:localStorage.cid,scope:'https://www.googleapis.com/auth/drive.file',
      callback:r=>{if(!r.access_token)return rej(Error(r.error));tok=r.access_token;tokEnd=Date.now()+3300000;res()},
      error_callback:e=>rej(Error(e.type))}).requestAccessToken({prompt:''});
    setTimeout(()=>rej(Error('окно Google не ответило')),90000)}).finally(()=>tokP=null);
  return tokP;
}
function panel(text,b1,f1,b2,f2){
  $('status').hidden=false;$('st').textContent=text;
  for(const [id,label,fn] of [['s1',b1,f1],['s2',b2,f2]]){$(id).hidden=!label;$(id).textContent=label||'';$(id).onclick=fn||null}
}
const hide=()=>$('status').hidden=true;
const leave=()=>{sessionStorage.left='1';location.reload()};
async function doSync(closing,pull){
  try{
    panel('Подключаюсь к Google…','Отмена',()=>location.reload());
    const result=await sync(pull);$('closing').hidden=true;
    if(pull){hide();say(result);return}
    panel('✓ Успешно синхронизировано\n'+result,closing?'Выйти':'Продолжить',closing?leave:hide,closing?'Остаться в сейфе':'Выйти',closing?hide:leave);
  }catch(e){
    console.error(e);
    panel('Синхронизация не выполнена: '+(e.name==='TimeoutError'?'нет ответа от Google':e.message||e.name)+'\nЗаписи остались на этом устройстве.',
      'Повторить',()=>doSync(closing,pull),pull?'Работать без синхронизации':'Вернуться',hide);
  }
}

// Google Drive: папка, в ней по файлу на заметку (sf-n-*), вложение (sf-f-*) и sf-meta
const API='https://www.googleapis.com/drive/v3/files',UP='https://www.googleapis.com/upload/drive/v3/files';
async function api(url,opt={},tries=4){
  const r=await fetch(url,{signal:AbortSignal.timeout(180000),...opt,headers:{Authorization:'Bearer '+tok,...opt.headers}});
  if((r.status===429||r.status===403||r.status>=500)&&tries){await new Promise(d=>setTimeout(d,(5-tries)*1500));return api(url,opt,tries-1)}
  if(!r.ok){if(r.status===401)tok=null;throw Error('Google Drive: '+r.status)}return r;
}
async function query(q){
  const out=[];let page='';
  do{const d=await (await api(`${API}?q=${encodeURIComponent(q+' and trashed=false')}&orderBy=createdTime%20desc&pageSize=1000&fields=nextPageToken,files(id,name,parents,md5Checksum)${page&&'&pageToken='+page}`)).json();
    out.push(...d.files);page=d.nextPageToken||''}while(page);
  return out;
}
const current=async()=>{const m=(await query("name='sf-meta'"))[0];return m&&{meta:m,folder:m.parents[0]}};
const listFolder=id=>query(`'${id}' in parents`);
const download2=async id=>(await api(`${API}/${id}?alt=media`)).blob();
const FOLDER='notes(no delete)';
const state=()=>JSON.parse(localStorage.idx||'{"md":{}}');
async function upload(name,blob,folder,id){
  const info=id?{}:{name,parents:[folder]},fields='&fields=id,md5Checksum';
  if(blob.size<4e6){
    const b='seif'+crypto.randomUUID(),body=new Blob([`--${b}\r\nContent-Type: application/json\r\n\r\n${JSON.stringify(info)}\r\n--${b}\r\nContent-Type: application/octet-stream\r\n\r\n`,blob,`\r\n--${b}--`]);
    return (await api(`${UP}${id?'/'+id:''}?uploadType=multipart${fields}`,{method:id?'PATCH':'POST',headers:{'Content-Type':'multipart/related; boundary='+b},body})).json();
  }
  const s=await api(`${UP}${id?'/'+id:''}?uploadType=resumable${fields}`,{method:id?'PATCH':'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(info)});
  return (await api(s.headers.get('Location'),{method:'PUT',body:blob})).json();
}
const trash=id=>api(`${API}/${id}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:'{"trashed":true}'});
async function each(items,label,f){
  let i=0,done=0;
  await Promise.all(Array.from({length:6},async()=>{while(i<items.length){await f(items[i++]);panel(`${label}: ${++done} из ${items.length}\nНе закрывайте приложение.`)}}));
}
const toBlob=r=>new Blob([r.iv,r.data]);
const fromBlob=async(id,b)=>({id,iv:new Uint8Array(await b.slice(0,12).arrayBuffer()),data:await b.slice(12).arrayBuffer()});
const b64=u=>{let s='';new Uint8Array(u).forEach(c=>s+=String.fromCharCode(c));return btoa(s)};
const unb64=s=>Uint8Array.from(atob(s),c=>c.charCodeAt(0));
const unwrap=async(m,pw)=>new Uint8Array(await unseal(m,await kek(pw,m.salt)));

// pull=true: только получить изменения, на диск ничего не отправлять
async function sync(pull){
  await token();
  $('main').inert=true;
  try{
    panel('Проверяю изменения…');
    const cur=await current(),st=state();
    let old=null,cm=null,remoteList=[];
    if(cur){
      const m=await (await download2(cur.meta.id)).text(),x=JSON.parse(m);
      cm={id:'meta',salt:unb64(x.salt),iv:unb64(x.iv),data:unb64(x.data),changed:x.changed};
      remoteList=await listFolder(cur.folder);
    }else{
      const v=(await query("name='seif-sync.vlt'"))[0];
      if(v){panel('Переношу прежнюю общую базу…');old=await parse(await download2(v.id));cm=old.meta}
    }
    let meta=await get('meta','meta'),newRaw=raw,k=key,ckey=key,newPass=pass;
    const sameKey=!!cm&&cm.salt.join()===meta.salt.join();
    if(cm&&!sameKey){
      let other=null;
      const newer=(meta.changed||0)>(cm.changed||0),prev=await get('meta','prev');
      if(newer&&prev)other=new Uint8Array(await unseal(prev));
      else try{other=await unwrap(cm,pass)}catch{}
      if(!other){
        const p=prompt('Пароль общей базы отличается (возможно, изменён на другом устройстве). Введите его:');
        if(!p)throw Error('синхронизация отменена');
        try{other=await unwrap(cm,p)}catch{throw Error('неверный пароль общей базы')}
        newPass=p;
      }
      ckey=await aes(other);
      if(!newer){newRaw=other;k=ckey;meta=cm}
    }
    const byName=new Map(remoteList.map(f=>[f.name,f])),seenMd=cur&&cur.folder===st.folder?st.md:{},md={...seenMd};
    let theirs=[];
    if(old)theirs=await readNotes(old.notes,ckey);
    await each(remoteList.filter(f=>f.name.startsWith('sf-n-')&&seenMd[f.name]!==f.md5Checksum),'Получаю заметки',async f=>{
      theirs.push(...await readNotes([await fromBlob(f.name.slice(5),await download2(f.id))],ckey));md[f.name]=f.md5Checksum});
    const mineRecs=new Map((await all('notes')).map(r=>[r.id,r])),mine=await readNotes([...mineRecs.values()],key);
    const base=JSON.parse(localStorage.base||'{}'),map=new Map(mine.map(n=>[n.id,n])),changed=new Set(),alias=new Map();
    const look=n=>JSON.stringify([!!n.deleted,n.title,n.text,n.tags,n.files.map(f=>f.name)]);
    let conflicts=0;
    for(const o of theirs){
      const n=map.get(o.id),b=base[o.id];
      if(!n){map.set(o.id,o);changed.add(o.id);continue}
      const [win,lose]=n.time>=o.time?[n,o]:[o,n];
      if(win===o){map.set(o.id,o);changed.add(o.id)}
      if(b&&n.time!==b&&o.time!==b&&!lose.deleted&&look(n)!==look(o)){
        const id=crypto.randomUUID();conflicts++;changed.add(id);
        map.set(id,{...lose,id,tags:[...new Set([...lose.tags,'конфликт'])],
          files:lose.files.map(f=>{const nid=crypto.randomUUID();alias.set(nid,f.id);return{...f,id:nid}})});
      }
    }
    const list=[...map.values()],files=new Map();
    const local=new Map((await all('files')).map(r=>[r.id,r])),oldFiles=new Map((old?.files||[]).map(r=>[r.id,r]));
    const needed=list.flatMap(n=>n.files);
    await each(needed,'Проверяю вложения',async f=>{
      const src=alias.get(f.id)||f.id;
      let r=local.get(src),from=key;
      if(!r){from=ckey;r=oldFiles.get(src);const c=byName.get('sf-f-'+src);if(!r&&c)r=await fromBlob(src,await download2(c.id))}
      if(r)files.set(f.id,from===k?{...r,id:f.id}:{id:f.id,...await seal(await unseal(r,from),k)});
    });
    const times=new Map(list.map(n=>[n.id,n.time]));
    const removed=await dups(list,files,k);
    for(const n of list)if(n.time!==times.get(n.id))changed.add(n.id);
    const recs=await Promise.all(list.map(n=>changed.has(n.id)||k!==key?pack(n,k):mineRecs.get(n.id)));
    const used=new Set(list.flatMap(n=>n.files.map(f=>f.id)));
    await write(meta,recs,[...files.values()].filter(r=>used.has(r.id)));
    raw=newRaw;key=k;pass=newPass;notes=list.filter(n=>!n.deleted);render();
    for(const o of theirs)if(cur)base[o.id]=o.time;
    let folder=cur?.folder,sent=0;
    const rotate=!!cur&&meta.salt.join()!==cm.salt.join();
    if(!pull){
      const fresh=!cur||rotate;
      if(!fresh)await api(`${API}/${folder}`,{method:'PATCH',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:FOLDER})});
      if(fresh)folder=(await (await api(API,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({name:FOLDER,mimeType:'application/vnd.google-apps.folder'})})).json()).id;
      if(fresh)for(const x in md)delete md[x];
      const jobs=[];
      for(const r of await all('files'))if(fresh||!byName.has('sf-f-'+r.id))jobs.push(['sf-f-'+r.id,r]);
      const byId=new Map(recs.map(r=>[r.id,r]));
      await each(jobs,'Отправляю вложения',async([name,r])=>{md[name]=(await upload(name,toBlob(r),folder)).md5Checksum});
      const send=list.filter(n=>fresh||!byName.has('sf-n-'+n.id)||n.time!==base[n.id]);
      await each(send,'Отправляю заметки',async n=>{const name='sf-n-'+n.id;
        md[name]=(await upload(name,toBlob(byId.get(n.id)),folder,fresh?null:byName.get(name)?.id)).md5Checksum;base[n.id]=n.time});
      sent=send.length;
      if(fresh){const m={salt:b64(meta.salt),iv:b64(meta.iv),data:b64(meta.data),changed:meta.changed||0};
        await upload('sf-meta',new Blob([JSON.stringify(m)]),folder);if(cur)await trash(cur.folder)}
      else for(const f of remoteList)if(f.name.startsWith('sf-f-')&&seenMd[f.name]&&!used.has(f.name.slice(5))){await trash(f.id);delete md[f.name]}
      await del('meta','prev');
    }
    if(folder)localStorage.idx=JSON.stringify({folder,md});
    localStorage.base=JSON.stringify(base);
    const pending=list.some(n=>n.time!==base[n.id])||(!!cm&&pull&&(!cur||rotate))||(!cm&&list.length>0&&pull);
    localStorage.dirty=pending?'1':'0';remote=false;badge();
    return `Заметок: ${notes.length}, получено: ${theirs.length}`+(pull?'':`, отправлено: ${sent}`)+(removed?`, удалено дубликатов: ${removed}`:'')+(conflicts?`\nИзменены на двух устройствах: ${conflicts}, вторые версии с тегом #конфликт`:'');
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

run(async()=>{$('nojs').remove();if(sessionStorage.left){delete sessionStorage.left;say('Вы вышли из сейфа. Он закрыт.')}$('see').checked=false;db=await idb();$('pw2').hidden=!!await get('meta','meta');$('pw').focus();if(location.protocol==='file:')$('sy').hidden=$('cid').parentNode.hidden=true;else{$('gf').closest('p').hidden=true;loadGoogle();navigator.serviceWorker?.register('sw.js')}})();
