/** Adversarial authority fixtures; no live Matrix account, server or credentials are used. */
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import {createMatrixController} from '../../src/lib/setup/matrix-controller.mjs';
import {saveMatrixSession} from '../../src/lib/setup/matrix-session.mjs';
import {digest} from '../../src/lib/setup/catalog.mjs';
const origin='http://127.0.0.1:4951';
test('independent generic Matrix controllers cannot submit the same reviewed createRoom twice',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-authority-race-')));
 t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const session={endpoint:'http://127.0.0.1:5888',token:'isolated-fixture-token',userId:'@operator:fixture.invalid',deviceId:'FIXTURE'};
 const credentialRef=await saveMatrixSession(root,session),reviews=new Map();
 let state={schema:'zenith.hub-setup-state.v1',revision:0,selection:[],operations:{},instances:[{instanceId:'matrix-fixture',componentId:'matrix',mode:'connect',config:{endpoint:session.endpoint},enabled:true,matrix:{schema:'zenith.hub-matrix-binding.v1',account:{endpoint:session.endpoint,userId:session.userId,deviceId:session.deviceId,credentialRef,credentialDigest:digest(session),externalSession:false}}}]};
 let chain=Promise.resolve(),race=false,readers=0,release;
 const barrier=new Promise(resolve=>{release=resolve;}),store={
  async read(){const snapshot=structuredClone(state);if(race&&!snapshot.instances[0].matrix.operations?.length&&readers<2){readers++;if(readers===2)release();await barrier;}return snapshot;},
  write(fn){const result=chain.then(async()=>{const next=structuredClone(state),value=await fn(next);next.revision++;state=next;return value;});chain=result.catch(()=>{});return result;},
  async saveReview(plan){reviews.set(plan.id,structuredClone(plan));},
  async getReview(id){return structuredClone(reviews.get(id)||null);},
  async retireReview(id){reviews.delete(id);}
 };
 let creations=0;
 const clientFactory=()=>({
  async whoami(){return {userId:session.userId,deviceId:session.deviceId};},
  async execute(_action,_args,{checkpoint}){
   const roomId='!created-'+(++creations)+':fixture.invalid',value={state:'complete',completed:['created'],result:{roomId}};
   await checkpoint(value);return value;
  },
  async discover(){return {versions:['v1.11'],loginFlows:[],capabilities:{}};},
  async rooms(){const now=new Date().toISOString();return {rooms:[],complete:true,directState:'verified',directObservedAt:now,invitations:[],invitationState:'verified',invitationObservedAt:now};}
 });
 const env={ZENITH_LOCAL_OPERATOR:'1',ZENITH_GUIDED_SETUP:'1',ZENITH_OPERATOR_ORIGIN:origin,ZENITH_HUB_SETUP_DIR:root};
 const a=createMatrixController({env,root,store,clientFactory}),b=createMatrixController({env,root,store,clientFactory}),csrf=(await a.get(new Request(origin+'/api/setup/matrix',{headers:{host:'127.0.0.1:4951'}}))).csrf;
 const request=()=>new Request(origin+'/api/setup/matrix',{headers:{host:'127.0.0.1:4951',origin,'content-type':'application/json','x-zenith-csrf':csrf}});
 const {plan}=await a.post(request(),{schema:'zenith.hub-matrix-action.v1',operation:'review',instanceId:'matrix-fixture',action:'create-room',args:{name:'Requests',visibility:'private',joinRule:'invite',encryption:true,acknowledgeEncryption:true}});
 race=true;
 const results=await Promise.allSettled([a.post(request(),{schema:'zenith.hub-matrix-action.v1',operation:'apply',planId:plan.id}),b.post(request(),{schema:'zenith.hub-matrix-action.v1',operation:'apply',planId:plan.id})]);
 assert.equal(creations,1,'only the writer that atomically claimed the operation may submit createRoom');
 assert.ok(results.some(value=>value.status==='fulfilled'));
 assert.equal(state.instances[0].matrix.operations.filter(operation=>operation.id===plan.id).length,1);
});
