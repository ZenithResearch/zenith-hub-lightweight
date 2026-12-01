import test from "node:test";
import assert from "node:assert/strict";
import {realpath,mkdtemp,writeFile,chmod,rm,readFile,symlink,rename} from "node:fs/promises";
import path from "node:path";
import os from "node:os";
import {createResourceController,resourceApplicationRequested} from "../../src/lib/resource-controller.mjs";
import {changeRegistry,readRegistry,resourceOrigin} from "../../src/lib/resource-registry.mjs";
const origin="http://127.0.0.1:4218";
const token="dgread1_"+"a".repeat(43);
function request(csrf="",extra={}) {
 return new Request(origin+"/api/resources",{headers:{host:"127.0.0.1:4218",origin,
 "Content-Type":"application/json","X-Zenith-CSRF":csrf,...extra}});
}
async function fixture(t,fetcher) {
 const root=await mkdtemp(path.join(os.tmpdir(),"hub-resource-"));await chmod(root,0o700);
 t.after(()=>rm(root,{recursive:true,force:true}));
 const file=path.join(root,"resources.json"),credentialFile=path.join(root,"read");
 await writeFile(credentialFile,token,{mode:0o600});
 const resource={id:"example-devgraph",kind:"devgraph",label:"Existing graph",endpoint:"http://127.0.0.1:4220",
 credentialFile,lifecycle:"external",enabled:true};
 await changeRegistry(file,{operation:"register",resourceId:resource.id,resource});
 const calls=[];
 const c=createResourceController({env:{ZENITH_NATIVE_DEMO:"1",ZENITH_HUB_RESOURCES_FILE:file},
 fetcher:fetcher || (async(url,options)=>{calls.push({url,options});return Response.json(url.endsWith("/ready")?{ready:true}:{items:[]});})});
 return {root,file,credentialFile,resource,c,calls};
}
test("an existing graph connects read-only without projecting its credential or provider control",async t=>{
 const {c,calls,credentialFile}=await fixture(t);
 const first=await c.get(request());
 const value=await c.post(request(first.csrf),{schema:"zenith.hub-resource-action.v1",operation:"refresh"});
 assert.equal(value.resources[0].state,"connected");
 assert.equal(value.resources[0].lifecycle,"external");assert.equal(value.resources[0].processControl,false);
 assert.equal(value.resources[0].readOnly,true);
 assert.equal(calls[0].options.headers.Authorization,undefined);
 assert.equal(calls[1].options.headers.Authorization,"Bearer "+token);
 assert.equal(calls[1].options.redirect,"error");
 assert.equal(JSON.stringify(value).includes(token),false);assert.equal(JSON.stringify(value).includes(credentialFile),false);
});
test("connect and disconnect change only a registered binding with revision checks",async t=>{
 const {c,file,calls}=await fixture(t);
 const first=await c.get(request());
 await c.post(request(first.csrf),{schema:"zenith.hub-resource-action.v1",operation:"refresh"});
 const disabled=await c.post(request(first.csrf),{schema:"zenith.hub-resource-action.v1",operation:"set-enabled",
 resourceId:"example-devgraph",enabled:false,expectedRevision:first.revision});
 assert.equal(disabled.resources[0].state,"disconnected");
 const count=calls.length;
 await c.post(request(first.csrf),{schema:"zenith.hub-resource-action.v1",operation:"refresh"});
 assert.equal(calls.length,count);
 assert.equal((await readRegistry(file)).resources[0].enabled,false);
 await assert.rejects(c.post(request(first.csrf),{schema:"zenith.hub-resource-action.v1",operation:"set-enabled",
 resourceId:"example-devgraph",enabled:true,expectedRevision:first.revision}),/resource_registry_changed/);
});
test("cross-origin actions, provider start/stop and browser-selected bindings are rejected",async t=>{
 const {c,file}=await fixture(t),first=await c.get(request()),before=await readFile(file,"utf8");
 const body={schema:"zenith.hub-resource-action.v1",operation:"set-enabled",resourceId:"example-devgraph",
 enabled:false,expectedRevision:first.revision};
 await assert.rejects(c.post(request(first.csrf,{origin:"https://attacker.invalid"}),body),/wrong_origin/);
 await assert.rejects(c.post(request("wrong"),body),/resource_action_forbidden/);
 for(const changed of [{...body,operation:"start"},{...body,operation:"stop"},{...body,credentialFile:"/chosen/file"}])
  await assert.rejects(c.post(request(first.csrf),changed),/invalid_resource_action/);
 assert.equal(await readFile(file,"utf8"),before);
});
test("denied reads remain denied and do not report a connected empty graph",async t=>{
 const {c}=await fixture(t,async url=>Response.json(url.endsWith("/ready")?{ready:true}:{error:"denied"},
 {status:url.endsWith("/ready")?200:403}));
 const first=await c.get(request());
 const value=await c.post(request(first.csrf),{schema:"zenith.hub-resource-action.v1",operation:"refresh"});
 assert.equal(value.resources[0].connected,false);assert.equal(value.resources[0].state,"access_denied");
});
test("a symlink or broadly readable credential never reaches the authenticated API",async t=>{
 const {c,credentialFile,calls}=await fixture(t);await chmod(credentialFile,0o644);
 const first=await c.get(request());
 const value=await c.post(request(first.csrf),{schema:"zenith.hub-resource-action.v1",operation:"refresh"});
 assert.equal(value.resources[0].state,"credential_unavailable");
 assert.equal(calls.some(v=>v.options.headers.Authorization),false);
 await chmod(credentialFile,0o600);await rename(credentialFile,credentialFile+".real");
 await symlink(credentialFile+".real",credentialFile);
 const linked=await c.post(request(first.csrf),{schema:"zenith.hub-resource-action.v1",operation:"refresh"});
 assert.equal(linked.resources[0].state,"credential_unavailable");
 assert.equal(calls.some(v=>v.options.headers.Authorization),false);
});
test("a GET stays responsive while an external resource is slow",async t=>{
 const {c}=await fixture(t,()=>new Promise(()=>{}));
 const value=await c.get(request());
 assert.equal(value.resources[0].state,"checking");
});
test("hosted mode never reads resource files and unsupported network origins are rejected",async()=>{
 const c=createResourceController({env:{ZENITH_HUB_RESOURCES_FILE:"/not-opened"}});
 assert.equal((await c.snapshot()).mode,"disabled");
 await assert.rejects(c.get(request()),/resources_disabled/);
 for(const endpoint of ["http://localhost:8080","https://remote.invalid:8080","http://127.0.0.1:4220/path",
 "http://127.0.0.1:0","http://2130706433:4220","http://127.0.0.1:4220#fragment"])
 assert.throws(()=>resourceOrigin(endpoint),/invalid_resource_endpoint/);
 assert.equal(resourceOrigin("http://127.0.0.1:8080"),"http://127.0.0.1:8080");
});

