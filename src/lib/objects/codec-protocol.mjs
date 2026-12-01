/** Module loading has a separate bounded budget; dataset work retains its 15s cap. */
export function awaitCodec(worker,{startupMs=60000,processingMs=15000}={}){
 return new Promise((resolve,reject)=>{
  let settled=false,ready=false,timer;
  const failure=(code,status=422)=>Object.assign(Error(code),{code,status});
  function finish(error,value){if(settled)return;settled=true;clearTimeout(timer);void worker.terminate();error?reject(error):resolve(value);}
  timer=setTimeout(()=>finish(failure('jsonld_worker_unavailable',503)),startupMs);
  worker.on('message',message=>{
   if(message?.ready===true){
    if(ready||Object.keys(message).length!==1)return finish(failure('jsonld_processing_failed'));
    ready=true;clearTimeout(timer);timer=setTimeout(()=>finish(failure('jsonld_processing_limit')),processingMs);return;
   }
   if(!ready)return finish(failure('jsonld_worker_unavailable',503));
   if(message?.ok===true)finish(null,message.result);
   else finish(failure(typeof message?.code==='string'?message.code:'jsonld_processing_failed'));
  });
  worker.on('error',()=>finish(failure(ready?'jsonld_processing_failed':'jsonld_worker_unavailable',ready?422:503)));
  worker.on('exit',()=>finish(failure(ready?'jsonld_processing_failed':'jsonld_worker_unavailable',ready?422:503)));
 });
}
