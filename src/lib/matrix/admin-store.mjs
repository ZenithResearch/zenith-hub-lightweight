/** Recovery metadata is operational application data; passwords and tokens never enter this store. */
import {check} from '../setup/catalog.mjs';
import {uuid,userId} from './admin-client.mjs';
import {ApplicationCompiler} from '../application/compiler.mjs';
export function adminOperationStore(app){return {
 async list(instanceId){const read=await app.repository.applicationState();return read.state.documents.filter(d=>d.kind==='application'&&d.key.startsWith('matrix-admin:')&&d.value.schema==='zenith.hub-matrix-admin-operation.v1'&&d.value.instanceId===instanceId).map(d=>d.value).sort((a,b)=>b.createdAt-a.createdAt).slice(0,30);},
 async save(value){
  const allowed=['schema','id','instanceId','userId','mode','operationType','binding','matrixEndpoint','brokerEndpoint','preserveSessions','requestId','reason','createdAt','updatedAt','state','operationId','error'];
  check(value,value&&(!value.schema||value.schema==='zenith.hub-matrix-admin-operation.v1')&&Object.keys(value).every(k=>allowed.includes(k))&&uuid(value.id)&&userId(value.userId)&&['request','administrator'].includes(value.mode)&&value.preserveSessions===true&&['submitted','pending','outcome_unknown','applied','rejected'].includes(value.state)&&Number.isSafeInteger(value.createdAt)&&value.createdAt>0&&(!value.operationId||value.operationId===value.id)&&(!value.error||/^matrix_admin_[a-z0-9_]{1,80}$/.test(value.error)),'matrix_admin_invalid_operation',422);
  return app.serialize(async()=>{const read=await app.repository.applicationState(),prior=read.state.documents.find(d=>d.key==='matrix-admin:'+value.id)?.value;
  if(prior)for(const k of ['id','instanceId','userId','mode','operationType','binding','matrixEndpoint','brokerEndpoint','preserveSessions','requestId','reason','createdAt'])check(value,value[k]===prior[k],'matrix_admin_operation_changed',409);
  const compiler=new ApplicationCompiler(app.repository,read);compiler.document('matrix-admin:'+value.id,'application',{schema:'zenith.hub-matrix-admin-operation.v1',...value});await app.repository.commitBatch(await compiler.finish());});}
};}
