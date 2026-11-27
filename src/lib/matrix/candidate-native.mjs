/** Explicit development candidate only. Never changes the package's installed files. */
import fs from 'node:fs/promises';
import {createHash} from 'node:crypto';
import {createRequire} from 'node:module';
import path from 'node:path';
import {verifyNativeCrypto,verifyNativeFile} from './native-runtime.mjs';
import {check} from '../setup/catalog.mjs';
export async function loadNativeBinding(){
 const require=createRequire(import.meta.url),candidate=process.env.ZENITH_MATRIX_VERIFICATION_CANDIDATE;
 if(!candidate){await verifyNativeCrypto();return require('@matrix-org/matrix-sdk-crypto-nodejs');}
 check(candidate,process.env.NODE_ENV!=='production'&&path.isAbsolute(candidate),'matrix_chat_candidate_not_enabled');
 const spec=JSON.parse(await fs.readFile(path.join(process.cwd(),'native/matrix-verification/source.json'),'utf8'));
 const m=JSON.parse(await fs.readFile(candidate,'utf8'));
 check(m,m.schema==='zenith.matrix-verification-candidate.v1'&&JSON.stringify(m.source)===JSON.stringify(spec)&&path.isAbsolute(m.file),'matrix_chat_native_changed');
 for(const name of ['native/matrix-verification/extension.rs','scripts/build-matrix-verification.py']){const bytes=await fs.readFile(path.join(process.cwd(),name));check(bytes,m.inputs?.[name]===createHash('sha256').update(bytes).digest('hex'),'matrix_chat_native_changed');}
 await verifyNativeFile(m.file,m);const binding=require(m.file),module=require.resolve('@matrix-org/matrix-sdk-crypto-nodejs');
 check(binding,typeof binding.OlmMachine?.prototype?.hubForwardRoomKey==='function','matrix_chat_native_changed');
 // All users in this isolated worker must use the same N-API classes; mixing
 // current and candidate constructors is unsafe. Nothing outside this worker changes.
 require.cache[module]={id:module,filename:module,loaded:true,exports:binding};return binding;
}
