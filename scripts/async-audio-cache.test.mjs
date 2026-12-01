import test from 'node:test';
import assert from 'node:assert/strict';
import {AsyncAudioCache} from '../dist/async-audio-cache.js';
test('answer playback joins the background job and reuses the prepared audio',async()=>{
 const cache=new AsyncAudioCache();let count=0,resolve;
 const waiting=new Promise(done=>resolve=done);
 const preload=cache.get('answer',async()=>{count++;await waiting;return 'decoded audio';});
 const playback=cache.get('answer',async()=>{throw Error('must not generate twice');});
 assert.equal(preload,playback);resolve();assert.equal(await playback,'decoded audio');assert.equal(count,1);
 assert.equal(await cache.get('answer',async()=>{throw Error('must use cached audio');}),'decoded audio');
});
test('failed preparation is removed so revealing the answer or replay can retry',async()=>{
 const cache=new AsyncAudioCache();await assert.rejects(cache.get('answer',async()=>{throw Error('AI unavailable');}),/AI unavailable/);
 assert.equal(await cache.get('answer',async()=> 'retried audio'),'retried audio');
});
test('leaving a question cancels pending preparation without deleting a newer job',async()=>{
 const cache=new AsyncAudioCache();let resume;
 const waiting=new Promise(done=>resume=done);
 const old=cache.get('answer',async current=>{await waiting;if(!current())throw Error('cancelled');return 'old';});
 await Promise.resolve();cache.cancelPending('answer');
 const next=cache.get('answer',async()=> 'new');resume();await assert.rejects(old,/cancelled/);
 assert.equal(await next,'new');assert.equal(await cache.get('answer',async()=> 'wrong'),'new');
});
test('the answer audio cache keeps only a bounded set of recent decoded answers',async()=>{
 const cache=new AsyncAudioCache(2);let count=0;
 await cache.get('first',async()=>{count++;return 'first';});cache.cancelPending('first');
 assert.equal(await cache.get('first',async()=> 'wrong'),'first');
 await cache.get('second',async()=> 'second');await cache.get('third',async()=> 'third');
 await cache.get('first',async()=>{count++;return 'first again';});assert.equal(count,2);
});
