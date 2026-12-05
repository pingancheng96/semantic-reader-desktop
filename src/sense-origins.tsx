import {SenseNotes} from './sense-notes.js';
import {React,call} from './runtime.js';
import type {Origins} from './origins-data.js';
const {useLayoutEffect,useState,useRef}=React;
export function SenseOrigins({id,ai,initial}:{id:string;ai?:{endpoint:string;model:string};initial?:Origins}) {
  const generation=useRef(0);
  const initialValue=initial?.sense_id===id ? initial : undefined;
  const [stored,setValue]=useState<Origins|null>(()=>initialValue ?? null);
  const value=stored?.sense_id===id ? stored : initialValue ?? null;
  const [editing,setEditing]=useState(false);
  const [etymology,setEtymology]=useState('');const [mnemonic,setMnemonic]=useState('');
  const [busy,setBusy]=useState(false);const [error,setError]=useState('');const [tokens,setTokens]=useState<number|null>(null);
  useLayoutEffect(()=>{generation.current++;let active=true;let request=0;setValue(initialValue ?? null);setEditing(false);setError('');setBusy(false);setTokens(null);
    const load=()=>{const current=++request;void call<Origins>('sense_origins',{id}).then(next=>{if(active&&request===current)setValue(next);},reason=>{if(active&&request===current)setError(String(reason));});};
    const changed=(event:Event)=>{if((event as CustomEvent<string>).detail===id)load();};
    if(!initialValue)load();window.addEventListener('sense-origins-updated',changed);return()=>{generation.current++;active=false;window.removeEventListener('sense-origins-updated',changed);};
  },[id,initialValue?.etymology,initialValue?.mnemonic]);
  async function generate(){if(!ai)return;const request=generation.current;setBusy(true);setError('');setTokens(null);
    try {const result=await call<{etymology:string;mnemonic:string;usage?:{total_tokens?:number}}>('sense_origins_suggest',{id,...ai});if(request!==generation.current)return;setEtymology(result.etymology);setMnemonic(result.mnemonic);setTokens(result.usage?.total_tokens ?? null);setEditing(true);}catch(reason){if(request===generation.current)setError(String(reason));}finally{if(request===generation.current)setBusy(false);}
  }
  async function save(){const request=generation.current;setBusy(true);setError('');try{const next=await call<Origins>('sense_origins_save',{id,etymology,mnemonic});if(request!==generation.current)return;setValue(next);setEditing(false);window.dispatchEvent(new CustomEvent('sense-origins-updated',{detail:id}));}catch(reason){if(request===generation.current)setError(String(reason));}finally{if(request===generation.current)setBusy(false);}}
  return <><section className="sense-origins" aria-label="义项词源与速记"><h3>词源与速记</h3>
    {!value&&!error?<p className="muted">正在读取…</p>:editing&&stored?.sense_id===id?<fieldset disabled={busy}>
      <label>词源／词根说明<textarea value={etymology} maxLength={400} onChange={event=>setEtymology(event.target.value)}/></label>
      <label>速记法<textarea value={mnemonic} maxLength={400} onChange={event=>setMnemonic(event.target.value)}/></label>
      {tokens!==null&&<small>AI 建议 · {tokens.toLocaleString()} tokens · 尚未保存</small>}
      <div className="row"><button type="button" onClick={()=>void save()}>保存</button><button type="button" onClick={()=>setEditing(false)}>取消</button></div>
    </fieldset>:<>
      {value?.etymology&&<p><b>词源／词根</b> · {value.etymology}</p>}{value?.mnemonic&&<p><b>速记</b> · {value.mnemonic}</p>}
      {!value?.etymology&&!value?.mnemonic&&<p className="muted">该义项尚未保存词源或速记法。</p>}
      <div className="row"><button type="button" className="quiet" disabled={!value||busy} onClick={()=>{setEtymology(value!.etymology);setMnemonic(value!.mnemonic);setTokens(null);setEditing(true);}}>编辑</button>
      {ai&&<button type="button" className="quiet" disabled={!value||busy} onClick={()=>void generate()}>{busy?'正在生成…':'AI 重新生成'}</button>}</div>
    </>}{error&&<p role="alert">{error}</p>}
  </section><SenseNotes id={id}/></>;
}
