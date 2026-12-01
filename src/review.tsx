import {reviewReturnAction} from './review-shortcuts.js';
import {ReviewAnswerSpeech,prepareReviewAnswerAudio,prefetchReviewAnswerAudio} from './review-answer-speech.js';
import {React,call} from './runtime.js';
import {currentLanguage} from './languages.js';
const {useState,useEffect,useRef}=React;
type Question={id:string;sense_id:string;prompt:string;draft:string;hints:number;started:number;hint_meaning?:string;hint_first?:string;pending?:boolean;verdict?:string;answer?:string;meaning?:string;context_meaning?:string;first_answer?:string;revealed?:number;judgment?:{explanation:string;cached?:boolean;usage?:{total_tokens?:number}}};
type Card={sense_id:string;lemma:string;meaning:string;enabled:number;due:number;reps:number};
type AutoPreview={qualifying:number;pending:number;paused:number};
type Dashboard={daily_new_limit:number;auto_settings:{auto_enabled:number;min_links:number;daily_new_limit:number};auto_preview:AutoPreview;auto_added?:number;stats:{total:number;active:number;due:number;new:number};today:{completed:number;recalled:number;new_completed:number};cards:Card[]};
const timezone=()=>({timezone_offset:new Date().getTimezoneOffset()});
function date(t:number){return t?new Date(t*1000).toLocaleString(): '尚未开始';}
export function ReviewEnroll({id}:{id:string}){
 const [saved,setSaved]=useState(false);const [error,setError]=useState('');const [busy,setBusy]=useState(false);
 useEffect(()=>{setSaved(false);setError('');},[id]);
 return <span><button type="button" className="quiet" disabled={busy||saved} onClick={()=>{setBusy(true);setError('');void call('review_enroll',{sense_id:id}).then(()=>setSaved(true),e=>setError(String(e))).finally(()=>setBusy(false));}}>{saved?'已加入复习':busy?'正在加入…':'加入填空复习'}</button>{error&&<small role="alert">{error}</small>}</span>;
}
export function ReviewPage({ai}:{ai?:{endpoint:string;model:string}}){
 const [data,setData]=useState<Dashboard|null>(null);const [question,setQuestion]=useState<Question|null>(null);const [answer,setAnswer]=useState('');
 const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [notice,setNotice]=useState('');const [manage,setManage]=useState(false);
 const [autoEnabled,setAutoEnabled]=useState(true);const [minLinks,setMinLinks]=useState('3');const [preview,setPreview]=useState<AutoPreview|null>(null);const [dailyLimit,setDailyLimit]=useState('10');
 const [override,setOverride]=useState<'accept'|'reject'|undefined>();const [history,setHistory]=useState<{lemma:string;rows:any[]}|null>(null);
 const taskLock=useRef(false);const generation=useRef(0);const mounted=useRef(true);const started=useRef(Date.now());const input=useRef<HTMLInputElement>(null);
 useEffect(()=>{mounted.current=true;void refresh().catch(e=>setError(String(e)));return()=>{mounted.current=false;generation.current++;};},[]);
 useEffect(()=>{if(question&&!question.verdict)input.current?.focus();},[question?.id]);
 useEffect(()=>{
  if(!question)return;
  let cancel:(()=>void)|undefined;
  const timer=window.setTimeout(()=>{cancel=prefetchReviewAnswerAudio(question.id,ai);},0);
  return()=>{window.clearTimeout(timer);cancel?.();};
 },[question?.id,ai?.endpoint,ai?.model]);
 useEffect(()=>{if(data){setAutoEnabled(data.auto_settings.auto_enabled===1);setMinLinks(String(data.auto_settings.min_links));}},[data?.auto_settings.auto_enabled,data?.auto_settings.min_links]);
 useEffect(()=>{let active=true;setPreview(null);const min=Number(minLinks);if(!Number.isInteger(min)||min<1||min>100000)return;const timer=setTimeout(()=>{void call<AutoPreview>('review_auto_preview',{min_links:min}).then(value=>{if(active)setPreview(value);},()=>{});},250);return()=>{active=false;clearTimeout(timer);};},[minLinks,data?.stats.total]);
 useEffect(()=>{if(data)setDailyLimit(String(data.daily_new_limit));},[data?.daily_new_limit]);
 async function refresh(){const next=await call<Dashboard>('review_dashboard',timezone());if(mounted.current)setData(next);}
 async function task(action:()=>Promise<void>){if(busy||taskLock.current)return;taskLock.current=true;setBusy(true);setError('');try{await action();}catch(e){if(mounted.current)setError(String(e));}finally{taskLock.current=false;if(mounted.current)setBusy(false);}}
 async function next(){prepareReviewAnswerAudio();const q=await call<Question|null>('review_next',timezone());if(!mounted.current)return;setQuestion(q);setAnswer(q?.draft??'');setOverride(undefined);started.current=Date.now();if(!q)setNotice('当前没有可复习的题目。到期后再来，或加入新义项。');}
 async function submit(reveal=false){if(!question)return;prepareReviewAnswerAudio();const token=++generation.current;try{const q=await call<Question>('review_submit',{id:question.id,answer,reveal,elapsed_ms:Date.now()-started.current,...ai});if(mounted.current&&token===generation.current)setQuestion(q);}catch(error){const q=await call<Question|null>('review_next',timezone()).catch(()=>null);if(q&&mounted.current&&token===generation.current)setQuestion(q);throw error;}}
 async function finish(rating:number,remembered=false){if(!question)return;const result=await call<{due:number;rating:number}>('review_finish',{id:question.id,rating,remembered,override});if(!mounted.current)return;setNotice(`已记录 · 下次复习 ${date(result.due)}`);await refresh();await next();}
 const q=question;const accepted=q&&(override?override==='accept':['exact','accepted'].includes(q.verdict??''));
 useEffect(()=>{
  const keydown=(event:KeyboardEvent)=>{
   const target=event.target instanceof Element?event.target:null;
   const interactive=Boolean(target?.closest('input,textarea,select,button,a,[contenteditable]:not([contenteditable="false"]),[role="textbox"]'));
   const action=reviewReturnAction(event,{verdict:q?.verdict,accepted:Boolean(accepted),hints:q?.hints??0,revealed:q?.revealed,busy:busy||taskLock.current},interactive);
   if(!action)return;
   event.preventDefault();event.stopPropagation();void task(()=>finish(action.rating,action.remembered));
  };
  window.addEventListener('keydown',keydown,true);return()=>window.removeEventListener('keydown',keydown,true);
 },[q,accepted,busy,override]);
 const status=q?.verdict==='exact'?'原词正确':q?.verdict==='accepted'?'替代表达通过':q?.verdict==='changed'?'表达成立，但改变了原意':q?.verdict==='revealed'?'已查看答案':'这个答案不合适';
 return <main className="page manage review-page"><header className="sil-page-header"><h1>填空复习</h1><button type="button" disabled={busy} onClick={()=>setManage(!manage)}>{manage?'收起管理':'管理复习义项'}</button></header>
 <p className="muted">根据原文回想缺失的词或短语。合适的替代表达也可以通过。</p>
 {data&&<details className="review-auto"><summary>自动加入复习 · {data.auto_settings.auto_enabled?'已开启':'已关闭'} · 至少 {data.auto_settings.min_links} 处链接</summary>
 <form onSubmit={event=>{event.preventDefault();void task(async()=>{const result=await call<Dashboard>('review_auto_save',{auto_enabled:autoEnabled,min_links:Number(minLinks),...timezone()});if(mounted.current){setData(result);setPreview(result.auto_preview);setNotice(`自动加入设置已保存，本次新加入 ${result.auto_added??0} 个义项。`);}});}}>
 <label className="check"><input type="checkbox" checked={autoEnabled} disabled={busy} onChange={event=>setAutoEnabled(event.target.checked)}/>自动将符合条件的义项加入复习</label>
 <label>原文链接至少达到<input type="number" min={1} max={100000} step={1} required value={minLinks} disabled={busy} onChange={event=>setMinLinks(event.target.value)}/>处</label>
 {preview&&<p className="muted">符合条件 {preview.qualifying} 个，其中 {preview.pending} 个尚未加入、{preview.paused} 个已暂停。{!autoEnabled&&'当前选择关闭，保存后不会自动加入。'}</p>}
 <p className="muted">设置仅用于当前学习语言。已有义项和以后新增的链接都会检查；手动暂停的义项不会自动启用。关闭或提高门槛会保留已有进度。每日新学上限可在下方单独调整。</p>
 <button type="submit" disabled={busy||!Number.isInteger(Number(minLinks))||Number(minLinks)<1||Number(minLinks)>100000}>保存自动加入设置</button>
 </form></details>}
 {data&&<form className="review-daily" onSubmit={event=>{event.preventDefault();void task(async()=>{const result=await call<Dashboard>('review_daily_save',{daily_new_limit:Number(dailyLimit),...timezone()});if(mounted.current){setData(result);setNotice('每日新学上限已保存。');}});}}>
 <label>每天最多新学<input type="number" min={0} max={1000} step={1} required value={dailyLimit} disabled={busy} onChange={event=>setDailyLimit(event.target.value)}/>个义项</label><button type="submit" disabled={busy||dailyLimit.trim()===''||!Number.isInteger(Number(dailyLimit))||Number(dailyLimit)<0||Number(dailyLimit)>1000}>保存学习量</button>
 <small className="muted">设为 0 可暂停引入新义项。到期复习优先，不受新学上限影响；随时可以暂停继续。设置按学习语言保存。</small></form>}
 {data&&<div className="review-stats"><span>到期 <b>{data.stats.due??0}</b></span><span>待学 <b>{data.stats.new??0}</b></span><span>今天完成 <b>{data.today.completed??0}</b></span><span>今日新学 <b>{data.today.new_completed??0} / {data.daily_new_limit}</b></span></div>}
 {!q&&<section className="review-start"><button type="button" disabled={busy||!data?.stats.active} onClick={()=>void task(next)}>开始／继续复习</button><p className="muted">先复习到期义项，每天最多引入 {data?.daily_new_limit??10} 个新义项。目标保持率 90%。</p>
 {!data?.stats.total&&<p>可以在语义库展开义项后点击“加入填空复习”，或在管理中批量加入。</p>}</section>}
 {q&&<section className="review-question" aria-label="原文填空"><p className="review-passage" lang={currentLanguage().code}>{q.prompt}</p>
 {q.hints>=1&&<p className="review-hint">本句释义：{q.hint_meaning||'原文未保存本句释义'}</p>}{q.hints>=2&&<p className="review-hint">首字母：{q.hint_first}</p>}
 {!q.verdict?<><form onSubmit={event=>{event.preventDefault();void task(()=>submit());}}><label>填入词或短语<input ref={input} value={answer} maxLength={240} autoComplete="off" autoCapitalize="off" spellCheck={false} disabled={busy||q.pending} onChange={event=>setAnswer(event.target.value)} onBlur={()=>{if(!q.pending)void call('review_draft',{id:q.id,answer}).catch(()=>{});}}/></label>
 <div className="row"><button disabled={busy||!answer.trim()} type="submit">{busy?'正在判断…':q.pending?'重试判断':'提交答案'}</button><button type="button" className="quiet" disabled={busy||q.pending||q.hints>=2} onClick={()=>void task(async()=>setQuestion(await call<Question>('review_hint',{id:q.id})))}> {q.hints===0?'提示：本句释义':'提示：首字母'}</button><button type="button" className="quiet" disabled={busy} onClick={()=>void task(()=>submit(true))}>{q.pending?'放弃判断，查看答案':'想不起来，查看答案'}</button></div></form>
 {q.pending&&<p className="muted">首次答案已保存，尚未完成判断。可重试；失败不会计为答错。</p>}{!ai&&<p className="muted">原词答案可直接判断；不同答案需要先在设置中配置 AI。</p>}
 <button type="button" className="quiet" disabled={busy} onClick={()=>void task(async()=>{await call('review_draft',{id:q.id,answer});setQuestion(null);})}>暂停，稍后继续</button>
 </>:<div className="review-feedback"><h2>{status}</h2><p>你的答案：<b>{q.first_answer||'未作答'}</b></p>{q.first_answer&&<p lang={currentLanguage().code}>你的版本：{q.prompt.replace('＿＿＿＿',q.first_answer)}</p>}<p lang={currentLanguage().code}>原文：{q.prompt.replace('＿＿＿＿',q.answer??'')}</p><p>原文答案：<b lang={currentLanguage().code}>{q.answer}</b> <ReviewAnswerSpeech key={q.id} id={q.id} answer={q.answer??''} ai={ai}/></p><p>通用释义：{q.meaning}</p>{q.context_meaning&&<p>本句释义：{q.context_meaning}</p>}
 {q.judgment&&<><p>{q.judgment.explanation}</p><small className="muted">{q.judgment.cached?'已使用缓存判定':`AI 判定${q.judgment.usage?.total_tokens!=null?' · '+q.judgment.usage.total_tokens.toLocaleString()+' tokens':''}`}</small><div className="row"><button type="button" className="quiet" disabled={busy} onClick={()=>setOverride(accepted?'reject':'accept')}>{accepted?'判断有误，这个答案不合适':'判断有误，我认为可以通过'}</button>{override&&<small>将记录你的修正，保留原 AI 判定。</small>}</div></>}
 {(q.hints>0||q.revealed===1)&&<p className="muted">本次使用过提示或查看过答案，将较早再次练习。</p>}
 <div className="row">{accepted&&q.hints===0&&!q.revealed?(q.verdict==='exact'?<><button disabled={busy} onClick={()=>void task(()=>finish(2,true))}>想起来很费力</button><button disabled={busy} aria-keyshortcuts="Enter" title="Return / Enter" onClick={()=>void task(()=>finish(3,true))}>记得，下一题 ↵</button><button disabled={busy} onClick={()=>void task(()=>finish(4,true))}>很熟</button></>:<><button disabled={busy} onClick={()=>void task(()=>finish(3,true))}>原词也记得，下一题</button><button disabled={busy} aria-keyshortcuts="Enter" title="Return / Enter" onClick={()=>void task(()=>finish(3,false))}>原词没想起，稍后再练 ↵</button></>):<button disabled={busy} aria-keyshortcuts="Enter" title="Return / Enter" onClick={()=>void task(()=>finish(3,false))}>记住了，稍后再练 ↵</button>}</div></div>}
 </section>}
 {notice&&<p role="status">{notice}</p>}{error&&<p role="alert">{error}</p>}
 {manage&&<section className="review-management"><h2>复习义项</h2><button type="button" disabled={busy} onClick={()=>void task(async()=>{const r=await call<{count:number}>('review_enroll',{all:true});setNotice(`已加入／启用 ${r.count} 个有原文链接的义项`);await refresh();})}>加入当前语言的全部可复习义项</button>
 <p className="muted">暂停会保留历史和间隔；重新启用后继续。没有可挖空原文的义项不会加入。</p><ul>{data?.cards.map(c=><li key={c.sense_id}><div><b>{c.lemma}</b> · {c.meaning}<small className="muted">{c.enabled?'复习中':'已暂停'} · {c.reps} 次 · {date(c.due)}</small></div><div className="row"><button disabled={busy} onClick={()=>void task(async()=>{await call('review_enable',{sense_id:c.sense_id,enabled:!c.enabled});if(q?.sense_id===c.sense_id)setQuestion(null);await refresh();})}>{c.enabled?'暂停':'启用'}</button><button disabled={busy} onClick={()=>void task(async()=>setHistory({lemma:c.lemma,rows:await call<any[]>('review_history',{sense_id:c.sense_id})}))}>记录</button></div></li>)}</ul></section>}
 {history&&<section className="review-history"><h2>{history.lemma} · 最近记录</h2><button className="quiet" onClick={()=>setHistory(null)}>收起</button>{!history.rows.length&&<p>尚无作答记录。</p>}{history.rows.map(r=><article key={r.id}><p>{date(r.started)} · {r.rating===1?'需要再练':r.rating?'回想成功':'未完成／未评分'}</p><p>{r.prompt}</p><p>首次答案：{r.first_answer??'尚未提交'} · 原词：{r.answer} · 提示 {r.hints} 次</p>{r.override&&<p>用户修正：{r.override==='accept'?'答案可接受':r.override==='reject'?'答案不合适':'暂停了本题'}</p>}{r.due_after&&<p>安排复习：{date(r.due_after)}</p>}</article>)}</section>}
 </main>;
}
