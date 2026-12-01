/** Display-only inspection of an existing software copy; never registers an instance. */
import {localProcessExample} from './process-example.mjs';
export function installedSoftwareRows(evidence,catalog,resources=[]) {
 if(!evidence||!Array.isArray(evidence.candidates)||!Array.isArray(evidence.errors)||evidence.errors.length)throw Error('process_software_inspection_unavailable');
 return evidence.candidates.flatMap(copy=>Object.entries(copy.components||{}).flatMap(([id,component])=>{
  const descriptor=catalog.find(c=>c.id===id);
  if(!descriptor||resources.some(r=>r.componentId===id))return [];
  return [{key:'software:'+copy.id+':'+id,componentId:id,label:descriptor.label,purpose:descriptor.description,
   version:component.version,status:'Installed · reused',settingsHref:'/settings?component='+encodeURIComponent(id)}];
 }));
}
export async function inspectProcessSoftware(env,catalog,resources){
 return installedSoftwareRows(await localProcessExample(env,'discover'),catalog,resources);
}
