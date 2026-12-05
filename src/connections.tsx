import {SenseNotes} from './sense-notes.js';
import type {SensePosFields} from './sense-pos.js';
import type {OriginsFields} from './origins-data.js';
import {React,ReactDOM,call} from './runtime.js';
import {currentLanguage} from './languages.js';
import type {ReactNode} from 'react';
const {useState,useEffect,useRef}=React;
export type LinkedSense=OriginsFields & SensePosFields & {id:string;group_id:string;lemma:string;meaning:string};
type Config={endpoint:string;model:string};
type Kind='synonym'|'antonym'|'family'|'root'|'spelling'|'sound';
const kinds:{id:Kind;name:string}[]=[{id:'synonym',name:'近义词'},{id:'antonym',name:'反义词'},{id:'family',name:'词族'},{id:'root',name:'同根词'},{id:'spelling',name:'拼写相似'},{id:'sound',name:'读音相似'}];
type Relation={target_id:string;kind:Kind;lemma:string;meaning:string;note:string;entry_part_of_speech?:string|null;score?:number};
type Wordlist={id:string;name:string;description:string;count:number};
type Links={id:string;document_id:string;title:string;surface?:string;context:string;context_meaning?:string|null;learning?:string|null};
type Data={sense:LinkedSense;relations:Relation[];lists:Wordlist[];memberships:{wordlist_id:string}[];links:Links[]};
type Shared={ai?:Config;revision:number;onChanged:()=>void;openSense:(id:string)=>void;busy?:boolean;viewGraph?:(id:string)=>void;preferredContextId?:string;readingSelection?:{document_id:string;start:number;end:number;surface:string}};

function SenseSearch({exclude='',selected,choose,disabled=false}:{exclude?:string;selected?:string;choose:(sense:LinkedSense)=>void;disabled?:boolean}) {
  const [query,setQuery]=useState('');const [rows,setRows]=useState<LinkedSense[]>([]);const [error,setError]=useState('');const [loading,setLoading]=useState(false);
  useEffect(()=>{let active=true;setLoading(true);const timer=setTimeout(()=>{
    void call<LinkedSense[]>('relation_search',{q:query,exclude}).then(rows=>{if(active){setRows(rows);setError('');setLoading(false);}},error=>{if(active){setError(String(error));setLoading(false);}});
  },200);return ()=>{active=false;clearTimeout(timer);};},[query,exclude]);
  return <div className="sense-search"><label>搜索已收录义项<input type="search" value={query} maxLength={200} placeholder="输入词或释义" disabled={disabled} onChange={event=>setQuery(event.target.value)}/></label>
    {loading && <small role="status">正在查找…</small>}{error && <p role="alert">{error}</p>}
    <div className="sense-search-results">{rows.map(row=><button type="button" key={row.id} aria-pressed={selected===row.id} disabled={disabled} onClick={()=>choose(row)}><b lang={currentLanguage().code}>{row.lemma}</b> · {row.meaning}</button>)}</div>
    {!loading && !rows.length && <p className="muted">未找到已收录义项。请先在阅读器收录该词。</p>}
    {rows.length===60 && <small>显示前 60 项，可继续输入缩小范围。</small>}
  </div>;
}

