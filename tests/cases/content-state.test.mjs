import test from 'node:test';
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import vm from 'node:vm';
import ts from 'typescript';
import * as state from '../../src/lib/cases/content-state.mjs';
import {createCaseHandlingGraphReader} from '../../src/lib/cases/handling-graph.mjs';

const fixture=JSON.parse(readFileSync(new URL('./fixtures/handling-graph-owner.v1.json',import.meta.url),'utf8'));
const clone=()=>structuredClone(fixture);
function owner(f=clone()){
 const actions=[];
 const reader=createCaseHandlingGraphReader({read:async action=>{
  actions.push(structuredClone(action));
  const key={'case.handling.inspect':'handling','case.plan.inspect':'plan','case.object.read':'object'}[action.operation];
  assert.ok(key,'Only fixture owner read operations are permitted');
  return structuredClone(f.observations[key]);
 }});
 return {reader,actions,f,options:{scope:f.scope,caseId:'case-1',casePlanId:'plan-one'}};
}
const binding=f=>({scope:structuredClone(f.scope),caseId:'case-1',casePlanId:'plan-one',reference:structuredClone(f.observations.plan.result.data.plan_ref)});
function pageFor(b,text,{offset=0,totalCharacters=text.length,nextCursor=null,complete=offset===0&&offset+text.length===totalCharacters}={}){
 return {schema:'zenith.hub-case-content.v1',scope:structuredClone(b.scope),caseId:b.caseId,casePlanId:b.casePlanId,reference:structuredClone(b.reference),representation:'retained-typed-content-json',text,coverage:{offset,totalCharacters,nextCursor,complete}};
}
const hasContent=model=>Object.hasOwn(model,'content');

test('owner-admitted binding requires exact current scope, Case/plan and matching retained reference pins',async()=>{
 const {reader,options,f}=owner(),graph=await reader.read(options);
 assert.deepEqual(state.admitCasePlanContentBinding(graph,f.scope,'case-1','plan-one'),binding(f));
 for(const field of ['workspaceId','sourceKey','storeId','datasetEpoch','viewerId','authorityEpoch'])assert.equal(state.admitCasePlanContentBinding(graph,{...f.scope,[field]:'other'},'case-1','plan-one'),null);
 for(const pair of [['other','plan-one'],['case-1','other'],['case-1',null]])assert.equal(state.admitCasePlanContentBinding(graph,f.scope,...pair),null);
 for(const mutate of [
  g=>g.model.handling.state='forbidden',g=>g.retained=null,g=>g.retained.contentReader='other',g=>g.retained.summaryOnly=false,
  g=>g.retained.planRef.canonical_id='another-plan',g=>g.model.handling.reference.sha256='a'.repeat(64),
  g=>g.model.handling.reference.schema.sha256='a'.repeat(64),g=>g.model.handling.reference.definitions[0].sha256='a'.repeat(64),
  g=>g.model.handling.reference.definitionSetDigest='a'.repeat(64),g=>g.model.handling.reference.datasetEpoch='wrong-history'
 ]){const changed=structuredClone(graph);mutate(changed);assert.equal(state.admitCasePlanContentBinding(changed,f.scope,'case-1','plan-one'),null);}
 const restored=structuredClone(graph),current={...f.scope,datasetEpoch:'current-after-restore'};restored.model.scope=current;
 const admitted=state.admitCasePlanContentBinding(restored,current,'case-1','plan-one');assert.ok(admitted);assert.notEqual(admitted.reference.dataset_epoch,admitted.scope.datasetEpoch);
 const reordered={...binding(f),reference:Object.fromEntries(Object.entries(binding(f).reference).reverse())};
 assert.equal(state.casePlanContentBindingKey(reordered),state.casePlanContentBindingKey(binding(f)));
});

test('only complete contiguous owner content becomes available; terminal multi-page false/null is handled correctly',async()=>{
 const f=clone(),content=f.observations.object.result.data.document.record.content.value;
 content.instructions='Unicode instructions 📚 é 漢字\n'.repeat(300);
 const {reader,options,actions}=owner(f),acc=state.createCasePlanContentAccumulator(binding(f));
 let cursor=null,text='',chunks=0,terminal;
 assert.equal(acc.snapshot().state,'idle');
 do{
  const ticket=acc.begin(cursor);assert.ok(ticket);assert.equal(acc.begin(cursor),null);
  assert.equal(acc.snapshot().state,'loading');assert.equal(hasContent(acc.snapshot()),false);
  const chunk=await reader.readContent({...options,cursor,maxChars:1024});text+=chunk.text;chunks++;
  assert.equal(acc.accept(ticket,chunk),true);assert.equal(acc.accept(ticket,chunk),false);
  cursor=chunk.coverage.nextCursor;terminal=chunk;
  if(cursor){const snap=acc.snapshot();assert.equal(snap.state,'limited');assert.equal(hasContent(snap),false);assert.equal(snap.progress.receivedBytes,new TextEncoder().encode(text).byteLength);assert.equal(snap.progress.receivedChunks,chunks);assert.equal(snap.nextCursor,cursor);}
 }while(cursor);
 assert.ok(chunks>1);assert.equal(terminal.coverage.complete,false);assert.equal(terminal.coverage.nextCursor,null);
 assert.equal(acc.snapshot().state,'available');assert.deepEqual(acc.snapshot().content,content);assert.deepEqual(JSON.parse(text),content);
 assert.equal(acc.begin(),null);assert.ok(actions.every(a=>a.operation.startsWith('case.')));
});

