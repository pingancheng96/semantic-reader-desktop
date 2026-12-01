export type LearningSource={id:string;title:string;document_id?:string;surface?:string;context?:string|null;learning?:string|null};
type Related={expression:string;kind:'synonym'|'related'|'collocation';note:string};
const text=(value:unknown)=>typeof value==='string'?value.trim():'';
export function savedLearningNotes<T extends LearningSource>(sources:T[],includeOrigins=true) {
  return sources.flatMap(source=>{
    if(!source.learning)return [];
    let raw:Record<string,unknown>;
    try {const value=JSON.parse(source.learning);if(!value||typeof value!=='object'||Array.isArray(value))return [];raw=value;}catch{return [];}
    const related:Related[]=Array.isArray(raw.related)?raw.related.flatMap(item=>{
      if(!item||typeof item!=='object'||!['synonym','related','collocation'].includes(item.kind)||!text(item.expression)||!text(item.note))return [];
      return [{expression:text(item.expression),kind:item.kind as Related['kind'],note:text(item.note)}];
    }):[];
    const learning={usage_note:text(raw.usage_note),example:text(raw.example),etymology:text(raw.etymology),mnemonic:text(raw.mnemonic),part_of_speech:text(raw.part_of_speech),entry_part_of_speech:text(raw.entry_part_of_speech),related};
    const score=(includeOrigins ? Number(Boolean(learning.etymology))*4+Number(Boolean(learning.mnemonic))*4 : 0)+Number(Boolean(learning.usage_note))+Number(Boolean(learning.example))+Math.min(related.length,3);
    return score?[{source,learning,score}]:[];
  }).sort((a,b)=>b.score-a.score);
}
