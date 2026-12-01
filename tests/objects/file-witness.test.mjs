import test from 'node:test';import assert from 'node:assert/strict';import fs from 'node:fs/promises';import os from 'node:os';import path from 'node:path';
import {metadataWitness,checkWitness} from '../../src/lib/objects/file-witness.mjs';
test('entry witnesses reject atomic replacement, permissions, symlink retargeting and new optional files',async t=>{
 const root=await fs.mkdtemp(path.join(os.tmpdir(),'entry-witness-'));t.after(()=>fs.rm(root,{recursive:true,force:true}));const file=path.join(root,'file');await fs.writeFile(file,'original',{mode:0o600});
 let w=await metadataWitness(file);await fs.writeFile(path.join(root,'replacement'),'original',{mode:0o600});await fs.rename(path.join(root,'replacement'),file);await assert.rejects(checkWitness({files:[w]}),{code:'entry_files_changed'});
 w=await metadataWitness(file);await fs.chmod(file,0o644);await assert.rejects(checkWitness({files:[w]}),{code:'entry_files_changed'});
 const link=path.join(root,'link');await fs.symlink(file,link);const witness={links:[{path:link,real:await fs.realpath(link)}]};await fs.unlink(link);await fs.symlink(root,link);await assert.rejects(checkWitness(witness),{code:'entry_files_changed'});
 const absent=path.join(root,'optional');w=await metadataWitness(absent,{optional:true});await checkWitness({files:[w]});await fs.writeFile(absent,'new');await assert.rejects(checkWitness({files:[w]}),{code:'entry_files_changed'});
});
