import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {fileURLToPath,pathToFileURL} from 'node:url';
import path from 'node:path';
import {registerHooks} from 'node:module';
import ts from 'typescript';
import React from 'react';
import {renderToStaticMarkup} from 'react-dom/server';
const root=process.cwd(),navigation='data:text/javascript,export function useRouter(){return {push(){}}}; export function useSearchParams(){return new URLSearchParams()}';
registerHooks({
 resolve(specifier,context,next){
  if(specifier==='next/navigation')return {url:navigation,shortCircuit:true};
  if(specifier.startsWith('@/')){const base=path.join(root,'src',specifier.slice(2)),file=[base,base+'.tsx',base+'.ts',base+'.mjs'].find(file=>fs.existsSync(file));return next(pathToFileURL(file||base).href,context);}
  return next(specifier,context);
 },
 load(url,context,next){
  if(url.startsWith('file:')&&url.endsWith('.css'))return {format:'module',source:'export {};',shortCircuit:true};
  if(url.startsWith('file:')&&/\.[cm]?tsx?$/.test(new URL(url).pathname)&&!url.includes('/node_modules/')){
   return {format:'module',source:ts.transpileModule(fs.readFileSync(fileURLToPath(url),'utf8'),{compilerOptions:{module:ts.ModuleKind.ESNext,target:ts.ScriptTarget.ES2022,jsx:ts.JsxEmit.ReactJSX}}).outputText,shortCircuit:true};
  }
  return next(url,context);
 }
});
const {RequestsWorkbench,newInboxDraft,operatingAccount,isRequestsModel}=await import('../../src/vendor/zenith-ui/Requests/RequestsWorkbench.tsx');
const {isSnapshot,readRequestsView}=await import('../../src/components/hub/RequestsPage.tsx');
const empty=()=>({accounts:[],inboxes:[],records:[],review:null,legacy:null,operations:[],hasMore:false});
const props=model=>({model,setup:true,draft:{...newInboxDraft},selectedId:'',filter:'',busy:false,error:'',notice:'',openReviewId:'',options:null,onOpenReview(){},onDraft(){},onLoadRooms(){},onAction(){throw Error('No action may dispatch during render');},onFilter(){},onSelect(){},onReload(){}});
test('old single-room and partial snapshots cannot crash or render actionable setup',()=>{
 for(const model of [{config:null,records:[]},{...empty(),inboxes:undefined},{...empty(),accounts:null},{...empty(),records:[{id:'bad'}]},false]){
  assert.equal(isRequestsModel(model),false);assert.equal(isSnapshot(model),false);
  assert.doesNotThrow(()=>operatingAccount(model,newInboxDraft));
  const html=renderToStaticMarkup(React.createElement(RequestsWorkbench,props(model)));
  assert.match(html,/Requests data changed format/);assert.doesNotMatch(html,/Review room creation|Enable receiving|Review receiving/);
 }
});
test('a well-formed fresh v2 model renders setup while malformed review software is quarantined',()=>{
 const base=empty(),snapshot={...base,schema:'zenith.hub-inboxes.v2',csrf:'fixture'};
 assert.equal(isRequestsModel(base),true);assert.equal(isSnapshot(snapshot),true);
 assert.equal(isSnapshot({...snapshot,schema:'zenith.hub-requests.v1'}),false);
 assert.match(renderToStaticMarkup(React.createElement(RequestsWorkbench,props(base))),/Connect an operating account/);
 const review={id:'r',kind:'enable',title:'Enable',roomName:'Requests',endpoint:'https://matrix.example',userId:'@u:x',deviceId:'D',authority:'local',applyLabel:'Enable receiving',expiresAt:Date.now()+1000,permissions:[],excluded:[],software:{reuse:true}};
 assert.equal(isRequestsModel({...base,review}),false);
});
test('session restoration tolerates corrupt/old drafts without restoring authority or reviews',()=>{
 for(const raw of ['not json','null','[]',JSON.stringify({selectedId:'a',filter:'b',draft:null}),JSON.stringify({draft:{mode:'bad',name:42,reviewId:'never',csrf:'never'}})]){
  const view=readRequestsView({getItem:key=>key==='zenith:requests:view:v2'?raw:null});
  assert.ok(['create','reuse'].includes(view.draft.mode));assert.equal(typeof view.draft.name,'string');
  assert.equal('reviewId' in view.draft,false);assert.equal('csrf' in view.draft,false);
 }
});

