import assert from 'node:assert/strict';
import test from 'node:test';
import {originsFrom} from '../dist/origins-data.js';
test('origins travel with the owning sense rather than the occurrence ID',()=>{
 assert.deepEqual(originsFrom({id:'occurrence',sense_id:'sense',sense_etymology:'root',sense_mnemonic:'memory'}),{sense_id:'sense',etymology:'root',mnemonic:'memory'});
 assert.deepEqual(originsFrom({id:'sense',sense_etymology:'root',sense_mnemonic:'memory'}),{sense_id:'sense',etymology:'root',mnemonic:'memory'});
});
test('empty prefetched fields are loaded data; missing old fields require fallback',()=>{
 assert.deepEqual(originsFrom({id:'sense',sense_etymology:'',sense_mnemonic:''}),{sense_id:'sense',etymology:'',mnemonic:''});
 assert.equal(originsFrom({id:'sense'}),undefined);
 assert.equal(originsFrom({sense_etymology:'root',sense_mnemonic:'memory'}),undefined);
});
