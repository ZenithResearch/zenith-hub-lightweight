import test from 'node:test';
import assert from 'node:assert/strict';
import {projectMainHub,settingsIntent,hermesConfigurationHref} from '../../src/lib/hub/main-view.mjs';
import {resourceStatus} from '../../src/lib/hub/resources.mjs';
const now=Date.parse('2026-11-24T20:00:00Z'),at=new Date(now).toISOString();
function fixture(){
 const account={userId:'@alice:example.org',deviceId:'HUB',endpoint:'http://127.0.0.1:8008'};
 return {hub:{schema:'zenith.hub-overview.v1',resources:[],catalog:[{id:'matrix'},{id:'devgraph'}]},matrix:{schema:'zenith.hub-matrix.v1',instances:[{instanceId:'matrix-one',label:'Team Matrix',enabled:true,endpoint:account.endpoint,account,evidence:'fresh',view:{endpoint:account.endpoint,observedAt:at,authentication:'authenticated',account:{userId:account.userId,deviceId:account.deviceId},roomsComplete:true,invitationState:'verified',invitations:[],rooms:[{roomId:'!one:example.org',name:'Team room',topic:'Planning',kind:'room',membership:'join',encrypted:true}]}}]},now};
}
test('uses the verified account and joined rooms without leaking source credentials or mutating snapshots',()=>{
 const f=fixture();f.matrix.csrf='private-csrf';f.matrix.instances[0].account.credentialRef='private-reference';f.matrix.instances[0].view.token='private-token';
 const before=structuredClone(f),m=projectMainHub(f);
 assert.equal(m.conversations[0].state,'verified');assert.equal(m.conversations[0].rooms[0].encrypted,true);
 assert.equal(m.conversations[0].rooms[0].openHref,'https://matrix.to/#/!one%3Aexample.org');
 assert.equal(m.conversations[0].settingsHref,'/settings?matrix=matrix-one');
 assert.deepEqual(f,before);assert.doesNotMatch(JSON.stringify(m),/private-(csrf|reference|token)/);
});
for(const change of ['user','device','missing-device','endpoint'])test('does not expose room actions for mismatched '+change,()=>{
 const f=fixture(),i=f.matrix.instances[0];
 if(change==='user')i.view.account.userId='@other:example.org';
 if(change==='device')i.view.account.deviceId='OTHER';
 if(change==='missing-device')delete i.view.account.deviceId;
 if(change==='endpoint')i.view.endpoint='http://127.0.0.1:9000';
 const c=projectMainHub(f).conversations[0];assert.equal(c.state,'unavailable');assert.deepEqual(c.rooms,[]);
});
test('stale, disabled and expired accounts do not retain active room links',()=>{
 for(const state of ['stale','disabled','expired']){
  const f=fixture(),i=f.matrix.instances[0];
  if(state==='stale'){i.evidence='stale';i.view.observedAt=new Date(now-60000).toISOString();}
  if(state==='disabled')i.enabled=false;
  if(state==='expired')i.view.authentication='expired';
  assert.deepEqual(projectMainHub(f).conversations[0].rooms,[]);
 }
});
test('incomplete and malformed room views cannot be represented as a verified empty list',()=>{
 const f=fixture(),i=f.matrix.instances[0];i.view.roomsComplete=false;i.view.rooms=[];
 let c=projectMainHub(f).conversations[0];assert.equal(c.state,'partial');assert.equal(c.roomsComplete,false);
 i.view.roomsComplete=true;i.view.rooms=[{roomId:'bad',kind:'room',membership:'join',encrypted:true}];
 c=projectMainHub(f).conversations[0];assert.equal(c.state,'partial');assert.equal(c.roomsComplete,false);
});
test('a verified empty room list is distinct from missing or unavailable Matrix evidence',()=>{
 const f=fixture();f.matrix.instances[0].view.rooms=[];
 assert.equal(projectMainHub(f).conversations[0].roomsComplete,true);
 const failed=projectMainHub({...f,errors:{matrix:'offline'}});
 assert.equal(failed.conversations[0].state,'unavailable');assert.equal(failed.conversations[0].roomsComplete,false);
 assert.ok(failed.warnings.length);
});
test('unconfigured work sources link directly to the appropriate settings with no invented counts',()=>{
 const m=projectMainHub(fixture());
 assert.equal(m.work[0].settingsHref,'/settings?component=service-management');
 assert.deepEqual(m.work.map(s=>s.settingsHref),['/settings?component=service-management','/settings?component=process-runtime','/settings?component=frank','/settings?component=devgraph']);
 assert.ok(m.work.every(s=>s.status==='Not configured'&&s.openHref===null&&!Object.hasOwn(s,'count')));
});
test('only fresh, ready and safe configured work addresses are launchable',()=>{
 for(const endpoint of ['javascript:alert(1)','https://user:secret@example.org','https://example.org/?token=secret']){
  const f=fixture();f.hub.resources=[{key:'setup:work',componentId:'devgraph',enabled:true,status:'Ready',observedAt:at,endpoint}];
  assert.equal(projectMainHub(f).work.find(s=>s.key==='setup:work').openHref,null);
 }
 const f=fixture();f.hub.resources=[{key:'setup:work',componentId:'devgraph',label:'Team work',enabled:true,status:'Ready',observedAt:at,endpoint:'http://127.0.0.1:4220'}];
 let s=projectMainHub(f).work.find(s=>s.key==='setup:work');assert.equal(s.openHref,'http://127.0.0.1:4220');assert.equal(s.settingsHref,'/settings?resource=setup%3Awork');
 f.hub.resources[0].enabled=false;assert.equal(projectMainHub(f).work.find(s=>s.key==='setup:work').openHref,null);
});
test('configuration intents resolve only against actual catalog entries or saved resources',()=>{
 const f=fixture();f.hub.resources=[{key:'setup:matrix-one',componentId:'matrix',instanceId:'matrix-one'}];
 assert.deepEqual(settingsIntent('?matrix=matrix-one',f.hub),{kind:'select',resourceKey:'setup:matrix-one'});
 assert.deepEqual(settingsIntent('?component=matrix',f.hub),{kind:'select',resourceKey:'setup:matrix-one'});
 assert.deepEqual(settingsIntent('?component=devgraph',f.hub),{kind:'add',componentId:'devgraph'});
 assert.equal(settingsIntent('?resource=unregistered',f.hub),null);
 assert.equal(settingsIntent('?component=https://external.example',f.hub),null);
});

