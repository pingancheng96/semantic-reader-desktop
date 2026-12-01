export type AnnotationRange = {id:string;start:number;end:number};
// Disjoint pieces keep text and highlight paint unique even when annotations nest.
export function annotationSegments<M extends AnnotationRange>(marks:M[],start:number,end:number) {
  const relevant=marks.filter(mark=>mark.start<end && mark.end>start);
  const points=[...new Set([start,end,...relevant.flatMap(mark=>[Math.max(start,mark.start),Math.min(end,mark.end)])])].sort((a,b)=>a-b);
  return points.slice(0,-1).map((a,index)=>({start:a,end:points[index+1],marks:relevant.filter(mark=>mark.start<=a && mark.end>=points[index+1]).sort((a,b)=>(a.end-a.start)-(b.end-b.start)||a.id.localeCompare(b.id))}));
}
