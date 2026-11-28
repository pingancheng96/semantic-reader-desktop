import {React,call} from './runtime.js';
import {graphKinds,graphNeighbors,graphPositions,type GraphSense,type GraphRelation,type RelationKind} from './word-graph-model.js';
const {useState,useEffect,useRef,useMemo}=React;
type Data={sense:GraphSense;relations:GraphRelation[];link_count:number};
type Start={id:string;token:number}|null;
export function WordGraph({visible,start,revision,openSense}:{visible:boolean;start:Start;revision:number;openSense:(id:string)=>void}){
  const [history,setHistory]=useState<GraphSense[]>([]);const [data,setData]=useState<Data|null>(null);
  const [query,setQuery]=useState('');const [searchOpen,setSearchOpen]=useState(true);const [results,setResults]=useState<GraphSense[]>([]);const [searchBusy,setSearchBusy]=useState(false);
  const [enabled,setEnabled]=useState<RelationKind[]>(graphKinds.map(kind=>kind.id));
  const [loading,setLoading]=useState(false);const [error,setError]=useState('');const [searchError,setSearchError]=useState('');
  const [limit,setLimit]=useState(12);const [size,setSize]=useState({width:600,height:480});
  const [positions,setPositions]=useState<Record<string,{x:number;y:number}>>({});
  const [zoom,setZoom]=useState(1);const [pan,setPan]=useState({x:0,y:0});
  const canvas=useRef<HTMLDivElement>(null);const request=useRef(0);const searchRequest=useRef(0);
  const drag=useRef<{id?:string;pointer:number;x:number;y:number;origin:{x:number;y:number};moved:boolean}|null>(null);
  const skipClick=useRef<string|null>(null);
  const center=history.at(-1)?.id ?? '';
  function navigate(node:GraphSense){
    if(node.id===center)return;
    request.current++;setLoading(true);setError('');setHistory(previous=>[...previous,node]);setData(null);
    setPositions({});setPan({x:0,y:0});setZoom(1);setLimit(12);setSearchOpen(false);
  }
  useEffect(()=>{
    if(!start)return;
    setHistory([{id:start.id,lemma:'正在读取…',meaning:''}]);setData(null);setPositions({});setPan({x:0,y:0});setZoom(1);setLimit(12);setSearchOpen(false);
  },[start?.token]);
  useEffect(()=>{
    if(!visible || !center)return;const version=++request.current;setLoading(true);setError('');
    void call<Data>('relation_graph',{id:center}).then(result=>{
      if(request.current!==version)return;
      setData(result);setHistory(previous=>previous.map((node,index)=>index===previous.length-1?result.sense:node));
    },error=>{if(request.current===version){setData(null);setError(String(error));}})
    .finally(()=>{if(request.current===version)setLoading(false);});
    return ()=>{request.current++;};
  },[visible,center,revision]);
  useEffect(()=>{
    if(!visible || !searchOpen)return;const version=++searchRequest.current;setSearchBusy(true);
    const timer=setTimeout(()=>void call<GraphSense[]>('relation_search',{q:query}).then(rows=>{
      if(searchRequest.current===version){setResults(rows);setSearchError('');}
    },error=>{if(searchRequest.current===version)setSearchError(String(error));}).finally(()=>{if(searchRequest.current===version)setSearchBusy(false);}),200);
    return ()=>{clearTimeout(timer);searchRequest.current++;};
  },[visible,searchOpen,query]);
  useEffect(()=>{
    if(!canvas.current || !visible)return;const element=canvas.current;
    const update=()=>setSize({width:element.clientWidth,height:element.clientHeight});
    update();const observer=new ResizeObserver(update);observer.observe(element);return ()=>observer.disconnect();
  },[visible,center]);
  const graph=useMemo(()=>graphNeighbors(center,data?.relations ?? [],enabled,limit,history.at(-2)?.id),[center,data,enabled,limit,history]);
  const base=useMemo(()=>graphPositions([center,...graph.nodes.map(node=>node.id)],size.width,size.height),[center,graph.nodes,size]);
  const located={...base,...positions};
  function back(index:number){request.current++;setHistory(history.slice(0,index+1));setData(null);setPositions({});setPan({x:0,y:0});setZoom(1);setLimit(12);}
  function pointerDown(event:React.PointerEvent<HTMLElement>,id?:string){
    if(event.button!==0 || (id===undefined && event.target!==event.currentTarget))return;
    event.preventDefault();event.stopPropagation();event.currentTarget.focus();event.currentTarget.setPointerCapture(event.pointerId);
    drag.current={id,pointer:event.pointerId,x:event.clientX,y:event.clientY,origin:id?located[id]:pan,moved:false};
  }
  function pointerMove(event:React.PointerEvent<HTMLElement>){
    const active=drag.current;if(!active || active.pointer!==event.pointerId)return;
    const dx=event.clientX-active.x,dy=event.clientY-active.y;if(Math.hypot(dx,dy)<4 && !active.moved)return;active.moved=true;
    if(active.id)setPositions(previous=>({...previous,[active.id!]:{x:Math.max(65,Math.min(size.width-65,active.origin.x+dx/zoom)),y:Math.max(26,Math.min(size.height-26,active.origin.y+dy/zoom))}}));
    else setPan({x:active.origin.x+dx,y:active.origin.y+dy});
  }
  function pointerUp(event:React.PointerEvent<HTMLElement>){
    const active=drag.current;if(!active || active.pointer!==event.pointerId)return;
    if(active.moved && active.id)skipClick.current=active.id;drag.current=null;
    if(event.currentTarget.hasPointerCapture(event.pointerId))event.currentTarget.releasePointerCapture(event.pointerId);
  }
  const root=data?.sense;const shown=loading?[]:graph.nodes;
  const edgeGroups=new Map<string,GraphRelation[]>();for(const edge of graph.edges){const group=edgeGroups.get(edge.target_id) ?? [];group.push(edge);edgeGroups.set(edge.target_id,group);}
  return <main className="page word-graph-page">
    <header className="graph-page-heading"><div><p className="eyebrow">WORD CONNECTIONS</p><h1>关系图</h1></div>
      <button type="button" onClick={()=>setSearchOpen(!searchOpen)} aria-expanded={searchOpen}>搜索词项</button></header>
    {searchOpen && <section className="graph-search" aria-label="选择关系图起点">
      <label>选择一个已收录义项<input type="search" value={query} maxLength={200} placeholder="输入单词或释义" onChange={event=>setQuery(event.target.value)}/></label>
      {searchBusy && <small role="status">正在查找…</small>}
      <div className="graph-search-results">{results.map(node=><button type="button" key={node.id} onClick={()=>navigate(node)}><b>{node.lemma}</b> · {node.meaning}</button>)}</div>
      {!searchBusy && !results.length && <p className="muted">未找到已收录义项。</p>}{searchError && <p role="alert">{searchError}</p>}
      {results.length===60 && <small>显示前 60 项，继续输入可缩小范围。</small>}
    </section>}
    {history.length>0 && <><nav className="graph-path" aria-label="探索路径">
      <button type="button" onClick={()=>{
        request.current++;setHistory([]);setData(null);setLoading(false);setError('');setPositions({});setPan({x:0,y:0});setZoom(1);setLimit(12);setSearchOpen(true);
      }}>‹ 返回选词</button>
      {history.length>1 && <button type="button" disabled={loading} onClick={()=>back(history.length-2)}>后退一词</button>}
      {history.map((node,index)=><React.Fragment key={index+':'+node.id}>{index>0 && <span>›</span>}<button type="button" aria-current={index===history.length-1?'step':undefined} onClick={()=>back(index)} disabled={loading || index===history.length-1} title={node.meaning}>{node.lemma}</button></React.Fragment>)}
    </nav>
    <div className="graph-filters" role="group" aria-label="显示的关联类型">{graphKinds.map(kind=><label key={kind.id}><input type="checkbox" checked={enabled.includes(kind.id)} onChange={event=>{setEnabled(previous=>event.target.checked?[...previous,kind.id]:previous.filter(value=>value!==kind.id));setPositions({});}}/>
      <span className={'graph-color graph-color-'+kind.id}/>{kind.name}</label>)}</div>
    <div className="word-graph-layout"><section className="graph-field">
      <div className="graph-canvas" ref={canvas} role="region" aria-label="点击相连词项切换中心；拖动节点调整位置，拖动空白平移"
        onPointerDown={pointerDown} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={()=>{drag.current=null;}}>
        <div className="graph-scene" style={{transform:`translate(${pan.x}px,${pan.y}px) scale(${zoom})`}}>
          <svg className="graph-lines" width={size.width} height={size.height} aria-hidden="true">
          {!loading && root && located[center] && [...edgeGroups].flatMap(([id,edges])=>edges.map((edge,index)=>{
            const a=located[center],b=located[id];if(!b)return null;
            const length=Math.hypot(b.x-a.x,b.y-a.y)||1;const bend=(index-(edges.length-1)/2)*28;
            const cx=(a.x+b.x)/2-(b.y-a.y)/length*bend,cy=(a.y+b.y)/2+(b.x-a.x)/length*bend;
            return <path key={id+edge.kind} className={'graph-edge graph-edge-'+edge.kind} d={`M ${a.x} ${a.y} Q ${cx} ${cy} ${b.x} ${b.y}`}><title>{root.lemma} ↔ {edge.lemma} · {graphKinds.find(kind=>kind.id===edge.kind)?.name}</title></path>;
          }))}
          </svg>
          {root && !loading && [root,...shown].map(node=><button type="button" key={node.id} className={'graph-node'+(node.id===center?' graph-center':'')} style={{left:located[node.id]?.x ?? size.width/2,top:located[node.id]?.y ?? size.height/2}}
            title={node.meaning} aria-label={node.id===center?`当前义项：${node.lemma}，${node.meaning}`:`切换到 ${node.lemma}：${node.meaning}`}
            onPointerDown={event=>pointerDown(event,node.id)} onPointerMove={pointerMove} onPointerUp={pointerUp} onPointerCancel={()=>{drag.current=null;}}
            onClick={()=>{if(skipClick.current===node.id){skipClick.current=null;return;}if(node.id===center)openSense(center);else navigate(node);}}>
            <b>{node.lemma}</b><small>{node.id===center?'当前中心':node.meaning}</small>
          </button>)}
        </div>
        {loading && <p className="graph-overlay-message" role="status">正在读取关联…</p>}
        {!loading && root && !shown.length && <p className="graph-empty">{enabled.length?'当前筛选下没有直接关联。':'请至少选中一种关系。'}</p>}
      </div>
      <div className="graph-tools"><span>{graph.nodes.length} / {graph.total} 个关联义项 · {graph.edges.length} 条连线</span><div className="row">
        <button type="button" aria-label="缩小关系图" disabled={zoom<=.6} onClick={()=>setZoom(Math.max(.6,zoom-.2))}>−</button>
        <button type="button" onClick={()=>{setZoom(1);setPan({x:0,y:0});setPositions({});}}>恢复布局</button>
        <button type="button" aria-label="放大关系图" disabled={zoom>=1.8} onClick={()=>setZoom(Math.min(1.8,zoom+.2))}>＋</button>
      </div></div>
      {graph.total>limit && <p><button type="button" disabled={limit>=48} onClick={()=>setLimit(Math.min(48,limit+12))}>再显示 {Math.min(12,graph.total-limit)} 个</button> <small>当前区域最多显示 48 个邻词，可筛选关系类型或切换中心继续探索。</small></p>}
    </section><aside className="graph-info">
      {root && <><p className="eyebrow">当前义项</p><h2>{root.lemma}</h2><p>{root.meaning}</p><p className="muted">{data.link_count} 处原文链接</p>
      <button type="button" onClick={()=>openSense(root.id)}>查看详情 / 编辑关联 ↗</button>
      <hr/><p className="muted">点击周围的词，将它移到中心并显示它的直接关联。上方路径可返回之前的词。</p>
      <div className="graph-accessible-list" aria-label="直接关联列表">{shown.map(node=><button type="button" key={node.id} onClick={()=>navigate(node)}>{node.lemma} <small>· {graph.edges.filter(edge=>edge.target_id===node.id).map(edge=>graphKinds.find(kind=>kind.id===edge.kind)?.name).join('、')}</small></button>)}</div>
      </>}
    </aside></div></>}
    {!history.length && <p className="muted">从一个词开始，沿着已保存的关系逐词探索。请选择具体义项；不需要先生成全局关系图。</p>}
    {error && <p role="alert">{error} <button type="button" onClick={()=>{setHistory([]);setData(null);setSearchOpen(true);}}>重新选择词项</button></p>}
  </main>;
}
