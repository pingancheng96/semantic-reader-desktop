export type GraphSense={id:string;lemma:string;meaning:string;group_id?:string};
export type RelationKind='synonym'|'antonym'|'family'|'root'|'spelling'|'sound';
export type GraphRelation={target_id:string;lemma:string;meaning:string;kind:RelationKind;note?:string};
export const graphKinds:{id:RelationKind;name:string}[]=[{id:'synonym',name:'近义词'},{id:'antonym',name:'反义词'},{id:'family',name:'词族'},{id:'root',name:'同根词'},{id:'spelling',name:'拼写相似'},{id:'sound',name:'读音相似'}];
export function graphNeighbors(center:string,relations:GraphRelation[],enabled:RelationKind[],limit:number,previous?:string){
  const nodes=new Map<string,GraphSense>();
  for(const row of relations)if(enabled.includes(row.kind) && row.target_id!==center && !nodes.has(row.target_id))nodes.set(row.target_id,{id:row.target_id,lemma:row.lemma,meaning:row.meaning});
  const all=[...nodes.values()];const before=all.find(node=>node.id===previous);
  const ordered=before?[before,...all.filter(node=>node.id!==before.id)]:all;
  const shown=ordered.slice(0,limit);const ids=new Set(shown.map(node=>node.id));
  return {nodes:shown,total:all.length,edges:relations.filter(row=>enabled.includes(row.kind)&&ids.has(row.target_id))};
}
export function graphPositions(ids:string[],width:number,height:number){
  const result:Record<string,{x:number;y:number}>={};
  const middle={x:width/2,y:height/2};if(!ids.length)return result;result[ids[0]]=middle;
  const others=ids.slice(1);const radiusX=Math.max(30,width/2-76),radiusY=Math.max(40,height/2-40);
  const rings=others.length>12?2:1;const inner=rings===2?Math.min(8,others.length):0;
  others.forEach((id,index)=>{
    const isInner=rings===2 && index<inner;const at=isInner?index:index-inner;
    const count=isInner?inner:others.length-inner;const angle=-Math.PI/2+2*Math.PI*(rings===1?index:at)/Math.max(1,count);
    const scale=isInner?.5:1;
    result[id]={x:middle.x+Math.cos(angle)*radiusX*scale,y:middle.y+Math.sin(angle)*radiusY*scale};
  });return result;
}
