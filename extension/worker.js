function solutionSender(url){
 if(!url)return false;
 const {origin,pathname}=new URL(url);
 return origin==='https://spa.fenbi.com'&&(pathname.startsWith('/ti/exam/solution/')||/^\/ti\/view\/questions\/solution\/?$/.test(pathname));
}
function settingsSender(url){
 return ['settings.html','settings.html#cache','settings.html#models'].some(path=>chrome.runtime.getURL(path)===url);
}
// Only retain navigation fields. In particular, never forward arbitrary query
// parameters, fragments, credentials or a client-provided destination.
function cacheAddress(raw,path){
 const u=new URL(raw),params=new URLSearchParams();
 if(!solutionSender(raw)||u.username||u.password)return;
 const route=u.pathname.replace(/\/$/,'');
 if(route==='/ti/view/questions/solution'){
  const ids=u.searchParams.get('questionIds')||'';
  if(path!==u.pathname+'?'+ids||!/^[\w~-]+(?:,[\w~-]+)*$/.test(ids))return;
  params.set('questionIds',ids);
 }else if(path!==u.pathname||!/^\/ti\/exam\/solution\/[\w~-]+(?:\/[\w~-]+)*$/.test(route))return;
 const category=u.searchParams.get('examcatid'),subject=u.searchParams.get('routecs');
 if(subject&&/^[\w-]{1,60}$/.test(subject))params.set('routecs',subject);
 if(category&&/^\d{1,16}$/.test(category))params.set('examcatid',category);
 return u.origin+route+(params.size?'?'+params:'');
}
async function cacheMessage(m,s){
 const {action}=m,request={action};
 if(action==='cacheList'){
  request.offset=String(m.offset||0);
  if(!m.offset&&m.path)request.url=cacheAddress(s.url,m.path);
 }else if(action==='cacheRename'||action==='cacheDelete'){
  if(!/^[a-f0-9]{32}$/.test(m.id)||typeof m.ifTitle!=='string')return {error:'请刷新试卷缓存后重试。'};
  request.id=m.id;request.ifTitle=m.ifTitle;
  if(action==='cacheRename')request.title=m.title;
 }else if(action!=='cacheClear'&&action!=='cacheInfo'){
  if(action!=='cacheRemoveAnswer'&&(await chrome.storage.local.get('analysisCache')).analysisCache===false)return {disabled:true};
  request.url=cacheAddress(s.url,m.path);
  if(!request.url)return {error:'当前链接无法定位试卷，未使用缓存。'};
  if(action!=='cacheIndex')Object.assign(request,{number:String(m.number),digest:m.digest});
  if(action==='cacheWrite'||action==='cacheRemoveAnswer')request.ifVersion=m.ifVersion;
  if(action==='cacheWrite')Object.assign(request,{title:m.title,record:m.record});
 }
 const result=await chrome.runtime.sendNativeMessage('com.fenbi.study.lite',request);
 // Older helpers answer unknown actions with the model settings screen.
 if(!result||'profile' in result||'hasKey' in result)return {error:'请先运行安装脚本（Windows 用 Setup.cmd，macOS 用 Setup-macos.command）更新缓存助手。'};
 if(result?.ok&&action==='cacheRename'){
  await chrome.storage.local.set({cacheRenamed:crypto.randomUUID()});
 }else if(result?.ok&&action==='cacheRemoveAnswer'){
  await chrome.storage.local.set({cacheRemoved:{id:result.id,number:request.number,rev:crypto.randomUUID()}});
 }else if(result?.ok&&(action==='cacheDelete'||action==='cacheClear')){
  await chrome.storage.local.set({cacheRemoved:{id:request.id||'',rev:crypto.randomUUID()}});
 }
 return result;
}
let pendingCache=Promise.resolve();
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id)return;
 const allowed=settingsSender(s.url)?['cacheInfo','cacheClear']:
  solutionSender(s.url)?['cacheList','cacheIndex','cacheRead','cacheWrite','cacheRemoveAnswer','cacheRename','cacheDelete']:[];
 if(!allowed.includes(m?.action))return;
 // A clear operation must wait for pending writes from all open tabs.
 pendingCache=pendingCache.then(()=>cacheMessage(m,s)).then(reply,()=>reply({error:'缓存助手未连接，请运行安装脚本（Windows 用 Setup.cmd，macOS 用 Setup-macos.command）后重试。'})).catch(()=>{});
 return true;
});
async function openLibrary(){
 const url=chrome.runtime.getURL('notes.html');
 const pages=await chrome.runtime.getContexts({contextTypes:['TAB'],documentUrls:[url]});
 for(const {windowId,tabId} of pages){
  try{
   if((await chrome.windows.get(windowId)).type!=='normal')continue;
   await chrome.tabs.update(tabId,{active:true});
   return await chrome.windows.update(windowId,{focused:true});
  }catch{/* Closed while being selected. */}
 }
 return chrome.tabs.create({url});
}
chrome.action.onClicked.addListener(openLibrary);
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id)return;
 const modelOnly=m.action==='batchModel';
 if(modelOnly){
  if(!solutionSender(s.url)||!/^(default|[a-f0-9]{32})$/.test(m.profile))return;
 }else if(!settingsSender(s.url)||!['status','save','erase','test'].includes(m.action))return;
 const message=modelOnly?{action:'status',profile:m.profile}:m;
 const port=chrome.runtime.connectNative('com.fenbi.study.lite');let done=false;
 port.onMessage.addListener(r=>{
  done=true;
  reply(modelOnly?{model:r.error?null:r.model||'',ready:!!(!r.error&&r.profile===message.profile&&r.model&&r.hasKey)}:r);
  port.disconnect();
 });
 port.onDisconnect.addListener(()=>{const err=chrome.runtime.lastError;if(!done)reply({error:'本机助手未连接。请运行安装脚本（Windows 用 Setup.cmd，macOS 用 Setup-macos.command），再重试。'})});
 // Older helpers must not interpret a named profile as the default one.
 const named=message.profile&&message.profile!=='default';
 port.postMessage(named?{...message,action:'profile/'+message.action}:message);return true;
});
chrome.runtime.onConnect.addListener(client=>{
 if(client.name!=='study-batch'||client.sender?.id!==chrome.runtime.id||!solutionSender(client.sender?.url))return;
 const controller=new AbortController(),{signal}=controller;
 let native,received=false;
 client.onDisconnect.addListener(()=>{controller.abort();native?.disconnect()});
 function reply(data){if(!signal.aborted)client.postMessage(data)}
 client.onMessage.addListener(async m=>{
  if(received||m.action!=='analyze')return;
  received=true;
  try{
   const pictures=m.images?await prepareImages(m.images,signal,client.sender.documentId,m.question?.animation===true):[];
   if(signal.aborted)return;
   native=chrome.runtime.connectNative('com.fenbi.study.lite');
   native.onMessage.addListener(result=>{reply(result);native.disconnect()});
   native.onDisconnect.addListener(()=>{void chrome.runtime.lastError;reply({error:'本机助手未连接。请运行安装脚本（Windows 用 Setup.cmd，macOS 用 Setup-macos.command），再重试。'})});
   const action=m.profile&&m.profile!=='default'?'profile/analyze':'analyze';
   native.postMessage({action,profile:m.profile,web:m.web===true,question:m.question,pictures});
  }catch(e){reply({error:e.message})}
 });
});

