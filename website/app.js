'use strict';
const $ = selector => document.querySelector(selector);
const all = selector => [...document.querySelectorAll(selector)];
const media = document.currentScript.dataset.media;
const reduce = matchMedia('(prefers-reduced-motion: reduce)');
const icon = name => `<svg viewBox="0 0 256 256" aria-hidden="true" focusable="false"><path d="${glyphs[name]}"/></svg>`;
const symbol = name => `<i class="symbol" aria-hidden="true">${icon(name)}</i>`;
const mark = (selector,index) => all(selector).forEach((node,i)=>node.setAttribute('aria-pressed',i===index));
const setIcon = (node,name) => {node.innerHTML=icon(name);};
const mini = index => `<span aria-hidden="true" class="mini mini${index}"></span>`;
all('[data-i]').forEach(node=>setIcon(node,node.dataset.i));
const menu = $('.menu');
function showNav(open){
  $('#navigation').classList.toggle('open',open);
  menu.setAttribute('aria-expanded',open);
  menu.setAttribute('aria-label',open?'关闭导航':'打开导航');
  setIcon(menu.querySelector('i'),open?'X':'List');
}
menu.onclick=()=>showNav(menu.getAttribute('aria-expanded')!=='true');
document.addEventListener('click',e=>{if(!e.composedPath().includes(menu)&&$('#navigation').classList.contains('open'))showNav(false)});
document.addEventListener('keydown',e=>{
  if(e.key==='Escape'&&$('#navigation').classList.contains('open')){showNav(false);menu.focus();}
});
matchMedia('(min-width:768px)').addEventListener('change',()=>showNav(false));
const navTracker=new IntersectionObserver(entries=>{
  entries.forEach(entry=>{
    const link=$('nav a[href="#'+entry.target.id+'"]');
    if(entry.isIntersecting)link.setAttribute('aria-current','location');
    else link.removeAttribute('aria-current');
  });
},{rootMargin:'-23% 0px -53% 0px'});
all('main section[id]').forEach(node=>navTracker.observe(node));

const install=$('#install'),speech=$('#speech'),viewer=$('#viewer');
all('[data-close]').forEach(btn=>btn.onclick=()=>btn.closest('dialog').close());
all('dialog').forEach(d=>{
  d.addEventListener('click',e=>{
    if(e.target!==d)return;
    const r=d.getBoundingClientRect();
    if(e.clientX<r.left||e.clientX>r.right||e.clientY<r.top||e.clientY>r.bottom)d.close();
  });
  d.addEventListener('close',()=>{if(d===viewer)closeFilm();resumeIfVisible()});
});
function openModal(dialog){
  if(!film.paused)film.pause();
  dialog.showModal();
  dialog.scrollTop=0;
}

// Excerpts, transcripts and references all address the same six statements.
let phase=0,seat=0,readerSeat=0,readerPhase=0;
const {guests,reports}=session;
const seats=$('.seats');
seats.innerHTML=guests.map((g,i)=>`<button class="seat" data-seat="${i}">${mini(i)}${g.name}${symbol('CaretRight')}</button>`).join('');
function selectSeat(i){
  seat=i;
  mark('.seat',i);
  const guest=guests[i],shot=guest.shots[phase];
  $('#excerpt').innerHTML=`<div><div class="voice">${symbol('Quotes')}${guest.name} · ${shot.action}</div><blockquote></blockquote></div>`;
  $('#excerpt blockquote').textContent=shot.quote;
  $('#original').setAttribute('aria-label',`查看${guest.name}第${phase+1}轮完整发言`);
}
function setPhase(index){
  phase=index;
  all('[data-phase]').forEach(btn=>btn.setAttribute('aria-pressed',+btn.dataset.phase===index));
  $('#lineup').hidden=phase!==3;
  $('#talk').hidden=phase>=2;
  $('#outcome').hidden=phase!==2;
  if(phase>=2)return;
  $('#prompt').textContent=phase===0?'同一对答案，只交换先后顺序，AI 就改判了。还能相信这次结果吗？':'你追问了「如果只能多评一次，该怎么做？」';
  $('#interject').innerHTML=phase===0?
    symbol('ChatCircleDots')+'<span>现场插话</span><strong>如果只能多评一次，该怎么做？</strong>'+symbol('ArrowRight'):
    symbol('Article')+'<span>查看报告</span><strong>他们达成了哪些共识？还在争论什么？</strong>'+symbol('ArrowRight');
  selectSeat(seat);
}
function bringCaseIntoView(){
  $('#replay').scrollIntoView({block:'start'});
  $('.phases [aria-pressed=true]').focus({preventScroll:true});
}
all('.seat').forEach((btn,i)=>btn.onclick=()=>selectSeat(i));
all('[data-orb]').forEach((btn,i)=>btn.onclick=()=>{seat=i;setPhase(0);bringCaseIntoView()});
all('[data-phase]').forEach(btn=>btn.onclick=()=>setPhase(+btn.dataset.phase));
$('#profiles').innerHTML=guests.map((g,i)=>`<button class="profile" aria-label="选择${g.name}并查看第一轮">${mini(i)}<strong>${g.name}</strong><span class="desc">${g.introduction}</span>${symbol('ArrowRight')}</button>`).join('');
all('.profile').forEach((btn,i)=>btn.onclick=()=>{seat=i;setPhase(0);bringCaseIntoView()});
$('#begin').onclick=()=>{setPhase(0);bringCaseIntoView()};
$('#interject').onclick=()=>{setPhase(phase+1);bringCaseIntoView()};
$('#back-to-start').onclick=()=>{setPhase(0);bringCaseIntoView()};
$('#findings').innerHTML=reports.map(({refs},i)=>{
  const label=['共识','分歧','待验证'][i];
  const refsHTML=refs.map(([s,r])=>`<button data-guest="${s}" data-round="${r}" class="ref">${guests[s].name} · 第${r+1}轮${symbol('ArrowUpRight')}</button>`).join('');
  return `<article class="finding"><h3>${label}</h3><div><p></p>${refsHTML}</div></article>`;
}).join('');
all('.finding p').forEach((n,i)=>n.textContent=reports[i].text);
all('.ref').forEach(b=>b.onclick=()=>readStatement(+b.dataset.guest,+b.dataset.round));
setPhase(0);

