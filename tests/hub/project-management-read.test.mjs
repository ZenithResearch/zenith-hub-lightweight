import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';

const flush=()=>new Promise(resolve=>setImmediate(resolve));
function mount(){
 const state=[[], 'loading'],reads=[];let effect,invalidated;
 let hook=0;
 const out={},source=fs.readFileSync(new URL('../../src/components/hub/ProjectManagementPage.tsx',import.meta.url),'utf8');
 const compiled=ts.transpileModule(source,{compilerOptions:{module:ts.ModuleKind.CommonJS,jsx:ts.JsxEmit.ReactJSX,target:ts.ScriptTarget.ES2022}}).outputText;
 vm.runInNewContext(compiled,{exports:out,AbortController,require(name){
  if(name==='react')return {useState:()=>{const i=hook++;return [state[i],value=>{state[i]=value;}];},useEffect:fn=>{effect=fn;}};
  if(name==='react/jsx-runtime')return {jsx:()=>null,jsxs:()=>null};
  if(name==='next/navigation')return {useRouter:()=>({push(){}})};
  if(name.includes('HubDashboard'))return {HubDestination(){}};
  if(name.includes('status-reader'))return {hubStatusReader:{read:(_url,{signal})=>new Promise(resolve=>reads.push({resolve,signal})),subscribe:fn=>{invalidated=fn;return ()=>{};}}};
  if(name.includes('main-view'))return {projectMainHub:({hub})=>({work:hub.work})};
  if(name.includes('visible-poll'))return {visiblePoll:fn=>{void fn();return ()=>{};}};
  throw Error('Unexpected dependency '+name);
 }});
 out.ProjectManagementPage({});const unmount=effect();
 const value=label=>({schema:'zenith.hub-overview.v1',resources:[{componentId:'devgraph',key:'devgraph'}],work:[{key:'devgraph',name:label}]});
 return {state,reads,unmount,invalidate:()=>invalidated(),value};
}

test('a superseded Devgraph connection read cannot replace the current workspace view',async()=>{
 const view=mount();assert.equal(view.reads.length,1);
 view.invalidate();assert.equal(view.reads.length,2);assert.equal(view.reads[0].signal.aborted,true);
 view.reads[1].resolve(view.value('Current workspace'));await flush();
 assert.equal(view.state[0][0].name,'Current workspace');assert.equal(view.state[1],'available');
 view.reads[0].resolve(view.value('Previous workspace'));await flush();
 assert.equal(view.state[0][0].name,'Current workspace');view.unmount();
});

test('leaving Project Management cancels display work without publishing a late response',async()=>{
 const view=mount();view.unmount();assert.equal(view.reads[0].signal.aborted,true);
 view.reads[0].resolve(view.value('Late response'));await flush();
 assert.equal(view.state[0].length,0);assert.equal(view.state[1],'loading');
});