test('single-page complete scalar JSON, empty collections and literal content preserve their values and types',()=>{
 const b=binding(clone());
 for(const value of [null,false,0,-0,'',[],{},'<script>fetch("/private")</script>',{unknown:[false,null,0,'string']}]){
  const acc=state.createCasePlanContentAccumulator(b),ticket=acc.begin(),text=Object.is(value,-0)?'-0':JSON.stringify(value);
  assert.equal(acc.accept(ticket,pageFor(b,text)),true);assert.deepEqual(acc.snapshot().content,value);
 }
});

test('every full reference field and each Case/scope association must remain exact across chunks',()=>{
 const b=binding(clone()),first=pageFor(b,'{"a":',{totalCharacters:7,nextCursor:'next'}),last=pageFor(b,'1}',{offset:5,totalCharacters:7});
 const mutations=[
  ...Object.keys(b.scope).map(field=>p=>{p.scope[field]='another';}),
  p=>{p.caseId='another';},p=>{p.casePlanId='another';},
  ...Object.keys(b.reference).map(field=>p=>{p.reference[field]=typeof p.reference[field]==='number'?p.reference[field]+1:p.reference[field]+'x';})
 ];
 for(const mutate of mutations){
  const acc=state.createCasePlanContentAccumulator(b);acc.accept(acc.begin(),first);const ticket=acc.begin('next'),changed=structuredClone(last);mutate(changed);
  assert.throws(()=>acc.accept(ticket,changed),e=>e.code==='case_content_scope_changed');
  const snap=acc.snapshot();assert.equal(snap.state,'invalid');assert.equal(hasContent(snap),false);assert.equal(Object.hasOwn(snap,'progress'),false);assert.equal(Object.hasOwn(snap,'nextCursor'),false);
  const fresh=acc.begin();assert.ok(fresh);acc.accept(fresh,pageFor(b,'false'));assert.equal(acc.snapshot().content,false);
 }
});

test('gaps, overlaps, total changes, cursor loops, malformed flags and parse failures discard every partial character',()=>{
 const b=binding(clone()),first=pageFor(b,'{"a":',{totalCharacters:7,nextCursor:'next'}),last=pageFor(b,'1}',{offset:5,totalCharacters:7});
 const changes=[
  p=>p.coverage.offset=4,p=>p.coverage.offset=6,p=>p.coverage.totalCharacters=8,p=>p.coverage.nextCursor='extra',p=>p.coverage.complete=true,
  p=>p.schema='other',p=>p.representation='raw-document',p=>p.text='',p=>p.text='\ud800',p=>p.text='!!'
 ];
 for(const mutate of changes){const acc=state.createCasePlanContentAccumulator(b);acc.accept(acc.begin(),first);const changed=structuredClone(last);mutate(changed);assert.throws(()=>acc.accept(acc.begin('next'),changed));assert.equal(acc.snapshot().state,'invalid');assert.equal(hasContent(acc.snapshot()),false);}
 for(const changed of [pageFor(b,'{"a":',{totalCharacters:7,nextCursor:null}),pageFor(b,'{"a":',{totalCharacters:7,nextCursor:'not/a/cursor'})]){const acc=state.createCasePlanContentAccumulator(b);assert.throws(()=>acc.accept(acc.begin(),changed));assert.equal(hasContent(acc.snapshot()),false);}
 const acc=state.createCasePlanContentAccumulator(b);acc.accept(acc.begin(),pageFor(b,'[0,',{totalCharacters:7,nextCursor:'next'}));assert.throws(()=>acc.accept(acc.begin('next'),pageFor(b,'1,',{offset:3,totalCharacters:7,nextCursor:'next'})));
 for(const text of ['{"unfinished":','1e309']){const invalid=state.createCasePlanContentAccumulator(b);assert.throws(()=>invalid.accept(invalid.begin(),pageFor(b,text)),e=>e.code==='case_content_invalid_json');assert.equal(hasContent(invalid.snapshot()),false);}
});