function readStatement(s,r){
  readerSeat=(s+guests.length)%guests.length;readerPhase=r;
  const g=guests[readerSeat],shot=g.shots[r];
  $('#speech-info').textContent=`AI 嘉宾发言 · 第${r+1}轮 · ${shot.action}`;
  $('#speaker').innerHTML=mini(readerSeat)+g.name;
  $('.bio').textContent=g.introduction;
  $('#verbatim').replaceChildren(...shot.body.split('\n\n').map(txt=>{
    const p=document.createElement('p');p.textContent=txt;return p;
  }));
  $('#seat-number').textContent=`${readerSeat+1} / ${guests.length}`;
  $('#other-round').innerHTML=(r===0?'看第二轮':'看第一轮')+symbol('ArrowRight');
  if(!speech.open)openModal(speech);
  $('.speech-text').scrollTop=0;
}
$('#original').onclick=()=>readStatement(seat,phase);
$('#prev').onclick=()=>readStatement(readerSeat-1,readerPhase);
$('#next').onclick=()=>readStatement(readerSeat+1,readerPhase);
$('#other-round').onclick=()=>readStatement(readerSeat,1-readerPhase);

// The preview never executes shell commands or connects to DSH.
const packageName='@insightpaper/dsh-roundtable-sidebar';
const envs=all('[data-env]');
let copyTimer=0;
function environment(i){
  clearTimeout(copyTimer);
  const env=envs[i].dataset.env;
  mark('.platforms button',i);
  $('#command').textContent=env==='gui'?packageName:`dsh plugin --profile ${env} add ${packageName}`;
  $('.copy-result').textContent='';
  setIcon($('#copy i'),'Copy');
  $('#copy').setAttribute('aria-label',env==='gui'?'复制包名':'复制命令');
  $('#install>p').textContent=env==='gui'?'打开 DSH 桌面端的「插件管理」，在安装入口粘贴下方包名，确认安装。':'已有 DeepSeek Harness（DSH）？选择使用方式，复制下面的命令，在终端运行。';
  $('#steps').textContent=env==='web'?'启用插件后，重新打开 DSH 网页端。新建会话，在模式菜单选择「圆桌讨论 @熊言熊语」，输入你的问题。':'在插件管理中确认已启用，然后重启 DSH 桌面端。新建会话，选择「圆桌讨论 @熊言熊语」模式，输入你的问题。';
}
envs.forEach((btn,i)=>btn.onclick=()=>environment(i));
all('[data-install]').forEach(btn=>btn.onclick=()=>{environment(0);openModal(install)});
$('#copy').onclick=async()=>{
  const command=$('#command'),str=command.textContent;
  let copied=false;
  try{await navigator.clipboard.writeText(str);copied=true}
  catch{
    const range=document.createRange();range.selectNodeContents(command);
    const selection=window.getSelection();selection.removeAllRanges();selection.addRange(range);
    try{copied=document.execCommand('copy')}catch{}
    if(copied)selection.removeAllRanges();
  }
  if(command.textContent!==str)return;
  $('.copy-result').textContent=copied?(str===packageName?'包名已复制':'命令已复制'):'已选中文本，请手动复制。';
  if(copied){
    setIcon($('#copy i'),'Check');clearTimeout(copyTimer);
    copyTimer=setTimeout(()=>{$('.copy-result').textContent='';setIcon($('#copy i'),'Copy')},2600);
  }
};

