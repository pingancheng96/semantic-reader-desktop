import assert from 'node:assert/strict';
import test from 'node:test';
import {savedLearningNotes} from '../dist/saved-learning.js';
test('saved learning keeps source notes separate and prefers a complete note',()=>{
 const partial={id:'a',title:'First book',context:'first passage',learning:JSON.stringify({usage_note:'older usage',example:'Old example.'})};
 const complete={id:'b',title:'Second book',surface:'inspected',context:'second passage',learning:JSON.stringify({etymology:'spect means look',mnemonic:'inspect: look into',usage_note:'new usage',example:'They inspected it.',related:[{expression:'examine',kind:'synonym',note:'检查'}]})};
 const notes=savedLearningNotes([partial,complete]);
 assert.equal(notes[0].source.id,'b');assert.equal(notes[0].source.context,'second passage');
 assert.equal(notes[0].learning.mnemonic,'inspect: look into');
 assert.equal(notes[1].learning.usage_note,'older usage');assert.equal(notes[1].learning.mnemonic,'');
 assert.equal(partial.learning.includes('spect'),false);
});
test('legacy or damaged notes cannot break word details',()=>{
 const notes=savedLearningNotes([{id:'bad',title:'Bad',learning:'{'},{id:'null',title:'Null',learning:'null'},{id:'ipa',title:'IPA only',learning:'{"ipa_us":"/test/"}'},{id:'old',title:'Old',learning:'{"etymology":"Old source","related":null}'}]);
 assert.equal(notes.length,1);assert.equal(notes[0].source.id,'old');assert.deepEqual(notes[0].learning.related,[]);
});

test('context note selection excludes roots-only records when roots are sense-level',()=>{
 const sources=[{id:'roots',title:'Roots',learning:'{"etymology":"root","mnemonic":"aid"}'},{id:'usage',title:'Usage',learning:'{"usage_note":"in context","related":[]}'}];
 const notes=savedLearningNotes(sources,false);assert.equal(notes.length,1);assert.equal(notes[0].source.id,'usage');
});
