import {React} from './runtime.js';
import {reviewAnswerAudio,reviewAudioContext} from './review-answer-audio.js';
export {prepareReviewAnswerAudio,prefetchReviewAnswerAudio} from './review-answer-audio.js';
const {useEffect,useRef,useState}=React;
export function ReviewAnswerSpeech({id,answer,ai}:{id:string;answer:string;ai?:{endpoint:string;model:string}}){
 const [loading,setLoading]=useState(false);const [playing,setPlaying]=useState(false);const [error,setError]=useState('');
 const generation=useRef(0);const source=useRef<AudioBufferSourceNode|null>(null);
 function stop(){try{source.current?.stop();}catch{}source.current=null;window.speechSynthesis?.cancel();}
 useEffect(()=>{setLoading(false);setPlaying(false);setError('');const request=generation.current;const timer=window.setTimeout(()=>{if(generation.current===request&&answer.trim())void play(true);},0);return()=>{window.clearTimeout(timer);generation.current++;stop();};},[id,answer]);
 async function play(automatic=false){
  if(playing&&!automatic){generation.current++;stop();setPlaying(false);return;}
  const token=++generation.current;const current=()=>generation.current===token;
  setLoading(true);setError('');stop();
  try{
   const audio=await reviewAnswerAudio(id,ai);if(!current())return;
   if(audio.word!==answer)throw Error('答案已变化，请重新打开本题');
   if(audio.buffer){
    const context=reviewAudioContext();await context.resume();if(!current())return;
    if(context.state!=='running')throw Error('请再次点击朗读答案');
    const node=context.createBufferSource();node.buffer=audio.buffer;node.connect(context.destination);source.current=node;
    node.onended=()=>{if(current()){setPlaying(false);source.current=null;}};node.start();setPlaying(true);
   }else{
    const speech=window.speechSynthesis;const utterance=new SpeechSynthesisUtterance(answer);utterance.voice=audio.voice;utterance.lang=audio.voice.lang;
    utterance.onend=()=>{if(current())setPlaying(false);};utterance.onerror=()=>{if(current()){setPlaying(false);setError('朗读未完成，请重试');}};
    speech.speak(utterance);setPlaying(true);
   }
  }catch(reason){if(current()){setPlaying(false);setError(String(reason));}}
  finally{if(current())setLoading(false);}
 }
 return <span className="review-answer-speech"><button type="button" className="quiet" aria-label={playing?'停止朗读答案':'朗读答案'} disabled={loading||!answer} onClick={()=>void play()}>{loading?'正在准备…':playing?'停止朗读':'🔊 朗读答案'}</button>{error&&<small role="alert">{error}</small>}</span>;
}