// Short-lived, document-scoped cache. Never persist question images or credentials.
const imageCache=new Map();let cacheSize=0;
function evictImage(key){const old=imageCache.get(key);if(old){cacheSize-=old.size;imageCache.delete(key)}}
async function encodeImage(src,signal,doc){
 const key=doc&&src.length<4096?doc+'|'+src:null;
 const cached=imageCache.get(key);
 if(cached&&cached.until>Date.now())return cached;
 const response=await fetch(src,{credentials:'omit',redirect:'error',signal:signal?AbortSignal.any([signal,AbortSignal.timeout(12000)]):AbortSignal.timeout(12000)});
 if(!response.ok)throw Error();const blob=await response.blob();if(blob.size>10000000)throw Error();
 const bitmap=await createImageBitmap(blob);
 const scale=Math.min(1,2000/Math.max(bitmap.width,bitmap.height));
 const canvas=new OffscreenCanvas(Math.max(1,Math.round(bitmap.width*scale)),Math.max(1,Math.round(bitmap.height*scale)));
 const ctx=canvas.getContext('2d');ctx.fillStyle='white';ctx.fillRect(0,0,canvas.width,canvas.height);ctx.drawImage(bitmap,0,0,canvas.width,canvas.height);bitmap.close();
 let file=await canvas.convertToBlob({type:'image/png'});
 if(file.size>900000)file=await canvas.convertToBlob({type:'image/jpeg',quality:.92});
 const bytes=new Uint8Array(await file.arrayBuffer());if(bytes.length>6000000)throw Error();let raw='';
 for(let i=0;i<bytes.length;i+=16384)raw+=String.fromCharCode(...bytes.subarray(i,i+16384));
 const data=`data:${file.type};base64,${btoa(raw)}`;
 const item={data,bytes:bytes.length,size:data.length+src.length,until:Date.now()+180000};
 if(key&&item.size<=2500000&&!/no-store/i.test(response.headers.get('cache-control')||'')){
  evictImage(key);imageCache.set(key,item);cacheSize+=item.size;
  while(cacheSize>8000000||imageCache.size>48)evictImage(imageCache.keys().next().value);
 }
 return item;
}
async function prepareImages(list,signal,doc,interactive=false){
 if(!Array.isArray(list)||list.length>16)throw Error('单题最多支持 16 张配图。');
 const images=new Array(list.length);let total=0,cursor=0;
 async function next(){
  while(cursor<list.length){
   const index=cursor++,{label,src,formula}=list[index];
   signal?.throwIfAborted();
   if(!/^(材料|题干|[A-Z]项)图\d+$/.test(label))throw Error('配图标记异常。');
   if(!/^data:image\/(png|jpeg|webp|gif);base64,/i.test(src)&&!['https://fb.fbstatic.cn','https://fb.fenbike.cn'].includes(new URL(src).origin))throw Error(label+'的来源暂不支持（'+(new URL(src).hostname||new URL(src).protocol)+'），未发送本题。');
   try{
    const {bytes,data}=await encodeImage(src,signal,doc);
    total+=bytes;if(total>6000000)throw Error();
    images[index]={label,formula:formula===true,data};
   }catch{throw Error(label+'读取失败或图片过大。请检查粉笔图片权限及网络，刷新后重试。本题未发送。')}
  }
 }
 // Keep bulk analysis serial per question. Only interactive requests fan out.
 await Promise.all(Array.from({length:Math.min(list.length,interactive?3:1)},next));
 return images;
}