test('16 Mi character and 1024 chunk hard bounds reject oversize reads without a partial body',()=>{
 const b=binding(clone());assert.equal(state.CASE_CONTENT_MAX_CHARACTERS,16*1024**2);assert.equal(state.CASE_CONTENT_MAX_CHUNKS,1024);
 assert.throws(()=>state.createCasePlanContentAccumulator(b,{maxCharacters:state.CASE_CONTENT_MAX_CHARACTERS+1}));
 assert.throws(()=>state.createCasePlanContentAccumulator(b,{maxChunks:1025}));
 const huge=state.createCasePlanContentAccumulator(b);assert.throws(()=>huge.accept(huge.begin(),pageFor(b,'[',{totalCharacters:state.CASE_CONTENT_MAX_CHARACTERS+1,nextCursor:'more'})),e=>e.code==='case_content_limit_exceeded');assert.equal(hasContent(huge.snapshot()),false);
 const capped=state.createCasePlanContentAccumulator(b,{maxChunks:2});capped.accept(capped.begin(),pageFor(b,'[',{totalCharacters:3,nextCursor:'one'}));
 assert.throws(()=>capped.accept(capped.begin('one'),pageFor(b,'0',{offset:1,totalCharacters:3,nextCursor:'two'})),e=>e.code==='case_content_limit_exceeded');assert.equal(hasContent(capped.snapshot()),false);
 const exact=state.createCasePlanContentAccumulator(b,{maxChunks:2,maxCharacters:3});exact.accept(exact.begin(),pageFor(b,'[',{totalCharacters:3,nextCursor:'one'}));exact.accept(exact.begin('one'),pageFor(b,'0]',{offset:1,totalCharacters:3}));assert.deepEqual(exact.snapshot().content,[0]);
});

test('errors, reset and stale tickets erase partial state; replay cannot hydrate another read',()=>{
 const b=binding(clone());
 for(const failure of ['invalid','unavailable','forbidden']){
  const acc=state.createCasePlanContentAccumulator(b);acc.accept(acc.begin(),pageFor(b,'[',{totalCharacters:3,nextCursor:'next'}));const ticket=acc.begin('next');
  assert.equal(acc.reject(ticket,failure),true);assert.equal(acc.snapshot().state,failure);assert.equal(hasContent(acc.snapshot()),false);assert.equal(Object.hasOwn(acc.snapshot(),'progress'),false);
  assert.equal(acc.accept(ticket,pageFor(b,'0]',{offset:1,totalCharacters:3})),false);acc.reset();assert.equal(acc.snapshot().state,'idle');assert.equal(acc.accept(ticket,pageFor(b,'0]',{offset:1,totalCharacters:3})),false);
 }
});

const compiled=ts.transpileModule(readFileSync(new URL('../../src/components/hub/useCasePlanContent.ts',import.meta.url),'utf8'),{compilerOptions:{module:ts.ModuleKind.CommonJS,target:ts.ScriptTarget.ES2022}}).outputText;
function hookHarness(initial){
 const slots=[],effects=[],exported={};let index=0,dirty=false;
 const props={binding:binding(clone()),enabled:true,...initial};
 vm.runInNewContext(compiled,{exports:exported,structuredClone,AbortController,require(name){
  if(name==='@/lib/cases/content-state.mjs')return state;
  if(name==='react')return {
   useRef(value){const i=index++;if(!(i in slots))slots[i]={current:value};return slots[i];},
   useState(value){const i=index++;if(!(i in slots))slots[i]=value;return [slots[i],v=>{slots[i]=typeof v==='function'?v(slots[i]):v;dirty=true;}];},
   useEffect(effect,deps){const i=index++,prior=slots[i];if(!prior||deps.some((v,j)=>!Object.is(v,prior.deps[j])))effects.push(()=>{prior?.cleanup?.();slots[i]={deps,cleanup:effect()};});}
  };
  throw Error('Unexpected hook dependency '+name);
 }});
 function render(changes={},flush=true){Object.assign(props,changes);if(flush)while(effects.length)effects.shift()();let output;for(let pass=0;pass<10;pass++){dirty=false;index=0;output=exported.useCasePlanContent(props);if(!flush)return output;while(effects.length)effects.shift()();if(!dirty)return output;}throw Error('Hook rerender loop');}
 return {render,unmount(){for(const slot of slots)slot?.cleanup?.();},props};
}
const deferred=()=>{let resolve,reject;const promise=new Promise((yes,no)=>{resolve=yes;reject=no;});return {promise,resolve,reject};};
const settle=()=>new Promise(resolve=>setImmediate(resolve));

