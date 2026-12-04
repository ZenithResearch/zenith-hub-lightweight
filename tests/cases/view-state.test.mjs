import test from 'node:test';
import assert from 'node:assert/strict';
import {defaultCasesView,readCasesView,restoreCasesView,saveCasesView,selectCaseSource} from '../../src/lib/cases/view-state.mjs';
const storage=()=>{const values=new Map();return {values,getItem:k=>values.get(k)||null,setItem:(k,v)=>values.set(k,v)};};
test('refresh restores only same-workspace source, selection, filter and inspector preferences',()=>{
 const s=storage(),view={sourceKey:'intake',selectedCaseId:'case-one',stateFilter:'open',section:'activity'};
 assert.equal(saveCasesView(s,'workspace-one',view),true);assert.deepEqual(readCasesView(s,'workspace-one'),view);assert.deepEqual(readCasesView(s,'workspace-two'),defaultCasesView());
 assert.equal([...s.values.values()].some(v=>v.includes('viewerId')||v.includes('obligation')||v.includes('credential')),false);
});
test('source switch clears equal-id Case selection and inspection while same-source navigation retains it',()=>{
 const v={...defaultCasesView(),sourceKey:'intake',selectedCaseId:'equal-id',section:'plan'};
 assert.deepEqual(selectCaseSource(v,'intake'),v);assert.deepEqual(selectCaseSource(v,'other'),{...v,sourceKey:'other',selectedCaseId:'',section:'overview'});
});
test('unknown/private fields, malformed storage and unavailable storage cannot hydrate a Case snapshot',()=>{
 const s=storage();saveCasesView(s,'workspace',defaultCasesView());const key=[...s.values.keys()][0];
 for(const value of ['{',JSON.stringify({schema:'zenith.hub-cases-view.v1',workspaceId:'other',view:defaultCasesView()}),JSON.stringify({schema:'zenith.hub-cases-view.v1',workspaceId:'workspace',view:{...defaultCasesView(),credential:'secret'}})]){s.values.set(key,value);assert.deepEqual(readCasesView(s,'workspace'),defaultCasesView());}
 assert.deepEqual(readCasesView({getItem(){throw Error('unavailable');}},'workspace'),defaultCasesView());
 assert.throws(()=>saveCasesView(s,'workspace',{...defaultCasesView(),case:{details:'private'}}),/invalid_case_view/);
});
test('source-only routes cannot restore a saved selection from another inbox or source',()=>{
 const saved={...defaultCasesView(),sourceKey:'source-a',selectedCaseId:'equal-id',section:'plan'};
 assert.equal(restoreCasesView(saved,{sourceKey:'source-b'}).selectedCaseId,'');
 assert.equal(restoreCasesView(saved,{sourceKey:'source-a'}).selectedCaseId,'');
 assert.equal(restoreCasesView(saved).selectedCaseId,'equal-id');
 assert.deepEqual(restoreCasesView(saved,{sourceKey:'source-b',caseId:'equal-id'}),{...saved,sourceKey:'source-b',section:'overview'});
});
