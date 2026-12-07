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
  if(specifier==='next/link')return {url:'data:text/javascript,export default function Link(){return null;}',shortCircuit:true};
  if(specifier.startsWith('.')&&context.parentURL?.startsWith('file:')&&!path.extname(specifier)){const base=fileURLToPath(new URL(specifier,context.parentURL)),file=[base+'.tsx',base+'.ts',base+'.mjs'].find(file=>fs.existsSync(file));if(file)return next(pathToFileURL(file).href,context);}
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
 for(const path of ['/hub/requests','/settings','/settings/requests','/help']){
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
 const nav=renderToStaticMarkup(React.createElement(HubSidebar,{path:'/help',onNavigate(){},children:'Page'}));
 const help=[...nav.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map(match=>match[0]).find(link=>/href="\/help"/.test(link));
 assert.ok(help,'the manual must remain reachable from the sidebar');assert.match(help,/aria-current="page"/);assert.match(help,/<span>Help<\/span>/);assert.doesNotMatch(help,/aria-hidden="true"[^>]*>Help|aria-label="(?!Help")/);
 const html=renderToStaticMarkup(React.createElement(HubUserManual));for(const text of ['Search the manual','Installed software','Saved instances','Frank','not a complete production','separate example data','Regenerate sign-in'])assert.ok(html.includes(text),text);assert.doesNotMatch(html,/type="password"/);
});

const {ConfigurationOverview}=await import('../../src/vendor/zenith-ui/YourHub/ConfigurationOverview.tsx');
const {configurationOverview}=await import('../../src/lib/hub/configuration-view.mjs');
test('configuration inspector preserves exact identities and exposes a display task without fake worker controls',()=>{
 const at=new Date().toISOString(),data={catalog:[{id:'frank',label:'Frank',description:'Worker'},{id:'process-runtime',label:'Runtime',description:'Runs'}],softwareInspection:'complete',installedSoftware:[{key:'copy:f',copyId:'copy-f',componentId:'frank',label:'Frank',version:'1'}],resources:[{key:'r1',instanceId:'runtime-one',label:'Team Runtime',componentId:'process-runtime',mode:'connect',observedAt:at,observation:{reachable:true,applicationReady:false}},{key:'r2',instanceId:'runtime-two',label:'Another Runtime',componentId:'process-runtime',mode:'connect',observedAt:at,observation:{reachable:true,applicationReady:true}}]};
 const apps=configurationOverview(data,Date.now(),'execute-work');let calls=0;const html=renderToStaticMarkup(React.createElement(ConfigurationOverview,{apps,task:'execute-work',selectedKey:'r1',onTaskChange(){calls++;},onSelect(){calls++;},onRefresh(){calls++;},onChoose(){calls++;}}));
 for(const text of ['Apps &amp; services','Use this Hub to','Execute work','Instance or software copy','Team Runtime','Another Runtime','runtime-one','runtime-two','Not ready','No specific admission reason'])assert.ok(html.includes(text),text);
 assert.equal(calls,0);assert.doesNotMatch(html,/Request receipt is ready|admission closed|>Register worker<|>Enable execution</);
 const frank=renderToStaticMarkup(React.createElement(ConfigurationOverview,{apps,selectedKey:'copy:f',onSelect(){},onRefresh(){}}));assert.match(frank,/does not imply a configured instance/);assert.doesNotMatch(frank,/>Review worker binding<|>Check worker<|>Set up Frank</);
 const nav=renderToStaticMarkup(React.createElement(HubSidebar,{path:'/settings',onNavigate(){},children:'page'}));
 const links=[...nav.matchAll(/<a\b[^>]*>[\s\S]*?<\/a>/g)].map(match=>match[0]);
 for(const [href,label] of [['/hub','Dashboard'],['/settings','Settings'],['/settings','Apps &amp; services'],['/settings/history','Monitoring history']])assert.ok(links.some(link=>link.includes('href="'+href+'"')&&link.includes('<span>'+label+'</span>')),label+' must link to '+href);
 assert.equal((nav.match(/aria-current="page"/g)||[]).length,1);assert.match(links.find(link=>link.includes('<span>Apps &amp; services</span>')),/aria-current="page"/);assert.doesNotMatch(nav,/>Work</);
});

