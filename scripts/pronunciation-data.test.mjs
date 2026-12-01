import test from 'node:test';
import assert from 'node:assert/strict';
import {resolveEnglishPronunciation,pronunciationRole} from '../dist/pronunciation-data.js';
const ai={endpoint:'https://example.test/v1',model:'test'};
const input={id:'dictionary',word:'remonstrated',pos:'动词（过去式）',context:'He remonstrated.',ai};
const sound={word:input.word,pos:'verb',region:'US',ipa:'/rɪˈmɑːnstreɪtɪd/',audio:'recording.mp3'};
test('answer speech uses exact dictionary recording and POS without AI',async()=>{
 const ops=[];const value=await resolveEnglishPronunciation(input,async(op)=>{ops.push(op);return [sound];});
 assert.equal(value.sound.audio,'recording.mp3');assert.deepEqual(ops,['pronunciation_lookup']);
 assert.equal(pronunciationRole([{...sound,pos:'noun'},sound],input.pos),'verb');
});
test('dictionary IPA is used directly without an AI request',async()=>{
 const value=await resolveEnglishPronunciation(input,async op=>{assert.equal(op,'pronunciation_lookup');return [{...sound,audio:null}];});
 assert.equal(value.ipa,sound.ipa);
});
test('missing exact form requests IPA for the answer and original context, never the lemma',async()=>{
 const ops=[];const value=await resolveEnglishPronunciation(input,async(op,payload)=>{ops.push(op);if(op==='pronunciation_lookup')return [{...sound,word:'remonstrate'}];assert.equal(payload.word,'remonstrated');assert.equal(payload.context,input.context);assert.equal(payload.pos,input.pos);return {ipa_us:sound.ipa,ipa_uk:null};});
 assert.equal(value.ipa,sound.ipa);assert.equal(value.sound,undefined);assert.deepEqual(ops,['pronunciation_lookup','pronunciation_estimate']);
});
test('missing AI IPA fails for retry rather than silently synthesizing guessed text',async()=>{
 await assert.rejects(resolveEnglishPronunciation({...input,id:''},async()=>({ipa_us:null,ipa_uk:null})),/AI 音标未加载/);
});
test('leaving the question during lookup prevents subsequent AI requests',async()=>{
 let active=true;const ops=[];const value=await resolveEnglishPronunciation(input,async op=>{ops.push(op);active=false;return [];},()=>active);
 assert.equal(value,null);assert.deepEqual(ops,['pronunciation_lookup']);
});

test('available British dictionary audio is preferred over AI when US entry is empty',async()=>{
 const ops=[];const value=await resolveEnglishPronunciation(input,async op=>{ops.push(op);return [{...sound,ipa:'',audio:null},{...sound,region:'UK'}];});
 assert.equal(value.sound.audio,sound.audio);assert.equal(value.locale,'en-GB');assert.deepEqual(ops,['pronunciation_lookup']);
});
test('a single returned AI accent can still be played with the matching voice',async()=>{
 const value=await resolveEnglishPronunciation({...input,id:''},async()=>({ipa_us:null,ipa_uk:'/rɪˈmɒnstreɪtɪd/'}));
 assert.equal(value.locale,'en-GB');assert.equal(value.ipa,'/rɪˈmɒnstreɪtɪd/');
});
