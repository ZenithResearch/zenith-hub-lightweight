import {entryMeasure,entryNow} from '../application/entry-timing.mjs';
/** Private kernel metadata witnesses for a previously byte-verified read. Never an independent presence claim. */
import fs from 'node:fs/promises';
import {reject} from './registry.mjs';
export function statIdentity(s,directory=false){return ['dev','ino','uid','gid','mode',...(directory?[]:['nlink','size','mtimeNs','ctimeNs'])].map(k=>String(s[k])).join(':');}
export async function metadataWitness(file,{directory=false,optional=false}={}){try{const s=await fs.lstat(file,{bigint:true});return {path:file,directory,identity:statIdentity(s,directory)};}catch(e){if(optional&&e.code==='ENOENT')return {path:file,identity:null};throw e;}}
export async function checkWitness(witness){
 const started=entryNow();try{
 const items=[...new Map((witness?.files||[]).map(w=>[w.path,w])).values()];let index=0;
 await Promise.all(Array.from({length:Math.min(24,items.length)},async()=>{while(index<items.length){const expected=items[index++];let current;try{current=await metadataWitness(expected.path,{directory:expected.directory,optional:expected.identity===null});}catch{reject('entry_files_changed',409);}if(current.identity!==expected.identity)reject('entry_files_changed',409);}}));
 for(const link of witness?.links||[]){let real;try{real=await fs.realpath(link.path);}catch{reject('entry_files_changed',409);}if(real!==link.real)reject('entry_files_changed',409);}
 }finally{entryMeasure('repository.metadataCheck',started,{files:witness?.files?.length||0});}
}
