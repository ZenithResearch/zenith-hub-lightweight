import test from 'node:test';
import assert from 'node:assert/strict';
import {caseViewScope,createCaseViewCache} from '../../src/lib/cases/view-cache.mjs';
const scope={workspaceId:'workspace',sourceKey:'intake',storeId:'store',datasetEpoch:'dataset',viewerId:'viewer',authorityEpoch:'authority'};
const value={schema:'test.case-view.v1',record:{id:'case-one',version:1}};
const make=options=>createCaseViewCache({validateSnapshot:v=>v?.schema==='test.case-view.v1',...options});
test('a scope is established before hydration and every identity dimension isolates content',()=>{
 for(const field of Object.keys(scope)){
  const cache=make(),ticket=cache.begin(scope,'list');cache.commit(ticket,value);
  const next={...scope,[field]:'another'};
  assert.equal(cache.peek(next,'list'),null);
  cache.activate(next);assert.equal(cache.peek(scope,'list'),null);
  assert.equal(cache.commit(ticket,value),false);
 }
});
test('a forbidden response invalidates in-flight results and private data without requiring a new scope string',()=>{
 const cache=make(),ticket=cache.begin(scope,'list');cache.commit(ticket,value);
 cache.failed('forbidden');assert.equal(cache.peek(scope,'list'),null);assert.equal(cache.commit(ticket,value),false);
 const fresh=cache.begin(scope,'list');assert.equal(cache.commit(fresh,value),true);
});
test('network failure retains only bounded stale observations and no operation authority',()=>{
 let now=100;const cache=make({clock:()=>now,maxAge:10,retention:30}),ticket=cache.begin(scope,'list');
 cache.commit(ticket,value);assert.equal(cache.peek(scope,'list').stale,false);
 cache.failed('network');assert.equal(cache.peek(scope,'list').stale,true);
 now=130;assert.equal(cache.peek(scope,'list'),null);
 assert.equal('apply' in cache,false);
});
test('late completion after manual clear, dataset restore or authority change cannot revive old content',()=>{
 const cache=make(),ticket=cache.begin(scope,'detail');cache.clear();assert.equal(cache.commit(ticket,value),false);
 const next=cache.begin(scope,'detail');cache.activate({...scope,datasetEpoch:'restored'});assert.equal(cache.commit(next,value),false);
});
test('invalid snapshots never enter cache and callers cannot mutate retained data',()=>{
 const cache=make(),ticket=cache.begin(scope,'detail');assert.throws(()=>cache.commit(ticket,{schema:'other'}),/incompatible/);
 cache.commit(ticket,value);const first=cache.peek(scope,'detail');first.value.record.version=999;
 assert.equal(cache.peek(scope,'detail').value.record.version,1);
});
test('LRU and byte bounds retain no oversized or excess data',()=>{
 const cache=make({maxEntries:2,maxBytes:300});
 for(const query of ['one','two'])cache.commit(cache.begin(scope,query),value);
 cache.peek(scope,'one');cache.commit(cache.begin(scope,'three'),value);assert.equal(cache.peek(scope,'two'),null);
 assert.equal(cache.commit(cache.begin(scope,'one'),{...value,body:'x'.repeat(500)}),false);assert.equal(cache.peek(scope,'one'),null);
});
test('scope rejects missing identities and unexpected fields such as credentials',()=>{
 assert.throws(()=>caseViewScope({...scope,credential:'private'}),/invalid_case_view_scope/);
 assert.throws(()=>caseViewScope({...scope,authorityEpoch:''}),/invalid_case_view_scope/);
});
test('the byte budget bounds the whole cache, including individually valid entries',()=>{
 const cache=make({maxEntries:10,maxBytes:240});
 cache.commit(cache.begin(scope,'one'),value);cache.commit(cache.begin(scope,'two'),value);
 assert.equal(cache.peek(scope,'one'),null);assert.ok(cache.peek(scope,'two'));
});
