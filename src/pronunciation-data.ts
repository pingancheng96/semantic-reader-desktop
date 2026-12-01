import {posCategory} from './sense-reuse.js';
export type Accent='UK'|'US';
export type Sound={word:string;pos:string;region:Accent;ipa:string;audio:string|null};
export type Estimate={ipa_uk:string|null;ipa_us:string|null};
export type PronunciationInput={id:string;word:string;pos?:string|null;context?:string;ai?:{endpoint:string;model:string}};
export function exactSounds(sounds:Sound[],word:string){return sounds.filter(sound=>sound.word===word.trim().toLowerCase());}
export function pronunciationRole(sounds:Sound[],pos?:string|null){
 const roles=[...new Set(sounds.map(sound=>sound.pos).filter(Boolean))];
 return roles.find(role=>role===pos)||roles.find(role=>posCategory(role)&&posCategory(role)===posCategory(pos))||roles[0]||pos||'';
}
export function soundsForRole(sounds:Sound[],role:string){return sounds.filter(sound=>sound.pos===role||!sound.pos);}
type Request=<T>(op:string,payload:object)=>Promise<T>;
export function estimatePronunciation(input:PronunciationInput,request:Request){
 return request<Estimate>('pronunciation_estimate',{...input.ai,word:input.word,context:input.context,pos:input.pos});
}
export async function resolveEnglishPronunciation(input:PronunciationInput,request:Request,current=()=>true){
 let sounds:Sound[]=[];
 if(input.id){try{sounds=exactSounds(await request<Sound[]>('pronunciation_lookup',{id:input.id,word:input.word}),input.word);}catch(error){if(!input.ai)throw error;}}
 if(!current())return null;
 const role=pronunciationRole(sounds,input.pos);const matching=soundsForRole(sounds,role);
 const usable=(sound:Sound)=>Boolean(sound.audio||sound.ipa);
 const sound=matching.find(sound=>sound.region==='US'&&usable(sound))||matching.find(sound=>sound.region==='UK'&&usable(sound))||matching.find(sound=>sound.region==='US')||matching.find(sound=>sound.region==='UK');
 const locale=sound?.region==='UK'?'en-GB':'en-US';
 if(sound?.audio||sound?.ipa)return {sound,ipa:sound.ipa||null,locale} as const;
 if(!input.ai)throw Error('本地没有此答案的读音，请先配置 AI 生成音标');
 const estimated=await estimatePronunciation({...input,pos:role},request);
 if(!current())return null;
 const ipa=locale==='en-US'?estimated.ipa_us:estimated.ipa_uk;
 if(ipa)return {sound:undefined,ipa,locale} as const;
 if(estimated.ipa_uk)return {sound:undefined,ipa:estimated.ipa_uk,locale:'en-GB'} as const;
 if(estimated.ipa_us)return {sound:undefined,ipa:estimated.ipa_us,locale:'en-US'} as const;
 throw Error('AI 音标未加载，请重试朗读答案');
}
