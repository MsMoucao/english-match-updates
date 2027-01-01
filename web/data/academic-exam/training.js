"use strict";
const DATA=window.ACADEMIC_EXAM_DATA;
const W=Object.fromEntries(DATA.vocabulary.map(w=>[w.word,w])), U=Object.fromEntries(DATA.units.map(u=>[u.id,u])), Q=Object.fromEntries([...DATA.questions,...DATA.supplementalDrills].map(q=>[q.id,q]));
const TRAINING_TABS=[[1,'配对'],[2,'搭配'],[2.5,'语境'],[3,'短句'],[4,'原题'],[5,'模拟'],[6,'篇章']];
const LEVELS=[['单词配对','104词','本轮每个词配对一次，全部完成后可以再来一轮。'],['词义与搭配','107个搭配','从单词识义练到无提示搭配。'],['缩句填空','107题','先读缩短后的核心句子，再从共享词库选词。'],['原题练习','89题','完整保留原题，点击空位选词；需要时查看缩句。'],['20题模拟','随机抽题','从本轮未提交的原题随机抽取，最多20题，按原单元词库作答。填写必要的词形变化。'],['学术篇章','18篇','阅读完整文章，九空十选项；选词并调整词形后整篇提交。']];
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
let stage=1, states={}, filters={1:'all',2:'all',2.5:'all',3:'all',4:'all',5:'all',6:'all'},toastTimer;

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
  if (addCycleCompletions(stageCycles, entries)) saveStageCycles();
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
  panel.innerHTML = '<div class="coverage-row"><strong>第 ' + matchCycle.number + ' 轮 · 原题词库</strong>' +
    '<span>已配对 <b>' + matched.length + ' / ' + wordIds.size + '</b> · 剩 ' + remaining.length + '</span></div>' +
    '<progress value="' + matched.length + '" max="' + wordIds.size + '" aria-label="本轮已配对词数"></progress>' +
    cycleList('已配对', 'matched', matched.map(word => word.word), open) +
    cycleList('剩余词', 'remaining', remaining.map(word => word.word), open);
}

const STAGE_CYCLE_STORAGE = 'academic-exam-stage-cycles-v1';
const questionLabels = entries => new Map(entries.map(item => [item.id,
  item.bankWord + (item.sourceUnitId ? ' · ' + item.id : ' · 补充词汇')]));
const originalLabels = questionLabels(DATA.questions);
const cycleTargets = {
  2: {items:questionLabels(DATA.contextTraining.items), unit:'项', done:'已答对'},
  2.5: {items:originalLabels, unit:'题', done:'已答对'},
  3: {items:questionLabels([...DATA.questions, ...DATA.supplementalDrills]), unit:'题', done:'已提交'},
  4: {items:originalLabels, unit:'题', done:'已提交'},
  5: {items:originalLabels, unit:'题', done:'已提交'},
  6: {items:new Map(DATA.articles.map(article => [article.id, article.title])), unit:'篇', done:'已提交'}
};

function completedItem(row) {
  if (row.level === 2 && row.type === 'context-selection' && row.trainingVersion === 3 &&
      row.lexicalCorrect === true && !row.skipped) return row.questionId;
  if (row.level === 2.5 && row.type === 'source-context' && row.trainingVersion === 4 &&
      row.practiceCorrect === true && !row.skipped) return row.questionId;
  if (row.level >= 3 && row.type === 'fill') return row.level === 6 ? row.articleId : row.questionId;
  return null;
}

function addCycleCompletions(cycles, entries) {
  let changed = false;
  for (const row of entries) {
    const cycle = cycles[row.level];
    if (!cycle || cycle.number !== (row.cycleNumber ?? 1)) continue;
    const id = completedItem(row);
    if (!cycleTargets[row.level].items.has(id) || cycle.done.has(id)) continue;
    cycle.done.add(id);
    changed = true;
  }
  return changed;
}

function loadStageCycles(readSaved = true) {
  let saved;
  try { if (readSaved) saved = JSON.parse(localStorage.getItem(STAGE_CYCLE_STORAGE) || 'null'); } catch {}
  const cycles = Object.fromEntries(Object.entries(cycleTargets).map(([level, target]) => {
    const prior = saved?.[level];
    const number = Number.isSafeInteger(prior?.number) && prior.number >= 1 ? prior.number : 1;
    const ids = Array.isArray(prior?.completedIds) ? prior.completedIds.filter(id => target.items.has(id)) : [];
    return [level, {number, done:new Set(ids)}];
  }));
  addCycleCompletions(cycles, records);
  return cycles;
}

let stageCycles = loadStageCycles();

