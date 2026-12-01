import {React,call} from './runtime.js';
import {entryPosLabel} from './sense-reuse.js';
const {useEffect,useRef,useState}=React;
export type SensePosFields={entry_part_of_speech?:string|null;pos_manual?:number};
type Value={id:string;part_of_speech:string|null;manual_part_of_speech:string|null};
const positions=['名词','动词','形容词','副词','代词','介词','连词','限定词','感叹词'];
export function SensePosEditor({id,initial,manual,busy}:{id:string;initial?:string|null;manual?:number;busy?:boolean}){
 const [value,setValue]=useState<Value|null>(()=>initial===undefined?null:{id,part_of_speech:entryPosLabel(initial)||null,manual_part_of_speech:manual?entryPosLabel(initial)||null:null});
 const [editing,setEditing]=useState(false);const [draft,setDraft]=useState('');const [working,setWorking]=useState(false);const [error,setError]=useState('');const generation=useRef(0);const previousManual=useRef<string|null>(null);
 useEffect(()=>{setValue(initial===undefined?null:{id,part_of_speech:entryPosLabel(initial)||null,manual_part_of_speech:manual?entryPosLabel(initial)||null:null});},[id,initial,manual]);
 useEffect(()=>()=>{generation.current++;},[id]);
 async function edit(){const token=++generation.current;setWorking(true);setError('');try{const next=await call<Value>('sense_pos',{id});if(token!==generation.current)return;setValue(next);previousManual.current=next.manual_part_of_speech;setDraft(next.manual_part_of_speech||'');setEditing(true);}catch(e){if(token===generation.current)setError(String(e));}finally{if(token===generation.current)setWorking(false);}}
 async function save(){if(!value)return;const token=++generation.current;setWorking(true);setError('');try{const next=await call<Value>('sense_pos_save',{id,previous:previousManual.current,part_of_speech:draft||null});if(token!==generation.current)return;setValue(next);setEditing(false);window.dispatchEvent(new CustomEvent('sense-pos-updated',{detail:next}));}catch(e){if(token===generation.current)setError(String(e));}finally{if(token===generation.current)setWorking(false);}}
 return <div className="sense-pos-editor" role="group" aria-label="义项收录词性">
 {!editing?<div className="row"><span>收录词性{value?` · ${value.part_of_speech||'未设置'}`:''}{value?.manual_part_of_speech&&<small className="muted">（手动）</small>}</span><button type="button" className="quiet" disabled={busy||working} onClick={()=>void edit()}>{working?'正在读取…':value?.part_of_speech?'修改词性':'设置词性'}</button></div>:<>
 <label>手动指定收录词性<select value={draft} disabled={busy||working} onChange={e=>setDraft(e.target.value)}><option value="">沿用已有记录（清除手动设置）</option>{positions.map(pos=><option key={pos} value={pos}>{pos}</option>)}</select></label>
 <small className="muted">只修改这个义项的收录词性，原文语境词性保留。手动设置优先于自动判断；不会拆分或合并义项。</small>
 <div className="row"><button type="button" disabled={busy||working} onClick={()=>void save()}>保存词性</button><button type="button" className="quiet" disabled={working} onClick={()=>setEditing(false)}>取消</button></div>
 </>}{error&&<p role="alert">{error}</p>}
 </div>;
}
