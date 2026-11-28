import {React,call} from './runtime.js';
export type TextSearchJump={start:number;end:number;query:string;page?:number|null;token:number};
type Hit={start:number;end:number;page?:number|null;before:string;matched:string;after:string};
type Doc={id:string;title:string;format:string};
export function TextSearch({documents,visible,open}:{documents:Doc[];visible:boolean;open:(id:string,jump:TextSearchJump)=>void}){
  const [expanded,setExpanded]=React.useState(false);const [query,setQuery]=React.useState('');const [whole,setWhole]=React.useState(true);
  const [busy,setBusy]=React.useState(false);const [done,setDone]=React.useState(0);const [searched,setSearched]=React.useState('');
  const [groups,setGroups]=React.useState<{doc:Doc;hits:Hit[];count:number}[]>([]);const [errors,setErrors]=React.useState<string[]>([]);
  const [pdfs,setPdfs]=React.useState<{title:string;pages:number}[]>([]);const [status,setStatus]=React.useState('');
  const version=React.useRef(0);
  React.useEffect(()=>{if(!visible){version.current++;setBusy(false);}},[visible]);
  React.useEffect(()=>()=>{version.current++;},[]);
  async function search(){
    const q=query.trim();if(!q || busy)return;
    const request=++version.current;setBusy(true);setDone(0);setGroups([]);setErrors([]);setPdfs([]);setSearched(q);setStatus('正在搜索…');
    try{
      for(let index=0;index<documents.length;index++){
        const doc=documents[index];
        try{
          const result=await call<{hits:Hit[];count:number;pdf:boolean;indexed_pages?:number}>('text_search',{id:doc.id,q,whole});
          if(version.current!==request)return;
          if(result.count)setGroups(previous=>[...previous,{doc,hits:result.hits,count:result.count}]);
          if(result.pdf)setPdfs(previous=>[...previous,{title:doc.title,pages:result.indexed_pages ?? 0}]);
        }catch(error){if(version.current!==request)return;setErrors(previous=>[...previous,doc.title+'：'+String(error)]);}
        setDone(index+1);
      }
      setStatus('搜索完成');
    }finally{if(version.current===request)setBusy(false);}
  }
  return <section className="library-fulltext-search">
    <button type="button" aria-expanded={expanded} onClick={()=>setExpanded(!expanded)}>⌕ 全文搜索</button>
    {expanded && <div className="fulltext-panel"><form onSubmit={event=>{event.preventDefault();void search();}}>
      <label>在全部文本正文中搜索<input type="search" value={query} maxLength={200} placeholder="输入单词或短语" onChange={event=>{
        const value=event.target.value;setQuery(value);
        if(!value.trim()){
          version.current++;setBusy(false);setDone(0);setGroups([]);setErrors([]);setPdfs([]);setSearched('');setStatus('');
        }
      }}/></label>
      <label className="check"><input type="checkbox" checked={whole} onChange={event=>setWhole(event.target.checked)} disabled={busy}/>完整单词匹配（取消后匹配单词的一部分）</label>
      <div className="row"><button type="submit" className="primary" disabled={busy || !query.trim()}>搜索全部文本</button>
      {busy && <button type="button" onClick={()=>{version.current++;setBusy(false);setStatus('搜索已停止，结果不完整');}}>停止</button>}</div>
    </form>
    {searched && <><p role="status">{status} · 已检查 {done} / {documents.length} 篇 · {groups.length} 篇命中，共 {groups.reduce((sum,item)=>sum+item.count,0)} 处</p>
      {!busy && done===documents.length && !groups.length && !errors.length && <p>没有找到“{searched}”。</p>}
      {pdfs.length>0 && <details><summary>PDF 搜索范围说明 · {pdfs.length} 本</summary><p>PDF 搜索当前已提取的文字。尚未完成文字提取或 OCR 的书籍，请打开并等待识别完成后重搜。</p>
      {pdfs.map(item=><p key={item.title}>{item.title}：已搜索 {item.pages} 页已提取文字</p>)}</details>}
      {errors.length>0 && <details open><summary>以下文本未完成搜索 · {errors.length} 篇</summary>{errors.map((error,index)=><p role="alert" key={index}>{error}</p>)}</details>}
      <div className="fulltext-results">{groups.map(group=><section key={group.doc.id}><h3>{group.doc.title} <small>· {group.count} 处</small></h3>
        {group.hits.map(hit=><button type="button" key={hit.start} className="fulltext-hit" onClick={()=>open(group.doc.id,{start:hit.start,end:hit.end,page:hit.page,query:searched,token:Date.now()})}>
          {hit.page && <small>第 {hit.page} 页 · </small>}…{hit.before}<mark>{hit.matched}</mark>{hit.after}… ↗
        </button>)}
        {group.count>group.hits.length && <p className="muted">显示前 {group.hits.length} 处；可缩小搜索范围，或在书内继续查找。</p>}
      </section>)}</div>
    </>}
    </div>}
  </section>;
}