function RelationCopy({sense,kind,disabled,revision,copied}:{sense:LinkedSense;kind:Kind;disabled:boolean;revision:number;copied:()=>Promise<void>}){
  const [source,setSource]=useState<LinkedSense|null>(null);const [rows,setRows]=useState<Relation[]>([]);const [selected,setSelected]=useState<string[]>([]);
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [loaded,setLoaded]=useState(false);
  useEffect(()=>{
    if(!source)return;let active=true;setBusy(true);setError('');setLoaded(false);setRows([]);setSelected([]);
    void call<{rows:Relation[]}>('relation_copy_preview',{id:sense.id,source_id:source.id,kind}).then(result=>{
      if(active){setRows(result.rows);setSelected(result.rows.map(row=>row.target_id));setLoaded(true);}
    },error=>{if(active)setError(String(error));}).finally(()=>{if(active)setBusy(false);});
    return ()=>{active=false;};
  },[source?.id,sense.id,kind,revision]);
  return <div className="connection-add"><p>选择来源义项，复制它的「{kinds.find(item=>item.id===kind)?.name}」关联。</p>
    <SenseSearch exclude={sense.id} selected={source?.id} choose={setSource} disabled={disabled || busy}/>
    {source && <p>来源：<b>{source.lemma}</b> · {source.meaning}</p>}
    {busy && <p role="status">正在处理…</p>}
    {loaded && !rows.length && <p>没有可新增的关联：已排除当前义项自身和已有项。</p>}
    {rows.length>0 && <><p>可加入 {rows.length} 项，默认全选，可逐项取消。</p>
      <div className="row"><button type="button" disabled={disabled || busy} onClick={()=>setSelected(rows.map(row=>row.target_id))}>全选</button>
      <button type="button" disabled={disabled || busy} onClick={()=>setSelected([])}>取消全选</button></div>
      {rows.map(row=><label className="relation-choice" key={row.target_id}><input type="checkbox" disabled={disabled || busy} checked={selected.includes(row.target_id)}
        onChange={event=>setSelected(previous=>event.target.checked?[...previous,row.target_id]:previous.filter(id=>id!==row.target_id))}/><span><b>{row.lemma}</b> · {row.meaning}</span></label>)}
      <button type="button" className="primary" disabled={disabled || busy || !selected.length} onClick={()=>void (async()=>{
        setBusy(true);setError('');
        try{await call('relation_copy',{id:sense.id,source_id:source!.id,kind,target_ids:selected});await copied();}
        catch(error){setError(String(error));}finally{setBusy(false);}
      })()}>加入所选 {selected.length} 项</button>
    </>}
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function ConnectionsPanel(props:Shared & {sense:LinkedSense;defaultOpen?:boolean}) {
  const [open,setOpen]=useState(Boolean(props.defaultOpen));
  return <div className="connections-panel"><button type="button" className="quiet" aria-expanded={open} onClick={()=>setOpen(!open)}>词项关联与自定义词单 {open?'▾':'▸'}</button>
    {props.viewGraph && <button type="button" className="quiet connection-graph-link" onClick={()=>props.viewGraph!(props.sense.id)}>关系图 ↗</button>}
    {open && <ConnectionsEditor key={props.sense.id} {...props}/>}
  </div>;
}

function ConnectionsEditor({sense,ai,revision,onChanged,openSense,busy:externalBusy,preferredContextId,readingSelection}:Shared & {sense:LinkedSense}) {
  const [dragging,setDragging]=useState<string|null>(null);const [dragOver,setDragOver]=useState<string|null>(null);
  const pointerDrag=useRef<{id:string;pointer:number;x:number;y:number;over:string;moved:boolean}|null>(null);
  const relationList=useRef<HTMLUListElement>(null);

  const [data,setData]=useState<Data|null>(null);const [kind,setKind]=useState<Kind>('synonym');const [busy,setBusy]=useState(false);const [error,setError]=useState('');
  const [copying,setCopying]=useState(false);const [adding,setAdding]=useState(false);const [comparing,setComparing]=useState<string|null>(null);const [contextId,setContextId]=useState('');const [analysis,setAnalysis]=useState<{text:string;tokens?:number}|null>(null);
  const [newList,setNewList]=useState('');const [choices,setChoices]=useState<Relation[]|null>(null);const [selected,setSelected]=useState<string[]>([]);
  const [scanning,setScanning]=useState(false);const [scanned,setScanned]=useState(0);const [tokens,setTokens]=useState(0);const [unknown,setUnknown]=useState(false);const [message,setMessage]=useState('');
  const [pending,setPending]=useState<{cursor:string;follow:boolean}[]>([]);
  const [previewMode,setPreviewMode]=useState<'generated'|'scan'|'local'>('generated');
  const [sourcePos,setSourcePos]=useState<string|null|undefined>(undefined);
  const [generated,setGenerated]=useState<{cached:boolean;generated_count:number;matched_words:number;pos_filtered?:number;unmatched:string[]}|null>(null);

  const [comparisonIds,setComparisonIds]=useState<string[]>([]);const stopped=useRef(false);const generation=useRef(0);const writing=useRef(false);
  useEffect(()=>{let active=true;void call<Data>('sense_connections',{id:sense.id}).then(value=>{if(active)setData(value);},error=>{if(active)setError(String(error));});return ()=>{active=false;};},[sense.id,revision]);
  useEffect(()=>{stopped.current=true;generation.current++;if(!writing.current)setBusy(false);setScanning(false);setPending([]);setGenerated(null);setSourcePos(undefined);setChoices(null);setSelected([]);setComparing(null);setAnalysis(null);},[sense.id,sense.meaning,preferredContextId,readingSelection?.document_id,readingSelection?.start,readingSelection?.end]);
  useEffect(()=>()=>{stopped.current=true;generation.current++;},[]);
  const disabled=Boolean(externalBusy || busy || scanning);
  const allSynonyms=[...(data?.relations.filter(row=>row.kind==='synonym') ?? []),...(kind==='synonym' ? choices ?? [] : [])].filter((row,index,rows)=>rows.findIndex(item=>item.target_id===row.target_id)===index);
  async function mutate(action:()=>Promise<unknown>) {
    if(writing.current)return;writing.current=true;setBusy(true);setError('');
    try {await action();setData(await call<Data>('sense_connections',{id:sense.id}));onChanged();}
    catch(error){setError(String(error));}finally{writing.current=false;setBusy(false);}
  }
  async function reorder(from:string,to:string) {
    if(disabled || from===to || !data)return;
    const ids=data.relations.filter(row=>row.kind===kind).map(row=>row.target_id);
    const start=ids.indexOf(from),end=ids.indexOf(to);if(start<0 || end<0)return;
    ids.splice(start,1);ids.splice(end,0,from);
    setDragging(null);setDragOver(null);
    await mutate(()=>call('relation_reorder',{id:sense.id,kind,target_ids:ids}));
  }
  async function analyze(ids=comparisonIds,chosenContext=contextId) {
    if(!ai || (!chosenContext && !readingSelection) || !ids.length)return;
    setBusy(true);setError('');setAnalysis(null);const request=generation.current;let text='';let total=0;let reported=true;
    try {
      for(let at=0;at<ids.length;at+=6){
        const result=await call<{comparisons:{target_id:string;lemma:string;analysis:string}[];usage?:{total_tokens?:number}|null}>('relation_compare_all',{...ai,id:sense.id,context_id:chosenContext,reading_selection:readingSelection,target_ids:ids.slice(at,at+6)});
        if(request!==generation.current)return;
        text+=(text?'\n\n':'')+result.comparisons.map(row=>row.lemma+'\n'+row.analysis).join('\n\n');
        if(typeof result.usage?.total_tokens==='number')total+=result.usage.total_tokens;else reported=false;
        setAnalysis({text:`已分析 ${Math.min(at+6,ids.length)} / ${ids.length} 个近义词\n\n`+text,tokens:reported?total:undefined});
      }
    }catch(error){if(request===generation.current)setError(String(error));}finally{if(request===generation.current)setBusy(false);}
  }
  async function generate(refresh=false){
    if(!ai)return;
    setBusy(true);setError('');setPreviewMode('generated');setChoices([]);setSelected([]);setPending([]);setGenerated(null);setSourcePos(undefined);setTokens(0);setUnknown(false);setMessage('正在生成候选并匹配本地词库…');
    const request=++generation.current;
    try{
      const result=await call<{choices:Relation[];cached:boolean;generated_count:number;matched_words:number;pos_filtered?:number;source_entry_part_of_speech?:string|null;unmatched:string[];usage?:{total_tokens?:number}|null}>('relation_generate',{...ai,id:sense.id,kind,refresh});
      if(generation.current!==request)return;
      if(result.choices.some(row=>row.kind!==kind))throw new Error('返回的关联类型与当前请求不一致，请重试。');
      setChoices(result.choices);setGenerated(result);setSourcePos(result.source_entry_part_of_speech ?? null);
      if(result.cached){setTokens(0);setMessage('已使用缓存候选重新匹配当前词库，本次未调用 AI。');}
      else{if(typeof result.usage?.total_tokens==='number')setTokens(result.usage.total_tokens);else setUnknown(true);setMessage('AI 候选已生成并缓存；以下为匹配到的已有义项，请勾选后加入。');}
    }catch(error){if(generation.current===request){setError(String(error));setMessage('推荐未完成，可重新请求。');}}
    finally{if(generation.current===request)setBusy(false);}
  }
  async function recommend(resume=false) {
    setGenerated(null);setPreviewMode(kind==='spelling' || kind==='sound'?'local':'scan');
    setError('');setMessage('');
    if(!resume){setSourcePos(undefined);setChoices([]);setSelected([]);setScanned(0);setTokens(0);setUnknown(false);setPending([]);}
    if(kind==='spelling' || kind==='sound') {
      setBusy(true);const request=++generation.current;try {const result=await call<{choices:Relation[];hint:string}>('relation_similar',{id:sense.id,kind});if(request!==generation.current)return;setChoices(result.choices);setMessage(result.hint);}catch(error){if(request===generation.current)setError(String(error));}finally{if(request===generation.current)setBusy(false);}return;
    }
    if(!ai)return;setScanning(true);stopped.current=false;const request=++generation.current;
    const queue=resume?[...pending]:[{cursor:'',follow:true}];const failed:{cursor:string;follow:boolean}[]=[];
    type Batch={source_entry_part_of_speech?:string|null;choices:Relation[];next:string|null;scanned:number;retryable_error?:string;usage?:{total_tokens?:number}|null};
    const usage=(result:Batch)=>{if(typeof result.usage?.total_tokens==='number')setTokens(count=>count+result.usage!.total_tokens!);else setUnknown(true);};
    try {
      while(queue.length && !stopped.current){
        const item=queue.shift()!;
        let result:Batch;
        try {
          result=await call<Batch>('relation_recommend',{...ai,id:sense.id,kind,cursor:item.cursor});
          if(generation.current!==request)return;usage(result);
          if(result.retryable_error){
            setMessage('本批返回格式异常，正在重试一次…');
            result=await call<Batch>('relation_recommend',{...ai,id:sense.id,kind,cursor:item.cursor});
            if(generation.current!==request)return;usage(result);
          }
        }catch(error){queue.unshift(item);throw error;}
        if(result.next && result.next<=item.cursor){queue.unshift(item);throw Error('推荐游标无效，请重试');}
        if(result.retryable_error){failed.push({cursor:item.cursor,follow:false});}
        else{
          setChoices(previous=>[...(previous ?? []),...result.choices].filter((row,index,rows)=>rows.findIndex(item=>item.target_id===row.target_id)===index));
          setScanned(count=>count+result.scanned);setSourcePos(result.source_entry_part_of_speech ?? null);
        }
        if(item.follow && result.next)queue.unshift({cursor:result.next,follow:true});
        setMessage(failed.length?`已记录 ${failed.length} 个异常批次，继续扫描后续候选…`:'正在检查后续候选…');
      }
      if(generation.current!==request)return;
      const remaining=[...failed,...queue];setPending(remaining);
      setMessage(remaining.length?`扫描尚未完成：${remaining.length} 个批次或后续范围待处理。已生成建议保留，可点击继续扫描。`:'已检查当前语言的全部候选，以下建议尚未保存。');
    }catch(error){if(generation.current===request){setPending([...failed,...queue]);setMessage('扫描尚未完成，已保留结果和进度，可点击继续扫描。');setError(String(error));}}
    finally{if(generation.current===request)setScanning(false);}
  }
  return <div className="connections-editor">
    <div role="group" aria-label="关联类型" className="connection-tabs">{kinds.map(item=><button type="button" key={item.id} disabled={disabled} aria-pressed={kind===item.id} onClick={()=>{
      stopped.current=true;generation.current++;setBusy(false);setScanning(false);
      setKind(item.id);setError('');setTokens(0);setUnknown(false);setCopying(false);setGenerated(null);setPending([]);setComparing(null);setAnalysis(null);setChoices(null);setSelected([]);setMessage('');setAdding(false);
    }}>{item.name} {data?.relations.filter(row=>row.kind===item.id).length || ''}</button>)}</div>
    {kind==='root' && <p className="muted">共享同一词根的词；拼写或意思相似不一定同根。</p>}
    {kind==='family' && <p className="muted">同一词的变化形式及相关派生词，例如 go / went / gone。</p>}
    {data ? <ul className={dragging?'relation-list relation-dragging':'relation-list'} ref={relationList}>{data.relations.filter(row=>row.kind===kind).map(row=><li key={row.target_id}
      data-relation-id={row.target_id} className={dragOver===row.target_id?'relation-drop-target':undefined}>
      <div className="relation-item"><span role="button" tabIndex={disabled?-1:0} aria-disabled={disabled} className="quiet relation-drag"
        aria-label={`拖动调整 ${row.lemma} 的顺序`} title="拖动排序；点击手柄后用上下方向键移动"
        onPointerDown={event=>{
          if(disabled || event.button!==0)return;
          event.preventDefault();event.stopPropagation();event.currentTarget.focus();
          event.currentTarget.setPointerCapture(event.pointerId);
          pointerDrag.current={id:row.target_id,pointer:event.pointerId,x:event.clientX,y:event.clientY,over:row.target_id,moved:false};
        }}
        onPointerMove={event=>{
          const drag=pointerDrag.current;if(!drag || drag.pointer!==event.pointerId)return;
          if(Math.hypot(event.clientX-drag.x,event.clientY-drag.y)<4 && !drag.moved)return;
          drag.moved=true;setDragging(drag.id);
          const target=document.elementFromPoint(event.clientX,event.clientY)?.closest<HTMLElement>('[data-relation-id]');
          if(target && relationList.current?.contains(target)){drag.over=target.dataset.relationId!;setDragOver(drag.over);}
        }}
        onPointerUp={event=>{
          const drag=pointerDrag.current;if(!drag || drag.pointer!==event.pointerId)return;
          pointerDrag.current=null;setDragging(null);setDragOver(null);
          if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
          if(drag.moved)void reorder(drag.id,drag.over);
        }}
        onPointerCancel={()=>{pointerDrag.current=null;setDragging(null);setDragOver(null);}}
        onKeyDown={event=>{
          if(event.key==='ArrowUp' || event.key==='ArrowDown'){
            event.preventDefault();event.stopPropagation();if(disabled)return;
            const rows=data.relations.filter(item=>item.kind===kind);const at=rows.findIndex(item=>item.target_id===row.target_id);
            const to=rows[at+(event.key==='ArrowUp'?-1:1)];if(to)void reorder(row.target_id,to.target_id);
          }
        }}>⠿</span><button type="button" className="quiet relation-target" onClick={()=>openSense(row.target_id)}><b>{row.lemma}</b> · {row.meaning} ↗</button>
      <button type="button" className="quiet relation-remove" aria-label={`解除与 ${row.lemma} 的关联`} title="解除关联" disabled={disabled} onClick={()=>void mutate(()=>call('relation_delete',{id:sense.id,target_id:row.target_id,kind}))}>×</button></div>
    </li>)}</ul> : <small>正在读取关联…</small>}
    <div className="relation-analysis-actions">{kind==='synonym' && allSynonyms.length>0 && <button type="button" disabled={disabled || Boolean((preferredContextId || readingSelection) && !ai)} onClick={()=>{
      const ids=allSynonyms.map(row=>row.target_id);const context=preferredContextId ?? data?.links[0]?.id ?? '';
      setComparing('all');setComparisonIds(ids);setContextId(context);setAnalysis(null);
      if(preferredContextId || readingSelection)void analyze(ids,context);
    }}>分析全部近义词 · {allSynonyms.length}</button>}</div>
    {comparing && <div className="relation-preview"><p>比较：{sense.lemma} 与 {comparing==='all' ? `全部 ${comparisonIds.length} 个近义词` : data?.relations.find(row=>row.target_id===comparing)?.lemma}</p>
      {!preferredContextId && !readingSelection && <label>选择原文语境<select value={contextId} disabled={disabled} onChange={event=>{setContextId(event.target.value);setAnalysis(null);}}>
        {!data?.links.length && <option value="">没有已链接原文</option>}
        {data?.links.map(link=><option key={link.id} value={link.id}>{link.title} · {link.context}</option>)}
      </select></label>}
      {(preferredContextId || readingSelection) && <small>使用当前选词的原文语境</small>}
      {!readingSelection && data?.links.find(link=>link.id===contextId) && <blockquote>{data.links.find(link=>link.id===contextId)!.context}</blockquote>}
      <div className="row"><button type="button" disabled={disabled || !ai || (!contextId && !readingSelection)} onClick={()=>void analyze()}>{busy?'正在分析…':analysis?'重新分析':'分析这段原文中的区别'}</button>
      <button type="button" disabled={disabled} onClick={()=>{setComparing(null);setAnalysis(null);}}>收起</button></div>
      {!ai && <small>请先在设置中配置 AI。</small>}
      {!readingSelection && !preferredContextId && !data?.links.length && <small>需要先为当前义项链接一段原文。</small>}
      {analysis && <div><p style={{whiteSpace:'pre-wrap'}}>{analysis.text}</p><small>{analysis.tokens===undefined?'模型未报告 token 用量':`已报告 ${analysis.tokens.toLocaleString()} token`}</small></div>}
    </div>}
    {data && !data.relations.some(row=>row.kind===kind) && <p className="muted">还没有{kinds.find(item=>item.id===kind)?.name}关联。</p>}
    <div className="row"><button type="button" disabled={disabled} onClick={()=>{setAdding(!adding);setCopying(false);}}>手动添加</button>
      <button type="button" disabled={disabled} aria-expanded={copying} onClick={()=>{setCopying(!copying);setAdding(false);}}>从其他词复制</button>
      <button type="button" disabled={disabled || (!ai && (kind==='synonym' || kind==='antonym' || kind==='family' || kind==='root'))} onClick={()=>void (kind==='spelling' || kind==='sound'?recommend():generate())}>{kind==='synonym' || kind==='antonym' || kind==='family' || kind==='root'?'AI 生成候选并匹配':'本地推荐相似词'}</button>
      {kind!=='spelling' && kind!=='sound' && <button type="button" disabled={disabled || !ai} onClick={()=>void recommend()}>补充查找（扫描词库）</button>}
      {!scanning && pending.length>0 && <button type="button" disabled={disabled} onClick={()=>void recommend(true)}>继续扫描 / 重试异常批次</button>}
      {scanning && <button type="button" onClick={()=>{stopped.current=true;setMessage('当前批次完成后停止。');}}>停止后续批次</button>}</div>
    {(kind==='synonym' || kind==='antonym' || kind==='family' || kind==='root') && <small className="muted">默认只把当前词及通用释义发给 AI，再在本地匹配词库；再次点击会使用缓存重新匹配。补充查找会将候选单词分批发给 AI 扫描。</small>}
    {copying && <RelationCopy key={sense.id+':'+kind} sense={sense} kind={kind} disabled={disabled} revision={revision} copied={async()=>{
      setData(await call<Data>('sense_connections',{id:sense.id}));setCopying(false);onChanged();
    }}/>}
    {adding && <div className="connection-add"><small>点击义项即可添加关联。</small><SenseSearch exclude={sense.id} choose={row=>void mutate(async()=>{
        await call('relation_save',{id:sense.id,rows:[{target_id:row.id,kind}]});setAdding(false);
      })} disabled={disabled}/></div>}
    {choices!==null && <div className="relation-preview">{previewMode==='generated' ? <p>{generated ? `生成 ${generated.generated_count} 个候选词 · 本地匹配 ${generated.matched_words} 个词 · 可加入 ${choices.length} 个义项${generated.pos_filtered ? ` · 排除 ${generated.pos_filtered} 个词性不符义项` : ''}`:busy?'正在生成候选…':'候选生成未完成'} · 本次已报告 {tokens.toLocaleString()} token{unknown?'（用量未报告）':''}</p> : previewMode==='scan' ? <p>{scanning?'正在检查': '已检查'} {scanned} 个候选词 · 已报告 {tokens.toLocaleString()} token{unknown?'（部分用量未报告）':''}</p> : <p>本地推荐 {choices.length} 项，不消耗 AI token。</p>}
      {previewMode==='generated' && generated && <><button type="button" disabled={disabled || !ai} onClick={()=>void generate(true)}>重新生成候选</button>
        {generated.unmatched.length>0 && <details><summary>未匹配到合适的已收录义项 · {generated.unmatched.length} 个候选</summary><p>{generated.unmatched.join('、')}</p></details>}</>}
      {sourcePos===null && previewMode!=='local' && <p className="muted">源词条尚未确认词条词性；候选会保留供核对，不能仅凭语境词性排除。</p>}
      {message && <p role="status">{message}</p>}{!choices.length && !scanning && !busy && !pending.length && <p>本次没有可加入的匹配义项（已排除自身和已有项），可以手动添加或补充查找。</p>}
      {choices.map(row=><label className="relation-choice" key={row.target_id}><input type="checkbox" checked={selected.includes(row.target_id)} disabled={disabled} onChange={event=>setSelected(previous=>event.target.checked?[...previous,row.target_id]:previous.filter(id=>id!==row.target_id))}/>
        <span><b>{row.lemma}</b> · {row.meaning}{previewMode!=='local' && <small>候选词性 · {row.entry_part_of_speech || '待确认'}</small>}<small>{row.note}</small></span></label>)}
      {choices.length>0 && <button type="button" className="primary" disabled={disabled || !selected.length} onClick={()=>void mutate(async()=>{
        await call('relation_save',{id:sense.id,rows:choices.filter(row=>selected.includes(row.target_id))});setChoices(null);setSelected([]);
      })}>加入 {selected.length} 条关联</button>}
    </div>}
    <details className="wordlist-memberships"><summary>加入自定义词单 {data?.memberships.length ? `· ${data.memberships.length}`:''}</summary>
      {data?.lists.map(list=><label className="check" key={list.id}><input type="checkbox" disabled={disabled} checked={data.memberships.some(row=>row.wordlist_id===list.id)} onChange={event=>void mutate(()=>call('wordlist_membership',{wordlist_id:list.id,sense_ids:[sense.id],remove:!event.target.checked}))}/>{list.name}</label>)}
      {!data?.lists.length && <p className="muted">还没有词单，可以先创建一个。</p>}
      <label>新词单名称<input value={newList} maxLength={80} disabled={disabled} placeholder="例如：蔬菜、表情" onChange={event=>setNewList(event.target.value)}/></label>
      <button type="button" disabled={disabled || !newList.trim()} onClick={()=>void mutate(async()=>{const id=await call<string>('wordlist_save',{name:newList});await call('wordlist_membership',{wordlist_id:id,sense_ids:[sense.id]});setNewList('');})}>创建并加入</button>
    </details>
    {error && <p role="alert">{error}</p>}
  </div>;
}

export function ConnectionsDialog({id,close,openDocument,renderGloss,renderLearning,...shared}:Shared & {id:string;close:()=>void;openDocument:(document:string,mark:string)=>void;renderGloss:(sense:LinkedSense)=>ReactNode;renderLearning?:(sense:LinkedSense,links:Links[])=>ReactNode}) {
  const dialog=useRef<HTMLDialogElement>(null);const [data,setData]=useState<Data|null>(null);const [error,setError]=useState('');
  useEffect(()=>{dialog.current?.showModal();},[]);
  useEffect(()=>{let active=true;setData(previous=>previous?.sense.id===id ? previous : null);setError('');void call<Data>('sense_connections',{id}).then(value=>{if(active)setData(value);},error=>{if(active)setError(String(error));});return ()=>{active=false;};},[id,shared.revision]);
  return ReactDOM.createPortal(<dialog className="sense-connections-dialog" ref={dialog} onCancel={event=>{event.preventDefault();close();}}>
    <div className="connection-dialog-heading"><h2>{data?.sense.lemma || '词项详情'}</h2><button type="button" aria-label="关闭词项详情" onClick={close}>×</button></div>
    {data && <><p>{data.sense.meaning}</p>{renderGloss(data.sense)}{renderLearning?.(data.sense,data.links)}<ConnectionsPanel key={id} {...shared} sense={data.sense} defaultOpen/>
      {data.links.length>0 && <details><summary>原文链接 · {data.links.length}</summary>{data.links.map(link=><div className="connection-context" key={link.id}>
        <button type="button" className="quiet" onClick={()=>{close();openDocument(link.document_id,link.id);}}>{link.title} ↗</button><p>{link.context}</p>{link.context_meaning && <small>{link.context_meaning}</small>}
      </div>)}</details>}</>}{error && <p role="alert">{error}</p>}
  </dialog>,document.body);
}

export function WordlistsPage({renderGloss,onBack,...shared}:Shared & {renderGloss:(sense:LinkedSense)=>ReactNode;onBack?:()=>void}) {
  const [lists,setLists]=useState<Wordlist[]>([]);const [selected,setSelected]=useState('');const [members,setMembers]=useState<LinkedSense[]>([]);
  const [createName,setCreateName]=useState('');const [name,setName]=useState('');const [description,setDescription]=useState('');const [editing,setEditing]=useState(false);const [confirm,setConfirm]=useState(false);
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [adding,setAdding]=useState(false);const [picked,setPicked]=useState<LinkedSense[]>([]);const [removing,setRemoving]=useState<string[]>([]);
  const active=lists.find(list=>list.id===selected);const lock=useRef(false);const disabled=Boolean(shared.busy || busy);
  useEffect(()=>{let current=true;void call<Wordlist[]>('wordlists').then(rows=>{if(current){setLists(rows);setSelected(previous=>rows.some(row=>row.id===previous)?previous:rows[0]?.id ?? '');}},error=>{if(current)setError(String(error));});return ()=>{current=false;};},[shared.revision]);
  useEffect(()=>{setMembers([]);setPicked([]);setRemoving([]);setAdding(false);setEditing(false);setConfirm(false);if(!selected)return;let current=true;
    void call<LinkedSense[]>('wordlist_members',{id:selected}).then(rows=>{if(current)setMembers(rows);},error=>{if(current)setError(String(error));});return ()=>{current=false;};
  },[selected]);
  useEffect(()=>{if(!selected)return;let current=true;void call<LinkedSense[]>('wordlist_members',{id:selected}).then(rows=>{if(current)setMembers(rows);},error=>{if(current)setError(String(error));});return ()=>{current=false;};},[selected,shared.revision]);
  async function mutate(action:()=>Promise<void>){if(lock.current)return;lock.current=true;setBusy(true);setError('');try{await action();setLists(await call<Wordlist[]>('wordlists'));if(selected)setMembers(await call<LinkedSense[]>('wordlist_members',{id:selected}).catch(()=>[]));shared.onChanged();}catch(error){setError(String(error));}finally{lock.current=false;setBusy(false);}}
  return <main className="page wordlists-page">{onBack && <button type="button" className="quiet" onClick={onBack}>‹ 返回语义库</button>}<h1>自定义词单</h1><p className="muted">按自己的主题组织义项，一个义项可以加入多个词单。</p>
    <div className="wordlists-layout"><aside><div className="wordlist-buttons">{lists.map(list=><button type="button" aria-pressed={selected===list.id} key={list.id} onClick={()=>setSelected(list.id)}>{list.name} · {list.count}</button>)}</div>
      <label>新词单<input value={createName} maxLength={80} disabled={disabled} placeholder="例如：蔬菜" onChange={event=>setCreateName(event.target.value)}/></label>
      <button type="button" disabled={disabled || !createName.trim()} onClick={()=>void mutate(async()=>{const id=await call<string>('wordlist_save',{name:createName});setSelected(id);setCreateName('');})}>创建词单</button></aside>
      <div>{active ? <><h2>{active.name}</h2>{active.description && <p>{active.description}</p>}
        <div className="row"><button type="button" disabled={disabled} onClick={()=>{setEditing(!editing);setDescription(active.description);setName(active.name);}}>编辑词单</button>
        <button type="button" disabled={disabled} onClick={()=>{setAdding(!adding);setPicked([]);}}>添加义项</button><button type="button" disabled={disabled} onClick={()=>setConfirm(!confirm)}>删除词单</button></div>
        {editing && <div className="wordlist-edit"><label>词单名称<input value={name} maxLength={80} disabled={disabled} onChange={event=>setName(event.target.value)}/></label><label>描述<textarea value={description} maxLength={400} disabled={disabled} onChange={event=>setDescription(event.target.value)}/></label>
          <button type="button" disabled={disabled || !name.trim()} onClick={()=>void mutate(async()=>{await call('wordlist_save',{id:active.id,name,description});setEditing(false);setName('');})}>保存词单</button><button type="button" disabled={disabled} onClick={()=>{setEditing(false);setName('');}}>取消</button></div>}
        {confirm && <div role="group" aria-label="确认删除词单"><p>删除「{active.name}」？仅删除词单及成员关系，义项和原文链接会保留。</p><button type="button" disabled={disabled} onClick={()=>void mutate(async()=>{await call('wordlist_delete',{id:active.id});setSelected('');setConfirm(false);})}>确认删除词单</button><button type="button" onClick={()=>setConfirm(false)}>取消</button></div>}
        {adding && <div className="wordlist-add"><SenseSearch disabled={disabled} choose={row=>{if(!members.some(member=>member.id===row.id) && !picked.some(member=>member.id===row.id))setPicked([...picked,row]);}}/>
          {picked.map(row=><button type="button" className="quiet" key={row.id} disabled={disabled} onClick={()=>setPicked(picked.filter(item=>item.id!==row.id))}>{row.lemma} ×</button>)}
          <button type="button" className="primary" disabled={disabled || !picked.length} onClick={()=>void mutate(async()=>{await call('wordlist_membership',{wordlist_id:active.id,sense_ids:picked.map(row=>row.id)});setPicked([]);setAdding(false);})}>加入 {picked.length} 个义项</button></div>}
        <p>{members.length} 个义项</p>
        {removing.length>0 && <button type="button" disabled={disabled} onClick={()=>void mutate(async()=>{await call('wordlist_membership',{wordlist_id:active.id,sense_ids:removing,remove:true});setRemoving([]);})}>从词单移除 {removing.length} 个义项</button>}
        <ul className="wordlist-senses">{members.map(sense=><li key={sense.id}><label className="check"><input type="checkbox" checked={removing.includes(sense.id)} disabled={disabled} onChange={event=>setRemoving(previous=>event.target.checked?[...previous,sense.id]:previous.filter(id=>id!==sense.id))}/>选择 {sense.lemma}</label>
          <details><summary><b>{sense.lemma}</b> · {sense.meaning}</summary>{renderGloss(sense)}<SenseNotes id={sense.id}/><button type="button" className="quiet" onClick={()=>shared.openSense(sense.id)}>查看义项与原文 ↗</button><ConnectionsPanel sense={sense} {...shared}/></details>
        </li>)}</ul>
      </> : <p>创建或选择一个词单，开始加入已收录义项。</p>}</div></div>{error && <p role="alert">{error}</p>}
  </main>;
}
