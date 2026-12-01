import assert from 'node:assert/strict';
import test from 'node:test';
import {annotationSegments} from '../dist/annotations.js';
test('nested annotations paint every character once and expose all matching notes',()=>{
 const word={id:'word',start:4,end:13},phrase={id:'phrase',start:4,end:16};
 for(const marks of [[word,phrase],[phrase,word]]) {
  const segments=annotationSegments(marks,0,20);
  assert.deepEqual(segments.map(s=>[s.start,s.end,s.marks.map(m=>m.id)]),[[0,4,[]],[4,13,['word','phrase']],[13,16,['phrase']],[16,20,[]]]);
  assert.equal(segments.reduce((n,s)=>n+s.end-s.start,0),20);
 }
 assert.deepEqual(annotationSegments([word,phrase],8,15).map(s=>s.marks.length),[2,1]);
});
