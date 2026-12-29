"use strict";
const DATA=window.ACADEMIC_EXAM_DATA;
const W=Object.fromEntries(DATA.vocabulary.map(w=>[w.word,w])), U=Object.fromEntries(DATA.units.map(u=>[u.id,u])), Q=Object.fromEntries([...DATA.questions,...DATA.supplementalDrills].map(q=>[q.id,q])), A=Object.fromEntries(DATA.articles.map(a=>[a.id,a]));
const PHONE_LABELS=['配对','搭配','短句','原题','模拟','篇章'];
const LEVELS=[['单词配对','104词','本轮每个词配对一次，全部完成后可以再来一轮。'],['词组搭配','107个搭配','从英中搭配配对练到无提示填空。'],['缩句填空','107题','先读缩短后的核心句子，再从共享词库选词。'],['原题练习','89题','完整保留原题，点击空位选词；需要时查看缩句。'],['20题模拟','随机抽题','从89道可见原题随机抽20题，按原单元词库作答。填写必要的词形变化。'],['学术篇章','18篇','阅读完整文章，九空十选项；选词并调整词形后整篇提交。']];
const el=id=>document.getElementById(id);
const h=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const shuffle=arr=>{const a=[...arr];for(let i=a.length-1;i>0;i--){let j=Math.floor(Math.random()*(i+1));[a[i],a[j]]=[a[j],a[i]]}return a;};
const norm=s=>String(s??'').trim().toLowerCase().replace(/\s+/g,' ');
const STORAGE='academic-exam-v1';
let records=[];try{const raw=JSON.parse(localStorage.getItem(STORAGE)||'[]');if(Array.isArray(raw))records=raw;}catch(e){}
const CYCLE_STORAGE = 'academic-exam-lv1-cycle-v1';
const wordIds = new Set(DATA.vocabulary.map(word => word.id));

function loadMatchCycle() {
  let saved;
  try { saved = JSON.parse(localStorage.getItem(CYCLE_STORAGE) || 'null'); } catch {}
  const number = Number.isSafeInteger(saved?.number) && saved.number >= 1 ? saved.number : 1;
  const ids = Array.isArray(saved?.matchedIds) ? saved.matchedIds : [];
  const earlier = records.filter(row => row.type === 'match' && row.level === 1 &&
    row.lexicalCorrect === true && (row.cycleNumber ?? 1) === number).map(row => row.wordId);
  return {number, matched: new Set([...ids, ...earlier].filter(id => wordIds.has(id)))};
}

let matchCycle = loadMatchCycle();
let stage=1, states={}, filters={1:'all',2:'all',3:'all',4:'all',5:'all',6:'all'},toastTimer;

function matchCycleSnapshot() {
  return {number: matchCycle.number, matchedIds: [...matchCycle.matched]};
}

function saveMatchCycle() {
  try { localStorage.setItem(CYCLE_STORAGE, JSON.stringify(matchCycleSnapshot())); }
  catch { toast('本机存储不可用，本轮进度暂时只保留在当前页面。'); }
}

function startNextMatchCycle() {
  if (stage !== 1 || matchCycle.matched.size !== wordIds.size) return;
  matchCycle = {number: matchCycle.number + 1, matched: new Set()};
  saveMatchCycle();
  filters[1] = 'all';
  newRound(false);
}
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
  const pending = DATA.vocabulary.filter(word => !matchCycle.matched.has(word.id) &&
    (filter === 'all' || word.sourceUnits.includes(filter)));
  return weightedPick(pending, 9, word => weight(word.word, 1)).map(word => word.word);
}

