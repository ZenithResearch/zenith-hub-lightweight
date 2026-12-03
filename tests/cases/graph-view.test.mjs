import test from 'node:test';import assert from 'node:assert/strict';
import {defaultCaseGraphView,readCaseGraphView,saveCaseGraphView} from '../../src/lib/cases/graph-view.mjs';
const scope={workspaceId:'w',sourceKey:'s',storeId:'store',datasetEpoch:'epoch',viewerId:'viewer',authorityEpoch:'authority'};
test('graph preferences retain same-scope node and mode but never restore another plan or authority',()=>{
 const data=new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)},view={mode:'execution',selectedNodeId:'review',nodePage:2,cursor:'opaque'};
 saveCaseGraphView(storage,scope,'case','plan',view);assert.deepEqual(readCaseGraphView(storage,scope,'case','plan'),{...defaultCaseGraphView(),...view});
 for(const next of [{...scope,sourceKey:'other'},{...scope,datasetEpoch:'new'},{...scope,viewerId:'other'},{...scope,authorityEpoch:'new'}])assert.deepEqual(readCaseGraphView(storage,next,'case','plan'),defaultCaseGraphView());
 assert.deepEqual(readCaseGraphView(storage,scope,'case','new-plan'),defaultCaseGraphView());
 assert.throws(()=>saveCaseGraphView(storage,scope,'case','plan',{...view,privateContent:'not preferences'}));
 const [key,bytes]=[...data][0];data.set(key,bytes.replace('execution','bad-mode'));assert.deepEqual(readCaseGraphView(storage,scope,'case','plan'),defaultCaseGraphView());
});
test('execution mapping and Runtime node selection survive refresh as scoped navigation only',()=>{
 const data=new Map(),storage={getItem:k=>data.get(k),setItem:(k,v)=>data.set(k,v)};
 const view={...defaultCaseGraphView(),mode:'execution',selectedNodeId:'Compute:Step-1',executionCursor:'opaque_runtime',mapCursor:'owner-page.signature',map:'encoded_map_ref'};
 saveCaseGraphView(storage,scope,'case','plan',view);
 assert.deepEqual(readCaseGraphView(storage,scope,'case','plan'),view);
 for(const next of [{...scope,workspaceId:'other'},{...scope,storeId:'different'}])assert.deepEqual(readCaseGraphView(storage,next,'case','plan'),defaultCaseGraphView());
 const saved=JSON.parse(data.get('zenith:case-graph:view:v2'));
 assert.deepEqual(Object.keys(saved.view).sort(),Object.keys(defaultCaseGraphView()).sort());
});
test('older graph preferences gain empty execution continuations without widening their binding',()=>{
 const binding=JSON.stringify([JSON.stringify([scope.workspaceId,scope.sourceKey,scope.storeId,scope.datasetEpoch,scope.viewerId,scope.authorityEpoch]),'case','plan']);
 const view={mode:'handling',selectedNodeId:'review',nodePage:1,cursor:null};
 const storage={getItem:key=>key==='zenith:case-graph:view:v1'?JSON.stringify({schema:'zenith.hub-case-graph-view.v1',binding,view}):null};
 assert.deepEqual(readCaseGraphView(storage,scope,'case','plan'),{...defaultCaseGraphView(),...view});
 assert.deepEqual(readCaseGraphView(storage,scope,'another','plan'),defaultCaseGraphView());
});
