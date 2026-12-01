import test from 'node:test';
import assert from 'node:assert/strict';
import {openReadingTab,closeReadingTab} from '../dist/reading-tabs.js';
const a={id:'a',title:'First'},b={id:'b',title:'Second'},c={id:'c',title:'Third'};
test('opening a backlink preserves the original tab and reuses already open documents',()=>{
 let tabs=openReadingTab([],a);tabs=openReadingTab(tabs,b);tabs=openReadingTab(tabs,{...a,title:'Renamed'});
 assert.deepEqual(tabs,[{...a,title:'Renamed'},b]);assert.deepEqual(Object.keys(tabs[0]).sort(),['id','title']);
});
test('closing active tabs selects the adjacent document; closing background tabs preserves the active one',()=>{
 assert.deepEqual(closeReadingTab([a,b,c],'b','b'),{tabs:[a,c],active:'c'});
 assert.deepEqual(closeReadingTab([a,b,c],'c','c'),{tabs:[a,b],active:'b'});
 assert.deepEqual(closeReadingTab([a,b,c],'b','a'),{tabs:[b,c],active:'b'});
 assert.deepEqual(closeReadingTab([a],'a','a'),{tabs:[],active:''});
 assert.deepEqual(closeReadingTab([a,b],'a','absent'),{tabs:[a,b],active:'a'});
});
