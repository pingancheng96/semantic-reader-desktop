import test from 'node:test';
import assert from 'node:assert/strict';
import {contextPosLabel} from '../dist/context-pos.js';
test('contextual POS labels use Chinese without losing inflection',()=>{
 assert.equal(contextPosLabel('verb (past tense)'), '动词（过去式）');
 assert.equal(contextPosLabel('verb (present participle, passive voice)'), '动词（现在分词，被动语态）');
 assert.equal(contextPosLabel('adverbial phrase'), '副词短语');
 assert.equal(contextPosLabel('noun (plural)'), '名词（复数）');
 assert.equal(contextPosLabel('动词（过去式）'), '动词（过去式）');
 assert.equal(contextPosLabel(null), '');
 assert.equal(contextPosLabel('adjective (modifying spectacle)'), '形容词（modifying spectacle）');
});
