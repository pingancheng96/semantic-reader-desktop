// Display normalization only: retain the stored contextual grammar for matching and speech.
const labels:[RegExp,string][]=[
 [/\bpast[- ]perfect\b/gi,'过去完成时'],[/\bpresent[- ]perfect\b/gi,'现在完成时'],
 [/\bpast[- ]participle\b/gi,'过去分词'],[/\bpresent[- ]participle\b/gi,'现在分词'],
 [/\bpast[- ]tense\b/gi,'过去式'],[/\bpresent[- ]tense\b/gi,'现在时'],
 [/\bthird[- ]person\s+singular\b/gi,'第三人称单数'],[/\bbase\s+form\b/gi,'原形'],
 [/\binfinitive\b/gi,'不定式'],[/\bgerund\b/gi,'动名词'],[/\bparticiple\b/gi,'分词'],
 [/\bauxiliary\s+verb\b/gi,'助动词'],[/\bmodal\s+verb\b/gi,'情态动词'],
 [/\bphrasal\s+verb\b/gi,'短语动词'],[/\bverb\s+phrase\b/gi,'动词短语'],
 [/\bnoun\s+phrase\b/gi,'名词短语'],[/\badverbial\s+phrase\b/gi,'副词短语'],
 [/\badjectival\s+phrase\b/gi,'形容词短语'],
 [/\badverb(?:ial)?\b|\badv\./gi,'副词'],[/\badjectiv(?:e|al)\b|\badj\./gi,'形容词'],
 [/\bpronoun\b|\bpron\./gi,'代词'],[/\bpreposition\b|\bprep\./gi,'介词'],
 [/\bconjunction\b|\bconj\./gi,'连词'],[/\bdeterminer\b|\bdet\./gi,'限定词'],
 [/\binterjection\b/gi,'感叹词'],[/\bnoun\b|\bn\./gi,'名词'],[/\bverb\b|\bv\./gi,'动词'],
 [/\btransitive\b/gi,'及物'],[/\bintransitive\b/gi,'不及物'],
 [/\bpassive(?:\s+voice)?\b/gi,'被动语态'],[/\bactive(?:\s+voice)?\b/gi,'主动语态'],
 [/\bplural\b/gi,'复数'],[/\bsingular\b/gi,'单数'],[/\battributive\b/gi,'定语'],
 [/\bpredicative\b/gi,'表语'],[/\bcomparative\b/gi,'比较级'],[/\bsuperlative\b/gi,'最高级'],
 [/\bphrase\b/gi,'短语'],[/\bpast\b/gi,'过去式'],[/\bpresent\b/gi,'现在时'],
];
export function contextPosLabel(value?:string|null):string{
 let text=value?.trim()||'';
 for(const [pattern,label] of labels)text=text.replace(pattern,label);
 return text.replace(/\(/g,'（').replace(/\)/g,'）').replace(/([\u3400-\u9fff])\s+（/g,'$1（').replace(/,\s*/g,'，');
}