const toolPages=new Map([
 ['openBlocks','tools/blocks.html'],['openShape','tools/blocks.html?shape=1'],
 ['openCube','tools/cube.html'],['addNote','notes.html?add=1']
]);
// Once Edge has replaced an old popup with its new-tab page, its original
// URL is no longer visible. Keep only paired IDs of the popups we created.
const popupKey=id=>'liteToolPopup:'+id;
const toolURLs=new Set([...toolPages.values()].map(path=>chrome.runtime.getURL(path)));
async function rememberPopup(win){
 const tab=win.tabs?.[0]||(await chrome.tabs.query({windowId:win.id}))[0];
 if(tab)await chrome.storage.local.set({[popupKey(win.id)]:tab.id});
}
chrome.windows.onRemoved.addListener(id=>chrome.storage.local.remove(popupKey(id)));
chrome.tabs.onUpdated.addListener((id,change,tab)=>{
 if(change.status!=='complete'||toolURLs.has(tab.url))return;
 const key=popupKey(tab.windowId);
 chrome.storage.local.get(key).then(data=>{if(data[key]===id)chrome.storage.local.remove(key)});
});
async function retirePopup(id,old){
 // A close requested while the old tool is unloading can be ignored by Edge.
 for(const delay of [0,100,200,400,800,1500]){
  if(delay)await new Promise(resolve=>setTimeout(resolve,delay));
  const win=await chrome.windows.get(id,{populate:true});
  const tab=win.tabs[0];
  if(win.type!=='popup'||win.tabs.length!==1||tab.id!==old.id)return;
  if(!tab.url){await chrome.windows.remove(id);return}
  if(tab.url!==old.url||tab.status==='complete')return;
 }
}
chrome.runtime.onInstalled.addListener(async ({reason})=>{
 if(reason!=='update')return;
 const windows=await chrome.windows.getAll({populate:true,windowTypes:['popup']});
 const saved=await chrome.storage.local.get(windows.map(w=>popupKey(w.id)));
 for(const {id,tabs} of windows){
  if(tabs?.length!==1)continue;
  const tab=tabs[0];
  const unloading=toolURLs.has(tab.url)&&tab.status==='loading';
  const replaced=!tab.url&&saved[popupKey(id)]===tab.id;
  if(unloading||replaced)retirePopup(id,tab).catch(()=>{});
 }
});

