import test from 'node:test';
import assert from 'node:assert/strict';
import {graphNeighbors,graphPositions} from '../dist/word-graph-model.js';
test('graph filters relationship types while preserving distinct senses and parallel links',()=>{
  const rows=[
    {target_id:'a',lemma:'bank',meaning:'河岸',kind:'synonym'},
    {target_id:'a',lemma:'bank',meaning:'河岸',kind:'root'},
    {target_id:'b',lemma:'bank',meaning:'银行',kind:'spelling'},
    {target_id:'center',lemma:'self',meaning:'self',kind:'family'},
  ];
  const all=graphNeighbors('center',rows,['synonym','root','spelling','family'],12);
  assert.equal(all.nodes.length,2);assert.equal(all.edges.length,3);
  const filtered=graphNeighbors('center',rows,['synonym'],12);
  assert.equal(filtered.nodes.length,1);assert.equal(filtered.edges.length,1);
  assert.equal(filtered.nodes[0].meaning,'河岸');
  assert.equal(graphNeighbors('center',rows,[],12).nodes.length,0);
});
test('previous center remains visible when limiting a large neighborhood',()=>{
  const rows=Array.from({length:100},(_,i)=>({target_id:String(i),lemma:'word'+i,meaning:'sense',kind:'synonym'}));
  const graph=graphNeighbors('center',rows,['synonym'],12,'99');
  assert.equal(graph.nodes[0].id,'99');assert.equal(graph.nodes.length,12);
  assert.equal(graph.total,100);assert.equal(graph.edges.length,12);
});
test('graph positions remain bounded for narrow and wide canvases',()=>{
  for(const width of [300,600,1000])for(const count of [0,1,5,13,25,49]){
    const ids=Array.from({length:count},(_,i)=>String(i));
    const positions=graphPositions(ids,width,480);
    assert.equal(Object.keys(positions).length,count);
    for(const point of Object.values(positions)){
      assert.ok(Number.isFinite(point.x)&&Number.isFinite(point.y));
      assert.ok(point.x>=0&&point.x<=width);assert.ok(point.y>=0&&point.y<=480);
    }
    if(count)assert.deepEqual(positions['0'],{x:width/2,y:240});
  }
});