// Only the selected film is requested when it enters the viewport.
const films=[
  ['01-roundtable','圆桌讨论',18],
  ['02-interject','现场插话',14,'ChatCircleDots','第一轮结束时，加一句「如果只能多评一次，该怎么做？」看看嘉宾怎样回应这个新限制。'],
  ['03-duet','双人对辩',13,'UsersThree','点选评测研究员和统计学家，让双方先复述对方的立场，再提出反驳。发送前可以查看对辩指令。'],
  ['04-positions','立场变化',12,'ArrowsLeftRight','沿着同一条分歧，比较产品经理两轮的说法。哪些判断保留了，哪些条件是后来补上的？'],
  ['05-sources','报告溯源',15,'FileText','在报告里选「仅看要点」，点开共识下的引用，直接回到统计学家第二轮的完整发言。']
];
let selected=1,inView=false,wantsPlay=!reduce.matches,expanded=0;
const film=$('#feature-film'),big=$('#large-film'),scrub=$('#scrub');
const time=n=>'0:'+String(Math.floor(n)).padStart(2,'0');
$('.chapters').innerHTML=films.slice(1).map((f,i)=>`<button class="chapter" data-film="${i+1}" aria-pressed="false">${symbol(f[3])}<strong>${f[1]}</strong><time>${time(f[2])}</time><span class="explain"><span>${f[4]}</span></span></button>`).join('');
function refresh(){
  const t=film.currentTime||0;
  $('#elapsed').textContent=time(t);
  scrub.value=t;
  scrub.style.setProperty('--played',Math.min(100,t*100/Number(scrub.max))+'%');
  scrub.setAttribute('aria-valuetext',`${Math.floor(t)} 秒，共 ${scrub.max} 秒`);
}
function state(){
  setIcon($('#toggle i'),film.paused?'Play':'Pause');
  $('#toggle').setAttribute('aria-label',film.paused?'播放':'暂停');
}
function attach(v,i){
  const src=media+films[i][0];
  const fallback=v.parentElement.querySelector('.failure');
  fallback.hidden=true;fallback.querySelector('a').href=src+'.mp4';
  v.poster=src+'.webp';v.src=src+'.mp4';v.setAttribute('aria-label',films[i][1]+'演示');
  v.muted=true;
  v.onerror=()=>{if(v.getAttribute('src'))fallback.hidden=false};
}
function resumeIfVisible(){
  if(inView&&wantsPlay&&!document.hidden&&!$('dialog[open]')){
    if(!film.getAttribute('src'))attach(film,selected);
    film.play().catch(state);
  }
}
function selectFilm(i,manual){
  if(manual&&selected===i){if(film.paused)togglePlay();else film.currentTime=0;return}
  selected=i;mark('.chapter',i-1);
  const f=films[i];
  $('.mobile-caption').textContent=f[4];
  film.pause();film.poster=media+f[0]+'.webp';
  scrub.max=f[2];$('#length').textContent=time(f[2]);
  wantsPlay=manual||!reduce.matches;film.loop=!reduce.matches;
  if(manual){attach(film,i);film.play().catch(state)}
  refresh();state();
}
function togglePlay(){
  wantsPlay=film.paused;
  if(!wantsPlay){film.pause();return}
  if(!film.getAttribute('src')||film.error)attach(film,selected);
  film.play().catch(state);
}
all('.chapter').forEach((btn,i)=>btn.onclick=()=>selectFilm(i+1,true));
film.onclick=togglePlay;$('#toggle').onclick=togglePlay;
film.onplay=film.onpause=state;film.ontimeupdate=refresh;
film.onended=()=>{wantsPlay=false;state()};
scrub.oninput=()=>{
  const t=Number(scrub.value);
  if(!film.getAttribute('src'))attach(film,selected);
  film.preload='metadata';film.currentTime=t;
  refresh();
};
selectFilm(1,false);
new IntersectionObserver(([entry])=>{
  inView=entry.isIntersecting&&entry.intersectionRatio>=.35;
  if(inView)resumeIfVisible();else film.pause();
},{threshold:[0,.35]}).observe(film);
document.addEventListener('visibilitychange',()=>{if(document.hidden){film.pause();big.pause()}else resumeIfVisible()});
reduce.addEventListener('change',()=>{film.loop=!reduce.matches;if(reduce.matches){wantsPlay=false;film.pause()}});
function openFilm(i){
  expanded=i;
  viewer.classList.toggle('short',i!==0);
  $('#viewer-title').textContent=films[i][1]+' · '+films[i][2]+' 秒';
  attach(big,i);
  if(i)big.currentTime=film.currentTime;
  openModal(viewer);big.play().catch(()=>{});
}
function closeFilm(){
  big.pause();
  if(expanded&&film.src&&big.readyState){film.currentTime=big.ended?0:big.currentTime}
  big.onerror=null;big.removeAttribute('src');big.load();
}
$('#watch').onclick=()=>openFilm(0);
$('#expand').onclick=()=>openFilm(selected);
