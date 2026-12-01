import {React,call} from './runtime.js';
import {currentLanguage} from './languages.js';
const {useState,useRef}=React;
type Preview={fingerprint:string;scanned:number;repairable:number;records:number;conflicts:number;unknown:number;invalid_records:number;examples:{id:string;lemma:string;meaning:string;part_of_speech:string;records:number}[]};
type Shared={busy:boolean;ai?:{endpoint:string;model:string};task:(action:()=>Promise<void>)=>Promise<void>;changed:()=>Promise<void>};
type AiRow={id:string;lemma:string;meaning:string;fingerprint:string;status:'suggested'|'uncertain'|'conflict';part_of_speech:string|null;reason:string;contexts:{surface:string;context:string;part_of_speech?:string|null}[];context_parts_of_speech:string[];applied?:boolean;manual?:boolean};
type Batch={rows:AiRow[];next:string|null;total:number;usage?:{total_tokens?:number|null};reported_tokens?:number;usage_incomplete?:boolean};
export function PosRepairSettings({busy,task,changed,...shared}:Shared){
 const [preview,setPreview]=useState<Preview|null>(null);const [result,setResult]=useState('');const [undoIds,setUndoIds]=useState<number[]>([]);const [revision,setRevision]=useState(0);
 return <section><h2>修复旧义项词性</h2>
 <p>补齐旧记录缺失的收录词条词性，帮助区分同一个单词的名词、动词等义项。仅检查当前{currentLanguage().name}词库。</p>
 <p className="muted">本地检查不调用 AI。依据已保存的词性、明确的释义标签，以及原文词形与收录词条一致时的词性记录。只补缺失字段，保留已有词性、释义和学习笔记；证据不足或存在冲突的义项会跳过，不会自动拆分已混用的义项。</p>
 <div className="row" style={{alignItems:'center',gap:'.7rem'}}><button type="button" disabled={busy} onClick={()=>void task(async()=>{setPreview(await call<Preview>('entry_pos_repair_preview'));setResult('');})}>{preview?'重新检查':'检查可修复记录'}</button>
 {preview&&<button type="button" disabled={busy||!preview.repairable} onClick={()=>void task(async()=>{const r=await call<{repaired:number;records:number;undo_id?:number}>('entry_pos_repair_apply',{fingerprint:preview.fingerprint});setResult(`已补齐 ${r.repaired} 个义项、${r.records} 条关联记录的词性。`);setUndoIds(r.undo_id==null?[]:[r.undo_id]);setPreview(null);await changed();})}>修复 {preview.repairable} 个义项</button>}
 {undoIds.length>0&&<button type="button" className="quiet" disabled={busy} onClick={()=>void task(async()=>{let r={restored:0,skipped:0};for(const undo_id of [...undoIds].reverse()){const item=await call<{restored:number;skipped:number}>('entry_pos_repair_undo',{undo_id});r.restored+=item.restored;r.skipped+=item.skipped;setUndoIds(old=>old.filter(id=>id!==undo_id));}setPreview(null);setResult(`已撤销 ${r.restored} 条记录的修复${r.skipped?`；${r.skipped} 条后来有变化的记录已保留`:''}。`);setRevision(v=>v+1);await changed();})}>撤销本次修复</button>}
 <AiPosRepair key={revision} {...shared} busy={busy} task={task} changed={async()=>{setPreview(null);await changed();}} onApplied={id=>{if(id!==null)setUndoIds(old=>[...old,id]);}}/>
 </div>
 {preview&&<><p role="status">已检查 {preview.scanned} 个义项：可修复 {preview.repairable} 个（{preview.records} 条记录），冲突或标记不明确 {preview.conflicts} 个，证据不足 {preview.unknown} 个。{preview.invalid_records>0&&`另跳过 ${preview.invalid_records} 条格式不完整的学习笔记。`}</p>
 {preview.examples.length>0&&<details><summary>查看可修复义项</summary><ul>{preview.examples.map(row=><li key={row.id}><b>{row.lemma}</b> · {row.meaning} → <b>{row.part_of_speech}</b>（{row.records} 条记录）</li>)}</ul></details>}</>}
 {result&&<p role="status">{result}</p>}
 </section>;
}
function AiPosRepair({busy,ai,task,changed,onApplied}:Shared&{onApplied:(id:number|null)=>void}){
 const [progress,setProgress]=useState<{done:number;total:number}|null>(null);
 const [running,setRunning]=useState(false);const [stopping,setStopping]=useState(false);const stop=useRef(false);const [usage,setUsage]=useState<{tokens:number;reported:boolean;incomplete:boolean}|null>(null);
 async function scan(){
  stop.current=false;setStopping(false);setRunning(true);setProgress(null);setUsage(null);let cursor='',checked=0,tokens=0,reported=false,incomplete=false;
  try{
   const preview=await call<Preview>('entry_pos_repair_preview');
   const total=preview.unknown;setProgress({done:0,total});
   if(!total||stop.current)return;
   do{
    const value=await call<Batch>('entry_pos_ai_suggest',{...ai,cursor});
    const count=value.usage?.total_tokens;if(typeof count==='number'){tokens+=count;reported=true;}else incomplete=true;
    setUsage({tokens,reported,incomplete});
    const rows=value.rows.filter(row=>row.status==='suggested'&&row.part_of_speech).map(({id,fingerprint,part_of_speech})=>({id,fingerprint,part_of_speech}));
    if(rows.length){
     const result=await call<{undo_id?:number}>('entry_pos_ai_apply',{rows});
     if(result.undo_id!=null)onApplied(result.undo_id);
     await changed();
    }
    checked+=value.rows.length;setProgress({done:checked,total:Math.max(total,checked)});
    if(!value.next||stop.current)break;
    if(value.next<=cursor)throw new Error('修复已停止，请重试。已保存的修复会保留。');
    cursor=value.next;
   }while(true);
  }finally{setRunning(false);setStopping(false);}
 }
 return <>
 <button type="button" disabled={running?stopping:busy||!ai} onClick={()=>{if(running){stop.current=true;setStopping(true);}else void task(scan);}}>{running?(stopping?'正在停止…':'停止修复'):'AI 一键修复'}</button>
 {progress&&<span role="status" aria-label={`已检查 ${progress.done} 个，共 ${progress.total} 个义项`}>{progress.done}/{progress.total}</span>}
 {usage&&<span className="muted">{usage.reported?`${usage.tokens.toLocaleString()} tokens${usage.incomplete?'（部分未报告）':''}`:'token 用量未报告'}</span>}
 </>;
}
