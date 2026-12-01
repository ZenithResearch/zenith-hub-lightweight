/** Display-only reuse of the native Process inspector. Installation/action guards remain fresh. */
import fs from 'node:fs/promises';import path from 'node:path';import os from 'node:os';
import {checkWitness,metadataWitness} from '../objects/file-witness.mjs';
import {createInstallationReadCache} from '../application/installation-read-cache.mjs';
import {localProcessExample} from './process-example.mjs';
import {sha256} from '../objects/registry.mjs';
import {installedSoftwareRows} from './process-software.mjs';
async function witnesses(roots){
 const files=[],links=[];
 for(const file of ['profiles/process-example/existing.py','profiles/process-example/manage.py','profiles/process-example/recipe.json','profiles/process-macos/installer_bundle.py'])files.push(await metadataWitness(path.resolve(file)));const add=async(file,optional=false)=>{files.push(await metadataWitness(file,{optional}));if(files.length>20000)throw Error('process_inspection_scope_too_large');};
 for(const root of roots){
  await add(root,true);if(files.at(-1).identity===null)continue;
  for(const name of ['installed.json','bundle.json','installed-files.json','control.py','venv/pyvenv.cfg'])await add(path.join(root,name));
  const bundleBytes=await fs.readFile(path.join(root,'bundle.json'));if(bundleBytes.length>1024**2)throw Error('process_inspection_scope_too_large');const bundle=JSON.parse(bundleBytes);
  for(const name of Object.keys(bundle.files)){if(path.isAbsolute(name)||name.split(/[\\/]/).includes('..'))throw Error('unsafe_process_inspection_scope');const file=path.join(root,name);await add(file);for(let dir=path.dirname(file);dir!==root;dir=path.dirname(dir))await add(dir);}
  const walk=async dir=>{await add(dir);for(const name of await fs.readdir(dir)){const file=path.join(dir,name),s=await fs.lstat(file);if(s.isSymbolicLink())throw Error('unsafe_process_inspection_scope');if(s.isDirectory())await walk(file);else await add(file);}};
  await walk(path.join(root,'venv/lib'));
  const python=path.join(root,'venv/bin/python'),real=await fs.realpath(python);await add(path.join(root,'venv/bin'));await add(python);await add(real);links.push({path:python,real});
 }
 const unique=new Map(files.map(f=>[f.path,f]));for(const file of [...unique.values()])for(let dir=path.dirname(file.path);;dir=path.dirname(dir)){if(!unique.has(dir))unique.set(dir,await metadataWitness(dir,{directory:true,optional:file.identity===null}));if(path.dirname(dir)===dir)break;}
 return {files:[...unique.values()],links};
}
export function createProcessSoftwareReader(env,{discover=()=>localProcessExample(env,'discover'),clock=Date.now}={}){
 const roots=(env.ZENITH_PROCESS_EXISTING_ROOTS?JSON.parse(env.ZENITH_PROCESS_EXISTING_ROOTS):[path.join(env.HOME||os.homedir(),'Library/Application Support/Zenith/Process')]).map(r=>path.resolve(r));
 const cache=createInstallationReadCache({clock,verify:async()=>{const witness=await witnesses(roots),evidence=await discover();await checkWitness(witness);installedSoftwareRows(evidence,[]);if(evidence.candidates.some(c=>!roots.includes(c.root)))throw Error('process_software_inspection_unavailable');return {state:'present',witness,evidence};}});
 const key=sha256(JSON.stringify(roots));
 return async(catalog,resources)=>{const facts=await cache.read(key,{},{});return installedSoftwareRows(facts.evidence,catalog,resources);};
}