test('an unavailable Matrix snapshot cannot look like a verified empty or unconfigured account',()=>{
 const m=projectMainHub({hub:fixture().hub,errors:{matrix:"unavailable"},now});
 assert.equal(m.conversations[0].state,'unavailable');
 assert.equal(m.conversations[0].roomsComplete,false);
 assert.deepEqual(m.conversations[0].rooms,[]);
 assert.match(m.warnings.join(' '),/could not be verified/);
});

test('the work-only screen does not invent Matrix warnings or read conversation evidence',()=>{
 const model=projectMainHub({hub:fixture().hub,includeConversations:false,now});
 assert.deepEqual(model.conversations,[]);assert.deepEqual(model.warnings,[]);
 assert.equal(model.work.length,4);
});


test('an incomplete account check is unavailable without claiming an identity mismatch',()=>{
 const f=fixture(),i=f.matrix.instances[0];i.view.authentication='unverified';i.view.error='matrix_api_unavailable';delete i.view.account;
 const c=projectMainHub(f).conversations[0];
 assert.equal(c.state,'unavailable');assert.match(c.message,/check could not be completed/);
 assert.doesNotMatch(c.message,/do not match/);assert.deepEqual(c.rooms,[]);assert.equal(c.roomsComplete,false);
});

test('Frank installation never implies worker readiness or a service link',()=>{
 const f=fixture();f.hub.resources=[{key:'setup:frank',componentId:'frank',installed:true,status:'Installed',endpoint:'http://127.0.0.1:18092',observedAt:at}];
 const s=projectMainHub(f).work.find(s=>s.key==='setup:frank');assert.equal(s.status,'Installed');assert.equal(s.openHref,null);assert.match(s.message,/readiness and actor registration are not verified/);assert.equal(s.settingsHref,'/settings?resource=setup%3Afrank');
});

