import test from 'node:test';import assert from 'node:assert/strict';
import {configurationOverview,configurationTaskSummary,configurationViewIntent,configurationViewHref} from '../../src/lib/hub/configuration-view.mjs';
const now=Date.parse('2030-01-01T12:00:00Z'),at=new Date(now).toISOString();
const ids=['hermes','matrix','service-management','process-runtime','frank','devgraph'];
const catalog=ids.map(id=>({id,label:id,description:id}));
const resource=(id,change={})=>({key:id+':one',instanceId:id+'-one',componentId:id,label:id,mode:'connect',enabled:true,configured:true,observedAt:at,observation:{reachable:true,applicationReady:true,permission:'authenticated'},...change});
const snapshot=resources=>({catalog,resources,softwareInspection:'complete'});
const entry=(s,id,task)=>configurationOverview(s,now,task).find(a=>a.id===id).entries[0];
test('receiving keeps execution optional and does not infer room receiver readiness',()=>{
 const s=snapshot(ids.map(id=>resource(id))),before=structuredClone(s);
 for(const id of ['frank','process-runtime'])assert.equal(entry(s,id,'receive-requests').use,'Optional');
 assert.equal(entry(s,'service-management','receive-requests').use,'Per inbox');
 assert.equal(entry(s,'matrix','receive-requests').use,'Account checked');
 assert.equal(configurationTaskSummary(s,'receive-requests',now).state,'unknown');
 assert.deepEqual(s,before);
});
test('execution requires current consistent admission and leaves worker qualification unknown',()=>{
 for(const change of [{enabled:false},{configured:false},{running:false},{stale:true},{observedAt:'2020-01-01T00:00:00Z'},{observation:{reachable:true,applicationReady:false}},{observation:{reachable:true}}]){
  const r=resource('process-runtime',change);assert.notEqual(entry(snapshot([r]),'process-runtime','execute-work').use,'Runtime ready');
 }
 assert.equal(entry(snapshot([resource('process-runtime')]),'process-runtime','execute-work').use,'Runtime ready');
 assert.equal(entry(snapshot([resource('frank')]),'frank','execute-work').use,'Dispatch not qualified');
 assert.equal(configurationTaskSummary(snapshot([resource('process-runtime')]),'execute-work',now).state,'unknown');
});
test('the selected readiness check rejects contradictory retained success bits',()=>{
 for(const change of [{configured:false},{running:false},{observation:{reachable:false,applicationReady:true}},{observation:{reachable:true,applicationReady:true,permission:'access_denied'}}]){
  const e=entry(snapshot([resource('process-runtime',change)]),'process-runtime','execute-work');
  assert.notEqual(e.use,'Runtime ready');
  const readiness=e.inspectorChecks[3];assert.notEqual(readiness.value,'Ready');assert.notEqual(readiness.tone,'good');
 }
});
test('historical reply evidence is not continuous inference or a workflow admission',()=>{
 const r=resource('hermes',{backendConfigured:true,replyTest:{valid:true,observedAt:at}});
 const e=entry(snapshot([r]),'hermes','receive-requests');assert.equal(e.use,'Reply tested');
 assert.equal(e.checks.find(c=>c.id==='reply').badge,'Historical');
 assert.equal(e.checks.find(c=>c.id==='task-use').badge,'Optional');
});
test('copies and instances keep their own keys, with no synthetic worker binding',()=>{
 const s={...snapshot([resource('frank')]),installedSoftware:[{key:'copy:a',copyId:'a',componentId:'frank',label:'Frank',version:'1'}]};
 const app=configurationOverview(s,now,'execute-work').find(a=>a.id==='frank');
 assert.equal(app.entries.length,2);assert.deepEqual(app.entries.map(e=>e.key),['frank:one','copy:a']);
 for(const e of app.entries)assert.equal(e.use,'Dispatch not qualified');
});
test('a missing or stale Matrix account never produces ready intake',()=>{
 for(const s of [snapshot([]),snapshot([resource('matrix',{stale:true})]),snapshot([resource('matrix',{enabled:false})])]){
  assert.notEqual(configurationTaskSummary(s,'receive-requests',now).state,'ready');
 }
});

test('four core checks retain complete app-specific observations and stable action identities',()=>{
 const s=snapshot(ids.map(id=>resource(id)));
 for(const id of ids){
  const e=entry(s,id,'receive-requests');
  assert.deepEqual(e.inspectorChecks.map(c=>c.label),['Software','Saved setup','Health / dispatch','Ready for this task']);
  assert.equal(new Set(e.inspectorChecks.map(c=>c.id)).size,4);
  assert.ok(e.checks.length>=e.inspectorChecks.length);
 }
 assert.ok(entry(s,'matrix','receive-requests').checks.some(c=>c.id==='rooms'));
 assert.equal(entry(s,'matrix','receive-requests').inspectorChecks[3].actionHref,'/settings/requests');
 assert.equal(entry(s,'process-runtime','receive-requests').inspectorChecks[3].badge,'Optional');
});

test('a false readiness flag does not invent an admission-policy diagnosis',()=>{
 const s=snapshot([resource('process-runtime',{observation:{reachable:true,applicationReady:false}})]);
 const e=entry(s,'process-runtime','execute-work');assert.equal(e.use,'Not ready');
 assert.doesNotMatch(JSON.stringify(e),/Not admitted|admission closed|default-deny/);
});

test('URL context preserves an exact selected identity and purpose without carrying an action',()=>{
 const key='copy:one & component=matrix';
 const href=configurationViewHref(key,'execute-work'),u=new URL(href,'http://127.0.0.1');
 assert.equal(u.pathname,'/settings');assert.deepEqual([...u.searchParams.keys()],['view','task']);
 assert.deepEqual(configurationViewIntent(u.search),{key,task:'execute-work'});
 assert.deepEqual(configurationViewIntent('?task=unknown&operation=apply&view=%00'),{key:undefined,task:'receive-requests'});
});
test('stale account evidence requests a fresh status check rather than configuration or a key reset',()=>{
 const summary=configurationTaskSummary(snapshot([resource('matrix',{stale:true})]),'receive-requests',now);
 assert.equal(summary.state,'unknown');assert.match(summary.message,/fresh status/);assert.doesNotMatch(summary.message,/sign in|configure|reset/i);
});