test('pending encrypted metadata renders without ciphertext or actionable trust controls',()=>{
 const base={...empty(),encryptedPending:[{inboxId:'i',roomId:'!r:x',eventId:'$e',observedAt:'2026-11-30T18:00:00Z',deviceId:'<device>',waitingForOriginalOperator:true}]};
 assert.equal(isRequestsModel(base),true);
 const html=renderToStaticMarkup(React.createElement(RequestsWorkbench,props(base)));
 assert.match(html,/Waiting for encryption keys/);assert.match(html,/Waiting for original device &lt;device&gt;/);assert.match(html,/settings\?component=matrix/);
 assert.doesNotMatch(html,/>Verify<|>Share key<|ciphertext/);
 assert.equal(isRequestsModel({...base,encryptedPending:[{...base.encryptedPending[0],waitingForOriginalOperator:'yes'}]}),false);
});

const {RequestCard}=await import('../../src/vendor/zenith-ui/Requests/RequestCard.tsx');
const {HubSidebar}=await import('../../src/vendor/zenith-ui/MainHub/HubSidebar.tsx');
test('received Request card escapes source text and links only to the exact local receipt',()=>{
 const html=renderToStaticMarkup(React.createElement(RequestCard,{request:{id:'local',title:'<script>sender</script>',body:'<img src=x onerror=alert(1)>',receivedAt:'2026-11-30T10:00:00Z',objectVersion:{objectId:'urn:local:1',objectRevision:1}},href:'/hub/requests?request=local'}));
 assert.match(html,/Received in Work/);assert.match(html,/aria-label="Request"/);assert.match(html,/&lt;script&gt;/);assert.doesNotMatch(html,/<script>|<img/);assert.match(html,/request=local/);assert.doesNotMatch(html,/Accept|Execute|Close Case/);
});
test('sidebar marks Requests and nested Settings unambiguously with accessible names',()=>{
 for(const path of ['/hub','/hub/requests','/settings/requests','/help']){
  const html=renderToStaticMarkup(React.createElement(HubSidebar,{path,onNavigate(){},children:'Page'}));
  assert.equal((html.match(/aria-current="page"/g)||[]).length,1);assert.match(html,/aria-label="Hub"/);assert.match(html,/Skip navigation/);assert.match(html,/href="\/hub\/requests"/);
 }
});

const {SubmittedMessage}=await import('../../src/vendor/zenith-ui/Requests/RequestSections.tsx');
test('retained website Requests render real field sections without quoted metadata or a raw text dump',()=>{
 const body=JSON.parse(fs.readFileSync('tests/requests/fixtures/website-queue.v1.json')).message.body;
 const html=renderToStaticMarkup(React.createElement(RequestCard,{compact:true,request:{id:'received-fixture',title:'Website request',body,receivedAt:'2030-02-01T10:00:00Z',objectVersion:{objectId:'urn:example:request',objectRevision:1}}}));
 for(const label of ['Request','Organization','Contact','Scheduling','Submission'])assert.ok(html.includes('aria-label="'+label+'"'));
 for(const text of ['Example Studio','requests@example.com','America/Vancouver','2030-02-05','8614371c-0187-4744-8563-d4f9f1f04de9'])assert.ok(html.includes(text));
 assert.doesNotMatch(html,/<pre>|Organization:|Submitted email:|&quot;Example Studio&quot;/);assert.match(html,/zn-request-card__disclosure/);
});
test('all JSON keys and nested values render as submitted content without a receipt or actionable approval',()=>{
 const body=JSON.stringify({organization:'Studio',contact:{email:'example@example.com'},schedule:{days:['Tuesday','Wednesday']},extra:{zero:0,allowed:false},status:'approved',requestId:'forged-local',html:'<script>no</script>'});
 const html=renderToStaticMarkup(React.createElement(SubmittedMessage,{body,compact:true}));
 for(const text of ['Studio','example@example.com','Tuesday','Wednesday','Zero','>0<','No','approved','forged-local','&lt;script&gt;'])assert.ok(html.includes(text),text);
 assert.doesNotMatch(html,/Received in Work|Hub receipt|href=|<script>|<pre>/);
});

const {HubUserManual}=await import('../../src/vendor/zenith-ui/Help/HubUserManual.tsx');
test('manual is available from the sidebar and explains installation, saved state and real execution limits',()=>{
 const nav=renderToStaticMarkup(React.createElement(HubSidebar,{path:'/help',onNavigate(){},children:'Page'}));assert.match(nav,/aria-label="User manual"/);assert.match(nav,/href="\/help"/);
 const html=renderToStaticMarkup(React.createElement(HubUserManual));for(const text of ['Search the manual','Installed software','Saved instances','Frank','not a complete production','separate example data','Regenerate sign-in'])assert.ok(html.includes(text),text);assert.doesNotMatch(html,/type="password"/);
});
