import {React,call} from './runtime.js';
const {useState,useEffect,useRef}=React;
type Snapshot={context_meaning?:string|null;[key:string]:unknown};
type Result={snapshot:Snapshot;meaning:string;usage?:{total_tokens?:number|null}};
export function ContextGlossEditor({mark,ai,busy,label=''}:{mark:{id:string;context_meaning?:string|null};ai?:{endpoint:string;model:string};busy:boolean;label?:string}){
 const [value,setValue]=useState(mark.context_meaning),[draft,setDraft]=useState(''),[editing,setEditing]=useState(false),[working,setWorking]=useState(false),[error,setError]=useState(''),[status,setStatus]=useState('');
 const snapshot=useRef<Snapshot|null>(null);const generation=useRef(0);
 useEffect(()=>{setValue(mark.context_meaning);},[mark.id,mark.context_meaning]);
 useEffect(()=>()=>{generation.current++;},[mark.id]);
 async function edit(generate=false){
  setWorking(true);setError('');setStatus('');const token=++generation.current;
  try{
   if(generate){
    const result=await call<Result>('context_gloss_suggest',{...ai,id:mark.id});if(generation.current!==token)return;
    snapshot.current=result.snapshot;setDraft(result.meaning);setStatus(`AI 建议，保存后生效${typeof result.usage?.total_tokens==='number'?' · '+result.usage.total_tokens.toLocaleString()+' tokens':''}`);
   }else{
    const result=await call<{snapshot:Snapshot}>('context_gloss',{id:mark.id});if(generation.current!==token)return;
    snapshot.current=result.snapshot;setDraft(result.snapshot.context_meaning||'');
   }
   setEditing(true);
  }catch(e){if(generation.current===token)setError(String(e));}finally{if(generation.current===token)setWorking(false);}
 }
 async function save(){
  setWorking(true);setError('');const token=++generation.current;
  try{
   const result=await call<{id:string;context_meaning:string|null}>('context_gloss_save',{id:mark.id,snapshot:snapshot.current,meaning:draft});
   window.dispatchEvent(new CustomEvent('context-gloss-updated',{detail:result}));
   if(generation.current===token){setValue(result.context_meaning);setEditing(false);setStatus('');}
  }catch(e){if(generation.current===token)setError(String(e));}finally{if(generation.current===token)setWorking(false);}
 }
 return <div className="context-gloss-editor">
 {editing?<label>本句释义<textarea maxLength={1200} value={draft} disabled={busy||working} placeholder="留空则沿用通用释义" onChange={event=>setDraft(event.target.value)}/></label>:<p>{label}{value?.trim()||<span className="muted">沿用通用释义</span>}</p>}
 <div className="row">
 {!editing&&<button type="button" className="quiet sense-gloss-edit" disabled={busy||working} onClick={()=>void edit()}>编辑</button>}
 <button type="button" className="quiet sense-gloss-edit" disabled={busy||working||!ai} onClick={()=>void edit(true)}>{working?'正在处理…':'AI 重新生成'}</button>
 {editing&&<><button type="button" disabled={busy||working} onClick={()=>void save()}>保存本句释义</button><button type="button" className="quiet" disabled={working} onClick={()=>{setEditing(false);setStatus('');setError('');}}>取消</button></>}
 </div>
 {status&&<small className="muted" role="status">{status}</small>}{error&&<small role="alert">{error}</small>}
 </div>;
}
