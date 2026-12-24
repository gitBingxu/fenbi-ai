// The settings page reads totals only. Paper management stays in the closed shadow root.
const studyCache=(()=>{
 const refreshMessage='插件连接已失效，请刷新当前页面。';
 let invalid=false,probe;
 function expired(error){
  if(invalid)return true;
  try{invalid=!chrome.runtime?.id||/^extension context invalidated\.?$/i.test(String(error?.message||error||'').trim())}
  catch{invalid=true}
  return invalid;
 }
 // One failed call should not permanently disable the whole page. Check the
 // extension itself, independently of the selected model and native helper.
 function verify(){
  if(!probe)probe=(async()=>{
   try{
    const result=await chrome.runtime.sendMessage({action:'studyPing'});
    if(result?.ok&&chrome.runtime.id)invalid=false;
   }catch{/* Only a fresh page can reconnect a genuinely invalid context. */}
   return !invalid;
  })().finally(()=>{probe=null});
  return probe;
 }
 async function send(action,params={},retry=true){
  if(expired())throw Error(refreshMessage);
  let result,failure;
  try{
   // sendMessage can throw synchronously, before it returns a promise.
   result=await chrome.runtime.sendMessage({action,...params});
  }catch(e){failure=e}
  if((failure||!result||result.error)&&expired(failure||result?.error)){
   if(!await verify())throw Error(refreshMessage);
   // Retry reads once. Never replay a write or deletion automatically.
   if(retry&&['cacheRead','cacheIndex','cacheList','cacheInfo'].includes(action))return send(action,params,false);
   throw Error('缓存连接刚刚恢复，请重试。');
  }
  if(!result||result.error)throw Error(result?.error||'无法连接缓存助手，请重新加载插件。');
  return result;
 }
 function size(bytes){
  if(bytes<1024)return bytes+' B';
  if(bytes<1048576)return (bytes/1024).toFixed(1)+' KB';
  return (bytes/1048576).toFixed(2)+' MB';
 }
 async function list(path){
  const result=await send('cacheList',{path});
  const items=new Map();
  for(let page=result,offset=0;;){
   if(!Array.isArray(page.papers))throw Error('请运行安装脚本（Windows 用 Setup.cmd，macOS 用 Setup-macos.command）更新缓存助手。');
   for(const item of page.papers)items.set(item.id,item);
   offset+=page.papers.length;
   if(!page.papers.length||offset>=page.total)break;
   page=await send('cacheList',{offset});
  }
  return {...result,papers:[...items.values()]};
 }
 function node(parent,tag,cls,text=''){
  const el=document.createElement(tag);el.className=cls;el.textContent=text;
  if(tag==='button')el.type='button';
  parent.append(el);return el;
 }
 function action(parent,cls,text,fn){
  const button=node(parent,'button',cls,text);
  button.onclick=e=>{if(e.isTrusted)fn()};
  return button;
 }
 const perPage=5;
 function rows(container,papers,manage,canOpen){
  const pref={page:0,query:''};
  container.replaceChildren();
  const search=node(container,'input','paperSearch');
  search.type='search';search.placeholder='搜索试卷或练习';search.setAttribute('aria-label',search.placeholder);
  search.value='';search.hidden=false;
  const list=node(container,'div','paperEntries'),pager=node(container,'div','paperPager');
  const prev=node(pager,'button','','上一页'),label=node(pager,'span',''),next=node(pager,'button','','下一页');
  label.setAttribute('aria-live','polite');
  function edit(row,item){
   row.replaceChildren();
   const field=node(row,'input','paperName');
   field.type='text';field.maxLength=160;field.value=item.title;
   field.setAttribute('aria-label','新缓存名称');
   const save=action(row,'paperSave','保存',submit);
   action(row,'paperCancel','取消',render);
   function submit(){
    const title=field.value.trim();
    if(!title||title.length>160){field.focus();return}
    if(title===item.title){render();return}
    manage.rename(item,title);
   }
   field.oninput=()=>{save.disabled=!field.value.trim()||field.value.trim().length>160};
   field.onkeydown=e=>{
    if(!e.isTrusted||e.isComposing||e.keyCode===229)return;
    if(e.key!=='Enter'&&e.key!=='Escape')return;
    e.stopPropagation();e.preventDefault();
    if(e.key==='Enter')submit();else render();
   };
   field.focus();field.select();
  }
  function render(editItem){
   manage?.editing?.(!!editItem);
   const term=pref.query.trim().toLowerCase();
   const matches=term?papers.filter(p=>p.title?.toLowerCase().includes(term)):papers;
   const count=Math.ceil(matches.length/perPage);
   pref.page=Math.max(0,Math.min(pref.page,count-1));
   prev.disabled=pref.page===0;next.disabled=pref.page+1>=count;
   pager.hidden=count<=1;label.textContent=(pref.page+1)+' / '+count;
   list.replaceChildren();
   if(!matches.length){node(list,'small','paperEmpty',term?'没有匹配的试卷':'暂无缓存');return}
   for(const item of matches.slice(pref.page*perPage,(pref.page+1)*perPage)){
    const row=node(list,'div','paperRow');
    if(item===editItem){edit(row,item);continue}
    const link=node(row,'a','paperLink');
    link.title=item.title||'无法读取的试卷';
    node(link,'span','paperTitle',link.title);
    if(/^https:\/\/spa\.fenbi\.com\/ti\/(?:exam\/solution\/|view\/questions\/solution\?questionIds=)/.test(item.url)){
     // Fenbi's solution header calls history.back(). A fresh tab has no
     // previous entry. Let the browser navigate normally, including Ctrl+click.
     link.href=item.url+'#study-cache';link.target='_self';link.rel='noopener noreferrer';
     if(canOpen)link.onclick=e=>{
      if(e.defaultPrevented||e.button||e.ctrlKey||e.metaKey||e.shiftKey||e.altKey)return;
      if(!canOpen(item))e.preventDefault();
     };
    }
    const meta=node(link,'small','paperMeta');
    if(item.id&&item.id===manage?.currentId){
     row.setAttribute('aria-current','page');
     node(meta,'span','paperHere','当前');
    }
    node(meta,'span','paperCount',item.count+' 题');
    const date=new Date(item.updated);
    if(item.count&&Number.isFinite(+date)){
     const digits=n=>String(n).padStart(2,'0');
     const stamp=date.getFullYear()+'-'+digits(date.getMonth()+1)+'-'+digits(date.getDate())+' '+digits(date.getHours())+':'+digits(date.getMinutes());
     node(meta,'time','',stamp).dateTime=date.toISOString();
    }
    if(manage){
     const tools=node(row,'div','paperTools');
     if(item.title&&link.href)action(tools,'paperRename','重命名',()=>render(item)).setAttribute('aria-label','重命名缓存 '+link.title);
     action(tools,'paperDelete','删除',()=>manage.remove(item)).setAttribute('aria-label','删除缓存 '+link.title);
    }
   }
  }
  search.oninput=()=>{pref.query=search.value;pref.page=0;render()};
  prev.onclick=()=>{pref.page--;render()};next.onclick=()=>{pref.page++;render()};
  render();
  return {
   update(items){papers=items;if(!papers.length)search.value=pref.query='';render()},
   locate(){
    const i=papers.findIndex(item=>item.id===manage.currentId);
    if(i<0)return;
    search.value=pref.query='';pref.page=Math.floor(i/perPage);render();
    list.querySelector('[aria-current] .paperLink')?.focus();
   }
  };
 }
 function manager(container,{path,number,canOpen,settings,onError,notice}){
  let data,table,saving=false,editing=false,stopped=false,timer,pending=false,revision=0;
  const current=node(container,'div','paperCurrent');
  const heading=node(current,'div','paperHeading');
  node(heading,'b','','当前试卷');
  const title=node(heading,'span','paperCurrentTitle','读取中…');
  const locate=action(heading,'paperLocate','定位',()=>table.locate());
  locate.hidden=true;
  const file=node(current,'code','paperFile'),answer=node(current,'div','paperAnswer');
  const bar=node(container,'div','paperBar'),count=node(bar,'span','','试卷与练习');
  const refresh=action(bar,'','刷新',()=>reload());
  action(bar,'','缓存设置',settings);
  const status=node(container,'div','paperStatus');
  status.setAttribute('role','status');
  const body=node(container,'div','paperList');
  const hint=node(container,'small','');
  const manage={
   currentId:'',
   editing(active){
    editing=active;refresh.disabled=editing||saving;
    if(pending&&!editing&&!saving)schedule();
   },
   rename:(item,name)=>change('cacheRename',item,name),
   remove:item=>{
    if(confirm('删除「'+(item.title||'无法读取的试卷')+'」的全部分析、追问和演示缓存？此操作无法撤销，笔记会保留。'))change('cacheDelete',item);
   }
  };
  function select(n){
   if(!manage.currentId)return;
   const digest=data.entries?.[n];
   answer.textContent=n?'第 '+n+' 题 · '+(/^[a-f0-9]{32}$/.test(digest)?n+'-'+digest+'.bin':'未缓存'):'';
  }
  function show(){
   const paper=data.papers.find(item=>item.id===data.currentId);
   manage.currentId=paper?.id||'';
   locate.hidden=!paper;
   title.textContent=paper?(paper.title||'无法读取名称'):data.currentId?'尚未缓存':'无法识别当前试卷';
   title.title=title.textContent;
   // Never expose the user's absolute installation directory on a web page.
   file.textContent=paper?'cache/'+paper.id+'/'+(paper.hasHeader?'paper.bin':''):'';
   answer.textContent='';select(number());
   count.textContent='全部缓存 · '+data.papers.length+' 套';
   hint.textContent=notice?.()||'';
   if(table)table.update(data.papers);
   else table=rows(body,data.papers,manage,canOpen);
  }
  function failed(e){
   if(!data)title.textContent='读取失败';
   status.className='paperStatus error';status.textContent=e.message;onError(e);
  }
  async function reload(background=false){
   if(stopped)return;
   if(editing||saving){pending=true;return}
   clearTimeout(timer);pending=false;
   const request=++revision;
   refresh.disabled=true;
   try{
    const result=await list(path);
    if(stopped||request!==revision)return;
    if(editing){pending=true;return}
    data=result;show();
    if(!background||status.className==='paperStatus error')status.textContent='';
    status.className='paperStatus';
    if(!data.entries)status.textContent='请运行安装脚本（Windows 用 Setup.cmd，macOS 用 Setup-macos.command）更新本机助手，才能查看文件和重命名。';
   }catch(e){
    if(!stopped&&request===revision)failed(e);
   }finally{
    if(request===revision)refresh.disabled=editing;
   }
  }
  async function change(operation,item,name){
   if(saving||stopped)return;
   // A slower list read cannot replace a newer rename or deletion.
   revision++;saving=refresh.disabled=body.inert=true;
   status.textContent='正在保存…';status.className='paperStatus';
   try{
    const result=await send(operation,{id:item.id,ifTitle:item.title,title:name});
    if(stopped)return;
    if(!result.ok)throw Error('未能更新缓存，请刷新后重试。');
    if(operation==='cacheRename'){
     item.title=result.title;status.textContent='已重命名为「'+item.title+'」';
    }else{
     data.papers=data.papers.filter(p=>p.id!==item.id);
     status.textContent=item.id===data.currentId?'已删除，当前页已展开的分析会保留到刷新。':'已删除缓存。';
    }
    show();
   }catch(e){if(!stopped)failed(e)}
   finally{
    saving=body.inert=false;refresh.disabled=editing;
    if(pending)schedule();
   }
  }
  function schedule(){
   if(stopped)return;
   clearTimeout(timer);
   if(editing||saving){pending=true;return}
   timer=setTimeout(()=>reload(true),350);
  }
  reload();
  return {select,schedule,dispose(){stopped=true;clearTimeout(timer)}};
 }
 const css=`.paperList{font:14px/1.55 'Microsoft YaHei',sans-serif;color:#233f49;min-width:0}
.cacheList{container-type:inline-size}
.paperCurrent{border-radius:10px;padding:10px 12px;background:#eff8f5;border:1px solid #d4eae3}
.paperHeading,.paperBar,.paperTools{display:flex;align-items:center;gap:8px}
.paperHeading b{font-size:12px;color:#176759;white-space:nowrap}
.paperCurrentTitle{overflow:hidden;text-overflow:ellipsis;white-space:nowrap;font-weight:600;color:#203f43}
.paperFile,.paperAnswer{display:block;margin-top:5px;color:#47666b;overflow-wrap:anywhere;user-select:all;font:12px/1.5 Consolas,'Microsoft YaHei',monospace}
.paperFile:empty,.paperAnswer:empty,.paperStatus:empty{display:none}
.paperBar{margin:9px 0 6px;font-size:13px;color:#506c75}
.paperBar span{margin-right:auto}
.paperBar button,.paperHeading button{background:none;font-size:12px;color:#147466;padding:3px 5px;white-space:nowrap}
.paperHeading button{margin-left:auto}
.paperBar button:hover,.paperHeading button:hover{background:#e2f2ee}
.paperStatus{font-size:12px;color:#107466;overflow-wrap:anywhere;margin:4px 0 8px}.paperStatus.error{color:#a14032}
.paperList [hidden]{display:none!important}
.paperList .paperSearch,.paperList .paperName{display:block;width:100%;box-sizing:border-box;padding:7px 10px;background:#f8fafb;border:1px solid #dce6e9;border-radius:8px;font:inherit;font-size:13px;color:inherit;margin:0 0 7px}
.paperList .paperName{flex:1;min-width:0;margin:0;background:white}
.paperList input:focus{outline:2px solid #4c988d;outline-offset:-1px}
.paperList .paperRow{display:flex;gap:8px;align-items:center;padding:10px 9px;border-radius:9px}
.paperList .paperRow:hover,.paperList .paperRow:focus-within{background:#f1f8f6}
.paperList .paperRow[aria-current]{background:#edf8f4;box-shadow:inset 3px 0 #288f7f}
.paperList .paperHere{font-weight:600;color:#097060}
.paperList .paperLink{display:block;min-width:0;flex:1;text-decoration:none;color:#205455;line-height:1.5}
.paperList .paperLink[href]:hover{color:#007666}
.paperList .paperTitle{display:-webkit-box;-webkit-line-clamp:2;-webkit-box-orient:vertical;overflow:hidden;overflow-wrap:anywhere;font-size:14px;font-weight:600}
.paperList .paperMeta{display:flex;align-items:center;flex-wrap:wrap;gap:3px 7px;margin-top:4px;font:12px/1.5 'Segoe UI','Microsoft YaHei',sans-serif;color:#667d85;font-variant-numeric:tabular-nums}
.paperList .paperCount{padding:1px 7px;border-radius:5px;color:#147163;background:#e7f4f1}
.paperList .paperEmpty{display:block;text-align:center;padding:21px 0;font-size:13px;color:#637780}
.paperList .paperPager{display:flex;align-items:center;justify-content:center;gap:15px;padding:10px 0 4px;border-top:1px solid #e6edef;color:#5e757c;font-size:13px;font-variant-numeric:tabular-nums}
.paperList button{margin:0;padding:4px 9px;font:inherit;font-size:12px;line-height:20px;border:1px solid #d6e4e5;color:#17685c;background:white;border-radius:7px;cursor:pointer}
.paperList button:hover:enabled{background:#eaf5f2}
.paperList button:disabled{opacity:.45;cursor:default}
.paperList .paperTools{gap:1px}
.paperList .paperTools button{background:transparent;border-color:transparent;padding:3px 6px;white-space:nowrap}
.paperList .paperDelete{color:#9f4941}
.paperList .paperSave{color:white;background:#147466}
.paperList .paperSave:hover:enabled{background:#0e645a}
@container (max-width:320px){.paperTools{flex-direction:column}.paperList .paperRow{padding:8px 6px;gap:4px}}
.paperList .paperDelete:hover:enabled{background:#fcece9}`;
 return {send,list,rows,manager,size,css,expired,verify,refreshMessage};
})();
