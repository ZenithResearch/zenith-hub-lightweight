import test from 'node:test';
import assert from 'node:assert/strict';
import {installedSoftwareRows} from '../../src/lib/hub/process-software.mjs';
const catalog=[{id:'frank',label:'Frank',description:'Executes work'},{id:'process-runtime',label:'Runtime',description:'Runs'}];
const copy={id:'copy-id',root:'/private/owner/software',fingerprint:'verified',components:{frank:{version:'0.1.0'},'process-runtime':{version:'0.1.0'},unknown:{version:'1'}}};
test('inspected software is separate from configured instances and contains no fabricated service readiness',()=>{
 const rows=installedSoftwareRows({candidates:[copy],errors:[]},catalog,[{componentId:'process-runtime'}]);
 assert.equal(rows.length,1);assert.equal(rows[0].componentId,'frank');assert.equal(rows[0].status,'Installed · reused');
 assert.equal(rows[0].settingsHref,'/settings?component=frank');assert.equal(Object.hasOwn(rows[0],'instanceId'),false);
 assert.equal(Object.hasOwn(rows[0],'endpoint'),false);assert.equal(Object.hasOwn(rows[0],'applicationReady'),false);
 assert.equal(JSON.stringify(rows).includes(copy.root),false);
});
test('failed inspection never reports absence or produces an installable fallback',()=>{
 assert.throws(()=>installedSoftwareRows({candidates:[copy],errors:[{error:'changed'}]},catalog),/inspection_unavailable/);
 assert.throws(()=>installedSoftwareRows(null,catalog),/inspection_unavailable/);
 assert.deepEqual(installedSoftwareRows({candidates:[],errors:[]},catalog),[]);
});

test('live services that deny execution do not receive ready or installed labels',async()=>{
 const {resourceStatus,setupResources}=await import('../../src/lib/hub/resources.mjs');
 const now=Date.now(),observation={observedAt:new Date(now).toISOString(),reachable:true,applicationReady:false,readinessReason:'HTTP 503 · authority default-deny · new-run admission closed'};
 for(const componentId of ['process-runtime','service-management']){
  const item={instanceId:'retained',componentId,mode:'connect',config:{endpoint:'http://127.0.0.1:8092'},observation};
  assert.equal(resourceStatus(item,now),'Running · execution not ready');
  assert.equal(setupResources({instances:[item]},now)[0].observation.readinessReason,observation.readinessReason);
 }
});