test('the actual configuration page exposes the exact Matrix configuration entry point without dispatching during render',async()=>{
 const original=globalThis.fetch;let calls=0;const at=new Date().toISOString();const fixture={schema:'zenith.hub-overview.v1',csrf:'fixture-only',revision:'fixture',setupRevision:1,resources:[{key:'setup:matrix-existing',source:'setup',instanceId:'matrix-existing',componentId:'matrix',label:'Existing account server',purpose:'Matrix',mode:'connect',managed:false,enabled:true,configured:true,actions:[],config:{endpoint:'http://127.0.0.1:8008'},endpoint:'http://127.0.0.1:8008',observedAt:at,observation:{observedAt:at,reachable:true,permission:'authenticated',applicationReady:true}}],catalog:[{id:'matrix',label:'Matrix',description:'Messages',modes:['connect'],serviceRequirements:[],source:{}}],installedSoftware:[],busy:false,operations:[],warnings:[]};
 globalThis.fetch=async(url)=>{calls++;assert.equal(url,'/api/hub');return {ok:true,json:async()=>structuredClone(fixture)};};
 let reader;try{const {HubSettingsPage}=await import('../../src/components/hub/YourHubPage.tsx');reader=(await import('../../src/lib/hub/status-reader.mjs')).hubStatusReader;await reader.read('/api/hub',{force:true});const before=calls,html=renderToStaticMarkup(React.createElement(HubSettingsPage));assert.match(html,/>Configure Matrix</);assert.match(html,/matrix-existing/);assert.match(html,/Check the selected room/);assert.equal(calls,before);assert.doesNotMatch(html,/Review login|Review worker binding/);}finally{reader?.invalidate();globalThis.fetch=original;}
});
test('Requests filters and drafts restore only into their original controller scope',()=>{
 const saved={scope:'controller-one',selectedId:'request-one',filter:'inbox-one',draft:{...newInboxDraft,name:'Preserved request room'}};
 const storage={getItem:()=>JSON.stringify(saved)};assert.equal(readRequestsView(storage,'controller-one').selectedId,'request-one');assert.equal(readRequestsView(storage,'controller-one').draft.name,'Preserved request room');assert.equal(readRequestsView(storage,'controller-two').selectedId,'');assert.equal(readRequestsView(storage,'controller-two').draft.name,'Requests');
});

test('Case conversion is a separate reviewed action and rendering never accepts or dispatches',()=>{
 const row={id:'local-request',inboxId:'inbox',inboxLabel:'Requests',state:'received',receivedAt:'2026-12-01T00:00:00Z',source:{sender:'@sender:example.test',roomId:'!r:example.test',uri:'https://matrix.to/#/room',at:1},command:{payload:{summary:'Quote',details:'Please quote'}},status:{request_state:'intake',request_version:1,checkedAt:'2026-12-01T00:00:00Z',case_id:null}};
 const model={...empty(),records:[row]},p={...props(model),setup:false,selectedId:row.id};
 const html=renderToStaticMarkup(React.createElement(RequestsWorkbench,p));assert.match(html,/Create a Case/);assert.match(html,/Why this request is suitable/);assert.match(html,/Acceptance decision/);assert.match(html,/Case obligation/);assert.match(html,/No SOP, Runtime or Frank is required/);assert.match(html,/disabled="">Review Case creation/);
 const unknown={...row,caseAction:{id:'original',state:'unknown',caseId:'case-original',obligation:'<script>not executable</script>',completedSteps:2,totalSteps:3}};
 const retry=renderToStaticMarkup(React.createElement(RequestsWorkbench,{...p,model:{...model,records:[unknown]}}));assert.match(retry,/Review original conversion/);assert.match(retry,/Conversion needs check/);assert.doesNotMatch(retry,/Case obligation|<script>/);
 const review={id:'review',kind:'case',title:'Review Case creation',roomName:'Requests',endpoint:'https://matrix.example.test',userId:'@operator:example.test',deviceId:'DEVICE',authority:'Explicit local decision',applyLabel:'Accept and create Case',expiresAt:Date.now()+10000,permissions:['Create Case: <script>untrusted</script>'],excluded:['Execution']};
 const reviewed=renderToStaticMarkup(React.createElement(RequestsWorkbench,{...p,model:{...model,caseReview:review},openReviewId:'review'}));assert.match(reviewed,/Accept and create Case/);assert.match(reviewed,/&lt;script&gt;untrusted&lt;\/script&gt;/);assert.doesNotMatch(reviewed,/<script>/);
});
