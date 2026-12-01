import {React,call} from './runtime.js';
const {useState,useEffect,useRef}=React;
type Entry={id:string;lemma:string;meaning:string;entry_part_of_speech:string|null;links:number;group_id:string};
type Candidates={source:Entry;candidates:Entry[];entries:Entry[]};
type Opinion={source:Entry;candidates:Entry[];advice:{recommend:boolean;reason:string;meaning:string};usage?:{total_tokens?:number|null}};
export function SenseMergeButton({id,ai,busy}:{id:string;ai?:{endpoint:string;model:string};busy:boolean}){
 const [open,setOpen]=useState(false),[working,setWorking]=useState(false),[error,setError]=useState('');
 const [data,setData]=useState<Candidates|null>(null),[selected,setSelected]=useState<string[]>([]),[opinion,setOpinion]=useState<Opinion|null>(null),[meaning,setMeaning]=useState('');
 const dialog=useRef<HTMLDialogElement|null>(null);const generation=useRef(0);
 useEffect(()=>()=>{generation.current++;},[id]);
 useEffect(()=>{if(open)dialog.current?.showModal();},[open]);
 async function load(){
  setOpen(true);setWorking(true);setError('');setData(null);setSelected([]);setOpinion(null);setMeaning('');const token=++generation.current;
  try{const value=await call<Candidates>('sense_merge_candidates',{id});if(token===generation.current){setData(value);setMeaning(value.source.meaning);}}
  catch(e){if(token===generation.current)setError(String(e));}
  finally{if(token===generation.current)setWorking(false);}
 }
 async function analyze(){
  setWorking(true);setError('');setOpinion(null);const token=++generation.current;
  try{const value=await call<Opinion>('sense_merge_suggest',{...ai,id,selected_ids:selected});if(token===generation.current){
   setOpinion(value);setData(current=>current&&{...current,source:value.source,entries:current.entries.map(row=>value.candidates.find(next=>next.id===row.id)||row),candidates:current.candidates.map(row=>value.candidates.find(next=>next.id===row.id)||row)});
   if(value.advice.meaning)setMeaning(value.advice.meaning);
  }}catch(e){if(token===generation.current)setError(String(e));}finally{if(token===generation.current)setWorking(false);}
 }
 async function merge(){
  if(!data||!selected.length||!meaning.trim())return;
  setWorking(true);setError('');
  try{
   const targets=selected.map(key=>data.candidates.find(row=>row.id===key)!);
   await call('sense_merge_selected',{id,selected_ids:selected,meaning,source_snapshot:data.source,target_snapshots:targets});
   setOpen(false);
   window.dispatchEvent(new CustomEvent('sense-merged',{detail:{sources:selected,source:selected[0],target:id,meaning,group_id:data.source.group_id}}));
  }catch(e){setError(String(e));}finally{setWorking(false);}
 }
 return <><button type="button" className="quiet sense-gloss-edit" disabled={busy||working} onClick={()=>void load()}>合并词项…</button>
 {open&&<dialog ref={dialog} className="sense-connections-dialog" aria-label="合并词项" onCancel={event=>{if(working)event.preventDefault();else setOpen(false);}}>
 <h3>合并词项</h3>
 {working&&!data&&<p role="status">正在读取同词义项…</p>}
 {data&&<><p>保留：<b>{data.source.lemma}</b> · {data.source.entry_part_of_speech||'词性未设置'} · {data.source.meaning}</p>
 <p className="muted">勾选要并入的义项，再请求 AI 意见；也可以自行决定合并。</p>
 {data.entries.length?data.entries.map(row=>{const allowed=data.candidates.some(item=>item.id===row.id);return <label className="relation-choice" key={row.id}><input type="checkbox" disabled={working||!allowed||(!selected.includes(row.id)&&selected.length>=50)} checked={selected.includes(row.id)} onChange={event=>{setSelected(old=>event.target.checked?[...old,row.id]:old.filter(key=>key!==row.id));setOpinion(null);setMeaning(data.source.meaning);}}/><span><b>{row.meaning}</b> · {row.entry_part_of_speech||'词性未设置'} · {row.links} 处链接{!allowed&&<small>词性不同或尚未设置，请先核对词性。</small>}</span></label>;}):<p>没有其他同词义项。</p>}
 {selected.length>0&&<><button type="button" disabled={working||!ai} onClick={()=>void analyze()}>{working?'正在分析…':'AI 提供合并意见'}</button>
 {opinion&&<div role="status"><p><b>{opinion.advice.recommend?'AI 建议合并':'AI 不建议合并'}</b> · {opinion.advice.reason}</p>{typeof opinion.usage?.total_tokens==='number'&&<small className="muted">{opinion.usage.total_tokens.toLocaleString()} tokens</small>}</div>}
 <label>合并后的通用释义<textarea maxLength={1200} value={meaning} disabled={working} onChange={event=>setMeaning(event.target.value)}/></label>
 <p className="muted">保留当前词项，转入勾选义项的原文链接、关系与词单，本句释义和笔记保留。合并会清除已有撤销记录，请核对后确认。</p></>}
 </>}
 {error&&<p role="alert">{error}</p>}
 <div className="row"><button type="button" disabled={working} onClick={()=>setOpen(false)}>取消</button>{selected.length>0&&<button type="button" disabled={working||!meaning.trim()} onClick={()=>void merge()}>{working?'正在处理…':opinion&&!opinion.advice.recommend?'仍然确认合并':`确认合并 ${selected.length+1} 个义项`}</button>}</div>
 </dialog>}</>;
}
