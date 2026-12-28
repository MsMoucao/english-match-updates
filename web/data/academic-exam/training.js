"use strict";
const DATA=window.ACADEMIC_EXAM_DATA;
const W=Object.fromEntries(DATA.vocabulary.map(w=>[w.word,w])), U=Object.fromEntries(DATA.units.map(u=>[u.id,u])), Q=Object.fromEntries([...DATA.questions,...DATA.supplementalDrills].map(q=>[q.id,q])), A=Object.fromEntries(DATA.articles.map(a=>[a.id,a]));
const PHONE_LABELS=['配对','搭配','短句','原题','模拟','篇章'];
const LEVELS=[['单词配对','104词','英中快速配对；错词滚动复现。'],['词组搭配','107题','围绕原题中的核心搭配选词，暂不要求完整读句。'],['缩句填空','107题','先读缩短后的核心句子，再从共享词库选词。'],['原题练习','89题','完整保留原题，点击空位选词；需要时查看缩句。'],['20题模拟','随机抽题','从89道可见原题随机抽20题，按原单元词库作答。填写必要的词形变化。'],['学术篇章','18篇','阅读完整文章，九空十选项；选词并调整词形后整篇提交。']];
const el=id=>document.getElementById(id);
const h=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle=arr=>{const a=[...arr];for(let i=a.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a;};
const norm=s=>String(s??'').trim().toLowerCase().replace(/\s+/g,' ');
const STORAGE='academic-exam-v1';
let records=[];try{const raw=JSON.parse(localStorage.getItem(STORAGE)||'[]');if(Array.isArray(raw))records=raw;}catch(e){}
let stage=1, states={}, filters={1:'all',2:'all',3:'all',4:'all',5:'all',6:'all'},toastTimer;
function writeLogs(entries) {
  records = [...records, ...entries].slice(-5000);
  try {
    localStorage.setItem(STORAGE, JSON.stringify(records));
  } catch {
    toast('本机存储不可用，可用导出按钮保存本次记录。');
  }
}

function writeLog(entry) {
  writeLogs([entry]);
}

function weight(word, level) {
  const wordId = W[word]?.id;
  const rows = records.filter(row => row.level === level && row.wordId === wordId &&
    row.type !== 'reading' && row.answerStatus !== 'review');
  if (!rows.length) return 5;
  const last = rows.at(-1);
  const ageDays = Math.max(0, (Date.now() - Date.parse(last.timestamp)) / 86400000 || 0);
  const recentSessions = [...new Map(rows.map(row => [row.sessionId, row])).values()].slice(-4);
  const failures = recentSessions.filter(row => row.lexicalCorrect === false || row.formCorrect === false).length;
  const steady = recentSessions.length >= 2 && recentSessions.slice(-2).every(row =>
    row.lexicalCorrect && row.formCorrect !== false && !row.hintUsed);
  return Math.max(.25, 1 + failures * 2 + Math.min(3, ageDays) - (steady ? .75 : 0));
}

function pickMatchWords(filter) {
  const pool = DATA.vocabulary.filter(word => filter === 'all' || word.sourceUnits.includes(filter));
  const practiced = new Set(records.filter(row => row.type === 'match').map(row => row.wordId));
  const unseen = pool.filter(word => !practiced.has(word.id));
  const first = shuffle(unseen).slice(0, practiced.size ? 5 : 9);
  const used = new Set(first.map(word => word.id));
  return [...first, ...weightedPick(pool.filter(word => !used.has(word.id)), 9 - first.length,
    word => weight(word.word, 1))].map(word => word.word);
}

function articlePool(filter) {
  if (filter.startsWith('tier')) return DATA.articles.filter(article => article.difficultyTier === Number(filter.slice(4)));
  if (filter !== 'all') return [A[filter]];
  const completed = new Set(records.filter(row => row.type === 'fill' && row.level === 6).map(row => row.articleId));
  for (const tier of [1, 2, 3]) {
    const fresh = DATA.articles.filter(article => article.difficultyTier === tier && !completed.has(article.id));
    if (fresh.length) return fresh;
  }
  return DATA.articles;
}

function weightedPick(list,n,f){let pool=[...list],result=[];while(pool.length&&result.length<n){let weights=pool.map(x=>Math.max(.05,f(x))),r=Math.random()*weights.reduce((a,b)=>a+b,0),ix=0;while(ix<pool.length-1&&r>=weights[ix]){r-=weights[ix];ix++;}result.push(pool.splice(ix,1)[0]);}return result;}
function getQuestion(q,lv){const level='LV'+lv;const p=lv>=4?q.originalText:q.levels[level]?.prompt;return {...q,prompt:p,expectedForm:q.levels[level]?.answerForm||q.expectedForm,forms:q.levels[level]?.acceptedForms||q.acceptedForms||[q.expectedForm],hint:q.levels.LV4?.optionalSimplifiedHint||q.levels.LV3?.prompt||'',review:lv>=4&&q.answerStatus==='review'};}
function group(id,title,bank,questions,sub=''){return{id,title,sub,bank:shuffle(bank),questions};}
function buildRound(lv,filter='all'){
 if(lv===1){const words=pickMatchWords(filter);return{kind:'match',words,leftOrder:shuffle(words),rightOrder:shuffle(words),matched:[],left:null,right:null,fail:[],misses:0,trials:[],note:'先选择一个英文词，再选择中文释义。',tone:'',submitted:false,start:Date.now(),startedWord:Date.now(),id:'match-'+Date.now()};}
 let groups=[],article=null;
 if(lv===2||lv===3){let boards=DATA.practiceBoards.filter(b=>b.level==='LV'+lv&&(filter==='all'||(filter==='supp'?b.sourceUnitId===null:b.sourceUnitId===filter)));if(boards.length>1&&states[lv]?.groups?.[0])boards=boards.filter(x=>x.id!==states[lv].groups[0].id);let b=weightedPick(boards,1,x=>x.questionIds.reduce((n,id)=>n+weight(Q[id].bankWord,lv),0)/x.questionIds.length)[0];if(!b)throw Error('没有题组');let qs=shuffle(b.questionIds).map(id=>getQuestion(Q[id],lv));groups=[group(b.id,b.sourceUnitId?b.sourceUnitId+' · '+U[b.sourceUnitId].title:'补充词汇',b.bank,qs,'共享词库')];}
 if(lv===4){let units=filter==='all'?DATA.units:[U[filter]],unit=weightedPick(units,1,x=>x.questions.reduce((n,id)=>n+weight(Q[id].bankWord,4),0)/x.questions.length)[0];let qs=weightedPick(unit.questions,9,id=>weight(Q[id].bankWord,4)).map(id=>getQuestion(Q[id],4));groups=[group(unit.id,unit.id+' · '+unit.title,unit.bank,qs,'原题词库 · 20词')];}
 if(lv===5){let ids=shuffle(DATA.questions.map(q=>q.id)).slice(0,20);for(let u of DATA.units){let qs=ids.filter(id=>Q[id].sourceUnitId===u.id).sort((a,b)=>Q[a].sourceNumber-Q[b].sourceNumber).map(id=>getQuestion(Q[id],5));if(qs.length)groups.push(group(u.id,u.id+' · '+u.title,u.bank,qs,'原题词库 · 20词'));}}
 if(lv===6){let pool=articlePool(filter);if(pool.length>1&&states[lv]?.article)pool=pool.filter(x=>x.id!==states[lv].article.id);article=weightedPick(pool,1,x=>x.blanks.reduce((n,b)=>n+weight(b.bankWord,6),0)/x.blanks.length)[0];groups=[group(article.id,article.title,article.bank,article.blanks.map(b=>({...b,prompt:b.completedContext,forms:b.acceptedForms,review:false,explanationZh:b.feedbackZh})), '文章共享词库')];}
 let items=groups.flatMap(g=>g.questions.map(q=>({...q,groupId:g.id})));let order=items.map(q=>q.id);
 return {kind:'fill',groups,items,order,article,answers:{},first:{},hintOpen:{},hintUsed:{},elapsed:{},active:order[0],bankCollapsed:false,activeSince:Date.now(),start:Date.now(),submitted:false,result:null,readingChoice:null,readingDone:false,id:'LV'+lv+'-'+Date.now()+'-'+Math.random().toString(36).slice(2,7)};
}
function S(){return states[stage]||(states[stage]=buildRound(stage,filters[stage]));}
function answered(s,id){const a=s.answers[id];return !!(a?.root&&a.form.trim());}
function total(s){return s.kind==='match'?s.words.length:s.order.length;}
function count(s){return s.kind==='match'?s.matched.length:s.order.filter(id=>answered(s,id)).length;}
function item(s,id){return s.items.find(q=>q.id===id);}
function bankGroup(s,id){return s.groups.find(g=>g.questions.some(q=>q.id===id));}
function qPosition(s,id){return s.order.indexOf(id)+1;}
function isDirty(s){return !s.submitted&&(s.kind==='match'?s.trials.length||s.left||s.right:Object.keys(s.answers).length>0);}
function setStage(lv){if(stage===lv)return;stage=lv;S();render();window.scrollTo({top:0,behavior:'auto'});requestAnimationFrame(()=>document.querySelector('.tab.active')?.scrollIntoView({block:'nearest',inline:'nearest'}));}
function newRound(ask=true){let s=S();if(ask&&isDirty(s)&&!confirm('当前关卡尚未提交，换题将放弃本关作答。继续吗？'))return;states[stage]=buildRound(stage,filters[stage]);render();window.scrollTo({top:0,behavior:'smooth'});}
function changeFilter(value){let s=S();if(isDirty(s)&&!confirm('切换范围会放弃未提交的作答。继续吗？')){el('filter').value=filters[stage];return;}filters[stage]=value;newRound(false);}
function selectActive(s,id){if(s.active!==id){if(s.active)s.elapsed[s.active]=(s.elapsed[s.active]||0)+Math.max(0,Date.now()-s.activeSince);s.active=id;s.activeSince=Date.now();}}
function nextEmpty(s,id){let i=s.order.indexOf(id);return [...s.order.slice(i+1),...s.order.slice(0,i+1)].find(x=>!answered(s,x));}
function moveNext(s){let next=nextEmpty(s,s.active);if(!next){const i=s.order.indexOf(s.active);next=s.order[(i+1)%s.order.length];}selectActive(s,next);render();scrollToQuestion(next);}
function scrollToQuestion(id){
 if(stage!==6)return;
 let target=el('q-'+id)||el('blank-'+id);if(!target)return;
 let rect=target.getBoundingClientRect(),bottom=innerHeight-(el('bank')?.getBoundingClientRect()?.height||0)-(el('actions')?.getBoundingClientRect()?.height||0)-12;
 if(rect.top<10||rect.bottom>bottom)window.scrollBy({top:rect.top-Math.max(40,bottom*.4),behavior:'smooth'});
}
function navigateStep(delta){let s=S();if(s.kind!=='fill'||s.submitted)return;let ix=s.order.indexOf(s.active),next=s.order[ix+delta];if(next){s.bankCollapsed=false;selectActive(s,next);render();scrollToQuestion(next);}}
function jumpTo(id){let s=S();if(s.kind!=='fill'||s.submitted||!s.order.includes(id))return;s.bankCollapsed=false;selectActive(s,id);render();scrollToQuestion(id);}

function toast(msg){let t=el('toast');t.textContent=msg;t.hidden=false;clearTimeout(toastTimer);toastTimer=setTimeout(()=>t.hidden=true,1900);}
let dockObserver;
function syncDock(){
 const bank=el('bank'),actions=el('actions');
 const ar=actions?.getBoundingClientRect()?.height||58,br=bank?.getBoundingClientRect()?.height||0;
 const root=document.documentElement;if(root?.style){root.style.setProperty('--actions-height',ar+'px');root.style.setProperty('--bank-height',br+'px');}
}
function observeDock(){if(typeof ResizeObserver!=='undefined'){dockObserver?.disconnect();dockObserver=new ResizeObserver(syncDock);if(el('bank'))dockObserver.observe(el('bank'));if(el('actions'))dockObserver.observe(el('actions'));}syncDock();}
function render(){const s=S(),oldGrid=el('bankGrid'),oldGroup=oldGrid?.dataset?.group,oldScroll=oldGrid?.scrollTop||0;renderNav();renderToolbar();renderProgress();renderResult();if(s.kind==='match')renderMatch();else renderFill();renderActions();const grid=el('bankGrid');if(grid?.dataset?.group===oldGroup&&oldGroup)grid.scrollTop=oldScroll;observeDock();el('localInfo').textContent='专项练习记录：'+records.length+' 条，保存在本机。';}
function renderNav(){el('nav').innerHTML=LEVELS.map((l,i)=>'<button class="tab'+(i+1===stage?' active':'')+'" data-lv="'+(i+1)+'" '+(i+1===stage?'aria-current="step"':'')+'><span class="level">LV'+(i+1)+'</span><span><strong>'+PHONE_LABELS[i]+'</strong><small>'+l[1]+'</small></span></button>').join('');}
function renderToolbar(){const l=LEVELS[stage-1],v=filters[stage];let opts=[];if(stage!==5){opts=[['all',stage===6?'按难度顺序练习':'全部单元 · 滚动抽取']];if(stage===6){opts.push(...[1,2,3].map(i=>['tier'+i,'难度 '+i+' · 随机文章']),...DATA.articles.map(a=>[a.id,a.id+' · '+a.title]));}else{opts.push(...DATA.units.map(u=>[u.id,u.id+' · '+u.title]));if(stage===2||stage===3)opts.push(['supp','补充词汇']);}}
 const filter=opts.length?'<label for="filter">范围</label><select id="filter">'+opts.map(([id,title])=>'<option value="'+h(id)+'" '+(id===v?'selected':'')+'>'+h(title)+'</option>').join('')+'</select>':'';
 el('toolbar').innerHTML='<div><h1>'+l[0]+'</h1><p>'+l[2]+'</p></div><div class="control">'+filter+'<button id="newRound" class="btn small ghost">'+(stage===5?'重抽20题':'换一关')+'</button></div>';}
function renderProgress(){const s=S(),n=count(s),t=total(s);el('progressFill').style.width=n/t*100+'%';el('progressCount').innerHTML='<b>'+n+'</b> / '+t+' '+(s.kind==='match'?'已配对':'已作答');}
function gradeQuestion(q,a,lv){const lex=norm(a?.root)===norm(q.bankWord),form=lex&&(q.forms||q.acceptedForms||[q.expectedForm]).some(x=>norm(x)===norm(a?.form));return{lex,form:lv<=3?null:form,review:q.review===true,correct:lv<=3?lex:lex&&form};}
function scores(s,lv){if(s.kind==='match'){let missed=new Set(s.trials.filter(t=>!t.correct).map(t=>t.word));return{correct:s.words.length-missed.size,total:s.words.length,misses:s.misses};}let graded=s.items.map(q=>gradeQuestion(q,s.answers[q.id],lv));let regular=graded.filter(x=>!x.review),review=graded.filter(x=>x.review);return{correct:regular.filter(x=>x.correct).length,total:regular.length,lex:regular.filter(x=>x.lex).length,form:regular.filter(x=>x.form).length,review:review.length,provisional:review.filter(x=>x.correct).length,hints:Object.values(s.hintUsed).filter(Boolean).length};}
function renderResult(){const s=S();if(!s.submitted){el('result').innerHTML='';return;}const r=s.result||scores(s,stage);let info=s.kind==='match'?'<div class="result"><div><div class="score">'+r.correct+' / '+r.total+'</div><small>首次无错配对 · '+r.misses+'次错配</small></div><small>所有配对已完成</small></div>':'<div class="result"><div><div class="score">'+r.correct+' / '+r.total+'</div><small>'+(stage<=3?'选词判分':'选词与词形共同正确')+(r.review?' · 待核对题不计入分母':'')+'</small></div><div class="result-metrics"><div class="metric"><b>'+r.lex+'</b><label>选词正确</label></div>'+(stage>3?'<div class="metric"><b>'+r.form+'</b><label>词形正确</label></div>':'<div class="metric"><b>—</b><label>未测词形</label></div>')+(r.review?'<div class="metric"><b style="color:var(--warn)">'+r.review+'</b><label>待核对（建议匹配 '+r.provisional+'）</label></div>':'')+(r.hints?'<div class="metric"><b>'+r.hints+'</b><label>使用提示</label></div>':'')+'</div></div>';el('result').innerHTML=info;}
function renderMatch(){let s=S();let tile=(w,side)=>'<button class="tile '+(side==='right'?'zh ':'')+(s.matched.includes(w)?'matched':s[side]===w?'picked':s.fail.includes(side+':'+w)?'fail':'')+'" data-side="'+side+'" data-word="'+h(w)+'" '+(s.matched.includes(w)?'disabled':'')+'>'+h(side==='left'?w:W[w].zh)+(s.matched.includes(w)?' ✓':'')+'</button>';
 el('content').innerHTML='<section class="panel match-panel"><div class="match-grid"><div class="col"><h3>English</h3>'+s.leftOrder.map(w=>tile(w,'left')).join('')+'</div><div class="col"><h3>中文核心义</h3>'+s.rightOrder.map(w=>tile(w,'right')).join('')+'</div></div><p class="match-note '+s.tone+'" role="status">'+h(s.note)+'</p></section>';}
function matchPick(side,w){let s=S();if(s.submitted||s.matched.includes(w))return;s.fail=[];s[side]=s[side]===w?null:w;if(s.left&&s.right){let a=s.left,b=s.right,c=a===b,ms=Date.now()-s.startedWord;s.trials.push({word:a,chosen:b,correct:c});writeLog({type:'match',sessionId:s.id,level:1,wordId:W[a].id,questionId:'MATCH-'+a,selectedBankWord:b,firstChoice:b,submittedForm:b,lexicalCorrect:c,formCorrect:null,hintUsed:false,timestamp:new Date().toISOString(),elapsedMs:ms});s.startedWord=Date.now();if(c){s.matched.push(a);s.note='✓ '+a+' · '+W[a].zh;s.tone='success';}else{s.misses++;s.fail=['left:'+a,'right:'+b];s.note='这组不匹配，再试一次。';s.tone='error';}s.left=s.right=null;if(s.matched.length===s.words.length){s.submitted=true;s.result=scores(s,1);}}render();}
function blankHTML(s,q,article=false){let a=s.answers[q.id],c=s.active===q.id?' selected':'',b=a?.root?' filled':'';if(s.submitted){let x=gradeQuestion(q,a,stage);c='';b=x.review?' review':!x.lex?' wrong':stage<=3||x.form?' ok':' formerr';}let word=article&&s.submitted?q.expectedForm:a?.form||a?.root||'选择词汇';return '<button id="blank-'+h(q.id)+'" class="blank'+c+b+'" data-blank="'+h(q.id)+'" '+(s.submitted?'disabled':'')+' aria-label="第'+qPosition(s,q.id)+'空 '+h(word)+'">'+(article?'<span class="blank-number">'+qPosition(s,q.id)+'</span>':'')+'<span class="blank-value">'+h(word)+'</span></button>';}
function replaceBlank(prompt,html){return String(prompt||'').split('___').map(h).join(html);}
function feedbackHTML(s,q){let x=gradeQuestion(q,s.answers[q.id],stage),cls=x.review?'review-label':x.correct?'correct-label':x.lex?'review-label':'error-label',label=x.review?'待核对原题':!x.lex?'选词错误':stage>3&&!x.form?'选词正确 · 词形待练':'正确';return '<div class="feedback"><span class="'+cls+'">'+label+'</span> · 建议答案 <strong>'+h(q.expectedForm)+'</strong> <span class="muted">（'+h(q.bankWord)+'）</span><div>'+h(q.explanationZh||q.feedbackZh||'')+'</div>'+(q.review?'<div class="ex-text">'+h(q.reviewNote||'原题答案待官方核验')+(q.alternativeCandidatesNotAutoCorrect?.length?'；其他可能：'+h(q.alternativeCandidatesNotAutoCorrect.join('、')):'')+'</div>':'')+(q.completedContext?'<div class="cue-en">'+h(q.completedContext)+'</div>':'')+'</div>';}
function questionHTML(s,q){let num=stage===5?qPosition(s,q.id):q.sourceNumber||qPosition(s,q.id);let orig=stage===5&&q.sourceNumber?' <span class="muted" style="font-size:10px">原'+q.sourceNumber+'</span>':'';return '<article id="q-'+h(q.id)+'" class="qrow'+(!s.submitted&&s.active===q.id?' selected':'')+'"><span class="qindex">'+num+'.'+orig+'</span><div class="qbody"><div class="sentence">'+replaceBlank(q.prompt,blankHTML(s,q))+'</div>'+(stage===4&&!s.submitted?'<button class="hint-button" data-hint="'+h(q.id)+'">'+(s.hintOpen[q.id]?'收起缩句':'缩句提示')+'</button>'+(s.hintOpen[q.id]?'<div class="hint">'+h(q.hint.replace('___','______'))+'</div>':''):'')+(s.submitted?feedbackHTML(s,q):'')+'</div></article>';}
function articleHTML(s){let a=s.article;let paragraphs=a.textTemplate.split(/\n\n+/).map(p=>'<p>'+p.split(/(\{\{A\d+-B\d+\}\})/g).map(part=>{let m=part.match(/^\{\{(A\d+-B\d+)\}\}$/);return m?blankHTML(s,item(s,m[1]),true):h(part);}).join('')+'</p>').join('');
 let review=s.submitted?'<section class="para-review"><b>逐空解析</b>'+s.items.map(q=>'<div class="qrow" id="q-'+h(q.id)+'"><div class="qindex">'+qPosition(s,q.id)+'.</div><div class="qbody">'+feedbackHTML(s,q)+'</div></div>').join('')+'</section>'+readingHTML(s):'';
 return '<section class="panel passage"><h2>'+h(a.title)+'</h2><div class="article-meta">'+h(a.themeZh)+' · '+a.wordCount+'词 · 难度 '+a.difficultyTier+' / 3</div><div class="paragraphs">'+paragraphs+'</div>'+review+'</section>';
}
function readingHTML(s){let r=s.article.readingComprehension[0];if(!r)return '';return '<section class="readcheck"><h3>阅读理解（可选）</h3><p>'+h(r.question)+'</p>'+r.choices.map((t,i)=>'<label class="rc-choice '+(s.readingDone?(i===r.correctIndex?'correct':i===s.readingChoice?'incorrect':''):'')+'"><input type="radio" name="rc" value="'+i+'" '+(s.readingChoice===i?'checked':'')+' '+(s.readingDone?'disabled':'')+'><span>'+String.fromCharCode(65+i)+'. '+h(t)+'</span></label>').join('')+(s.readingDone?'<div class="feedback"><strong>'+(s.readingChoice===r.correctIndex?'正确':'正确选项：'+String.fromCharCode(65+r.correctIndex))+'</strong> · '+h(r.explanationZh)+'</div>':'<button class="btn primary small" id="submitReading" '+(s.readingChoice===null?'disabled':'')+'>提交阅读题</button>')+'</section>';}
function renderBank(s){let g=bankGroup(s,s.active)||s.groups[0],a=s.answers[s.active],used=new Set(g.questions.filter(q=>q.id!==s.active).map(q=>s.answers[q.id]?.root).filter(Boolean));let current=qPosition(s,s.active);
 let editor=stage>=4&&a?.root?'<div class="form-editor"><label for="formInput">实际词形（已选 '+h(a.root)+'）</label><div class="form-row"><input class="form-input" id="formInput" aria-label="填入实际词形" value="'+h(a.form)+'" autocomplete="off" autocapitalize="none" spellcheck="false"><button class="btn small" id="rootReset">原形</button></div></div>':'';
 return '<aside class="panel bank'+(s.bankCollapsed?' collapsed':'')+'" id="bank"><div class="bank-head"><div class="bank-title-copy"><b>第 '+current+' 空 · '+(s.bankCollapsed?(a?.form?h(a.form):'未作答'):'选词')+'</b><span class="bank-group-label">'+h(g.id)+' · '+g.bank.length+'个候选词</span></div><div class="bank-tools"><button class="btn small ghost" id="clearAnswer" '+(!a?.root?'disabled':'')+'>撤回</button><button class="btn small" id="toggleBank" aria-expanded="'+(!s.bankCollapsed)+'">'+(s.bankCollapsed?'展开词库':'收起')+'</button></div></div><div class="bank-grid" id="bankGrid" data-group="'+h(g.id)+'">'+g.bank.map(w=>'<button class="option '+(a?.root===w?'chosen':used.has(w)?'used':'')+'" data-option="'+h(w)+'" '+(used.has(w)?'disabled':'')+'>'+h(w)+'</button>').join('')+'</div>'+(g.bank.length>12?'<div class="bank-scroll-note">上下滑动，查看全部 '+g.bank.length+' 词</div>':'')+editor+'</aside>';}

function questionNav(s){return '<div class="question-nav" aria-label="题号导航">'+s.order.map((id,i)=>'<button data-jump="'+h(id)+'" class="'+(answered(s,id)?'answered ':'')+(s.active===id?'current':'')+'" aria-label="第'+(i+1)+'题'+(answered(s,id)?'，已作答':'，未作答')+'" '+(s.active===id?'aria-current="step"':'')+'>'+(i+1)+'</button>').join('')+'</div>';}
function renderFill(){const s=S();let questions;
 if(stage===6){questions=articleHTML(s);if(!s.submitted)questions=questions.replace('<div class="paragraphs">',questionNav(s)+'<div class="paragraphs">');}
 else if(s.submitted){questions='<section class="panel question-panel">'+s.groups.map(g=>'<div class="section-head"><b>'+h(g.title)+'</b><span>'+g.questions.length+'题 · '+g.bank.length+'词</span></div>'+g.questions.map(q=>questionHTML(s,item(s,q.id))).join('')).join('')+'</section>';}
 else{const q=item(s,s.active),g=bankGroup(s,s.active);questions='<section class="panel question-panel">'+questionNav(s)+'<div class="section-head"><b>'+h(g.title)+'</b><span>第 '+qPosition(s,q.id)+' / '+total(s)+' 题'+(stage>=4&&q.sourceNumber?' · 原题 '+q.sourceNumber:'')+'</span></div>'+questionHTML(s,q)+'<div class="question-hint">'+(stage<=3?'选词后自动进入下一空，可返回修改。':'选中底部词汇后，必要时修改词形。')+'</div></section>';}
 el('content').innerHTML='<div class="layout">'+questions+(s.submitted?'':renderBank(s))+'</div>';}

function renderActions(){const s=S(),n=count(s),t=total(s);
 if(s.kind==='fill'&&!s.submitted){let pos=s.order.indexOf(s.active);el('actions').innerHTML='<div class="right-actions phone-actions"><button class="btn" id="prevQuestion" '+(pos===0?'disabled':'')+'>‹ 上一题</button><button class="btn" id="nextQuestion" '+(pos===t-1?'disabled':'')+'>下一题 ›</button><button class="btn primary" id="submit" '+(n<t?'disabled':'')+'>'+(stage===5?'交卷':stage===6?'提交整篇':'提交本关')+'</button></div>';syncDock();return;}
 let text=s.kind==='match'?'错配 '+s.misses+'次 · '+n+'/'+t:s.submitted?'本关记录已保存':'';
 let btn=s.submitted?'<button class="btn" id="repeat">再练本关</button><button class="btn primary" id="advance">'+(stage===5?'下一套模拟':stage===6?(filters[6].startsWith('A')?'继续练习':'下一篇文章'):'继续练习')+'</button>':'<button class="btn primary" disabled>完成 '+t+' 组配对</button>';
 el('actions').innerHTML='<span class="smalltext">'+text+'</span><div class="right-actions">'+btn+'</div>';syncDock();}

function pickBlank(id){const s=S();if(s.submitted)return;s.bankCollapsed=false;selectActive(s,id);render();scrollToQuestion(id);}
function choose(w){const s=S();if(s.submitted||!s.active)return;let g=bankGroup(s,s.active);if(!g?.bank.includes(w)||g.questions.some(q=>q.id!==s.active&&s.answers[q.id]?.root===w))return;let id=s.active,old=s.answers[id];if(old?.root===w)return;s.answers[id]={root:w,form:w};if(!s.first[id])s.first[id]=w;if(stage<=3){let next=nextEmpty(s,id);if(next){selectActive(s,next);render();scrollToQuestion(next);return;}}render();}
function changeForm(v){let s=S(),a=s.answers[s.active];if(!a||s.submitted)return;a.form=v;const b=document.querySelector('#blank-'+s.active+' .blank-value');if(b)b.textContent=v||a.root;renderProgress();renderActions();}
function clearAnswer(){let s=S();if(s.submitted)return;delete s.answers[s.active];render();}
function submit() {
  const session = S();
  if (session.submitted || session.kind !== 'fill' || count(session) !== total(session)) return;
  session.elapsed[session.active] = (session.elapsed[session.active] || 0) + Math.max(0, Date.now() - session.activeSince);
  session.submitted = true;
  session.result = scores(session, stage);
  const timestamp = new Date().toISOString();
  writeLogs(session.items.map(question => {
    const answer = session.answers[question.id];
    const grade = gradeQuestion(question, answer, stage);
    return {
      type: 'fill', sessionId: session.id, level: stage,
      wordId: question.wordId, questionId: question.id, sourceUnitId: question.sourceUnitId || null,
      sourceOriginalQuestionId: question.id.startsWith('U') ? question.id : null,
      sourceOriginalQuestionIds: question.sourceOriginalQuestionIds || [],
      articleId: session.article?.id || null,
      selectedBankWord: answer.root, firstChoice: session.first[question.id], submittedForm: answer.form,
      lexicalCorrect: grade.review ? null : grade.lex, formCorrect: grade.review ? null : grade.form,
      provisionalLexicalCorrect: grade.review ? grade.lex : null, provisionalFormCorrect: grade.review ? grade.form : null,
      answerStatus: question.answerStatus || (stage === 6 ? 'authored' : 'likely'),
      hintUsed: Boolean(session.hintUsed[question.id]), elapsedMs: session.elapsed[question.id] || 0, timestamp
    };
  }));
  render();
  window.scrollTo({top:0, behavior:'smooth'});
}
function repeat(){let s=S();if(s.kind==='match'){let n=buildRound(1,filters[1]);n.words=s.words.slice();n.leftOrder=shuffle(n.words);n.rightOrder=shuffle(n.words);states[stage]=n;}else{let n={...s,groups:s.groups.map(g=>({...g,bank:shuffle(g.bank)})),answers:{},first:{},hintOpen:{},hintUsed:{},elapsed:{},active:s.order[0],bankCollapsed:false,activeSince:Date.now(),start:Date.now(),submitted:false,result:null,readingChoice:null,readingDone:false,id:'LV'+stage+'-'+Date.now()+'-repeat'};states[stage]=n;}render();window.scrollTo({top:0,behavior:'smooth'});}
function submitReading(){let s=S(),r=s.article?.readingComprehension[0];if(!s.submitted||s.readingDone||s.readingChoice===null||!r)return;s.readingDone=true;writeLog({type:'reading',sessionId:s.id,level:6,questionId:r.id,selectedIndex:s.readingChoice,correct:s.readingChoice===r.correctIndex,timestamp:new Date().toISOString()});render();}
function exportLog() {
  const data = JSON.stringify({schemaVersion: '1.0.0', source: STORAGE, records}, null, 2);
  if (window.RecallNative?.saveBackup) {
    window.RecallNative.saveBackup(data);
    return;
  }
  const url = URL.createObjectURL(new Blob([data], {type: 'application/json'}));
  const link = document.createElement('a');
  link.href = url;
  link.download = 'Academic-English-LV1-LV6-log.json';
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  toast('已导出考试专项练习记录');
}

el('backToMatch').addEventListener('click', event => {
  if (window.parent === window) return;
  event.preventDefault();
  window.parent.postMessage('english-match-exam-back', '*');
});
document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled)return;const d=b.dataset;if(d.lv){setStage(+d.lv);return;}if(d.side){matchPick(d.side,d.word);return;}if(d.jump){jumpTo(d.jump);return;}if(d.blank){pickBlank(d.blank);return;}if(d.option){choose(d.option);return;}if(d.hint){let s=S();s.hintOpen[d.hint]=!s.hintOpen[d.hint];if(s.hintOpen[d.hint])s.hintUsed[d.hint]=true;render();return;}if(b.id==='toggleBank'){let s=S();s.bankCollapsed=!s.bankCollapsed;render();return;}if(b.id==='prevQuestion'){navigateStep(-1);return;}if(b.id==='nextQuestion'){navigateStep(1);return;}if(b.id==='newRound'){newRound();return;}if(b.id==='nextBlank'){moveNext(S());return;}if(b.id==='clearAnswer'){clearAnswer();return;}if(b.id==='rootReset'){changeForm(S().answers[S().active].root);render();return;}if(b.id==='submit'){submit();return;}if(b.id==='repeat'){repeat();return;}if(b.id==='advance'){newRound(false);return;}if(b.id==='submitReading'){submitReading();return;}if(b.id==='exportLog'){exportLog();return;}if(b.id==='clearLog'&&confirm('只清空本原型的记录，不影响原游戏。确认清空？')){records=[];try{localStorage.removeItem(STORAGE)}catch(e){}render();toast('已清空专项记录');}});
document.addEventListener('change',e=>{if(e.target.id==='filter'){changeFilter(e.target.value);return;}if(e.target.name==='rc'){S().readingChoice=Number(e.target.value);render();}});
document.addEventListener('input',e=>{if(e.target.id==='formInput')changeForm(e.target.value);});
document.addEventListener('keydown',e=>{if(e.target.id==='formInput'&&e.key==='Enter'){e.preventDefault();navigateStep(1);}});
if(typeof window.addEventListener==='function'){window.addEventListener('resize',syncDock);window.visualViewport?.addEventListener('resize',syncDock);}
render();
