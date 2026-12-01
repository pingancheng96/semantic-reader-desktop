import assert from 'node:assert/strict';
import test from 'node:test';
import {differentPos,posCategory,entryPosLabel} from '../dist/sense-reuse.js';
test('reuse labels compare grammatical categories across labels and phrases',()=>{
 assert.equal(differentPos('名词短语','verb'),true);
 assert.equal(differentPos('past-tense verb','动词'),false);
 assert.equal(differentPos('副词','形容词'),true);
 assert.equal(differentPos(null,'名词'),false);
 assert.equal(posCategory('adverbial phrase'),'adverb');
 assert.equal(posCategory('pronoun'),'pronoun');
 assert.equal(posCategory('unspecified'),undefined);
});

test('entry labels omit inflection and do not invent categories for legacy participles',()=>{
 assert.equal(entryPosLabel('动词（现在分词）'),'动词');
 assert.equal(entryPosLabel('过去分词（作后置修饰语，表被动）'),undefined);
 assert.equal(entryPosLabel(undefined),undefined);
});
