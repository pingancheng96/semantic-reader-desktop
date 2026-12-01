import {AsyncAudioCache} from './async-audio-cache.js';
import {resolveEnglishPronunciation} from './pronunciation-data.js';
import {call,type KokoroStatus} from './runtime.js';
import {currentLanguage,languageKey} from './languages.js';
type Ai={endpoint:string;model:string};
type Prepared={word:string;buffer:AudioBuffer;voice?:never}|{word:string;voice:SpeechSynthesisVoice;buffer?:never};
const cache=new AsyncAudioCache<Prepared>(3);
let output:AudioContext|undefined;
export function reviewAudioContext(){return output??=new AudioContext();}
export function prepareReviewAnswerAudio(){
 try{void reviewAudioContext().resume().catch(()=>{});}catch{}
}
function settings(id:string,ai?:Ai){
 const language=currentLanguage();
 return {id,ai,language:language.code,engine:localStorage.getItem(languageKey('speechEngine'))||(language.code==='en'?'kokoro':'system'),library:localStorage.getItem(languageKey('pronunciationLibrary'))||'',variant:localStorage.getItem('kokoroVariant')==='int8'?'int8' as const:'fp32' as const,voice:localStorage.getItem(languageKey('speechVoice'))};
}
function prepared(config:ReturnType<typeof settings>){
 const key=JSON.stringify(config);
 const promise=cache.get(key,async current=>{
  const check=()=>{if(!current())throw Error('发音准备已取消');};check();
  const input=await call<{word:string;context:string;pos:string|null}>('review_answer_audio_input',{id:config.id});check();
  const local=(config.language==='en'&&config.engine!=='system')||(config.language==='da'&&config.engine==='piper');
  if(local){
   let wav:ArrayBuffer;
   if(config.language==='en'){
    const value=await resolveEnglishPronunciation({...input,id:config.library,ai:config.ai},call,current);check();if(!value)throw Error('发音准备已取消');
    if(value.sound?.audio){
     const encoded=await call<string>('pronunciation_audio',{id:config.library,key:value.sound.audio});check();
     wav=Uint8Array.from(atob(encoded),c=>c.charCodeAt(0)).buffer;
    }else{
     const status=await call<KokoroStatus>('kokoro_status');check();
     const variant=status[config.variant]?config.variant:status.int8?'int8':'fp32';
     if(!status[variant])throw Error('请先在设置中下载 Kokoro 本地模型');
     const {kokoroAudio}=await import('./kokoro-client.js');check();wav=await kokoroAudio(variant,value.ipa!,value.locale);
    }
   }else{
    const status=await call<{installed:boolean}>('piper_status');check();if(!status.installed)throw Error('请先在设置中下载 Piper 本地模型');
    const {piperAudio}=await import('./piper-client.js');check();wav=await piperAudio(input.word);
   }
   check();const buffer=await reviewAudioContext().decodeAudioData(wav);check();return {word:input.word,buffer};
  }
  const speech=window.speechSynthesis;if(!speech)throw Error('此电脑没有可用的系统语音');
  if(!speech.getVoices().length)await new Promise<void>(resolve=>{const done=()=>{clearTimeout(timer);speech.removeEventListener('voiceschanged',done);resolve();};const timer=setTimeout(done,1200);speech.addEventListener('voiceschanged',done);});
  check();const voices=speech.getVoices().filter(v=>v.localService&&v.lang.replace('_','-').split('-')[0]===config.language);
  const voice=voices.find(v=>v.voiceURI===config.voice)||voices[0];if(!voice)throw Error('没有此语言的本地声音，请在系统设置中下载语音');
  return {word:input.word,voice};
 });
 return {key,promise};
}
export function prefetchReviewAnswerAudio(id:string,ai?:Ai){
 const job=prepared(settings(id,ai));void job.promise.catch(()=>{});
 return ()=>cache.cancelPending(job.key);
}
export function reviewAnswerAudio(id:string,ai?:Ai){return prepared(settings(id,ai)).promise;}
