import test from 'node:test';
import assert from 'node:assert/strict';
import {run} from '../../src/lib/requests/service.mjs';

const child=(character,count,options)=>run(process.execPath,['-e',`process.stdout.write(JSON.stringify({text:${JSON.stringify(character)}.repeat(${count})}));`],undefined,process.env,15000,options);

test('the normal receiver pipe keeps its existing two MiB bound in actual UTF-8 bytes',async()=>{
 await assert.rejects(child('x',2*1024**2),/service_intake_output_limit/);
 // This fit the former character-count check but exceeds the byte budget.
 await assert.rejects(child('界',800000),/service_intake_output_limit/);
 assert.equal((await child('界',100)).text,'界'.repeat(100));
});

test('only the trusted Case reader can opt in to a bounded full-document pipe',async()=>{
 const document=await child('界',1200000,{maxOutputBytes:8*1024**2});
 assert.equal(document.text.length,1200000);
 assert.equal(Buffer.byteLength(document.text),3600000);
 assert.throws(()=>child('x',1,{maxOutputBytes:8*1024**2+1}),/service_intake_output_limit/);
 assert.throws(()=>child('x',1,{maxOutputBytes:Infinity}),/service_intake_output_limit/);
});
