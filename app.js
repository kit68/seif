const $=id=>document.getElementById(id), enc=new TextEncoder(), dec=new TextDecoder();
const rnd=n=>crypto.getRandomValues(new Uint8Array(n));
let db, key, raw, notes=[], cur, atts=[];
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
    raw=rnd(32);await wrap(pw);
  }else{
    try{raw=new Uint8Array(await unseal(m,await kek(pw,m.salt)))}catch{throw Error('неверный пароль')}
    await del('meta','key');
  }
  key=await aes(raw);
  notes=await Promise.all((await all('notes')).map(async r=>JSON.parse(dec.decode(await unseal(r)))));
  $('pw').value=$('pw2').value='';$('lock').hidden=true;$('main').hidden=false;say('');
  navigator.storage?.persist?.();render();due();
});
$('see').onchange=e=>$('pw').type=$('pw2').type=e.target.checked?'text':'password';
$('pw2').onkeydown=e=>{if(e.key==='Enter')$('open').click()};
$('pw').onkeydown=e=>{if(e.key==='Enter')$('open').click()};
$('lk').onclick=()=>location.reload();
let idle;const touch=()=>{clearTimeout(idle);idle=setTimeout(()=>key&&location.reload(),600000)};
['pointerdown','keydown'].forEach(e=>addEventListener(e,touch));

function el(tag,text,onclick){const e=document.createElement(tag);e.textContent=text;if(onclick)e.onclick=run(onclick);return e}
function download(blob,name){const a=el('a','');a.href=URL.createObjectURL(blob);a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),60000)}
const blobOf=async f=>new Blob([await unseal(await get('files',f.id))],{type:f.type});

const day=t=>new Date(t).toLocaleDateString('ru-RU');
const dates=n=>{const c=day(n.created||n.time),m=day(n.time);return c===m?c:`создана ${c}, изменена ${m}`};
const warn=()=>$('rep').checked?`\nВСЕ текущие заметки (${notes.length}) будут УДАЛЕНЫ и заменены.`:'';
const oldNotes=()=>$('rep').checked?[...notes]:[];
async function drop(old){for(const n of old){await del('notes',n.id);for(const f of n.files)await del('files',f.id)}notes=notes.filter(n=>!old.includes(n));$('rep').checked=false}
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
        await del('notes',n.id);for(const f of n.files)await del('files',f.id);notes=notes.filter(x=>x!==n);render()}));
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
    await put('notes',{id:n.id,...await seal(enc.encode(JSON.stringify(n)))});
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
    const meta={id:'meta',salt,...await seal(newRaw,await kek(p.value,salt))};
    for(const s of ['notes','files']){data[s]=[];for(const r of await all(s))data[s].push({id:r.id,...await seal(await unseal(r),nk)})}
    await new Promise((res,rej)=>{const t=db.transaction(['meta','notes','files'],'readwrite');
      t.objectStore('meta').clear();t.objectStore('meta').put(meta);
      for(const s in data)data[s].forEach(r=>t.objectStore(s).put(r));
      t.oncomplete=res;t.onabort=()=>rej(t.error)});
    raw=newRaw;key=nk;box.remove();localStorage.last=0;due();
    say('Пароль изменён. Сделайте новый бэкап: старые открываются только старым паролем.');
    if(confirm('Пароль изменён. Сохранить новый бэкап сейчас?'))$('bk').click()}));
  $('settings').append(box)};

// Бэкап: 4 байта длины + JSON-оглавление + зашифрованные блоки
async function backup(){
  const parts=[],index=[];
  for(const s of ['meta','notes','files'])for(const r of await all(s)){
    index.push({s,id:r.id,iv:[...r.iv],salt:r.salt&&[...r.salt],len:r.data.byteLength});parts.push(r.data)}
  const head=enc.encode(JSON.stringify(index));
  return new Blob([new Uint32Array([head.length]),head,...parts]);
}
const stamp=()=>'vault-'+new Date().toISOString().slice(0,10)+'.vlt';
$('save').onclick=run(async()=>download(await backup(),stamp()));
$('rs').onchange=run(async()=>{
  const b=$('rs').files[0];if(!b||!confirm('Заменить всё содержимое сейфа данными из бэкапа?'))return;
  const len=new Uint32Array(await b.slice(0,4).arrayBuffer())[0];
  const index=JSON.parse(await b.slice(4,4+len).text());let pos=4+len;const recs=[];
  for(const r of index){recs.push([r.s,{id:r.id,iv:new Uint8Array(r.iv),...(r.salt&&{salt:new Uint8Array(r.salt)}),data:await b.slice(pos,pos+=r.len).arrayBuffer()}])}
  if(pos!==b.size||!recs.some(r=>r[0]==='meta'))throw Error('файл бэкапа повреждён');
  await new Promise((res,rej)=>{const t=db.transaction(['meta','notes','files'],'readwrite');
    ['meta','notes','files'].forEach(s=>t.objectStore(s).clear());recs.forEach(([s,v])=>t.objectStore(s).put(v));
    t.oncomplete=res;t.onabort=()=>rej(t.error)});
  say('Восстановлено. Введите пароль от этого бэкапа.');
});

$('cid').value=localStorage.cid||'';
$('cid').onchange=()=>{localStorage.cid=$('cid').value.trim();loadGoogle()};
function loadGoogle(){if(!localStorage.cid||window.google)return;const s=el('script','');s.src='https://accounts.google.com/gsi/client';document.head.append(s)}
const token=()=>new Promise((res,rej)=>{
  if(!window.google)return rej(Error('укажите Client ID в настройках, проверьте интернет и нажмите ещё раз'));
  google.accounts.oauth2.initTokenClient({client_id:localStorage.cid,scope:'https://www.googleapis.com/auth/drive.file',
    callback:r=>r.access_token?res(r.access_token):rej(Error(r.error)),error_callback:e=>rej(Error(e.type))}).requestAccessToken({prompt:''})});
$('bk').onclick=run(async()=>{
  const t=await token();say('Отправляю бэкап…');
  const start=await fetch('https://www.googleapis.com/upload/drive/v3/files?uploadType=resumable',{method:'POST',
    headers:{Authorization:'Bearer '+t,'Content-Type':'application/json'},body:JSON.stringify({name:stamp()})});
  if(!start.ok)throw Error('Drive '+start.status);
  const up=await fetch(start.headers.get('Location'),{method:'PUT',body:await backup()});
  if(!up.ok)throw Error('Drive '+up.status);
  localStorage.last=Date.now();due();say('Бэкап сохранён в Google Drive');
});
function due(){const d=!(Date.now()-localStorage.last<864e5);$('bk').className=d?'p':'';$('bk').textContent=d?'Сделать бэкап (пора)':'Бэкап в Google Drive'}
setInterval(()=>key&&due(),60000);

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
      await put('notes',{id:n.id,...await seal(enc.encode(JSON.stringify(n)))});notes.push(n);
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
    await put('notes',{id:n.id,...await seal(enc.encode(JSON.stringify(n)))});notes.push(n);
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
    await put('notes',{id:n.id,...await seal(enc.encode(JSON.stringify(n)))});notes.push(n);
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
  download(new Blob(out,{type:'text/html'}),'vault-открытый.html');
});

run(async()=>{$('nojs').remove();$('see').checked=false;db=await idb();$('pw2').hidden=!!await get('meta','meta');$('pw').focus();loadGoogle();navigator.serviceWorker?.register('sw.js')})();
