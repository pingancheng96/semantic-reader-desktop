import test from 'node:test';
import assert from 'node:assert/strict';
import {reviewReturnAction} from '../dist/review-shortcuts.js';
const key={key:'Enter',repeat:false,isComposing:false,ctrlKey:false,altKey:false,metaKey:false,shiftKey:false};
const state={verdict:'exact',accepted:true,hints:0,revealed:0,busy:false};
test('Return uses the default rating after answering, including earlier review after hints or reveal',()=>{
 assert.deepEqual(reviewReturnAction(key,state,false),{rating:3,remembered:true});
 for(const change of [{verdict:'revealed',accepted:false,revealed:1},{hints:1},{verdict:'accepted'},{verdict:'rejected',accepted:false}])assert.deepEqual(reviewReturnAction(key,{...state,...change},false),{rating:3,remembered:false});
});
test('Return does not rate unanswered questions, interrupt editing, or repeat a rating',()=>{
 assert.equal(reviewReturnAction(key,{...state,verdict:undefined},false),null);
 assert.equal(reviewReturnAction(key,{...state,busy:true},false),null);
 assert.equal(reviewReturnAction(key,state,true),null);
 for(const change of [{repeat:true},{isComposing:true},{ctrlKey:true},{metaKey:true},{shiftKey:true},{altKey:true},{key:'Escape'}])assert.equal(reviewReturnAction({...key,...change},state,false),null);
});
