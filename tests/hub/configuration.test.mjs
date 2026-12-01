import test from 'node:test';import assert from 'node:assert/strict';
import {resourceStatus,setupResources} from '../../src/lib/hub/resources.mjs';
import {dependencyGraph} from '../../src/lib/hub/dependencies.mjs';
import {configurationOverview} from '../../src/lib/hub/configuration-view.mjs';
const now=Date.parse('2030-02-01T12:00:00Z'),at=new Date(now).toISOString();
const catalog=['process-runtime','service-management','hermes','matrix','frank','devgraph'].map(id=>({id,label:id,description:id}));
const raw=(id,change={})=>({key:'setup:'+id,instanceId:id,componentId:id,mode:'connect',enabled:true,configured:true,config:{endpoint:'http://127.0.0.1:1234'},observation:{observedAt:at,reachable:true,applicationReady:false},...change});
function view(item){const resources=setupResources({instances:[item],catalog:{components:catalog}},now);return {resources,entry:configurationOverview({catalog,resources},now).find(a=>a.id===item.componentId).entries[0]};}
test('Runtime and Service report the same configured/live/not-ready state everywhere without inventing admission reasons',()=>{
 for(const id of ['process-runtime','service-management']){const {resources,entry}=view(raw(id));const graph=dependencyGraph(catalog,resources,now);assert.equal(resources[0].status,'Running · execution not ready');assert.equal(graph.nodes.find(n=>n.id===id).status,resources[0].status);assert.equal(entry.saved,'Saved');assert.equal(entry.health,'API reachable');assert.equal(entry.checks.find(c=>c.label.endsWith('readiness')).value,'Not ready');assert.doesNotMatch(JSON.stringify(entry),/admission closed|default-deny/);}
});
test('disabled, stale, known unavailable, unknown, unconfigured and ready remain distinct',()=>{
 const base=raw('process-runtime');const variants=[{enabled:false},{stale:true},{observation:{...base.observation,reachable:false}},{observation:{...base.observation,reachable:null}},{mode:'install',installed:true,configured:false},{observation:{...base.observation,applicationReady:true}}];const states=variants.map(change=>resourceStatus({...base,...change},now));assert.equal(new Set(states).size,6);assert.equal(view({...base,stale:true}).entry.saved,'Saved');
});
test('Hermes API availability is not inference evidence; valid reply tests remain bound to their configuration',()=>{
 const api=raw('hermes',{backendConfigured:true,config:{providerId:'fixture-provider',modelName:'fixture-model',secretRef:'never-export'},observation:{observedAt:at,reachable:true,chatAvailable:true}});
 const first=view(api);assert.equal(first.resources[0].status,'API available · reply not tested');assert.equal(first.entry.checks.find(c=>c.label==='Last successful test reply').value,'Not verified for this configuration');
 for(const valid of [false,true]){const v=view({...api,setupCompletion:{valid,completedAt:at,configurationDigest:'private-binding'}});assert.equal(v.entry.checks.find(c=>c.label==='Last successful test reply').value,valid?at:'Not verified for this configuration');assert.doesNotMatch(JSON.stringify(v.resources),/never-export|private-binding/);}
});
test('Matrix authentication does not claim room encryption, and Frank installation does not claim a daemon or registered worker',()=>{
 const matrix=view(raw('matrix',{observation:{observedAt:at,reachable:true,applicationReady:true,permission:'authenticated'}})).entry;assert.equal(matrix.checks.find(c=>c.label==='Account & device').value,'Authenticated');assert.equal(matrix.checks.find(c=>c.label==='Rooms & encryption').value,'Check the selected room');
 const frank=view(raw('frank',{installed:true,observation:{observedAt:at,reachable:null,applicationReady:false,contract:'not-tested'}})).entry;assert.equal(frank.health,'Worker not checked');assert.match(frank.checks.find(c=>c.label==='Actor / provider registration').value,/Not qualified/);
});
test('app grouping retains every saved instance and inspected copy with custom labels and independent health',()=>{
 const a=view(raw('process-runtime')).resources[0],b={...a,key:'other',instanceId:'other',label:'Custom Runtime',observation:{...a.observation,applicationReady:true}};const input={catalog,resources:[a,b],installedSoftware:[{key:'copy:a',copyId:'copy-a',componentId:a.componentId,label:'Runtime copy A',version:'1'},{key:'copy:b',copyId:'copy-b',componentId:a.componentId,label:'Runtime copy B',version:'2'}]};const before=structuredClone(input),app=configurationOverview(input,now).find(a=>a.id==='process-runtime');assert.equal(app.entries.length,4);assert.equal(new Set(app.entries.map(e=>e.identity)).size,4);assert.ok(app.entries.some(e=>e.label==='Custom Runtime'));assert.deepEqual(input,before);assert.match(dependencyGraph(catalog,[a,b],now).nodes[0].status,/2 saved instances/);
});
test('unknown inspection blocks a duplicate fallback without claiming software absent or receiving enabled',()=>{
 const apps=configurationOverview({catalog,resources:[],softwareInspection:'unavailable'},now);for(const id of ['frank','process-runtime','service-management']){const entry=apps.find(a=>a.id===id).entries[0];assert.equal(entry.addBlocked,true);assert.equal(entry.software,'Not verified');}const service=view(raw('service-management')).entry;assert.equal(service.checks.find(c=>c.label==='Request receiving').value,'Managed per inbox');assert.doesNotMatch(JSON.stringify(service),/receiving enabled/);
});

test('failed observation is unknown while last saved configuration and inspected-copy IDs remain intact',()=>{
 const v=view(raw('process-runtime',{observation:{observedAt:at,reachable:false,applicationReady:false,error:'observation_failed'}}));assert.equal(v.resources[0].status,'Connection not verified');assert.equal(v.entry.saved,'Saved');assert.equal(v.entry.health,'Needs a fresh check');
});
test('Devgraph exposes only its existing checked read surface; non-root, credential and unchecked links are not published',()=>{
 for(const endpoint of ['http://127.0.0.1:8080','javascript:bad','https://user:secret@example.org','https://example.org/?token=secret','https://example.org/private']){const v=view(raw('devgraph',{config:{endpoint},observation:{observedAt:at,reachable:true,applicationReady:true}})).entry;assert.equal(v.openHref,endpoint==='http://127.0.0.1:8080'?endpoint:undefined);}
});

test('contradictory retained ready bits cannot satisfy execution after stop, missing configuration or failed authentication',()=>{
 const base=raw('process-runtime',{observation:{observedAt:at,reachable:true,applicationReady:true}});
 for(const change of [{mode:'install',running:false,installed:true},{configured:false},{observation:{...base.observation,permission:'access_denied'}},{observation:{...base.observation,error:'observation_failed'}}]){const r=view({...base,...change}).resources[0],g=dependencyGraph([...catalog,{id:'consumer',label:'Consumer',serviceRequirements:['process-runtime']}],[r],now);assert.equal(g.edges.find(e=>e.kind==='execution').satisfied,false);}
});
