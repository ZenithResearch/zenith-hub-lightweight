import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import {toDeviceJournal} from '../../src/lib/matrix/to-device-journal.mjs';
test('a lost to-device response retries the identical SDK transaction and ciphertext after reopen',async t=>{
 const root=await fs.realpath(await fs.mkdtemp(path.join(os.tmpdir(),'hub-to-device-')));t.after(()=>fs.rm(root,{recursive:true,force:true}));
 const requests=[],accepted=new Set();let drop=true;
 const send=async r=>{requests.push(r);accepted.add(r.id);if(drop){drop=false;throw Error('fixture lost reply');}return {};};
 const envelope={id:'native-sdk-transaction',eventType:'m.room.encrypted',body:{messages:{'@owner:fixture.invalid':{PEER:{ciphertext:'fixture-ciphertext'}}}}};
 await assert.rejects(toDeviceJournal(root,send)(envelope));await toDeviceJournal(root,send)(envelope);await toDeviceJournal(root,send)(envelope);
 assert.equal(accepted.size,1);assert.equal(requests.length,2);assert.deepEqual(requests[0],requests[1]);
 await assert.rejects(toDeviceJournal(root,send)({...envelope,body:{messages:{different:{}}}}),{code:'matrix_chat_device_transaction_changed'});
});