test('installed components awaiting configuration are not presented as merely stopped',()=>{
 for(const componentId of ['process-runtime','service-management','frank'])assert.equal(resourceStatus({componentId,mode:'install',installed:true,configured:false,running:false}),'Needs configuration');
});

test('verified reused software is discoverable in Work without pretending Frank is a daemon',()=>{
 const hub={schema:'zenith.hub-overview.v1',resources:[]};
 const processExample={software:{components:{'service-management':{version:'0.1.0'},frank:{version:'0.1.0'}}}};
 const result=projectMainHub({hub,processExample,includeConversations:false});
 for(const name of ['Service Management','Frank']){
  const item=result.work.find(r=>r.name===name);
  assert.equal(item.status,'Installed · reused');assert.equal(item.settingsHref,'/settings?component='+({"Service Management":'service-management',Frank:'frank'}[name]));assert.equal(item.openHref,null);
 }
 const failed=projectMainHub({hub,processExample:{...processExample,installationError:'changed'},includeConversations:false});
 assert.ok(failed.work.every(r=>r.status!=='Installed · reused'));
});

test('Hermes configuration has its own Settings destination and never targets the welcome page',()=>{
 assert.equal(hermesConfigurationHref('hermes-local'),'/settings/hermes?instance=hermes-local');
 assert.equal(hermesConfigurationHref(),'/settings/hermes');
 for(const invalid of ['../outside','https://elsewhere','a?token=secret',''])assert.equal(hermesConfigurationHref(invalid),'/settings/hermes');
});
test('configured Hermes reports connection trouble separately from missing configuration',()=>{
 const r={componentId:'hermes',mode:'install',installed:true,configured:true,running:true,observation:{observedAt:at,reachable:true,chatAvailable:false}};
 assert.equal(resourceStatus(r,now),'Configured · chat unavailable');
 assert.equal(resourceStatus({...r,configured:false},now),'Needs configuration');
 assert.equal(resourceStatus({...r,observation:{...r.observation,chatAvailable:true}},now),'API available · reply not tested');
});

test('pending or failed optional inspection never presents unverified installed software as absent',()=>{
 const hub={schema:'zenith.hub-overview.v1',resources:[],warnings:[]};
 for(const inspectionState of ['pending','unavailable']){
  const result=projectMainHub({hub,inspectionState,includeConversations:false});
  for(const name of ['Service Management','Process Runtime','Frank']){
   const row=result.work.find(r=>r.name===name);assert.notEqual(row.status,'Not configured');
   assert.equal(row.openHref,null);assert.equal(row.settingsHref,'/settings?component='+({'Service Management':'service-management','Process Runtime':'process-runtime',Frank:'frank'}[name]));
  }
 }
 const complete=projectMainHub({hub,inspectionState:'complete',processExample:{installed:false},includeConversations:false});
 assert.equal(complete.work.find(r=>r.name==='Frank').status,'Not configured');
 const changed=projectMainHub({hub,processExample:{software:{components:{frank:{}}},installationError:'changed'},includeConversations:false});
 assert.equal(changed.work.find(r=>r.name==='Frank').status,'Installation not verified');
});

const {instanceLabel}=await import('../../src/lib/hub/resources.mjs');
test('known reuse defaults have canonical display names while custom labels and stored setup are preserved',()=>{
 for(const [componentId,label,canonical] of [['devgraph','Existing Devgraph','Devgraph'],['matrix','Existing Matrix homeserver','Matrix homeserver'],['process-runtime','Existing Process Runtime','Process Runtime'],['service-management','Existing Service Management','Service Management'],['hermes','Hermes guide','Hermes']]){
  const item={componentId,config:{label}},before=structuredClone(item);
  assert.equal(instanceLabel(item,{label:canonical}),canonical);assert.deepEqual(item,before);
  assert.equal(instanceLabel({...item,config:{label:'Existing custom team server'}},{label:canonical}),'Existing custom team server');
 }
});