function renderMatchCoverage() {
  const panel = el('matchCoverage');
  panel.hidden = stage !== 1;
  if (panel.hidden) return;
  const matched = DATA.vocabulary.filter(word => matchCycle.matched.has(word.id));
  const remaining = DATA.vocabulary.filter(word => !matchCycle.matched.has(word.id));
  const open = new Set([...panel.querySelectorAll('details[open]')].map(details => details.dataset.list));
  function wordList(label, key, list) {
    const chips = list.map(word => '<li>' + h(word.word) + '</li>').join('');
    return '<details data-list="' + key + '"' + (open.has(key) ? ' open' : '') +
      '><summary>' + label + ' · ' + list.length + '</summary>' +
      (chips ? '<ul>' + chips + '</ul>' : '<p>暂无</p>') + '</details>';
  }
  panel.innerHTML = '<div class="coverage-row"><strong>第 ' + matchCycle.number + ' 轮 · 原题词库</strong>' +
    '<span>已配对 <b>' + matched.length + ' / ' + wordIds.size + '</b> · 剩 ' + remaining.length + '</span></div>' +
    '<progress value="' + matched.length + '" max="' + wordIds.size + '" aria-label="本轮已配对词数"></progress>' +
    wordList('已配对', 'matched', matched) + wordList('剩余词', 'remaining', remaining);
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
 if(lv===2)return l2Round(filter);
 if(lv===1){const words=pickMatchWords(filter);return{kind:'match',words,leftOrder:shuffle(words),rightOrder:shuffle(words),matched:[],left:null,right:null,fail:[],misses:0,trials:[],note:'先选择一个英文词，再选择中文释义。',tone:'',submitted:false,start:Date.now(),startedWord:Date.now(),id:'match-'+Date.now()};}
 let groups=[],article=null;
 if(lv===3){let boards=DATA.practiceBoards.filter(b=>b.level==='LV'+lv&&(filter==='all'||(filter==='supp'?b.sourceUnitId===null:b.sourceUnitId===filter)));if(boards.length>1&&states[lv]?.groups?.[0])boards=boards.filter(x=>x.id!==states[lv].groups[0].id);let b=weightedPick(boards,1,x=>x.questionIds.reduce((n,id)=>n+weight(Q[id].bankWord,lv),0)/x.questionIds.length)[0];if(!b)throw Error('没有题组');let qs=shuffle(b.questionIds).map(id=>getQuestion(Q[id],lv));groups=[group(b.id,b.sourceUnitId?b.sourceUnitId+' · '+U[b.sourceUnitId].title:'补充词汇',b.bank,qs,'共享词库')];}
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
function isDirty(s){if(s.kind!=='fill')return false;return !s.submitted&&(s.kind==='match'?s.trials.length||s.left||s.right:Object.keys(s.answers).length>0);}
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
function render(){const s=S();renderMatchCoverage();if(stage===2){renderNav();renderLV2(s);return;}const oldGrid=el('bankGrid'),oldGroup=oldGrid?.dataset?.group,oldScroll=oldGrid?.scrollTop||0;renderNav();renderToolbar();renderProgress();renderResult();if(s.kind==='match')renderMatch();else renderFill();renderActions();const grid=el('bankGrid');if(grid?.dataset?.group===oldGroup&&oldGroup)grid.scrollTop=oldScroll;observeDock();el('localInfo').textContent='专项练习记录：'+records.length+' 条，保存在本机。';}
function renderNav(){el('nav').innerHTML=LEVELS.map((l,i)=>'<button class="tab'+(i+1===stage?' active':'')+'" data-lv="'+(i+1)+'" '+(i+1===stage?'aria-current="step"':'')+'><span class="level">LV'+(i+1)+'</span><span><strong>'+PHONE_LABELS[i]+'</strong><small>'+l[1]+'</small></span></button>').join('');}
function renderToolbar(){const l=LEVELS[stage-1],v=filters[stage];let opts=[];if(stage!==5){opts=[['all',stage===6?'按难度顺序练习':stage===1?'全部单元 · 本轮剩余词':'全部单元 · 滚动抽取']];if(stage===6){opts.push(...[1,2,3].map(i=>['tier'+i,'难度 '+i+' · 随机文章']),...DATA.articles.map(a=>[a.id,a.id+' · '+a.title]));}else{opts.push(...DATA.units.map(u=>[u.id,u.id+' · '+u.title]));if(stage===2||stage===3)opts.push(['supp','补充词汇']);}}
 const filter=opts.length?'<label for="filter">范围</label><select id="filter">'+opts.map(([id,title])=>'<option value="'+h(id)+'" '+(id===v?'selected':'')+'>'+h(title)+'</option>').join('')+'</select>':'';
 el('toolbar').innerHTML='<div><h1>'+l[0]+'</h1><p>'+l[2]+'</p></div><div class="control">'+filter+'<button id="newRound" class="btn small ghost">'+(stage===5?'重抽20题':'换一关')+'</button></div>';}
function renderProgress(){const s=S(),n=count(s),t=total(s);el('progressFill').style.width=(t?n/t*100:0)+'%';el('progressCount').innerHTML='<b>'+n+'</b> / '+t+' '+(s.kind==='match'?'已配对':'已作答');}
function gradeQuestion(q,a,lv){const lex=norm(a?.root)===norm(q.bankWord),form=lex&&(q.forms||q.acceptedForms||[q.expectedForm]).some(x=>norm(x)===norm(a?.form));return{lex,form:lv<=3?null:form,review:q.review===true,correct:lv<=3?lex:lex&&form};}
function scores(s,lv){if(s.kind==='match'){let missed=new Set(s.trials.filter(t=>!t.correct).map(t=>t.word));return{correct:s.words.length-missed.size,total:s.words.length,misses:s.misses};}let graded=s.items.map(q=>gradeQuestion(q,s.answers[q.id],lv));let regular=graded.filter(x=>!x.review),review=graded.filter(x=>x.review);return{correct:regular.filter(x=>x.correct).length,total:regular.length,lex:regular.filter(x=>x.lex).length,form:regular.filter(x=>x.form).length,review:review.length,provisional:review.filter(x=>x.correct).length,hints:Object.values(s.hintUsed).filter(Boolean).length};}
function renderResult(){const s=S();if(!s.submitted){el('result').innerHTML='';return;}const r=s.result||scores(s,stage);let info=s.kind==='match'?'<div class="result"><div><div class="score">'+r.correct+' / '+r.total+'</div><small>首次无错配对 · '+r.misses+'次错配</small></div><small>所有配对已完成</small></div>':'<div class="result"><div><div class="score">'+r.correct+' / '+r.total+'</div><small>'+(stage<=3?'选词判分':'选词与词形共同正确')+(r.review?' · 待核对题不计入分母':'')+'</small></div><div class="result-metrics"><div class="metric"><b>'+r.lex+'</b><label>选词正确</label></div>'+(stage>3?'<div class="metric"><b>'+r.form+'</b><label>词形正确</label></div>':'<div class="metric"><b>—</b><label>未测词形</label></div>')+(r.review?'<div class="metric"><b style="color:var(--warn)">'+r.review+'</b><label>待核对（建议匹配 '+r.provisional+'）</label></div>':'')+(r.hints?'<div class="metric"><b>'+r.hints+'</b><label>使用提示</label></div>':'')+'</div></div>';el('result').innerHTML=info;}
function renderMatch(){let s=S();
 if(!s.words.length){
  el('content').innerHTML='<p class="panel match-empty">'+(matchCycle.matched.size===wordIds.size?'本轮词库已全部配对。':'这个单元的词已配对完，其他单元还有剩余词。')+'</p>';
  return;
 }
 let tile=(w,side)=>'<button class="tile '+(side==='right'?'zh ':'')+(s.matched.includes(w)?'matched':s[side]===w?'picked':s.fail.includes(side+':'+w)?'fail':'')+'" data-side="'+side+'" data-word="'+h(w)+'" '+(s.matched.includes(w)?'disabled':'')+'>'+h(side==='left'?w:W[w].zh)+(s.matched.includes(w)?' ✓':'')+'</button>';
 el('content').innerHTML='<section class="panel match-panel"><div class="match-grid"><div class="col"><h3>English</h3>'+s.leftOrder.map(w=>tile(w,'left')).join('')+'</div><div class="col"><h3>中文核心义</h3>'+s.rightOrder.map(w=>tile(w,'right')).join('')+'</div></div><p class="match-note '+s.tone+'" role="status">'+h(s.note)+'</p></section>';}
function matchPick(side, word) {
  const session = S();
  if (session.submitted || !session.words.includes(word) || session.matched.includes(word)) return;
  session.fail = [];
  session[side] = session[side] === word ? null : word;
  if (session.left && session.right) {
    const left = session.left, right = session.right;
    const correct = left === right;
    const wordId = W[left].id;
    session.trials.push({word: left, chosen: right, correct});
    writeLog({
      type:'match', sessionId:session.id, level:1, cycleNumber:matchCycle.number,
      wordId, questionId:'MATCH-'+left, selectedBankWord:right, firstChoice:right,
      submittedForm:right, lexicalCorrect:correct, formCorrect:null, hintUsed:false,
      timestamp:new Date().toISOString(), elapsedMs:Date.now()-session.startedWord
    });
    session.startedWord = Date.now();
    if (correct) {
      session.matched.push(left);
      matchCycle.matched.add(wordId);
      saveMatchCycle();
      session.note = '✓ ' + left + ' · ' + W[left].zh;
      session.tone = 'success';
    } else {
      session.misses++;
      session.fail = ['left:'+left, 'right:'+right];
      session.note = '这组不匹配，再试一次。';
      session.tone = 'error';
    }
    session.left = session.right = null;
    if (session.matched.length === session.words.length) {
      session.submitted = true;
      session.result = scores(session,1);
    }
  }
  render();
}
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
 if(s.kind==='match'){
  const done=matchCycle.matched.size===wordIds.size;
  const button=done?'<button class="btn primary" id="nextCycle">开始第 '+(matchCycle.number+1)+' 轮</button>':
    !t?'<button class="btn primary" id="allRemaining">练习其余单元</button>':
    s.submitted?'<button class="btn primary" id="advance">继续配对</button>':
    '<button class="btn primary" disabled>完成 '+t+' 组配对</button>';
  el('actions').innerHTML='<span class="smalltext">'+(done?'本轮已清空':'错配 '+s.misses+' 次')+'</span><div class="right-actions">'+button+'</div>';
  syncDock();
  return;
 }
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
function repeat(){let s=S();if(s.kind==='lv2'){states[2]=l2Round(filters[2],{mode:s.mode,ids:s.ids});render();window.scrollTo({top:0,behavior:'auto'});return;}if(s.kind==='match'){newRound(false);return;}else{let n={...s,groups:s.groups.map(g=>({...g,bank:shuffle(g.bank)})),answers:{},first:{},hintOpen:{},hintUsed:{},elapsed:{},active:s.order[0],bankCollapsed:false,activeSince:Date.now(),start:Date.now(),submitted:false,result:null,readingChoice:null,readingDone:false,id:'LV'+stage+'-'+Date.now()+'-repeat'};states[stage]=n;}render();window.scrollTo({top:0,behavior:'smooth'});}
function submitReading(){let s=S(),r=s.article?.readingComprehension[0];if(!s.submitted||s.readingDone||s.readingChoice===null||!r)return;s.readingDone=true;writeLog({type:'reading',sessionId:s.id,level:6,questionId:r.id,selectedIndex:s.readingChoice,correct:s.readingChoice===r.correctIndex,timestamp:new Date().toISOString()});render();}
function exportLog() {
  const data = JSON.stringify({schemaVersion: '1.1.0', source: STORAGE, matchCycle: matchCycleSnapshot(), records}, null, 2);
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
const C2=Object.fromEntries(DATA.lv2Training.items.map(x=>[x.id,x]));
const L2MODES={auto:'自动滚动',1:'搭配配对',2:'带中文填空',3:'无提示填空'};
const L2TITLES={1:'LV2.1 · 搭配对对碰',2:'LV2.2 · 带中文填空',3:'LV2.3 · 无提示填空'};
let lv2Mode='auto';
let lv2Serial=0;
function l2Rows(id){return records.filter(r=>r.level===2&&r.sublevel&&r.questionId===id&&r.firstAttempt!==false);}
function l2Recommendation(id){
 let mode=1,hintedWins=0;
 for(const r of l2Rows(id)){
  if(r.sublevel==='LV2.1'){if(r.lexicalCorrect===true){if(mode===1)mode=2;}else{mode=1;hintedWins=0;}}
  else if(r.sublevel==='LV2.2'){if(r.lexicalCorrect===true&&!r.skipped){hintedWins++;mode=hintedWins>=2?3:2;}else{mode=1;hintedWins=0;}}
  else if(r.sublevel==='LV2.3'){if(r.lexicalCorrect===true&&!r.hintUsed&&!r.skipped){mode=3;hintedWins=2;}else{mode=2;hintedWins=0;}}
 }
 return mode;
}
function l2Weight(id,previous){
 const a=l2Rows(id),last=a.at(-1);
 if(!last)return 3;
 // Recent errors are urgent; previously seen words never vanish from the pool.
 const failure=a.slice(-3).filter(r=>r.lexicalCorrect!==true||r.skipped||(r.sublevel==='LV2.3'&&r.hintUsed)).length;
 const age=Math.max(0,(Date.now()-Date.parse(last.timestamp))/86400000||0);
 return Math.max(.5,1+failure*3+Math.min(age,3)+(previous?.ids.includes(id)?0.65:0));
}
function l2Pool(filter){return DATA.lv2Training.items.filter(q=>filter==='all'||(filter==='supp'?q.sourceUnitId===null:q.sourceUnitId===filter));}
function l2Round(filter='all',exact=null){
 const prev=states[2],pool=l2Pool(filter),recommended={1:[],2:[],3:[]};
 for(const q of pool)recommended[l2Recommendation(q.id)].push(q.id);
 let mode=Number(lv2Mode),ids=[];
 if(exact){mode=exact.mode;ids=exact.ids.slice();}
 else {
  if(lv2Mode==='auto'){
   // Alternate practice types; only promote individual phrases with supporting attempts.
   // The two assisted rounds stay available even when some items are ready for unassisted recall.
   const last=prev?.filter===filter?prev.mode:0;
   const order=last===1?[2,3,1]:last===2?[3,1,2]:last===3?[1,2,3]:[1,2,3];
   mode=order.find(m=>recommended[m].length>=Math.min(3,pool.length))||order.find(m=>recommended[m].length)||1;
  }
  let candidates=lv2Mode==='auto'?recommended[mode]:pool.map(x=>x.id);
  // Pair review can include already learned phrases, but unassisted fill never forces unseen phrases.
  let n=6;
  ids=weightedPick(candidates,n,id=>l2Weight(id,prev));
  if(mode===1&&ids.length<n){
   ids.push(...weightedPick(pool.map(x=>x.id).filter(id=>!ids.includes(id)),n-ids.length,id=>l2Weight(id,prev)));
  }
 }
 if(!ids.length)throw Error('LV2 scope is empty');
 const s={kind:'lv2',mode,selection:lv2Mode,filter,ids,matched:[],left:null,right:null,fail:[],trials:[],misses:0,note:'',tone:'',submitted:false,idx:0,results:[],hintOpen:false,answered:false,choice:null,skipped:false,start:Date.now(),startedWord:Date.now(),id:'LV2-'+Date.now()+'-'+(++lv2Serial)};
 s.leftOrder=shuffle(ids);s.rightOrder=shuffle(ids);
 if(mode!==1)s.options=Object.fromEntries(ids.map(id=>[id,shuffle([C2[id].bankWord,...C2[id].distractors.slice(0,mode===2?2:3)])]));
 return s;
}
function l2Log(s,q,details){
 const src=Q[q.id];
 writeLog({type:s.mode===1?'phrase-match':'phrase-fill',sessionId:s.id,level:2,sublevel:'LV2.'+s.mode,supportMode:s.selection,wordId:q.wordId,questionId:q.id,sourceUnitId:q.sourceUnitId,sourceOriginalQuestionId:src?.sourceNumber?q.id:null,sourceAnswerStatus:src?.answerStatus||'supplemental',answerStatus:'authored-practice',formCorrect:null,timestamp:new Date().toISOString(),elapsedMs:Math.max(0,Date.now()-s.startedWord),...details});
}
function l2Select(side,id){
 const s=S();if(s.kind!=='lv2'||s.mode!==1||s.submitted||!s.ids.includes(id)||s.matched.includes(id))return;
 s.fail=[];s[side]=s[side]===id?null:id;
 if(s.left&&s.right){
  const a=s.left,b=s.right,q=C2[a],correct=a===b,firstAttempt=!s.trials.some(t=>t.id===a);
  s.trials.push({id:a,chosen:b,correct});
  l2Log(s,q,{selectedBankWord:correct?q.bankWord:C2[b].bankWord,selectedPhraseId:b,firstAttempt,lexicalCorrect:correct,hintUsed:!firstAttempt,skipped:false});
  s.startedWord=Date.now();
  s.note=q.phraseEn+' · '+q.phraseZh;
  s.tone=correct?'success':'error';
  if(correct)s.matched.push(a);else{s.misses++;s.fail=['left:'+a,'right:'+b];}
  s.left=s.right=null;
  if(s.matched.length===s.ids.length)s.submitted=true;
 }
 render();
}
function l2Answer(word,skip=false){
 const s=S();if(s.kind!=='lv2'||s.mode===1||s.submitted||s.answered)return;
 const q=C2[s.ids[s.idx]];
 if(!skip&&!s.options[q.id].includes(word))return;
 const correct=!skip&&word===q.bankWord;
 s.answered=true;s.choice=skip?null:word;s.skipped=skip;
 s.results.push({id:q.id,correct,aid:s.mode===2||s.hintOpen,skipped:skip,choice:s.choice});
 l2Log(s,q,{selectedBankWord:s.choice,firstChoice:s.choice,submittedForm:null,lexicalCorrect:correct,firstAttempt:true,hintUsed:s.mode===2||s.hintOpen,skipped:skip});
 render();
}
function l2Next(){
 const s=S();if(s.kind!=='lv2'||!s.answered||s.submitted)return;
 if(s.idx===s.ids.length-1)s.submitted=true;
 else{s.idx++;s.answered=false;s.choice=null;s.skipped=false;s.hintOpen=false;s.startedWord=Date.now();}
 render();window.scrollTo({top:0,behavior:'auto'});
}
function l2SetMode(mode){
 if(!Object.hasOwn(L2MODES,mode)||mode===lv2Mode)return;
 lv2Mode=mode;states[2]=l2Round(filters[2]);render();window.scrollTo({top:0,behavior:'auto'});
}
function l2Result(s){
 const correct=s.mode===1?s.ids.filter(id=>s.matched.includes(id)&&!s.trials.some(t=>t.id===id&&!t.correct)).length:s.results.filter(r=>r.correct).length;
 return '<div class="result l2-result"><div><div class="score">'+correct+' / '+s.ids.length+'</div><small>'+ (s.mode===1?'首次配对正确':s.mode===2?'带提示选词正确':'本轮选词正确')+'</small></div><div><b>'+ (s.mode===1?s.misses:s.results.filter(r=>!r.correct).length)+'</b> '+ (s.mode===1?'次错配':'题待复现')+'<br><small>错词会优先滚动出现</small></div></div>';
}
function l2Marked(q){
 let [a,b]=q.prompt.split('___');return h(a)+'<strong>'+h(q.answerForm)+'</strong>'+h(b);
}
function renderLV2(s){
 const n=s.mode===1?s.matched.length:s.results.length,t=s.ids.length;
 // Name the actual support level; selection is optional, not a pass/fail lock.
 el('toolbar').innerHTML='<div><h1>词组搭配</h1></div><div class="control"><select id="filter" aria-label="训练范围">'+[['all','全部单元 · 107个搭配'],...DATA.units.map(u=>[u.id,u.id+' · '+u.title]),['supp','补充词汇']].map(([id,title])=>'<option value="'+h(id)+'" '+(id===filters[2]?'selected':'')+'>'+h(title)+'</option>').join('')+'</select><button id="newRound" class="btn small ghost">换一关</button></div><div class="l2-modebar" aria-label="搭配训练方式">'+['auto','1','2','3'].map(m=>'<button class="'+(lv2Mode===m?'active':'')+'" data-l2-mode="'+m+'" aria-pressed="'+(lv2Mode===m)+'">'+L2MODES[m]+'</button>').join('')+'</div><div class="l2-mode-caption"><b>'+L2TITLES[s.mode]+'</b><span>'+ (s.selection==='auto'?'按每个搭配的记录自动进阶':'手动练习')+'</span></div>';
 el('progressFill').style.width=n/t*100+'%';el('progressCount').innerHTML='<b>'+n+'</b> / '+t;
 el('result').innerHTML=s.submitted?l2Result(s):'';
 if(s.submitted){
  el('content').innerHTML='<section class="panel l2-review"><h3>本轮搭配</h3>'+s.ids.map(id=>{let q=C2[id],ok=s.mode===1?!s.trials.some(t=>t.id===id&&!t.correct):s.results.some(r=>r.id===id&&r.correct);return '<div class="l2-review-row"><span class="l2-review-status '+(ok?'success':'error')+'">'+(ok?'✓':'↻')+'</span><div><div class="l2-full">'+l2Marked(q)+'</div><div class="l2-zh">'+h(q.phraseZh)+'</div></div></div>';}).join('')+'</section>';
  el('actions').innerHTML='<span class="smalltext">不必全对才能继续</span><div class="right-actions"><button class="btn" id="repeat">再练本关</button><button class="btn primary" id="advance">继续滚动</button></div>';
 } else if(s.mode===1){
  const tile=(id,side)=>'<button class="tile l2-tile '+(side==='right'?'zh ':'')+(s.matched.includes(id)?'matched':s[side]===id?'picked':s.fail.includes(side+':'+id)?'fail':'')+'" data-l2-side="'+side+'" data-l2-id="'+h(id)+'" '+(s.matched.includes(id)?'disabled':'')+'>'+ (side==='left'?l2Marked(C2[id]):h(C2[id].phraseZh))+(s.matched.includes(id)?' ✓':'')+'</button>';
  el('content').innerHTML='<section class="panel match-panel l2-match"><div class="l2-match-head"><span>英文搭配</span><span>对应含义</span></div><div class="match-grid"><div class="col">'+s.leftOrder.map(id=>tile(id,'left')).join('')+'</div><div class="col">'+s.rightOrder.map(id=>tile(id,'right')).join('')+'</div></div><div class="l2-match-note '+s.tone+'" role="status">'+(s.note?(s.tone==='success'?'✓ ':'↻ 正确搭配：')+h(s.note):'点击一组英文和中文，连成正确搭配。')+'</div></section>';
  el('actions').innerHTML='<span class="smalltext">错配 '+s.misses+' 次</span><div class="right-actions"><button class="btn" id="l2SkipRound">先练下一组</button><button class="btn primary" disabled>'+n+'/'+t+' 组</button></div>';
 } else {
  const q=C2[s.ids[s.idx]],showZh=s.mode===2||s.hintOpen||s.answered;
  let prompt=q.prompt.split('___').map(h).join('<span class="l2-blank'+(s.answered?' shown':'')+'">'+(s.answered?h(q.answerForm):'______')+'</span>');
  const feedback=s.answered?'<div class="l2-feedback '+(s.choice===q.bankWord?'success':'error')+'" role="status"><b>'+(s.skipped?'先认识它':s.choice===q.bankWord?'✓ 正确':'这次记住这个搭配')+'</b><div class="l2-full">'+l2Marked(q)+'</div><div class="l2-zh">'+h(q.phraseZh)+'</div><small>词库原形：'+h(q.bankWord)+(q.answerForm.toLowerCase()!==q.bankWord?' · 此处词形：'+h(q.answerForm):'')+'</small></div>':'';
  el('content').innerHTML='<section class="panel l2-question"><div class="l2-qtop"><span>第 '+(s.idx+1)+' / '+t+' 题</span>'+(s.mode===3&&!s.hintOpen&&!s.answered?'<button class="btn small ghost" id="l2Hint">看中文提示</button>':'')+'</div>'+(showZh&&!s.answered?'<div class="l2-cue"><small>搭配含义</small><div>'+h(q.phraseZh)+'</div></div>':'')+'<div class="l2-prompt">'+prompt+'</div>'+feedback+'</section><aside class="panel bank l2-bank" id="bank"><div class="bank-head"><div class="bank-title-copy"><b>'+(s.answered?'本题已作答':'选择对应原形')+'</b><span class="bank-group-label">'+(s.mode===2?'3 个候选词':'4 个候选词')+' · 不考拼写</span></div></div><div class="l2-options">'+s.options[q.id].map(w=>'<button class="option l2-choice '+(s.answered?(w===q.bankWord?'l2-good':w===s.choice?'l2-bad':''):'')+'" data-l2-option="'+h(w)+'" '+(s.answered?'disabled':'')+'>'+h(w)+(s.answered&&w===q.bankWord?' ✓':'')+'</button>').join('')+'</div></aside>';
  el('actions').innerHTML='<span class="smalltext">'+(s.answered?'已记录；错词会回来':'不会可以直接看答案')+'</span><div class="right-actions">'+(s.answered?'<button class="btn primary" id="l2Next">'+(s.idx===t-1?'查看本轮':'下一题 ›')+'</button>':'<button class="btn" id="l2Skip">不会 / 学一下</button>')+'</div>';
 }
 observeDock();el('localInfo').textContent='专项练习记录：'+records.length+'条；LV2 记录包含搭配 ID、子级、提示与首次正确情况。';
}

document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled)return;const d=b.dataset;if(d.l2Mode){l2SetMode(d.l2Mode);return;}if(d.l2Side){l2Select(d.l2Side,d.l2Id);return;}if(d.l2Option){l2Answer(d.l2Option);return;}if(b.id==='l2Next'){l2Next();return;}if(b.id==='l2Hint'){S().hintOpen=true;render();return;}if(b.id==='l2Skip'){l2Answer(null,true);return;}if(b.id==='l2SkipRound'){newRound(false);return;}if(d.lv){setStage(+d.lv);return;}if(d.side){matchPick(d.side,d.word);return;}if(d.jump){jumpTo(d.jump);return;}if(d.blank){pickBlank(d.blank);return;}if(d.option){choose(d.option);return;}if(d.hint){let s=S();s.hintOpen[d.hint]=!s.hintOpen[d.hint];if(s.hintOpen[d.hint])s.hintUsed[d.hint]=true;render();return;}if(b.id==='toggleBank'){let s=S();s.bankCollapsed=!s.bankCollapsed;render();return;}if(b.id==='prevQuestion'){navigateStep(-1);return;}if(b.id==='nextQuestion'){navigateStep(1);return;}if(b.id==='nextCycle'){startNextMatchCycle();return;}if(b.id==='allRemaining'){changeFilter('all');return;}if(b.id==='newRound'){newRound();return;}if(b.id==='nextBlank'){moveNext(S());return;}if(b.id==='clearAnswer'){clearAnswer();return;}if(b.id==='rootReset'){changeForm(S().answers[S().active].root);render();return;}if(b.id==='submit'){submit();return;}if(b.id==='repeat'){repeat();return;}if(b.id==='advance'){newRound(false);return;}if(b.id==='submitReading'){submitReading();return;}if(b.id==='exportLog'){exportLog();return;}if(b.id==='clearLog'&&confirm('清空本机的专项练习和配对进度？')){records=[];matchCycle={number:1,matched:new Set()};states={};try{localStorage.removeItem(STORAGE)}catch(e){}saveMatchCycle();render();toast('已清空专项记录');}});
document.addEventListener('change',e=>{if(e.target.id==='filter'){changeFilter(e.target.value);return;}if(e.target.name==='rc'){S().readingChoice=Number(e.target.value);render();}});
document.addEventListener('input',e=>{if(e.target.id==='formInput')changeForm(e.target.value);});
document.addEventListener('keydown',e=>{if(e.target.id==='formInput'&&e.key==='Enter'){e.preventDefault();navigateStep(1);}});
if(typeof window.addEventListener==='function'){window.addEventListener('resize',syncDock);window.visualViewport?.addEventListener('resize',syncDock);}
render();