// Reuse the live tool, including after the service worker has gone idle.
const openingTools=new Map();
async function notePosition(area,w,h,tabId){
 const {left=0,top=0,width,height,anchor}=area;
 const saved=(await chrome.storage.local.get('notePosition')).notePosition;
 const clamp=(n,lo,span)=>Math.round(Math.max(lo,Math.min(n,lo+span)));
 const zoom=await chrome.tabs.getZoom(tabId).catch(()=>1);
 let x=left+width-w-10,y=top+(height-h)/2;
 if(anchor&&[anchor.x,anchor.y,anchor.dx,anchor.dy].every(Number.isFinite)){
  x=anchor.x+anchor.dx*zoom-w-10;y=anchor.y+anchor.dy*zoom;
 }
 if(Number.isInteger(saved?.left)&&Number.isInteger(saved?.top)){
  // Edge validates saved coordinates, including a second monitor.
  if(saved.left+w<=left||saved.left>=left+width||saved.top+h<=top||saved.top>=top+height)return saved;
  x=saved.left;y=saved.top;
 }
 return {left:clamp(x,left,width-w),top:clamp(y,top,height-h)};
}
async function openTool(url,area,tabId){
 const {width,height}=area;
 const contexts=await chrome.runtime.getContexts({contextTypes:['TAB'],documentUrls:[url]});
 for(const {windowId} of contexts){
  try{
   const win=await chrome.windows.get(windowId);
   if(win.type!=='popup')continue;
   if(win.state==='minimized')await chrome.windows.update(windowId,{state:'normal'});
   return await chrome.windows.update(windowId,{focused:true});
  }catch{/* The user closed the window while it was being focused. */}
 }
 const quick=url.endsWith('notes.html?add=1');
 const w=Math.min(quick?440:1000,width||1000),h=Math.min(quick?680:760,height||760);
 const position=quick?await notePosition(area,w,h,tabId):{};
 const options={type:'popup',url,focused:true,width:w,height:h};
 let created;
 try{created=await chrome.windows.create({...options,...position})}
 catch(error){
  if(!quick)throw error;
  // Mixed monitor scales can put the suggested bounds outside Edge's work area.
  created=await chrome.windows.create(options);
 }
 await rememberPopup(created);
}
chrome.runtime.onMessage.addListener((m,s,reply)=>{
 if(s.id!==chrome.runtime.id)return;
 const quick=s.url===chrome.runtime.getURL('notes.html?add=1');
 if((quick||s.url===chrome.runtime.getURL('notes.html'))&&(quick?['notesList','notesWrite']:['notesList','notesBatch','notesWrite','notesDelete']).includes(m?.action)){
  chrome.runtime.sendNativeMessage('com.fenbi.study.lite',m).then(reply,()=>reply({error:'笔记助手未连接，请运行安装脚本（Windows 用 Setup.cmd，macOS 用 Setup-macos.command）。'}));return true;
 }
 if(!solutionSender(s.url))return;
 if(m?.action==='studyPing'){reply({ok:true});return}
 if(['openSettings','openCacheSettings','openModelSettings'].includes(m?.action)){
  const section={openSettings:'',openCacheSettings:'#cache',openModelSettings:'#models'}[m.action];
  chrome.tabs.create({url:chrome.runtime.getURL('settings.html'+section)}).then(()=>reply({ok:true}),()=>reply({ok:false}));return true;
 }
 const file=toolPages.get(m?.action);
 if(!file)return;
 const url=chrome.runtime.getURL(file);
 if(!openingTools.has(url))openingTools.set(url,openTool(url,m,s.tab.id).finally(()=>openingTools.delete(url)));
 openingTools.get(url).then(()=>reply({ok:true}),()=>reply({ok:false}));return true;
});
