(async()=>{
'use strict';
function saveNotePreference(key,value){localStorage.setItem(key,value)}
const $=id=>document.getElementById(id), params=new URLSearchParams(location.search),quick=params.has('add');
if(quick){
 document.title='添加笔记 · 粉笔精读 Lite';
 chrome.windows.getCurrent().then(win=>{
  if(win.type!=='popup')return;
  chrome.windows.onBoundsChanged.addListener(({id,state,left,top})=>{
   if(id===win.id&&state==='normal'&&Number.isInteger(left)&&Number.isInteger(top))
    chrome.storage.local.set({notePosition:{left,top}});
  });
 });
}
let deck='default',items=[],editing=null,renaming=null,loading=false,dirty=false,batch=false,visible=[];
const selected=new Set();
const decks=()=>[{id:'default',title:'默认集合',rank:0,tag:localStorage.getItem('defaultTag')||''},...items.filter(x=>x.kind==='deck')].sort((a,b)=>(a.rank??Infinity)-(b.rank??Infinity)||a.title.localeCompare(b.title,'zh-CN'));
const cards=()=>items.filter(x=>x.kind==='card').sort((a,b)=>b.updated.localeCompare(a.updated));
const uid=()=>crypto.randomUUID().replaceAll('-','');
const element=(parent,tag,text='')=>{const el=document.createElement(tag);el.textContent=text;parent.append(el);return el};
function button(parent,text,fn,active){const b=element(parent,'button',text);b.onclick=fn;if(active!==undefined)b.setAttribute('aria-pressed',active);return b}
async function request(action,data={}){
 const result=await chrome.runtime.sendMessage({...data,action});
 if(!result||result.error)throw Error(result?.error||'请检查本机助手。');return result;
}
let timer;
function message(text,sticky=false){clearTimeout(timer);$('status').hidden=false;$('status').textContent=text;if(!sticky)timer=setTimeout(()=>$('status').hidden=true,2200)}
// Keep prose as wrapping text. Recognize a small set of LaTeX text commands,
// and send math spans intact to the bundled KaTeX renderer.
const tokens=/\$\$([\s\S]+?)\$\$|\\\[([\s\S]+?)\\\]|\\\(([^\n]+?)\\\)|(?<![\\$])\$([^$\n]+?)\$(?!\$)|\\(textbf|underline|textcolor\{#[\da-fA-F]{6}\})\{|\{\\(small|normalsize|large|Large|LARGE)\s/g;
const sizes={small:'.86em',normalsize:'1em',large:'1.15em',Large:'1.32em',LARGE:'1.55em'};
// ResizeObserver must finish delivering sizes before we change formula layout.
const pendingFormulas=new Map();
let formulaFrame=null;
function fitFormulas(){
 formulaFrame=null;
 const changes=[];
 for(const [target,available] of pendingFormulas){
  const inner=target.firstElementChild;
  if(!target.isConnected||!inner)continue;
  // Keep fractional CSS pixels: rounding 246.56 to 247 can toggle full width every frame.
  const width=parseFloat(getComputedStyle(inner).width);
  if(!width)continue;
  const ratio=width>available+.5?Math.max(.001,(available-1)/width):1;
  const height=ratio<1?Math.ceil(inner.offsetHeight*ratio)+'px':'';
  const transform=ratio<1?'scale('+ratio+')':'';
  if(inner.style.transform!==transform||target.style.height!==height)
   changes.push({target,inner,transform,height});
 }
 pendingFormulas.clear();
 for(const {target,inner,transform,height} of changes){
  inner.style.transform=transform;
  inner.style.position=transform?'absolute':'';
  target.style.width=transform?'100%':'';
  target.style.height=height;
 }
}
const formulaSize=new ResizeObserver(entries=>{
 for(const {target,contentRect} of entries){
  if(contentRect.width)pendingFormulas.set(target,contentRect.width);
  else pendingFormulas.delete(target);
 }
 if(pendingFormulas.size&&formulaFrame===null)formulaFrame=requestAnimationFrame(fitFormulas);
});
function clearText(node){
 for(const el of node.querySelectorAll('.formula-block,.formula-inline')){
  formulaSize.unobserve(el);
  pendingFormulas.delete(el);
 }
 node.replaceChildren();
}
// Link commands are parsed as text, without enabling trusted KaTeX commands.
const noteLinks=/\\href\{(https?:\/\/[^{}\s]+)\}\{([^{}\n]+)\}|\\url\{(https?:\/\/[^{}\s]+)\}|https?:\/\/[^\s<>"'{}（）()，。；、！？]+/gi;
function linkParts(match,href,label,url){
 const raw=href||url||match.replace(/[.,;:!?]+$/,'');
 try{
  const target=new URL(raw.replace(/\\([_%#&])/g,'$1'));
  if(!['http:','https:'].includes(target.protocol))return null;
  const video=target.hostname==='www.bilibili.com'&&target.pathname.startsWith('/video/');
  return {href:target.href,label:label||(video?'哔哩哔哩视频':target.host),tail:href||url?'':match.slice(raw.length)};
 }catch{return null}
}
function appendText(parent,text){
 let pos=0;
 for(const m of text.matchAll(noteLinks)){
  const link=linkParts(...m);if(!link)continue;
  parent.append(text.slice(pos,m.index));
  const a=element(parent,'a',link.label);a.href=link.href;a.title=link.href;
  a.rel='noopener noreferrer';a.target='_blank';parent.append(link.tail);
  pos=m.index+m[0].length;
 }
 parent.append(text.slice(pos));
}
function format(node,text){
 clearText(node);
 function part(parent,value,depth){
  if(depth>20){parent.append(value);return}
  let end=0;
  for(const m of value.matchAll(tokens)){
   if(m.index<end)continue;
   appendText(parent,value.slice(end,m.index));end=m.index+m[0].length;
   if(m[5]||m[6]){
    let i=end,n=1;
    for(;i<value.length&&n;i++){
     if(value[i]==='\\'){i++;continue}
     if(value[i]==='{')n++;else if(value[i]==='}')n--;
    }
    if(n){parent.append(value.slice(m.index));return}
    const span=element(parent,'span');
    if(m[6])span.style.fontSize=sizes[m[6]];
    else if(m[5]==='textbf')span.style.fontWeight='700';
    else if(m[5]==='underline')span.className='underlined';
    else span.style.color=m[5].slice(10,-1);
    part(span,value.slice(end,i-1),depth+1);end=i;continue;
   }
   const block=!!(m[1]||m[2]),span=element(parent,'span');
   try{
    const inner=element(span,'span');
    katex.render((m[1]||m[2]||m[3]||m[4]).trim(),inner,{displayMode:block,output:'mathml',trust:false,throwOnError:true,maxSize:12,maxExpand:500,strict:'ignore'});
    span.className=block?'formula-block':'formula-inline';formulaSize.observe(span);
   }catch{span.textContent=m[0]}
  }
  appendText(parent,value.slice(end));
 }
 part(node,text,0);
}
function styleSelection(style){
 const field=$('body');let a=field.selectionStart,b=field.selectionEnd;
 const str=field.value,selection=str.slice(a,b);
 let left=style.startsWith('#')?'\\textcolor{'+style+'}{':sizes[style]?'{\\'+style+' ':'\\'+style+'{',right='}';
 let insert=selection||'文字';
 // Style the expression inside its delimiters, keeping it valid LaTeX.
 const math=/^(\$\$|\$|\\\(|\\\[)([\s\S]+?)(\$\$|\$|\\\)|\\\])$/.exec(selection);
 if(math&&!math[2].includes('$')){a+=math[1].length;b-=math[3].length;insert=math[2]}
 const inMath=math&&!math[2].includes('$')||Array.from(str.matchAll(tokens)).some(m=>!m[5]&&!m[6]&&m.index<a&&m.index+m[0].length>b);
 if(inMath&&style==='textbf')left='\\boldsymbol{';
 const undo=str.slice(0,a).endsWith(left)&&str[b]==='}';
 if(undo){a-=left.length;b++;left=right=''}
 if(str.length-b+a+left.length+insert.length+right.length>field.maxLength){$('error').textContent='内容超过长度限制。';return}
 field.focus();field.setRangeText(left+insert+right,a,b,'end');
 field.setSelectionRange(a+left.length,a+left.length+insert.length);dirty=true;
}
for(const b of $('styles').querySelectorAll('button')){
 b.onmousedown=e=>e.preventDefault();b.onclick=()=>styleSelection(b.dataset.style);
}
$('fontSize').onchange=e=>{if(e.target.value)styleSelection(e.target.value);e.target.value=''};
$('ink').onchange=e=>{e.target.parentElement.style.borderColor=e.target.value;styleSelection(e.target.value)};
$('body').onkeydown=e=>{if((e.ctrlKey||e.metaKey)&&!e.altKey&&['b','u'].includes(e.key.toLowerCase())){e.preventDefault();styleSelection(e.key.toLowerCase()==='b'?'textbf':'underline')}};
let pageIndex=0,pageCards=[],pageStart=0,focusCard='';
function paginate(){
 const savedSize=Number(localStorage.getItem('notePageSize'));
 const size=Number.isInteger(savedSize)&&savedSize>=1&&savedSize<=200?savedSize:10;
 const pages=Math.ceil(visible.length/size);
 if(focusCard){
  const index=visible.findIndex(c=>c.id===focusCard);
  if(index>=0)pageIndex=Math.floor(index/size);
  focusCard='';
 }
 pageIndex=Math.max(0,Math.min(pageIndex,pages-1));pageStart=pageIndex*size;
 pageCards=visible.slice(pageStart,pageStart+size);
 const bar=document.querySelector('.pager');
 bar.replaceChildren();bar.hidden=pages<=1;
 if(!bar.hidden){
  const prev=button(bar,'‹',()=>turnPage(pageIndex-1));prev.disabled=!pageIndex;prev.setAttribute('aria-label','上一页');
  const select=element(bar,'select');select.setAttribute('aria-label','跳转页码');
  for(let i=0;i<pages;i++)select.add(new Option((i+1)+' / '+pages,String(i)));
  select.value=String(pageIndex);select.onchange=()=>turnPage(Number(select.value));
  const next=button(bar,'›',()=>turnPage(pageIndex+1));next.disabled=pageIndex===pages-1;next.setAttribute('aria-label','下一页');
 }
}
function turnPage(index){
 if(editing||renaming||drag)return;
 pageIndex=index;render();
 document.querySelector('.meta').scrollIntoView({block:'nearest'});
}
window.addEventListener('storage',e=>{
 if(e.key!=='notePageSize'||quick)return;
 pageIndex=0;if(editing||renaming||drag||loading||sorting)pending=true;else render();
});
function pick(id){pageIndex=0;const tag=decks().find(x=>x.id===id)?.tag;if(tag&&folds.delete(tag))saveFolds();deck=id;$('search').value='';batch=false;selected.clear();render()}
function fillDeck(select,id,exclude=''){
 select.replaceChildren();for(const d of decks())if(d.id!==exclude)select.add(new Option(d.title,d.id));
 if([...select.options].some(o=>o.value===id))select.value=id;
}
function updateSelection(){
 $('selected').textContent='已选 '+selected.size+' 张';
 const onPage=pageCards.filter(c=>selected.has(c.id)).length;
 $('all').indeterminate=onPage>0&&onPage<pageCards.length;
 $('all').checked=!!pageCards.length&&onPage===pageCards.length;
 const from=new Set(visible.filter(c=>selected.has(c.id)).map(c=>c.deck));
 const exclude=from.size===1?[...from][0]:'';
 fillDeck($('target'),$('target').value,exclude);
 $('move').disabled=!selected.size||!$('target').value;
}
const opened=new Set();
const summaryTokens=new RegExp(tokens.source+'|}', 'g');
function excerpt(text){
 let depth=0;
 return text.replace(noteLinks,(m,h,l,u)=>{const link=linkParts(m,h,l,u);return link?link.label+link.tail:m}).replace(summaryTokens,(match,block,display,inline,math)=>{
  if(match==='}'){if(!depth)return match;depth--;return ''}
  const value=block||display||inline||math;
  if(value)return /[\\{}^_]/.test(value)?' 〔公式〕 ':' '+value+' ';
  depth++;return '';
 }).replace(/\s+/g,' ').trim();
}
function disclose(article,card,open){
 const body=article.querySelector('.text');
 article.querySelector('.summary').setAttribute('aria-expanded',String(open));
 body.hidden=!open;
 if(open){opened.add(card.id);if(!body.hasChildNodes())format(body,card.body)}else opened.delete(card.id);
}
function updateFolds(){
 const n=visible.filter(c=>opened.has(c.id)).length;
 $('expandAll').disabled=n===visible.length;$('collapseAll').disabled=!n;
}
function discloseAll(open){
 for(const card of visible)if(open)opened.add(card.id);else opened.delete(card.id);
 Array.from($('cards').children).forEach((article,i)=>disclose(article,pageCards[i],open));updateFolds();
}
$('expandAll').onclick=()=>discloseAll(true);$('collapseAll').onclick=()=>discloseAll(false);
let drag=null,sorting=false,saveQueue=Promise.resolve(),sortEpoch=0;
const reduceMotion=matchMedia('(prefers-reduced-motion: reduce)');
function saveOrder(target,list,isDeck=false,move={}){
 const epoch=sortEpoch;
 sorting=true;
 const task=saveQueue=saveQueue.then(async()=>{
  if(epoch!==sortEpoch)return;
  const data={...move,target,scope:isDeck?'decks':'cards',order:list.map(c=>c.id).join(','),versions:versions(list.filter(c=>c.id!=='default'))};
  const {revisions}=isDeck?await updateGroups(data):await request('notesBatch',data);
  if(!revisions)throw Error('请更新本机助手后重试。');
  for(const c of list)if(revisions[c.id])c.rev=revisions[c.id];
  await publish();
 }).catch(err=>{
  sortEpoch++;endDrag();pending=true;message('排序未保存，正在恢复。'+err.message,true);
 }).finally(()=>{
  if(task===saveQueue){sorting=false;if(pending&&!drag)load()}
 });
}
function moveFrame(){
 const d=drag;if(!d||!d.active)return;
 d.frame=0;
 const inner=d.scrollBox,rect=inner?.getBoundingClientRect(),top=rect?rect.top+30:55,bottom=rect?rect.bottom-30:innerHeight-55;
 const speed=Math.max(-18,Math.min(18,(d.y<top?d.y-top:Math.max(0,d.y-bottom))*.32));
 const before=inner?inner.scrollTop:scrollY;if(speed)(inner||window).scrollBy(0,speed);
 const delta=d.y+scrollY-d.start+(inner?inner.scrollTop-d.startScroll:0);
 d.source.style.transform='translateY('+delta+'px)';
 const center=d.centers[d.from]+delta;
 let to=d.from;
 while(to<d.nodes.length-1&&center>d.centers[to+1])to++;
 while(to>0&&center<d.centers[to-1])to--;
 // A drag cannot move an ordinary card above the starred group.
 const boundary=d.list.findIndex(c=>!c.starred);
 if(boundary>0)to=d.from<boundary?Math.min(to,boundary-1):Math.max(to,boundary);
 if(to!==d.to){
  d.to=to;
  d.nodes.forEach((node,i)=>{
   if(i===d.from)return;
   const offset=i>d.from&&i<=to?-d.step:i<d.from&&i>=to?d.step:0;
   node.style.transform=offset?'translateY('+offset+'px)':'';
  });
 }
 if(before!==(inner?inner.scrollTop:scrollY))d.frame=requestAnimationFrame(moveFrame);
}
function endDrag(commit=false){
 const d=drag;if(!d)return;
 if(d.cancel){d.cancel();return}
 drag=null;cancelAnimationFrame(d.frame);
 if(d.handle.hasPointerCapture(d.id))d.handle.releasePointerCapture(d.id);
 if(d.active){
  const tops=d.nodes.map(n=>n.getBoundingClientRect().top);
  d.container.classList.remove('reordering');d.source.classList.remove('dragging');
  for(const node of d.nodes)node.style.transform='';
  if(commit&&d.to!==d.from){
   const [moved]=d.list.splice(d.from,1);d.list.splice(d.to,0,moved);
   const anchor=d.nodes[d.to];if(d.to>d.from)anchor.after(d.source);else anchor.before(d.source);
   visible.splice(pageStart,d.list.length,...d.list);
   visible.forEach((c,i)=>c.rank=i);saveOrder(deck,visible.slice());
  }
  if(!reduceMotion.matches){
   const offsets=d.nodes.map((n,i)=>tops[i]-n.getBoundingClientRect().top);
   offsets.forEach((dy,i)=>{if(Math.abs(dy)>.5)d.nodes[i].animate([{transform:'translateY('+dy+'px)'},{transform:'none'}],{duration:165,easing:'cubic-bezier(.2,.75,.25,1)'})});
  }
 }
 if(pending&&!sorting&&!loading)load();
}
function enableSort(article,summary){
 summary.classList.add('sortable');
 summary.onpointerdown=e=>{
  if(!e.isPrimary||e.button!==0||drag||loading||e.pointerType==='touch')return;
  if(editing||!$('renameForm').hidden)return;
  const handle=e.target.closest('.subject,.excerpt')||summary;handle.setPointerCapture(e.pointerId);
  drag={container:article.parentElement,list:pageCards,source:article,handle,id:e.pointerId,start:e.pageY,y:e.clientY,active:false};
 };
 summary.onpointermove=e=>{
  const d=drag;if(!d||e.pointerId!==d.id)return;
  d.y=e.clientY;
  if(!d.active){
   if(Math.abs(e.pageY-d.start)<4)return;

   d.active=true;d.nodes=Array.from(d.container.children);d.from=d.to=d.nodes.indexOf(article);
   for(const n of d.nodes)n.getAnimations().forEach(a=>a.cancel());
   d.centers=d.nodes.map(n=>{const r=n.getBoundingClientRect();return r.top+r.height/2});
   d.step=article.getBoundingClientRect().height+(parseFloat(getComputedStyle(d.container).rowGap)||0);
   d.container.classList.add('reordering');article.classList.add('dragging');
  }
  if(!d.frame)d.frame=requestAnimationFrame(moveFrame);
 };
 summary.onpointerup=e=>{
  if(!drag||drag.id!==e.pointerId)return;
  if(drag.active){
   drag.y=e.clientY;cancelAnimationFrame(drag.frame);moveFrame();
   const stop=event=>{event.preventDefault();event.stopImmediatePropagation()};
   document.addEventListener('click',stop,true);setTimeout(()=>document.removeEventListener('click',stop,true),0);
  }
  endDrag(true);
 };
 summary.onlostpointercapture=summary.onpointercancel=e=>{if(drag?.id===e.pointerId)endDrag()};
}
window.addEventListener('keydown',e=>{if(e.key==='Escape')endDrag()});
window.addEventListener('blur',()=>endDrag());
let tagLayout=[],layoutRev='';
function layoutOf(units){
 return units.flatMap((u,index)=>u.tag?[{name:u.tag,index}]:[]);
}
async function updateGroups(data,layout=data.tagLayout||tagLayout){
 const result=await request('notesBatch',{...data,tagLayout:layout,layoutRev});
 if(!result.layoutRev)throw Error('请更新本机助手后重试。');
 layoutRev=result.layoutRev;
 return result;
}
async function deleteEmptyTag(name){
 if(decks().some(d=>d.tag===name)||!confirm('删除空标签「'+name+'」？'))return;
 try{
  await saveQueue;
  await updateGroups({scope:'tags',target:'default',versions:{}},tagLayout.filter(t=>t.name!==name));
  folds.delete(name);saveFolds();await publish();await load();
 }catch(e){message(e.message,true)}
}
const folds=new Set(JSON.parse(localStorage.getItem('foldedTags')||'[]'));
function saveFolds(){saveNotePreference('foldedTags',JSON.stringify([...folds]))}
function menu(e,actions){
 if(editing||e.target.closest('input,textarea,form')||window.getSelection()?.toString())return;
 e.preventDefault();const box=$('menu');box.replaceChildren();
 for(const [label,fn] of actions){const b=button(box,label,()=>{box.hidePopover();fn()});b.setAttribute('role','menuitem');if(label.startsWith('删除'))b.className='danger'}
 box.showPopover();box.style.left=Math.max(4,Math.min(e.clientX,innerWidth-box.offsetWidth-5))+'px';box.style.top=Math.max(4,Math.min(e.clientY,innerHeight-box.offsetHeight-5))+'px';box.firstChild.focus({preventScroll:true});
}
function deckMenu(e,d){const anchor=e.currentTarget;if(d.id==='default')return;menu(e,[['重命名',()=>renameDeck(d,anchor)],['设置标签',()=>showTags(d)],['删除集合',()=>removeDeck(d)]])}
function navDrag(handle,source,units,entry,member,counts){
 const nav=$('decks');handle.classList.add('sortable');
 handle.onpointerdown=e=>{
  if(e.button!==0||!e.isPrimary||e.pointerType==='touch'||editing||drag||loading||!$('renameForm').hidden)return;
  const id=e.pointerId,start=e.clientY,dx=e.clientX,rect=handle.getBoundingClientRect();
  let ghost,mark,drop,frame,x=dx,y=start,highlight;
  handle.setPointerCapture(id);
  const cleanup=()=>{
   cancelAnimationFrame(frame);highlight?.classList.remove('dropHere');ghost?.remove();mark?.remove();source.classList.remove('moving');
   handle.onpointermove=handle.onpointerup=handle.onpointercancel=handle.onlostpointercapture=null;
   if(handle.hasPointerCapture(id))handle.releasePointerCapture(id);drag=null;
  };
  drag={cancel:cleanup};
  function paintDrop(){
   frame=0;ghost.style.transform='translate('+(x-dx+rect.left)+'px,'+(y-start+rect.top)+'px)';
   highlight?.classList.remove('dropHere');highlight=null;mark.hidden=true;drop=null;
   const r=nav.getBoundingClientRect();if(x<r.left-65||x>r.right+60||y<r.top-48||y>r.bottom+90)return;
   const inner=nav.scrollHeight>nav.clientHeight+2,scroller=inner?nav:window;
   const top=inner?r.top+22:30,bottom=inner?r.bottom-22:innerHeight-30;
   const speed=Math.max(-12,Math.min(12,y<top?y-top:Math.max(0,y-bottom)));
   const before=inner?nav.scrollTop:scrollY;if(speed)scroller.scrollBy(0,speed);
   if(before!==(inner?nav.scrollTop:scrollY))frame=requestAnimationFrame(paintDrop);
   const line=(at,left,index,group=null)=>{
    drop={index,group};mark.hidden=false;Object.assign(mark.style,{left:left+'px',top:(at-1)+'px',width:Math.max(0,r.right-left)+'px'});
   };
   for(const [i,u] of units.entries()){
    const box=u.el.getBoundingClientRect();if(y>box.bottom+2)continue;
    if(y<box.top||!member||!u.tag||x<r.left+12){
     const after=y>box.top+box.height/2;line(after?box.bottom+2:box.top-2,r.left,i+Number(after));return;
    }
    const h=u.header.getBoundingClientRect();
    if(y<=h.bottom||u.rows.hidden){
     if(y<h.top+5){line(box.top-2,r.left,i);return}
     highlight=u.header;highlight.classList.add('dropHere');drop={group:u,index:u.members.length};return;
    }
    const children=[...u.rows.children];
    for(const [j,child] of children.entries()){
     const cr=child.getBoundingClientRect();if(y<=cr.bottom+2){const after=y>=cr.top+cr.height/2;line(after?cr.bottom+2:cr.top-2,cr.left,j+Number(after),u);return}
    }
   }
   line(r.bottom+2,r.left,units.length);
  }
  handle.onpointermove=ev=>{
   if(ev.pointerId!==id)return;x=ev.clientX;y=ev.clientY;
   if(!ghost){
    if(Math.hypot(x-dx,y-start)<5)return;
    ghost=element(document.body,'div',member?member.title:entry.tag+' · '+entry.members.length);ghost.className='navGhost';ghost.style.width=rect.width+'px';
    mark=element(document.body,'div');mark.className='navLine';mark.hidden=true;source.classList.add('moving');
   }
   if(!frame)frame=requestAnimationFrame(paintDrop);
  };
  handle.onpointercancel=handle.onlostpointercapture=cleanup;
  handle.onpointerup=ev=>{
   if(ev.pointerId!==id)return;
   if(!ghost){cleanup();return}
   x=ev.clientX;y=ev.clientY;cancelAnimationFrame(frame);paintDrop();cleanup();
   const stop=e=>{e.stopImmediatePropagation();e.preventDefault()};document.addEventListener('click',stop,true);setTimeout(()=>document.removeEventListener('click',stop,true),0);
   if(!drop){if(pending&&!sorting)load();return}
   const prior=new Map([...nav.querySelectorAll('button')].map(b=>[b.dataset.key,b.getBoundingClientRect().top]));
   const to=drop.group;let index=drop.index;const change={};
   if(member){
    const old=entry.members.indexOf(member);entry.members.splice(old,1);
    if(to===entry&&old<index)index--;
    const tag=to?.tag||'';
    if((member.tag||'')!==tag){
     if(member.id==='default')saveNotePreference('defaultTag',tag);
     else{change.movedDeck=member.id;change.tag=tag}
     member.tag=tag;
    }
    if(to){to.members.splice(index,0,member);folds.delete(tag);saveFolds()}
    else units.splice(index,0,{members:[member]});
   }else{
    const old=units.indexOf(entry);units.splice(old,1);units.splice(index-(old<index?1:0),0,entry);
   }
   const order=units.flatMap(u=>u.members),pivot=order.findIndex(c=>c.id==='default');order.forEach((c,i)=>c.rank=i-pivot);
   tagLayout=layoutOf(units.filter(u=>u.tag||u.members.length));
   change.tagLayout=tagLayout;
   saveOrder('default',order,true,change);
   const scroll=nav.scrollTop;nav.replaceChildren();navigation(order,'',null,counts);nav.scrollTop=scroll;
   if(!reduceMotion.matches)for(const b of nav.querySelectorAll('button')){
    const offset=prior.get(b.dataset.key)-b.getBoundingClientRect().top;
    if(offset&&b.offsetHeight)b.animate([{transform:'translateY('+offset+'px)'},{transform:'none'}],{duration:160,easing:'ease-out'});
   }
  };
 };
}

function navigation(list,q,matches,counts){
 const sections=new Map(),units=[];
 for(const d of list){
  if(q&&!matches.has(d.id)&&!d.title.toLowerCase().includes(q)&&!d.tag?.toLowerCase().includes(q))continue;
  const tag=d.tag||'';if(!tag){units.push({tag:'',members:[d]});continue}
  if(!sections.has(tag)){const u={tag,members:[]};sections.set(tag,u);units.push(u)}sections.get(tag).members.push(d);
 }
 // Older libraries only stored the tag on the deck. Merge those names without rewriting notes on load.
 const used=new Set(list.map(d=>d.tag));
 for(const {name,index} of tagLayout){
  if(used.has(name)||q&&!name.toLowerCase().includes(q))continue;
  units.splice(Math.min(index,units.length),0,{tag:name,members:[]});
 }
 if(!q)tagLayout=layoutOf(units);
 for(const u of units){
  const {tag,members}=u;
  const group=element($('decks'),'div');group.className='deckGroup';
  const header=tag?button(group,'',e=>{
   // Pointer capture during sorting can retarget a click to the button.
   if(e.detail&&document.elementFromPoint(e.clientX,e.clientY)?.closest('.tagName'))return startRename(header,null,tag);
   rows.hidden=!rows.hidden;header.setAttribute('aria-expanded',String(!rows.hidden));if(rows.hidden)folds.add(tag);else folds.delete(tag);saveFolds()}):null;
  const rows=element(group,'div');rows.className='deckRows';
  if(header){header.className='tagHeader';element(header,'strong',tag).className='tagName';rows.hidden=!q&&folds.has(tag);header.setAttribute('aria-expanded',String(!rows.hidden));element(header,'span',String(members.length));header.oncontextmenu=e=>menu(e,[['重命名',()=>startRename(header,null,tag)],['管理集合',()=>showTags(null,tag)],...(!members.length?[['删除标签',()=>deleteEmptyTag(tag)]]:[])])}
  Object.assign(u,{el:group,header,rows});
  if(header){header.dataset.key='tag:'+tag;if(!q&&!batch)navDrag(header,group,units,u,null,counts)}
  for(const d of members){
   const b=button(rows,d.title,()=>!q&&deck===d.id&&deck!=='default'?renameDeck(d,b):pick(d.id),!q&&deck===d.id);
   element(b,'span',String(counts.get(d.id)||0));b.oncontextmenu=e=>deckMenu(e,d);
   b.dataset.key=d.id;
   if(!q&&!batch&&(list.length>1||tagLayout.length))navDrag(b,b,units,u,d,counts);
  }
 }
}
function showTags(item,tag=''){
 const list=decks().filter(d=>d.id!=='default');$('tags').hidden=false;$('decks').hidden=true;$('tagList').replaceChildren();$('tagOptions').replaceChildren();$('tagError').textContent='';
 for(const {name} of tagLayout)$('tagOptions').append(new Option(name,name));
 $('tagName').value=tag||item?.tag||'';
 for(const d of list){const label=element($('tagList'),'label'),check=element(label,'input');check.type='checkbox';check.value=d.id;check.checked=tag?d.tag===tag:d.id===item?.id;label.append(d.title);if(d.tag)element(label,'small',d.tag)}
 $('tagName').focus();$('tagName').select();
}
function closeTags(){$('tags').hidden=true;$('decks').hidden=false;if(pending)load()}
$('tagName').onkeydown=e=>{if(e.key==='Enter'&&!e.isComposing){e.preventDefault();$('tags').requestSubmit($('tags').querySelector('.primary'))}};
$('tagDecks').onclick=()=>showTags();$('cancelTags').onclick=closeTags;
$('tags').onsubmit=e=>{e.preventDefault();guard($('tags'),$('tagError'),async()=>{
 const tag=e.submitter===$('untag')?'':$('tagName').value.trim(),ids=new Set([...$('tagList').querySelectorAll(':checked')].map(c=>c.value));if(!ids.size&&!tag&&e.submitter===$('untag'))throw Error('请选择集合。');if(!tag&&e.submitter!==$('untag'))throw Error('请输入标签名称。');
 await saveQueue;
 const exists=tagLayout.some(t=>t.name===tag);
 if(!ids.size&&exists)throw Error('标签已存在。');
 const layout=tag&&!exists?[...tagLayout,{name:tag,index:decks().length+tagLayout.length}]:tagLayout;
 await updateGroups({scope:'tags',target:'default',tag,versions:versions(decks().filter(d=>ids.has(d.id)))},layout);
 $('search').value='';
 folds.delete(tag);saveFolds();await publish();closeTags();await load();
})};
function renameDeck(d,anchor=$('heading')){
 if(d&&d.id!=='default')startRename(anchor,d,'');
}
function startRename(anchor,item,tag){
 if(renaming||!anchor.isConnected)return;
 const form=$('renameForm'),input=$('renameInput');
 renaming={anchor,item,tag};
 input.maxLength=tag?40:60;input.setAttribute('aria-label',tag?'标签名称':'集合名称');
 input.value=tag||item.title;$('renameError').textContent='';
 anchor.after(form);anchor.hidden=true;form.hidden=false;input.focus({preventScroll:true});input.select();
}
function stopRename(){
 const form=$('renameForm');form.hidden=true;renaming.anchor.hidden=false;renaming=null;
 $('heading').after(form);if(pending)load();
}
$('renameForm').onsubmit=async e=>{
 e.preventDefault();
 const form=$('renameForm'),input=$('renameInput');
 if(!renaming||form.dataset.busy)return;
 input.readOnly=true;
 await guard(form,$('renameError'),async()=>{
 const {tag,item}=renaming,title=$('renameInput').value.trim();
 if(!title)throw Error(tag?'请输入标签名称。':'请填写集合名称。');
 if(title===(tag||item.title)){stopRename();return}
 await saveQueue;
 const list=decks();
 if(tag){
  if(tagLayout.some(t=>t.name===title))throw Error('标签名称已存在。');
  const members=list.filter(d=>d.tag===tag&&d.id!=='default');
  await updateGroups({scope:'tags',target:'default',tag:title,versions:versions(members)},tagLayout.map(t=>t.name===tag?{...t,name:title}:t));
  if(localStorage.getItem('defaultTag')===tag)saveNotePreference('defaultTag',title);
  if(folds.delete(tag))folds.add(title);else folds.delete(title);
  saveFolds();await publish();stopRename();await load();
 }else{
  if(list.some(d=>d.id!==item.id&&d.title.toLowerCase()===title.toLowerCase()))throw Error('集合名称已存在。');
  await change({...item,title});stopRename();render();
 }
 });
 input.readOnly=false;
 if(renaming)input.focus({preventScroll:true});
};
function textHit(body,e){
 if(e.target.closest('math,.inline-math'))return true;
 const walk=document.createTreeWalker(body,NodeFilter.SHOW_TEXT),range=document.createRange();let node;
 while(node=walk.nextNode()){
  if(!node.data.trim()||node.parentElement.closest('annotation'))continue;
  range.selectNodeContents(node);
  for(const r of range.getClientRects())if(e.clientX>=r.left&&e.clientX<=r.right&&e.clientY>=r.top&&e.clientY<=r.bottom)return true;
 }
 return false;
}
async function toggleStar(card,star){
 if(star.disabled||drag||editing)return;
 star.disabled=true;
 try{
  await saveQueue;
  const saved=await change({...card,starred:!card.starred});
  if(saved.starred!==!card.starred)throw Error('请更新本机助手后重试。');
  render();
 }catch(error){message(error.message,true)}finally{star.disabled=false}
}
function render(){
 if(editing)return;endDrag();
 const all=cards(),q=$('search').value.trim().toLowerCase(),list=decks();
 const names=new Map(list.map(d=>[d.id,d.title])),tags=new Map(list.map(d=>[d.id,d.tag])),counts=new Map();
 for(const c of all)counts.set(c.deck,(counts.get(c.deck)||0)+1);
 if(!names.has(deck))deck='default';
 $('decks').replaceChildren();clearText($('cards'));$('heading').textContent=q?'搜索结果':names.get(deck);
 visible=all.filter(c=>q?[names.get(c.deck),tags.get(c.deck),c.title,c.body].some(v=>v?.toLowerCase().includes(q)):c.deck===deck);
 visible.sort((a,b)=>Number(!!b.starred)-Number(!!a.starred)||(q?0:(a.rank??-1)-(b.rank??-1)));
 paginate();
 navigation(list,q,new Set(visible.map(c=>c.deck)),counts);
 const current=list.find(d=>d.id===deck);
 const editable=!q&&!batch&&deck!=='default';$('heading').onclick=editable?()=>renameDeck(current):null;$('heading').oncontextmenu=editable?e=>deckMenu(e,current):null;$('heading').classList.toggle('editable',editable);
 for(const id of selected)if(!visible.some(c=>c.id===id))selected.delete(id);
 if(!visible.length)batch=false;
 $('batch').hidden=!visible.length;$('batch').textContent=batch?'取消选择':'批量选择';
 $('bulk').hidden=!batch;$('newCard').hidden=!!q||batch;
 $('rename').hidden=$('removeDeck').hidden=!!q||deck==='default'||batch;
 $('count').textContent=visible.length+' 张卡片';$('empty').hidden=!!visible.length;
 $('empty').textContent=q?'没有匹配的卡片。':'空集合 · 可随时添加或移入卡片';
 for(const card of pageCards){
  const article=element($('cards'),'article'),row=element(article,'div');row.className='row';
  const summary=button(row,'',()=>{});summary.className='summary';
  const subject=element(summary,'span',card.title);subject.className='subject';

  element(summary,'span',excerpt(card.body)).className='excerpt';
  if(!batch&&!q&&pageCards.length>1)enableSort(article,summary);
  summary.setAttribute('aria-controls','body-'+card.id);
  if(batch){
   const check=element(row,'input');check.type='checkbox';check.checked=selected.has(card.id);check.setAttribute('aria-label',card.title);
   check.onchange=()=>{if(check.checked)selected.add(card.id);else selected.delete(card.id);updateSelection()};
   article.onclick=e=>{if(e.target!==check&&!window.getSelection()?.toString())check.click()};
  }else{
   const label=card.starred?'取消重点':'标为重点';
   const star=button(row,card.starred?'★':'☆',e=>{e.stopPropagation();toggleStar(card,star)},!!card.starred);
   star.className='star';star.title=label;star.setAttribute('aria-label',label+' · '+card.title);
   article.classList.toggle('starred',!!card.starred);
   article.oncontextmenu=e=>menu(e,[[label,()=>toggleStar(card,star)],['修改卡片',()=>editor(card,article,'body')],['删除卡片',()=>deleteCard(card)]]);
  }
  const body=element(article,'div');body.className='text';body.id='body-'+card.id;disclose(article,card,opened.has(card.id));
  if(!batch)article.onclick=e=>{
   if(e.target.closest('form,a')||window.getSelection()?.toString())return;
   if(e.target.closest('.subject'))return editor(card,article,'title');
   if(e.target.closest('.excerpt')||body.contains(e.target)&&textHit(body,e))return editor(card,article,'body');
   disclose(article,card,!opened.has(card.id));updateFolds();
  };
 }
 $('expandAll').hidden=$('collapseAll').hidden=batch||!visible.length;updateFolds();
 if(batch)updateSelection();
}
$('batch').onclick=()=>{batch=!batch;selected.clear();render()};
$('all').onchange=()=>{for(const c of pageCards)if($('all').checked)selected.add(c.id);else selected.delete(c.id);render()};
function versions(list){return Object.fromEntries(list.map(c=>[c.id,c.rev]))}
async function publish(){lastChange=uid();await chrome.storage.local.set({noteChange:lastChange}).catch(()=>{})}
$('move').onclick=async()=>{
 const target=$('target').value,chosen=visible.filter(c=>selected.has(c.id)&&c.deck!==target);
 if(!target||!chosen.length)return;
 $('move').disabled=true;
 try{
  await saveQueue;await request('notesBatch',{target,versions:versions(chosen)});
  await publish();$('search').value='';deck=target;pageIndex=0;batch=false;selected.clear();await load();message('已移动 '+chosen.length+' 张卡片');
 }catch(e){message(e.message,true)}finally{$('move').disabled=false}
};
function preview(on){$('styles').hidden=on;$('body').hidden=on;$('rendered').hidden=!on;$('preview').textContent=on?'继续编辑':'预览';if(on)format($('rendered'),$('body').value||'还没有内容')}
// Native textarea resizing changes its inline height. Ignore viewport and preview layout changes.
const heightKey=quick?'quickNoteHeight':'noteEditorHeight';
const heightChanges=new MutationObserver(()=>{
 const height=parseFloat($('body').style.height);
 if(height>0)saveNotePreference(heightKey,String(height));
});
function restoreHeight(){
 const field=$('body'),saved=Number(localStorage.getItem(heightKey));
 heightChanges.disconnect();field.style.height=saved>0?saved+'px':'';
 heightChanges.observe(field,{attributes:true,attributeFilter:['style']});
}
function quickDeckPicker(){
 const select=$('deck'),all=decks(),preferred=localStorage.getItem('quickDeckId');
 fillDeck(select,all.some(d=>d.id===preferred)?preferred:'default');
 select.closest('label').hidden=true;
 const picker=document.createElement('details');picker.id='quickDeck';select.closest('label').after(picker);
 const summary=element(picker,'summary'),list=element(picker,'div');
 const groups=new Map();
 for(const d of all){const tag=d.tag||'';if(!groups.has(tag))groups.set(tag,[]);groups.get(tag).push(d)}
 function label(d){summary.textContent=(d.tag?d.tag+' / ':'')+d.title}
 label(all.find(d=>d.id===select.value));
 for(const [tag,members] of groups){
  const group=element(list,'details');group.open=members.some(d=>d.id===select.value);
  element(group,'summary',tag||'未分组');
  for(const d of members){
   const b=button(group,d.title,()=>{
    select.value=d.id;label(d);picker.open=false;
    for(const other of list.querySelectorAll('button'))other.setAttribute('aria-pressed',String(other===b));
    $('title').focus();
   },select.value===d.id);b.type='button';
  }
 }
 picker.addEventListener('focusout',e=>{if(e.relatedTarget&&!picker.contains(e.relatedTarget))picker.open=false});
}
function editor(item,article,focus){
 restoreHeight();
 editing=item;dirty=false;$('caption').textContent=item?'编辑卡片':quick?'添加笔记':'添加卡片';$('delete').hidden=!item;$('error').textContent='';
 $('deck').closest('label').hidden=!!item;
 if(quick)quickDeckPicker();else if(!item)fillDeck($('deck'),deck);
 $('title').value=item?.title||'';$('body').value=item?.body||'';preview(false);
 if(article){
  article.classList.add('editing');article.append($('form'));$('form').classList.add('inlineForm');$('delete').hidden=true;
  $(focus).focus({preventScroll:true});
 }else{if(quick)$('editor').show();else $('editor').showModal();$('title').focus()}
}
function finishEditor(){
 if(editing){$('form').parentElement.classList.remove('editing');$('editor').append($('form'));$('form').classList.remove('inlineForm')}else $('editor').close();
 editing=null;dirty=false;if(pending)load();
}
function closeEditor(){if(dirty&&!confirm('放弃未保存的修改？'))return;if(quick)window.close();else finishEditor()}
document.addEventListener('click',e=>{
 if(editing&&!$('form').contains(e.target)){
  if($('form').dataset.busy||dirty){e.preventDefault();e.stopImmediatePropagation();message('请先保存或取消当前修改。');return}finishEditor();
 }
 const form=$('renameForm');
 if(renaming&&!form.contains(e.target)){
  if(!form.dataset.busy)form.requestSubmit();
  // Avoid replacing the form while a name is invalid or still being saved.
  if(renaming){e.preventDefault();e.stopImmediatePropagation()}
 }
},true);
document.addEventListener('keydown',e=>{if(e.isComposing)return;if(e.key==='Escape'&&editing)closeEditor();else if(e.key==='Escape'&&renaming&&!$('renameForm').dataset.busy)stopRename();else if(editing&&e.key==='Enter'&&(e.ctrlKey||e.metaKey))$('form').requestSubmit()});
window.addEventListener('beforeunload',e=>{if(dirty){e.preventDefault();e.returnValue=true}});
$('form').oninput=()=>dirty=true;$('preview').onclick=()=>preview(!$('body').hidden);
$('editor').oncancel=e=>{e.preventDefault();closeEditor()};document.querySelector('.close').onclick=$('cancel').onclick=closeEditor;
$('body').oninvalid=()=>preview(false);
let lastChange;async function change(item,remove=false){
 await saveQueue;
 const {item:saved}=await request(remove?'notesDelete':'notesWrite',item);
 items=items.filter(x=>x.id!==item.id);if(saved)items.push(saved);
 await publish();return saved;
}
async function guard(form,output,fn){if(form.dataset.busy)return;form.dataset.busy='1';output.textContent='';const buttons=form.querySelectorAll('button');buttons.forEach(b=>b.disabled=true);try{await fn()}catch(e){output.textContent=e.message}finally{delete form.dataset.busy;buttons.forEach(b=>b.disabled=false)}}
$('form').onsubmit=e=>{e.preventDefault();guard(e.target,$('error'),async()=>{
 await saveQueue;
 const data={kind:'card',id:editing?.id||uid(),rev:editing?.rev||'',deck:editing?.deck??$('deck').value,title:$('title').value.trim(),body:$('body').value.trim()};
 if(!data.title||!data.body)throw Error('请填写标题和内容。');
 const saved=await change(data);dirty=false;
 if(quick){await saveNotePreference('quickDeckId',saved.deck);window.close();return}
 const inline=!!editing;focusCard=saved.id;opened.add(saved.id);finishEditor();if(inline)render();else pick(saved.deck);message('卡片已保存');
})};
async function deleteCard(card){if(!confirm('确定删除「'+card.title+'」？'))return;try{await change(card,true);opened.delete(card.id);render();message('卡片已删除')}catch(e){message(e.message,true)}}
function collection(){
 $('deckName').value='';$('deckError').textContent='';
 $('deckCaption').textContent='新建集合';$('collection').showModal();$('deckName').select();
}
$('deckForm').onsubmit=e=>{e.preventDefault();guard(e.target,$('deckError'),async()=>{
 const title=$('deckName').value.trim();if(!title)throw Error('请填写集合名称。');
 if(decks().some(x=>x.title.toLowerCase()===title.toLowerCase()))throw Error('集合名称已存在。');
 await saveQueue;
 const saved=await change({kind:'deck',id:uid(),rev:'',title});$('collection').close();pick(saved.id);
})};
let removal;
function updateWarning(){
 const erase=removal.count&&!$('keep').checked;
 $('danger').textContent=erase?'这 '+removal.count+' 张卡片将一起删除，无法在插件中撤销。':'';
 $('confirmRemove').textContent=erase?'确认删除集合和卡片':'确认删除集合';
}
$('removeDeck').onclick=()=>removeDeck(items.find(x=>x.id===deck&&x.kind==='deck'));
function removeDeck(group){
 if(!group||group.id==='default')return;
 const members=cards().filter(c=>c.deck===group.id);
 removal={group,members,count:members.length};
 $('warning').textContent='确定删除「'+group.title+'」吗？集合中有 '+members.length+' 张卡片。';
 $('keep').checked=true;$('keepLabel').hidden=!members.length;$('deleteError').textContent='';
 updateWarning();$('confirmDelete').showModal();$('abortDelete').focus();
};
$('keep').onchange=updateWarning;$('abortDelete').onclick=()=>$('confirmDelete').close();
$('deleteForm').onsubmit=e=>{e.preventDefault();guard(e.target,$('deleteError'),async()=>{
 await saveQueue;await updateGroups({remove:removal.group.id,rev:removal.group.rev,versions:versions(removal.members),target:$('keep').checked?'default':''});
 await publish();$('confirmDelete').close();$('search').value='';deck='default';pageIndex=0;await load();message('集合已删除');
})};
$('newDeck').onclick=()=>collection();$('rename').onclick=()=>renameDeck(items.find(x=>x.id===deck));$('back').onclick=()=>$('collection').close();$('newCard').onclick=()=>editor(null);
$('search').oninput=()=>{if(editing||renaming)return;pageIndex=0;selected.clear();render()};
let pending=false;
async function load(){
 if(editing||!$('renameForm').hidden||!$('tags').hidden||drag||sorting||loading||document.querySelector('dialog[open]')){pending=true;return}
 loading=true;pending=false;
 try{
  let after='',all=[],tags;
  do{const page=await request('notesList',{after});all.push(...page.items);tags=page.tags;after=page.next}while(after);
  if(editing||drag||!$('renameForm').hidden||!$('tags').hidden){pending=true;return}
  items=all;layoutRev=tags?.rev||'';tagLayout=tags?.layout||[];
  if(!quick&&$('search').value.trim()){
   for(const d of decks())if(d.tag&&!tagLayout.some(t=>t.name===d.tag))tagLayout.push({name:d.tag,index:tagLayout.length});
  }
  if(quick){document.body.classList.add('quick');editor(null)}else{$('library').hidden=false;render()}
 }catch(e){message(e.message+' 请检查安装脚本（Windows 用 Setup.cmd，macOS 用 Setup-macos.command）是否已运行，然后刷新。',true)}finally{loading=false;if(pending&&!quick)load()}
}
if(!quick){
 $('library').hidden=false;
 for(const dialog of document.querySelectorAll('dialog'))dialog.addEventListener('close',()=>{if(pending)load()});
 chrome.storage.onChanged.addListener(changes=>{if(changes.noteChange&&changes.noteChange.newValue!==lastChange)load()});
 window.addEventListener('focus',()=>{if(!$('library').hidden)load()});
}
load();

})();