function stageCyclesSnapshot() {
  return Object.fromEntries(Object.entries(stageCycles).map(([level, cycle]) => [level,
    {number:cycle.number, completedIds:[...cycle.done]}]));
}

function saveStageCycles() {
  try { localStorage.setItem(STAGE_CYCLE_STORAGE, JSON.stringify(stageCyclesSnapshot())); }
  catch { toast('本机存储不可用，本轮进度暂时只保留在当前页面。'); }
}

function stageCycleDone(level) {
  return stageCycles[level].done.size === cycleTargets[level].items.size;
}

function startNextStageCycle() {
  if (!cycleTargets[stage] || !stageCycleDone(stage)) return;
  stageCycles[stage] = {number:stageCycles[stage].number + 1, done:new Set()};
  saveStageCycles();
  filters[stage] = 'all';
  delete states[stage];
  newRound(false);
}

function cycleList(label, key, entries, open) {
  const chips = entries.map(entry => '<li>' + h(entry) + '</li>').join('');
  return '<details data-list="' + key + '"' + (open.has(key) ? ' open' : '') +
    '><summary>' + label + ' · ' + entries.length + '</summary>' +
    (chips ? '<ul>' + chips + '</ul>' : '<p>暂无</p>') + '</details>';
}

function renderStageCoverage() {
  const panel = el('stageCoverage');
  panel.hidden = stage === 1;
  if (panel.hidden) return;
  const target = cycleTargets[stage], cycle = stageCycles[stage];
  const open = new Set([...panel.querySelectorAll('details[open]')].map(details => details.dataset.list));
  const complete = [], remaining = [];
  for (const [id, label] of target.items) {
    (cycle.done.has(id) ? complete : remaining).push(label);
  }
  panel.innerHTML = '<div class="coverage-row"><strong>第 ' + cycle.number + ' 轮 · LV' + stage +
    '</strong><span>' + target.done + ' <b>' + complete.length + ' / ' + target.items.size +
    '</b> · 剩 ' + remaining.length + ' ' + target.unit + '</span></div>' +
    '<progress value="' + complete.length + '" max="' + target.items.size + '" aria-label="本轮完成进度"></progress>' +
    cycleList(target.done, 'complete', complete, open) + cycleList('剩余', 'remaining', remaining, open);
}

function stageContinueButton(label) {
  return stageCycleDone(stage)
    ? '<button class="btn primary" id="nextStageCycle">开始第 ' + (stageCycles[stage].number + 1) + ' 轮</button>'
    : '<button class="btn primary" id="advance">' + label + '</button>';
}

function renderStageEnd(session) {
  const done = stageCycleDone(stage);
  el('progressFill').style.width = '0%';
  el('progressCount').textContent = '';
  el('result').replaceChildren();
  el('content').innerHTML = '<section class="panel match-empty"><strong>' +
    (done ? '本轮目标已完成' : '当前范围已练完') + '</strong>' +
    (stage === 2 ? previousPhraseFeedback(session.lastResult) : '') + '</section>';
  el('actions').innerHTML = '<div class="right-actions">' + (done
    ? stageContinueButton('')
    : '<button class="btn primary" id="allRemaining">练习其余内容</button>') + '</div>';
}

function articlePool(filter) {
  const remaining = DATA.articles.filter(article => !stageCycles[6].done.has(article.id));
  if (filter.startsWith('tier')) return remaining.filter(article => article.difficultyTier === Number(filter.slice(4)));
  if (filter !== 'all') return remaining.filter(article => article.id === filter);
  const tier = Math.min(...remaining.map(article => article.difficultyTier));
  return remaining.filter(article => article.difficultyTier === tier);
}

