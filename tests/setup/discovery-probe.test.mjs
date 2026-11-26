import test from 'node:test';
import assert from 'node:assert/strict';
import {createServer} from 'node:http';
import {probe} from '../../src/lib/setup/network.mjs';
async function server(t,replies){
 const seen=[];const app=createServer((req,res)=>{seen.push(req.url);const [status,body]=replies[req.url]||[404,{}];res.writeHead(status,{'Content-Type':'application/json'});res.end(JSON.stringify(body));});
 await new Promise(resolve=>app.listen(0,'127.0.0.1',resolve));t.after(()=>new Promise(resolve=>app.close(resolve)));
 return {base:'http://127.0.0.1:'+app.address().port,seen};
}
test('discovery recognizes a live Runtime without claiming closed admission is ready',async t=>{
 const s=await server(t,{'/live':[200,{live:true,component:'process-runtime',contract:'runtime.v1'}],'/ready':[503,{service:'process-runtime',ready:false,checks:{storage:'available',authority:'default_deny',admission:{new_runs:'closed'}}}]});
 const view=await probe('process-runtime',s.base);assert.equal(view.reachable,true);assert.equal(view.applicationReady,false);assert.deepEqual(s.seen,['/live','/ready']);
});
test('a different service cannot be mistaken for Runtime even when its readiness passes',async t=>{
 const s=await server(t,{'/live':[200,{service:'devgraph',live:true}],'/ready':[200,{ready:true}]});
 assert.equal((await probe('process-runtime',s.base)).reachable,false);assert.deepEqual(s.seen,['/live']);
});
test('discovery verifies the Service Management command contract',async t=>{
 const s=await server(t,{'/live':[200,{live:true,service:'service-management',command_schema:'service.command.v1'}],'/ready':[200,{ready:true}]});
 assert.equal((await probe('service-management',s.base)).applicationReady,true);
 assert.equal((await probe('process-runtime',s.base)).reachable,false);
});
test('a Devgraph API is discoverable without granting authenticated read access',async t=>{
 const s=await server(t,{'/ready':[200,{ready:true}]});
 const view=await probe('devgraph',s.base);assert.equal(view.reachable,true);assert.equal(view.applicationReady,false);assert.equal(view.permission,'credential-required');assert.deepEqual(s.seen,['/ready']);
});
