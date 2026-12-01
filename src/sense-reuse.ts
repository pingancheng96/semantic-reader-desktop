export function posCategory(value?:string|null):string|undefined {
  const text=value?.trim().toLowerCase();
  if(!text)return;
  for(const [kind,names] of [
    ['adverb',['副词','adverb','adv','adv.']],['adjective',['形容词','adjective','adj','adj.']],
    ['pronoun',['代词','pronoun','pron','pron.']],['noun',['名词','noun','n','n.']],
    ['verb',['动词','verb','v','v.','vi','vt','vi.','vt.']],['preposition',['介词','preposition','prep','prep.']],
    ['conjunction',['连词','conjunction','conj','conj.']],['determiner',['限定词','冠词','determiner','article','det','det.']],
    ['interjection',['感叹词','interjection','interj','interj.']],
  ] as [string,string[]][]) if(names.some(name=>/[^\x00-\x7f]/.test(name)||name.length>3?text.includes(name):text===name))return kind;
}
export function differentPos(a?:string|null,b?:string|null) {
 const x=posCategory(a),y=posCategory(b);return Boolean(x&&y&&x!==y);
}

export function entryPosLabel(value?:string|null):string|undefined {
 const kind=posCategory(value);
 return kind ? ({noun:'名词',verb:'动词',adjective:'形容词',adverb:'副词',pronoun:'代词',preposition:'介词',conjunction:'连词',determiner:'限定词',interjection:'感叹词'} as Record<string,string>)[kind] : undefined;
}