function weightedPick(list,n,f){let pool=[...list],result=[];while(pool.length&&result.length<n){let weights=pool.map(x=>Math.max(.05,f(x))),r=Math.random()*weights.reduce((a,b)=>a+b,0),ix=0;while(ix<pool.length-1&&r>=weights[ix]){r-=weights[ix];ix++;}result.push(pool.splice(ix,1)[0]);}return result;}
function getQuestion(q,lv){const level='LV'+lv;const p=lv>=4?q.originalText:q.levels[level]?.prompt;return {...q,prompt:p,expectedForm:q.levels[level]?.answerForm||q.expectedForm,forms:q.levels[level]?.acceptedForms||q.acceptedForms||[q.expectedForm],hint:q.levels.LV4?.optionalSimplifiedHint||q.levels.LV3?.prompt||'',review:lv>=4&&q.answerStatus==='review'};}
function group(id,title,bank,questions,sub=''){return{id,title,sub,bank:shuffle(bank),questions};}
function buildRound(lv,filter='all'){
 if(lv===2||lv===2.5)return selectionRound(lv,filter);
 if(lv===1){const words=pickMatchWords(filter);return{kind:'match',words,leftOrder:shuffle(words),rightOrder:shuffle(words),matched:[],left:null,right:null,fail:[],misses:0,trials:[],note:'先选择一个英文词，再选择中文释义。',tone:'',submitted:false,start:Date.now(),startedWord:Date.now(),id:'match-'+Date.now()};}
 const pending = id => !stageCycles[lv].done.has(id);
 const groups = [];
 let article = null;
 if (lv === 3) {
   const unit = filter === 'supp' ? null : filter;
   const boards = DATA.practiceBoards.filter(board => board.level === 'LV3' &&
     (filter === 'all' || board.sourceUnitId === unit)).map(board => ({
       ...board, questionIds:board.questionIds.filter(pending)
     })).filter(board => board.questionIds.length);
   const board = weightedPick(boards, 1, entry =>
     entry.questionIds.reduce((sum, id) => sum + weight(Q[id].bankWord, lv), 0) / entry.questionIds.length)[0];
   if (board) {
     const questions = shuffle(board.questionIds).map(id => getQuestion(Q[id], lv));
     const title = board.sourceUnitId ? board.sourceUnitId + ' · ' + U[board.sourceUnitId].title : '补充词汇';
     groups.push(group(board.id, title, board.bank, questions, '共享词库'));
   }
 }
 if (lv === 4) {
   const units = DATA.units.filter(unit => filter === 'all' || unit.id === filter)
     .map(unit => ({...unit, questions:unit.questions.filter(pending)})).filter(unit => unit.questions.length);
   const unit = weightedPick(units, 1, entry =>
     entry.questions.reduce((sum, id) => sum + weight(Q[id].bankWord, lv), 0) / entry.questions.length)[0];
   if (unit) {
     const questions = weightedPick(unit.questions, 9, id => weight(Q[id].bankWord, lv)).map(id => getQuestion(Q[id], lv));
     groups.push(group(unit.id, unit.id + ' · ' + unit.title, unit.bank, questions, '原题词库 · 20词'));
   }
 }
 if (lv === 5) {
   const questions = shuffle(DATA.questions.filter(question => pending(question.id))).slice(0, 20);
   for (const unit of DATA.units) {
     const items = questions.filter(question => question.sourceUnitId === unit.id)
       .sort((a, b) => a.sourceNumber - b.sourceNumber).map(question => getQuestion(question, lv));
     if (items.length) groups.push(group(unit.id, unit.id + ' · ' + unit.title, unit.bank, items, '原题词库 · 20词'));
   }
 }
 if (lv === 6) {
   article = weightedPick(articlePool(filter), 1, entry =>
     entry.blanks.reduce((sum, blank) => sum + weight(blank.bankWord, lv), 0) / entry.blanks.length)[0];
   if (article) {
     const questions = article.blanks.map(blank => ({...blank, prompt:blank.completedContext,
       forms:blank.acceptedForms, review:false, explanationZh:blank.feedbackZh}));
     groups.push(group(article.id, article.title, article.bank, questions, '文章共享词库'));
   }
 }
 if (!groups.length) return {kind:'cycle-end'};
 const items = groups.flatMap(g => g.questions.map(q => ({...q, groupId:g.id})));
 const order = items.map(q => q.id);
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
function render(){const s=S();renderMatchCoverage();renderStageCoverage();renderNav();
 el('progressLine').hidden = stage === 2 || s.kind === 'cycle-end';
 if(stage===2||stage===2.5){renderSelection(s);return;}
 if(s.kind==='cycle-end'){renderToolbar();renderStageEnd(s);observeDock();return;}const oldGrid=el('bankGrid'),oldGroup=oldGrid?.dataset?.group,oldScroll=oldGrid?.scrollTop||0;renderToolbar();renderProgress();renderResult();if(s.kind==='match')renderMatch();else renderFill();renderActions();const grid=el('bankGrid');if(grid?.dataset?.group===oldGroup&&oldGroup)grid.scrollTop=oldScroll;observeDock();el('localInfo').textContent='专项练习记录：'+records.length+' 条，保存在本机。';}
function renderNav() {
  el('nav').innerHTML = TRAINING_TABS.map(([level, label]) => '<button class="tab' +
    (level === stage ? ' active' : '') + '" data-lv="' + level + '"' +
    (level === stage ? ' aria-current="step"' : '') + '><span class="level">LV' + level +
    '</span><strong>' + label + '</strong></button>').join('');
}
function renderToolbar(){const l=LEVELS[stage-1],v=filters[stage];let opts=[];if(stage!==5){opts=[['all',stage===6?'按难度顺序练习':stage===1?'全部单元 · 本轮剩余词':'全部单元 · 滚动抽取']];if(stage===6){opts.push(...[1,2,3].map(i=>['tier'+i,'难度 '+i+' · 随机文章']),...DATA.articles.map(a=>[a.id,a.id+' · '+a.title]));}else{opts.push(...DATA.units.map(u=>[u.id,u.id+' · '+u.title]));if(stage===2||stage===3)opts.push(['supp','补充词汇']);}}
 const filter=opts.length?'<label for="filter">范围</label><select id="filter">'+opts.map(([id,title])=>'<option value="'+h(id)+'" '+(id===v?'selected':'')+'>'+h(title)+'</option>').join('')+'</select>':'';
 el('toolbar').innerHTML='<div><h1>'+l[0]+'</h1><p>'+l[2]+'</p></div><div class="control">'+filter+'<button id="newRound" class="btn small ghost">'+(stage===5?'重抽本套':'换一关')+'</button></div>';}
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
 let btn=s.submitted?'<button class="btn" id="repeat">再练本关</button>'+stageContinueButton(stage===5?'下一套模拟':stage===6?'下一篇文章':'继续练习'):'<button class="btn primary" disabled>完成 '+t+' 组配对</button>';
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
      type: 'fill', sessionId: session.id, level: stage, cycleNumber: stageCycles[stage].number,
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
function repeat(){let s=S();if(s.kind==='selection'){states[stage]=selectionRound(stage,filters[stage],s);render();window.scrollTo({top:0,behavior:'auto'});return;}if(s.kind==='match'){newRound(false);return;}else{let n={...s,groups:s.groups.map(g=>({...g,bank:shuffle(g.bank)})),answers:{},first:{},hintOpen:{},hintUsed:{},elapsed:{},active:s.order[0],bankCollapsed:false,activeSince:Date.now(),start:Date.now(),submitted:false,result:null,readingChoice:null,readingDone:false,id:'LV'+stage+'-'+Date.now()+'-repeat'};states[stage]=n;}render();window.scrollTo({top:0,behavior:'smooth'});}
function submitReading(){let s=S(),r=s.article?.readingComprehension[0];if(!s.submitted||s.readingDone||s.readingChoice===null||!r)return;s.readingDone=true;writeLog({type:'reading',sessionId:s.id,level:6,questionId:r.id,selectedIndex:s.readingChoice,correct:s.readingChoice===r.correctIndex,timestamp:new Date().toISOString()});render();}
function exportLog() {
  const data = JSON.stringify({schemaVersion: '1.2.0', source: STORAGE, matchCycle: matchCycleSnapshot(), stageCycles: stageCyclesSnapshot(), records}, null, 2);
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
const phrases = new Map(DATA.contextTraining.items.map(item => [item.id, item]));
const sourceReading = new Map(DATA.sourceReading.items.map(item => [item.id, item]));
const phraseModes = ['自动滚动', '单词识义', '带词义搭配', '无提示搭配'];
const phraseExercises = ['', 'word-sense', 'meaning-phrase', 'bare-phrase'];
let phraseMode = 0;
let selectionSerial = 0;

function phraseRecommendation(history) {
  let mode = 1;
  for (const row of history) {
    const correct = row.lexicalCorrect === true && !row.skipped;
    if (row.exercise === 'word-sense') {
      if (!correct) mode = 1;
      else if (mode === 1) mode = 2;
    }
    if (row.exercise === 'meaning-phrase') mode = correct ? 3 : 1;
    if (row.exercise === 'bare-phrase') mode = correct && !row.extraHintUsed ? 3 : 2;
  }
  return mode;
}

function selectionRound(level, filter, retry = null) {
  const reading = level === 2.5;
  const bank = reading ? sourceReading : phrases;
  const unit = filter === 'supp' ? null : filter;
  const pool = [...bank.values()].filter(item => !stageCycles[level].done.has(item.id) &&
    (filter === 'all' || item.sourceUnitId === unit));
  if (!retry && !pool.length) return {kind:'cycle-end', level, filter};
  const history = new Map((retry ? retry.tasks : pool).map(item => [item.id, []]));
  for (const row of records) {
    if (row.level !== level || row.trainingVersion !== (reading ? 4 : 3) || row.firstAttempt !== true) continue;
    history.get(row.questionId)?.push(row);
  }

  const correct = row => reading ? row?.practiceCorrect === true : row?.lexicalCorrect === true;
  const previous = states[level];
  const ids = retry ? retry.tasks.map(task => task.id) : [];
  if (!retry) {
    const needsReview = row => !correct(row) || (!reading && row.extraHintUsed);
    const knownPhrases = reading ? new Set(records.filter(row => row.trainingVersion === 3 && row.level === 2 &&
      row.firstAttempt === true && row.lexicalCorrect === true).map(row => row.questionId)) : new Set();
    const weights = new Map(pool.map(item => {
      const rows = history.get(item.id), last = rows.at(-1);
      const age = reading ? 0 : Math.min(3, Math.max(0, (Date.now() - Date.parse(last?.timestamp)) / 86400000 || 0));
      const base = last ? 1 + rows.slice(-4).filter(needsReview).length * 3 + age : (reading ? 4 : 3);
      return [item.id, base + (knownPhrases.has(item.id) ? 1 : 0)];
    }));
    const size = Math.min(reading ? DATA.sourceReading.roundSize : DATA.contextTraining.roundSize, pool.length);
    const poolIds = pool.map(item => item.id);
    const take = (candidates, limit) => {
      const available = candidates.filter(id => history.has(id) && !ids.includes(id));
      ids.push(...weightedPick(available, Math.min(limit, size - ids.length), id => weights.get(id)));
    };
    if (previous?.filter === filter && previous.results) take(previous.results.map(result => result.id), 3);
    take(poolIds.filter(id => {
      const last = history.get(id).at(-1);
      return last && needsReview(last);
    }), 3);
    if (reading) take(poolIds.filter(id => !history.get(id).length), 3);
    take(poolIds, size);
  }

  const retryModes = new Map(retry?.tasks.map(task => [task.id, task.mode]));
  const tasks = (retry ? ids : shuffle(ids)).map(id => {
    const item = phrases.get(id);
    const mode = reading ? null : retryModes.get(id) || phraseMode || phraseRecommendation(history.get(id));
    const options = !reading && mode === 1
      ? [item, ...shuffle(item.senseDistractorIds).slice(0, 3).map(key => phrases.get(key))]
        .map(option => ({value: option.bankWord, label: option.targetZh}))
      : [item.bankWord, ...item.distractors.slice(0, reading || mode === 2 ? 2 : 3)]
        .map(word => ({value: word, label: word}));
    return {id, mode, options: shuffle(options), readFirst: reading && !correct(history.get(id).at(-1))};
  });
  const session = {kind:'selection', level, filter, tasks, index:0, results:[], submitted:false,
    id:'LV' + level + '-' + Date.now() + '-' + (++selectionSerial)};
  startSelectionItem(session);
  return session;
}

function startSelectionItem(session) {
  session.phase = session.tasks[session.index].readFirst ? 'read' : 'answer';
  session.assisted = session.phase === 'read';
  session.startedAt = Date.now();
}

function answerSelection(value, skipped = false) {
  const session = S();
  if (session.kind !== 'selection' || session.phase !== 'answer' || session.submitted) return;
  const task = session.tasks[session.index];
  const choice = task.options.find(option => option.value === value);
  if (!skipped && !choice) return;
  const reading = session.level === 2.5;
  const item = (reading ? sourceReading : phrases).get(task.id);
  const correct = !skipped && value === item.bankWord;
  const review = reading && item.sourceAnswerStatus === 'review';
  const assisted = session.assisted || task.mode === 2;
  const result = {id:task.id, value, correct, assisted, review, skipped};
  session.results.push(result);
  session.phase = 'feedback';

  const related = reading
    ? {practiceCorrect:correct, provisionalLexicalCorrect:review ? correct : null, readingShown:session.assisted}
    : {selectedMeaning:task.mode === 1 ? choice?.label ?? null : null};
  writeLog({
    trainingVersion:reading ? 4 : 3, type:reading ? 'source-context' : 'context-selection',
    level:session.level, cycleNumber:stageCycles[session.level].number, sublevel:reading ? 'LV2.5' : 'LV2.' + task.mode,
    exercise:reading ? 'source-short-fill' : phraseExercises[task.mode],
    sessionId:session.id, questionId:item.id, wordId:item.wordId, sourceUnitId:item.sourceUnitId,
    sourceOriginalQuestionId:reading ? item.id : item.sourceOriginalQuestionId,
    answerStatus:reading ? item.sourceAnswerStatus : 'authored-practice', sourceAnswerStatus:item.sourceAnswerStatus,
    selectedBankWord:value, firstChoice:value, submittedForm:null,
    lexicalCorrect:review ? null : correct, formCorrect:null, firstAttempt:true,
    hintUsed:assisted, extraHintUsed:session.assisted, skipped, ...related,
    elapsedMs:Math.max(0, Date.now() - session.startedAt), timestamp:new Date().toISOString()
  });
  if (!reading) {
    if (session.index === session.tasks.length - 1) states[2] = selectionRound(2, session.filter);
    else {
      session.index++;
      startSelectionItem(session);
    }
    S().lastResult = result;
  }
  render();
}

function nextSelectionItem() {
  const session = S();
  if (session.kind !== 'selection' || session.phase !== 'feedback' || session.submitted) return;
  if (session.index === session.tasks.length - 1) session.submitted = true;
  else {
    session.index++;
    startSelectionItem(session);
  }
  render();
  window.scrollTo({top:0, behavior:'auto'});
}

function selectPhraseMode(mode) {
  if (stage !== 2 || !phraseModes[mode] || mode === phraseMode) return;
  phraseMode = mode;
  newRound(false);
}

function selectionAssist(action) {
  const session = S();
  if (session.kind !== 'selection' || session.submitted || session.phase === 'feedback') return;
  if (action === 'start') {
    session.phase = 'answer';
    session.startedAt = Date.now();
  } else {
    session.assisted = true;
    if (action === 'read') session.phase = 'read';
  }
  render();
  if (action !== 'hint') window.scrollTo({top:0, behavior:'auto'});
}

function selectionPrompt(prompt, form) {
  const blank = form
    ? '<strong class="c-blank filled">' + h(form) + '</strong>'
    : '<span class="c-blank" aria-label="空格">______</span>';
  return prompt.split('___').map(h).join(blank);
}

function selectionChoices(task, item, result) {
  return '<div class="c-options" aria-label="候选选项">' + task.options.map(option => {
    const correct = option.value === item.bankWord;
    const style = result ? (correct ? 'right' : result.value === option.value ? 'wrong' : 'muted-choice') : '';
    return '<button class="c-option ' + (task.mode === 1 ? 'meaning ' : 'english ') + style +
      '" data-selection-option="' + h(option.value) + '"' + (result ? ' disabled' : '') + '>' +
      h(option.label) + (result && correct ? ' <span aria-hidden="true">✓</span>' : '') + '</button>';
  }).join('') + '</div>';
}

function originalSegments(item) {
  return '<div class="r25-original"><div class="r25-original-head"><b>原题分段</b><span>' +
    h(item.sourceUnitId) + ' · ' + item.sourceNumber + '</span></div>' +
    item.originalSegments.map(part => '<div class="r25-segment">' + selectionPrompt(part, item.originalForm) + '</div>').join('') +
    '<div class="r25-translation">' + h(item.originalZh) + '</div></div>';
}

function renderSelectionSummary(session, reading) {
  const scored = session.results.filter(result => !result.review);
  const correct = scored.filter(result => result.correct);
  const independent = correct.filter(result => !result.assisted).length;
  const review = session.results.length - scored.length;
  el('result').innerHTML = '<div class="result c-summary"><div><div class="score">' + correct.length +
    ' / ' + scored.length + '</div><small>' + (reading ? '原题练习选词正确' : '本轮选词正确') +
    '</small></div><div><b>' + independent + '</b><small>' + (reading ? '未先看答案正确' : '无词义提示正确') +
    '</small>' + (review ? '<small>' + review + ' 道待核对单列</small>' : '') + '</div></div>';
  el('content').innerHTML = '<section class="panel c-review"><h3>本关回顾</h3>' + session.results.map(result => {
    const item = (reading ? sourceReading : phrases).get(result.id);
    const english = reading ? selectionPrompt(item.shortPrompt, item.shortForm) : h(item.phraseEn);
    const note = result.review ? '原题待核对' : reading ? (result.assisted ? '先读后填' : '直接试填') : '';
    return '<div class="c-review-row"><span class="' + (result.correct ? 'c-ok' : 'c-no') + '">' +
      (result.review ? '?' : result.correct ? '✓' : '↻') + '</span><div><b>' + h(item.bankWord) +
      '</b> <span class="c-meaning-inline">' + h(item.targetZh) + '</span><div class="c-review-en">' + english +
      '</div><div class="c-translation">' + h(reading ? item.shortZh : item.phraseZh) + '</div>' +
      (note ? '<small class="muted">' + note + '</small>' : '') + '</div></div>';
  }).join('') + '</section>';
  el('actions').innerHTML = '<div class="right-actions"><button class="btn" id="repeat">再练本关</button>' +
    stageContinueButton('继续练习') + '</div>';
}

function previousPhraseFeedback(result) {
  if (!result) return '';
  const item = phrases.get(result.id);
  const status = result.correct ? '正确' : result.skipped ? '已跳过，稍后重练' : '答错，稍后重练';
  return '<div class="c-feedback ' + (result.correct ? 'good' : 'learn') +
    '" role="status"><div class="c-fb-top"><b>上一题 · ' + status + '</b><span>' +
    h(item.bankWord) + ' · ' + h(item.targetZh) + '</span></div><div class="c-fb-en">' +
    h(item.phraseEn) + '</div><div class="c-translation">' + h(item.phraseZh) + '</div></div>';
}

function renderSelectionQuestion(session, reading) {
  const task = session.tasks[session.index];
  const item = (reading ? sourceReading : phrases).get(task.id);
  const position = reading ? '第 ' + (session.index + 1) + ' / ' + session.tasks.length + ' 题' : '本轮搭配';
  const review = reading && item.sourceAnswerStatus === 'review'
    ? '<div class="r25-alert">建议答案，原题待核对</div>' : '';
  if (session.phase === 'read') {
    el('content').innerHTML = '<section class="panel r25-card"><div class="r25-top"><span>' + position +
      '</span><span>' + h(item.sourceUnitId) + ' · 原题 ' + item.sourceNumber + '</span></div>' + review +
      '<div class="r25-section"><span class="r25-label">先看缩句</span><div class="r25-en">' +
      selectionPrompt(item.shortPrompt, item.shortForm) + '</div><div class="r25-translation">' + h(item.shortZh) +
      '</div></div>' + originalSegments(item) + '<div class="r25-focus"><b>' + h(item.bankWord) + '</b> ' +
      h(item.targetZh) + '<div>' + h(item.explanationZh) + '</div></div></section>';
    el('actions').innerHTML = '<div class="right-actions"><button class="btn primary c-next" id="selectionStart">' +
      '试填短句 ›</button></div>';
    return;
  }
  const result = session.phase === 'feedback' ? session.results.at(-1) : null;
  const sense = !reading && task.mode === 1;
  const hint = result ? '' : reading
    ? '<button class="c-link" id="selectionRead">看原句与词义</button>'
    : task.mode === 3 && !session.assisted ? '<button class="c-link" id="selectionHint">看词义提示</button>' : '';
  const cue = !reading && !result && (task.mode === 2 || session.assisted)
    ? '<div class="c-cue"><small>目标词义</small><b>' + h(item.targetZh) + '</b></div>' : '';
  const question = sense
    ? '<div class="c-word-zone"><div class="c-word">' + h(item.bankWord) +
      '</div><div class="c-word-label">选择这个词的教材常用义</div></div>'
    : cue + '<div class="c-prompt">' + selectionPrompt(reading ? item.shortPrompt : item.prompt,
      result ? (reading ? item.shortForm : item.answerForm) : null) + '</div>';
  const feedback = result ? '<div class="c-feedback ' + (result.correct ? 'good' : 'learn') +
    '" role="status"><div class="c-fb-top"><b>' +
    (result.skipped ? '认识一下' : result.correct ? (review ? '✓ 与建议答案匹配' : '✓ 正确') : '↻ 再理解一次') +
    '</b><span>' + h(item.bankWord) + ' · ' + h(item.targetZh) + '</span></div>' +
    (sense ? '<div class="c-fb-en">' + h(item.phraseEn) + '</div>' : '') +
    '<div class="c-translation">' + h(reading ? item.shortZh : item.phraseZh) + '</div>' +
    (reading ? '<div class="r25-focus-detail">' + h(item.explanationZh) + '</div>' : '') + '</div>' +
    (reading ? originalSegments(item) : '') : '';
  el('content').innerHTML = '<section class="panel c-card"><div class="c-cardtop"><span>' + position +
    '</span>' + hint + '</div>' + review + question + selectionChoices(task, item, result) + (reading ? feedback : previousPhraseFeedback(session.lastResult)) + '</section>';
  const status = result ? '已记录' : reading ? (session.assisted ? '本题先看过答案' : '直接试填') : '';
  el('actions').innerHTML = '<span class="smalltext">' + status + '</span><div class="right-actions">' +
    (result ? '<button class="btn primary c-next" id="selectionNext">' +
      (session.index === session.tasks.length - 1 ? '查看本关' : '下一题 ›') + '</button>'
      : '<button class="btn c-next" id="selectionSkip">不会 / 看答案</button>') + '</div>';
}

function renderSelection(session) {
  const reading = session.level === 2.5;
  const task = session.tasks?.[session.index];
  const ended = session.kind === 'cycle-end';
  const scopes = [['all', reading ? '全部单元 · 89 道可见原题' : '全部单元 · 107 个搭配'],
    ...DATA.units.map(unit => [unit.id, unit.id + ' · ' + unit.title])];
  if (!reading) scopes.push(['supp', '补充词汇']);
  const modebar = reading ? '' : '<div class="c-modebar" aria-label="LV2 难度">' +
    phraseModes.map((label, mode) => '<button data-phrase-mode="' + mode + '" class="' +
      (mode === phraseMode ? 'active' : '') + '" aria-pressed="' + (mode === phraseMode) + '">' + label + '</button>').join('') +
    '</div>';
  const title = ended ? '' : session.submitted ? '本关回顾' : reading
    ? (session.phase === 'read' ? '理解原题' : '短句试填')
    : 'LV2.' + task.mode + ' · ' + phraseModes[task.mode];
  el('toolbar').innerHTML = '<div class="c-head"><h1>' + (reading ? '原题语境' : '词义与搭配') +
    '</h1>' + (ended ? '' : '<button class="btn small ghost" id="newRound">' + (reading ? '换一关' : '换题') +
    '</button>') + '</div><div class="control">' +
    '<select id="filter" aria-label="训练范围">' + scopes.map(([value, label]) => '<option value="' +
      h(value) + '"' + (session.filter === value ? ' selected' : '') + '>' + h(label) + '</option>').join('') +
    '</select></div>' + modebar + (title ? '<div class="c-session"><b>' + (reading ? 'LV2.5 · ' : '') + title + '</b></div>' : '');
  if (ended) renderStageEnd(session);
  else {
    if (reading) {
      el('progressFill').style.width = session.results.length / session.tasks.length * 100 + '%';
      el('progressCount').innerHTML = '<b>' + session.results.length + '</b> / ' + session.tasks.length;
    }
    el('result').replaceChildren();
    if (session.submitted) renderSelectionSummary(session, reading);
    else renderSelectionQuestion(session, reading);
  }
  observeDock();
  el('localInfo').textContent = '专项练习记录：' + records.length + ' 条，保存在本机。';
}

document.addEventListener('click',e=>{const b=e.target.closest('button');if(!b||b.disabled)return;const d=b.dataset;if(d.phraseMode!==undefined){selectPhraseMode(Number(d.phraseMode));return;}
 if(d.selectionOption){answerSelection(d.selectionOption);return;}
 if(b.id==='selectionSkip'){answerSelection(null,true);return;}
 if(b.id==='selectionNext'){nextSelectionItem();return;}
 if(b.id==='nextStageCycle'){startNextStageCycle();return;}
 if(b.id==='selectionStart'){selectionAssist('start');return;}
 if(b.id==='selectionRead'){selectionAssist('read');return;}
 if(b.id==='selectionHint'){selectionAssist('hint');return;}
 if(d.lv){setStage(+d.lv);return;}if(d.side){matchPick(d.side,d.word);return;}if(d.jump){jumpTo(d.jump);return;}if(d.blank){pickBlank(d.blank);return;}if(d.option){choose(d.option);return;}if(d.hint){let s=S();s.hintOpen[d.hint]=!s.hintOpen[d.hint];if(s.hintOpen[d.hint])s.hintUsed[d.hint]=true;render();return;}if(b.id==='toggleBank'){let s=S();s.bankCollapsed=!s.bankCollapsed;render();return;}if(b.id==='prevQuestion'){navigateStep(-1);return;}if(b.id==='nextQuestion'){navigateStep(1);return;}if(b.id==='nextCycle'){startNextMatchCycle();return;}if(b.id==='allRemaining'){changeFilter('all');return;}if(b.id==='newRound'){newRound();return;}if(b.id==='nextBlank'){moveNext(S());return;}if(b.id==='clearAnswer'){clearAnswer();return;}if(b.id==='rootReset'){changeForm(S().answers[S().active].root);render();return;}if(b.id==='submit'){submit();return;}if(b.id==='repeat'){repeat();return;}if(b.id==='advance'){newRound(false);return;}if(b.id==='submitReading'){submitReading();return;}if(b.id==='exportLog'){exportLog();return;}if(b.id==='clearLog'&&confirm('清空本机的专项练习和配对进度？')){records=[];matchCycle={number:1,matched:new Set()};states={};try{localStorage.removeItem(STORAGE);localStorage.removeItem(STAGE_CYCLE_STORAGE)}catch(e){}stageCycles=loadStageCycles(false);saveMatchCycle();saveStageCycles();render();toast('已清空专项记录');}});
document.addEventListener('change',e=>{if(e.target.id==='filter'){changeFilter(e.target.value);return;}if(e.target.name==='rc'){S().readingChoice=Number(e.target.value);render();}});
document.addEventListener('input',e=>{if(e.target.id==='formInput')changeForm(e.target.value);});
document.addEventListener('keydown',e=>{if(e.target.id==='formInput'&&e.key==='Enter'){e.preventDefault();navigateStep(1);}});
if(typeof window.addEventListener==='function'){window.addEventListener('resize',syncDock);window.visualViewport?.addEventListener('resize',syncDock);}
render();