test('host hook is lazy, suppresses duplicate clicks and reads exactly one requested chunk per activation',async()=>{
 const b=binding(clone()),requests=[];
 const ui=hookHarness({binding:b,read:(params,signal)=>{const pending=deferred();requests.push({params,signal,...pending});return pending.promise;}});
 let result=ui.render();assert.equal(result.model.state,'idle');assert.equal(requests.length,0);
 result.onRead();result.onRead();assert.equal(requests.length,1);assert.deepEqual({...requests[0].params},{source:b.scope.sourceKey,operation:'content',id:b.caseId,plan:b.casePlanId});
 assert.equal(ui.render().model.state,'loading');requests[0].resolve(pageFor(b,'{"value":',{totalCharacters:12,nextCursor:'next'}));await settle();
 result=ui.render();assert.equal(result.model.state,'limited');assert.equal(hasContent(result.model),false);assert.equal(requests.length,1);
 result.onRead();result.onReadNextChunk('unrelated');assert.equal(requests.length,1);result.onReadNextChunk('next');result.onReadNextChunk('next');assert.equal(requests.length,2);assert.equal(requests[1].params.cursor,'next');
 requests[1].resolve(pageFor(b,'42}',{offset:9,totalCharacters:12}));await settle();assert.deepEqual(ui.render().model.content,{value:42});
 ui.render({binding:structuredClone(b)});assert.equal(requests.length,2);assert.deepEqual(ui.render().model.content,{value:42});ui.unmount();
});

test('malformed completed response leaves no content and an explicit retry starts from offset zero',async()=>{
 const b=binding(clone()),requests=[],ui=hookHarness({binding:b,read:(params)=>{const pending=deferred();requests.push({params,...pending});return pending.promise;}});
 ui.render().onRead();requests[0].resolve(pageFor(b,'[',{totalCharacters:3,nextCursor:'next'}));await settle();ui.render().onReadNextChunk('next');
 requests[1].resolve(pageFor(b,'0]',{offset:1,totalCharacters:4}));await settle();assert.equal(ui.render().model.state,'invalid');assert.equal(hasContent(ui.render().model),false);
 ui.render().onRead();assert.equal(requests.length,3);assert.equal(Object.hasOwn(requests[2].params,'cursor'),false);requests[2].resolve(pageFor(b,'[0]'));await settle();assert.deepEqual(ui.render().model.content,[0]);ui.unmount();
});

test('binding replacement hides prior content before effects and aborts old reads; disabled/unmounted responses are ignored',async()=>{
 const b=binding(clone()),requests=[],read=(params,signal)=>{const pending=deferred();requests.push({params,signal,...pending});return pending.promise;};
 const ui=hookHarness({binding:b,read});let result=ui.render();result.onRead();const stale=result;
 const replacement={...b,scope:{...b.scope,authorityEpoch:'new-authority'}};
 assert.equal(ui.render({binding:replacement},false).model,null);
 result=ui.render();assert.equal(requests[0].signal.aborted,true);assert.equal(result.model.state,'idle');stale.onRead();assert.equal(requests.length,1);
 requests[0].resolve(pageFor(b,'{"secret":"old"}'));await settle();assert.equal(hasContent(ui.render().model),false);
 result=ui.render();result.onRead();assert.equal(requests.length,2);result=ui.render({enabled:false});assert.equal(result.model,null);assert.equal(requests[1].signal.aborted,true);
 requests[1].resolve(pageFor(replacement,'{"secret":"denied"}'));await settle();assert.equal(ui.render().model,null);
 result=ui.render({enabled:true});result.onRead();assert.equal(requests.length,3);ui.unmount();assert.equal(requests[2].signal.aborted,true);requests[2].resolve(pageFor(replacement,'{"secret":"unmounted"}'));await settle();
});

test('hook failure clears partial bytes and retries from zero; authority failure removes read controls state',async()=>{
 for(const [code,expected] of [['case_read_forbidden','forbidden'],['case_read_scope_changed','invalid'],['network_unavailable','unavailable']]){
  const b=binding(clone()),requests=[],ui=hookHarness({binding:b,read:()=>{const pending=deferred();requests.push(pending);return pending.promise;}});
  ui.render().onRead();requests[0].resolve(pageFor(b,'[',{totalCharacters:3,nextCursor:'next'}));await settle();let result=ui.render();assert.equal(result.model.state,'limited');result.onReadNextChunk('next');
  requests[1].reject(Object.assign(Error('PRIVATE error body'),{code}));await settle();result=ui.render();assert.equal(result.model.state,expected);assert.equal(hasContent(result.model),false);assert.equal(Object.hasOwn(result.model,'progress'),false);assert.equal(result.model.message.includes('PRIVATE'),false);
  result.onRead();assert.equal(requests.length,expected==='forbidden'?2:3);ui.unmount();
 }
});
