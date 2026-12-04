import test from 'node:test';
import assert from 'node:assert/strict';
import {createCasesController,caseReadFailure} from '../../src/lib/cases/controller.mjs';
const origin='http://127.0.0.1:4318',env={ZENITH_OPERATOR_ORIGIN:origin,ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1'};
function fixture(){const calls=[],reader={directory:async()=>{calls.push('directory');return {};},scope:async key=>{calls.push(['scope',key]);return {};},read:async action=>{calls.push(action);return {};}};return {calls,controller:createCasesController({reader,env})};}
const request=(query='',headers={})=>new Request(origin+'/api/cases'+query,{headers:{host:'127.0.0.1:4318',...headers}});
test('local read transport resolves a directory, authorized scope and bounded Case queries only',async()=>{
 const f=fixture();await f.controller.get(request());await f.controller.get(request('?source=intake'));await f.controller.get(request('?source=intake&operation=list'));
 assert.deepEqual(f.calls,['directory',['scope','intake'],{sourceKey:'intake',operation:'case.list',resourceId:null,payload:{limit:25,cursor:null,state:null}}]);
 await f.controller.get(request('?source=other&operation=inspect&id=equal-id'));assert.equal(f.calls.at(-1).sourceKey,'other');
});
test('proposal discovery delegates a closed bounded read for the selected Case',async()=>{
 const {calls,controller}=fixture(),cursor='scope.'+'a'.repeat(64);
 await controller.get(request('?source=intake&operation=proposals&id=case-one&limit=3&cursor='+cursor));
 assert.deepEqual(calls,[{sourceKey:'intake',operation:'case.plan.proposal.list',resourceId:'case-one',payload:{limit:3,cursor}}]);
 await assert.rejects(controller.get(request('?source=intake&operation=proposals&id=case-one&proposal=forged')),{code:'invalid_case_read'});
 assert.equal(calls.length,1);
});

test('initial release review applies or recovers only through an admitted POST action',async()=>{
 const {readFile}=await import('node:fs/promises');
 const fixture=JSON.parse(await readFile(new URL('./fixtures/handling-graph-owner.v1.json',import.meta.url),'utf8'));
 const retained=fixture.observations.object.result.data.object_ref;
 const proposal=Buffer.from(JSON.stringify(retained)).toString('base64url');
 const scope={workspaceId:'fixture',sourceKey:'intake',storeId:retained.store_id,datasetEpoch:retained.dataset_epoch,viewerId:'reader',authorityEpoch:'epoch'};
 const calls=[];
 const controller=createCasesController({env,reader:{scope:async()=>({scope})},initialRelease:{
  async prepare(...args){calls.push(['prepare',...args]);},async apply(...args){calls.push(['apply',...args]);},
  async recover(...args){calls.push(['recover',...args]);},
 }});
 const selection={scope,caseId:'case-one',proposalRef:retained};
 const target={source:'intake',caseId:'case-one',proposal};
 await assert.rejects(controller.initialRelease(request(),{...target,operation:'prepare',reason:'Approved'}),{code:'case_read_wrong_origin'});
 await assert.rejects(controller.initialRelease(request('',{origin}),{...target,operation:'apply',reviewId:'approved',subject:'owner'}),{code:'invalid_case_read'});
 assert.deepEqual(calls,[]);
 const admitted=request('',{origin});
 const original={requestId:'original',commandDigest:'f'.repeat(64)};
 await controller.initialRelease(admitted,{...target,operation:'prepare',reason:'Approved'});
 await controller.initialRelease(admitted,{...target,operation:'apply',reviewId:'approved'});
 await controller.initialRelease(admitted,{...target,operation:'recover',original});
 assert.deepEqual(calls,[['prepare',selection,'Approved'],['apply',selection,'approved'],['recover',selection,original]]);
});
test('paths, authority overrides, ambiguous params and mutations are rejected by transport',async()=>{
 const f=fixture();for(const query of ['?path=/private/store','?source=a&source=b','?source=a&operation=close','?source=a&operation=list&limit=101','?source=a&operation=inspect&id=one&viewer=owner','?source=a&operation=inspect&id=one&id=two','?operation=list'])await assert.rejects(f.controller.get(request(query)),{code:'invalid_case_read'});
 assert.equal(f.calls.length,0);
});
test('cross-site, wrong Host, wrong Origin and non-operator requests are denied before reading',async()=>{
 const f=fixture();for(const headers of [{'sec-fetch-site':'cross-site'},{host:'evil.test'},{origin:'https://evil.test'}])await assert.rejects(f.controller.get(request('',headers)),{code:'case_read_wrong_origin'});
 await assert.rejects(createCasesController({reader:{},env:{...env,ZENITH_LOCAL_OPERATOR:'0'}}).get(request()),{code:'case_read_wrong_origin'});assert.equal(f.calls.length,0);
});
test('public failures omit hidden existence, paths, proof bytes and arbitrary owner text',()=>{
 assert.deepEqual(caseReadFailure({code:'forbidden',message:'secret'}),{status:403,body:{error:'case_read_forbidden'}});
 assert.deepEqual(caseReadFailure({code:'unexpected',message:'/private/key',detail:{proof:'secret'}}),{status:503,body:{error:'case_read_unavailable'}});
 assert.equal(caseReadFailure({code:'store_identity_mismatch'}).body.error,'case_source_identity_mismatch');
});

test('graph and complete content reads establish scope and expose no arbitrary object or authority parameters',async()=>{
 const scope={workspaceId:'w',sourceKey:'intake',storeId:'s',datasetEpoch:'e',viewerId:'v',authorityEpoch:'a'},calls=[];
 const controller=createCasesController({env,reader:{scope:async key=>{calls.push(['scope',key]);return {scope};}},graphs:{read:async opts=>{calls.push(['graph',opts]);return {model:{}};},readContent:async opts=>{calls.push(['content',opts]);return {};},readNode:async opts=>{calls.push(['node',opts]);return {};}}});
 await controller.get(request('?source=intake&operation=graph&id=case-one&plan=plan-one'));
 assert.deepEqual(calls,[['scope','intake'],['graph',{scope,caseId:'case-one',casePlanId:'plan-one',cursor:null}]]);
 for(const query of ['?source=intake&operation=graph&id=case-one&ref=raw','?source=intake&operation=node&id=case-one','?source=intake&operation=graph&id=case-one&plan=../path','?source=intake&operation=content&id=case-one&cursor=../path'])await assert.rejects(controller.get(request(query)),{code:'invalid_case_read'});
 assert.equal(calls.length,2);
});
