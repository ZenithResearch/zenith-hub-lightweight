/** Exact private owner binding; no discovery, migration, install or grant. */
import fs from 'node:fs/promises';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {readPrivate} from '../setup/state.mjs';
import {stableJSON} from '../objects/bundle.mjs';
export const OWNER_SOFTWARE='zenith.hub-service-software.v2';
export const OWNER_BINDING='zenith.hub-receiver-owner-binding.v1';
const sha=v=>createHash('sha256').update(v).digest('hex');
const fail=code=>{throw Object.assign(Error(code),{code,status:409});};
const closed=(v,fields)=>v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).sort().join(',')===fields.split(' ').sort().join(',');
const digest=v=>typeof v==='string'&&/^[a-f0-9]{64}$/.test(v);
export async function receiverOwnerBinding(directory,software){
 if(software?.schema!==OWNER_SOFTWARE)return null;
 if(!closed(software,'schema root python selection ownerBinding')||software.selection?.kind!=='case_reader'||software.root!==software.selection.root||software.python!==path.join(software.root,'venv/bin/python')||!closed(software.ownerBinding,'id sha256')||!/^[a-f0-9-]{36}$/.test(software.ownerBinding.id)||!digest(software.ownerBinding.sha256))fail('intake_owner_binding_invalid');
 const file=path.join(directory,'owner-bindings',software.ownerBinding.id+'.json');
 for(let p=path.dirname(file);;p=path.dirname(p)){const st=await fs.lstat(p);if(!st.isDirectory()||st.isSymbolicLink()||p===path.dirname(file)&&(st.uid!==process.getuid()||st.mode&0o077))fail('intake_owner_binding_unsafe');if(p===path.dirname(p))break;}
 const raw=await readPrivate(file,1024**2);if(sha(raw)!==software.ownerBinding.sha256)fail('intake_owner_binding_changed');
 const value=JSON.parse(raw);
 if(!closed(value,'schema id receiverId admission database metadata semanticRoot softwareSelection adapter')||value.schema!==OWNER_BINDING||value.id!==software.ownerBinding.id||value.database!==path.join(directory,'service.sqlite')||stableJSON(value.softwareSelection)!==stableJSON(software.selection)||value.admission?.namespace!==value.receiverId)fail('intake_owner_binding_invalid');
 return value;
}
export async function receiverOwnerProof(directory,config){
 const value=await receiverOwnerBinding(directory,config.software);if(!value)return {};
 if(value.receiverId!==config.id||stableJSON(value.admission)!==stableJSON(config.admission))fail('intake_owner_binding_changed');
 return {schema:'zenith.hub-receiver-proof.v2',ownerBindingId:config.software.ownerBinding.id,ownerBindingSha256:config.software.ownerBinding.sha256,softwareSelectionSha256:sha(stableJSON(value.softwareSelection))};
}
export const OWNER_TEMPLATE='zenith.hub-owner-service-software.v1';
export async function receiverOwnerRegistry(directory,template){
 const raw=await readPrivate(path.join(directory,'owner-registry.json'),1024**2),value=JSON.parse(raw);
 if(value.schema!=='zenith.hub-receiver-owner-registry.v1'||!Array.isArray(value.retainedAliases)||!value.retainedAliases.includes(value.storeAlias)||value.softwareSelection?.kind!=='case_reader')fail('intake_owner_registry_invalid');
 const expected={schema:OWNER_TEMPLATE,...value.software,selection:value.softwareSelection,ownerRegistry:{sha256:sha(raw)}};
 if(template&&stableJSON(template)!==stableJSON(expected))fail('intake_owner_registry_changed');return {value,template:expected};
}