test("only an explicit application selection can override a standalone connection registry",()=>{
 assert.equal(resourceApplicationRequested({ZENITH_HUB_RESOURCES_FILE:'/private/example/resources.json',ZENITH_LOCAL_OPERATOR:'1'}),false);
 assert.equal(resourceApplicationRequested({ZENITH_HUB_APPLICATION_DB:'0'}),false);
 assert.equal(resourceApplicationRequested({ZENITH_HUB_SETUP_DIR:'/private/example/hub'}),true);
 assert.equal(resourceApplicationRequested({ZENITH_HUB_APPLICATION_DB:'1'}),true);
});

test("an activated application refuses a foreign explicit registry without changing either store",async t=>{
 const {HubApplication}=await import('../../src/lib/application/database.mjs');
 const {closeApplication}=await import('../../src/lib/application/owner.mjs');
 const {emptySetup,emptyResources}=await import('../../src/lib/application/model.mjs');
 const root=await realpath(await mkdtemp(path.join(os.tmpdir(),'hub-resource-binding-'))),canonical=path.join(root,'resources.json'),foreign=path.join(root,'foreign.json'),dataDir=path.join(root,'objects');await chmod(root,0o700);
 t.after(async()=>{await closeApplication(root);await rm(root,{recursive:true,force:true});});
 const app=await HubApplication.open({dataDir,setupRoot:root,resourcesFile:canonical});let status;
 try{status=await app.initialize({setup:emptySetup(),resources:emptyResources()});}finally{await app.close();}
 await writeFile(path.join(root,'application.json'),JSON.stringify({schema:'zenith.hub-application-activation.v1',setupRoot:root,dataDir,resourcesFile:canonical,repositoryId:status.repositoryId,definitionSetId:status.definitionSetId}),{mode:0o600});
 const contents=JSON.stringify(emptyResources());await writeFile(foreign,contents,{mode:0o600});
 for(const extra of [{ZENITH_HUB_APPLICATION_DB:'1'},{}]){
  const c=createResourceController({env:{ZENITH_LOCAL_OPERATOR:'1',ZENITH_HUB_SETUP_DIR:root,ZENITH_HUB_RESOURCES_FILE:foreign,...extra},fetcher:()=>{throw Error('No network permitted');}});
  const view=await c.get(request());assert.equal(view.registryState,'configuration_unavailable');assert.deepEqual(view.resources,[]);
  await assert.rejects(c.post(request(view.csrf),{schema:'zenith.hub-resource-action.v1',operation:'set-enabled',resourceId:'example-devgraph',enabled:true,expectedRevision:1}),{code:'resource_registry_identity_mismatch'});
 }
 assert.equal(await readFile(foreign,'utf8'),contents);
});
