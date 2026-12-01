import test from 'node:test';
import assert from 'node:assert/strict';
import {dependencyGraph,serviceReady} from '../../src/lib/hub/dependencies.mjs';
const now=Date.now(),at=new Date(now).toISOString();
const catalog=[{id:'hermes',label:'Hermes'},{id:'matrix',label:'Matrix'},
 {id:'process-runtime',label:'Process Runtime'},
 {id:'frank',label:'Frank',packageDependencies:['process-runtime'],serviceRequirements:['process-runtime']},
 {id:'service-management',label:'Service Management',serviceRequirements:['process-runtime']}];
test('Hermes and Matrix are independent foundations with separate usage prerequisites',()=>{
 const g=dependencyGraph(catalog,[],now);
 assert.deepEqual(g.nodes.filter(n=>n.foundation).map(n=>n.id),['hermes','matrix']);
 assert.equal(g.edges.some(e=>e.from==='hermes'&&e.to==='matrix'||e.from==='matrix'&&e.to==='hermes'),false);
 assert.ok(g.edges.some(e=>e.to==='hermes'&&e.kind==='configuration'&&!e.satisfied));
 assert.ok(g.edges.some(e=>e.to==='matrix'&&e.kind==='configuration'&&!e.satisfied));
});
test('a bundled Runtime client does not imply a running or ready Runtime service',()=>{
 const g=dependencyGraph(catalog,[{componentId:'process-runtime',observedAt:at,observation:{reachable:true,applicationReady:false}}],now);
 assert.ok(g.edges.find(e=>e.to==='frank'&&e.kind==='package').satisfied);
 assert.equal(g.edges.find(e=>e.to==='frank'&&e.kind==='execution').satisfied,false);
 assert.equal(g.edges.find(e=>e.to==='service-management').satisfied,false);
});
test('only enabled fresh owner readiness satisfies execution dependencies',()=>{
 const ready={componentId:'process-runtime',observedAt:at,observation:{applicationReady:true}};
 assert.equal(serviceReady([ready],'process-runtime',now),true);
 for(const change of [{enabled:false},{stale:true},{observedAt:new Date(now-31000).toISOString()},{observation:{reachable:true}}])assert.equal(serviceReady([{...ready,...change}],'process-runtime',now),false);
});
test('configuration readiness uses inference and account evidence and exposes no credentials',()=>{
 const input=[{componentId:'hermes',observedAt:at,secret:'hidden',replyTest:{valid:true,observedAt:at},observation:{reachable:true,chatAvailable:true}},{componentId:'matrix',observedAt:at,observation:{permission:'authenticated',applicationReady:true}}];
 const before=structuredClone(input),g=dependencyGraph(catalog,input,now);
 assert.ok(g.edges.filter(e=>e.kind==='configuration').every(e=>e.satisfied));
 assert.equal(JSON.stringify(g).includes('hidden'),false);assert.deepEqual(input,before);
});

test('configured Hermes uses chat capability independently of work-service admission',()=>{
 const r={componentId:'hermes',mode:'install',configured:true,installed:true,running:true,replyTest:{valid:true,observedAt:at},observedAt:at,observation:{reachable:true,chatAvailable:true,applicationReady:false}};
 const g=dependencyGraph(catalog,[r],now);
 assert.equal(g.nodes.find(n=>n.id==='hermes').status,'API available · reply tested');
 assert.equal(g.nodes.find(n=>n.id==='hermes-model').status,'Successful reply recorded');
 assert.equal(g.edges.find(e=>e.to==='hermes').satisfied,true);
 assert.equal(serviceReady([r],'hermes',now),false);
 for(const change of [{running:false},{configured:false},{enabled:false},{observedAt:new Date(now-31000).toISOString()},{observation:{reachable:true,chatAvailable:false}}]){
  const pending=dependencyGraph(catalog,[{...r,...change}],now);
  assert.notEqual(pending.nodes.find(n=>n.id==='hermes').status,'API available · reply tested');
  assert.equal(pending.edges.find(e=>e.to==='hermes').satisfied,false);
 }
});
test('saved Hermes configuration is not lost when its connection needs a check',()=>{
 const r={componentId:'hermes',configured:true,observedAt:at,observation:{reachable:false,chatAvailable:false}};
 const g=dependencyGraph(catalog,[r],now);
 assert.equal(g.nodes.find(n=>n.id==='hermes').status,'Connection saved · unavailable');assert.equal(g.nodes.find(n=>n.id==='hermes-model').status,'Configured · check connection');
});
