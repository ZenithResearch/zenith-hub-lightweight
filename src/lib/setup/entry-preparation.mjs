/** Read-only preparation precedes Continue. Tickets stay in memory and never confer write authority. */
export function createEntryPreparation({prepare,check,warm,register,navigate,publish,now=Date.now,schedule=setTimeout,cancel=clearTimeout,visible=()=>true}) {
 let generation=0,timer,prepared,disposed=false,working=false;
 const emit=(phase,message,extra={})=>{if(!disposed)publish({phase,message,...extra});};
 const clear=()=>{if(timer)cancel(timer);timer=undefined;};
 const current=g=>!disposed&&g===generation;
 function later(fn,delay){clear();timer=schedule(fn,Math.max(0,delay));}
 async function start({fresh=false}={}){
  if(disposed)return;
  const g=++generation,started=now();clear();prepared=undefined;working=false;
  emit('preparing','Checking the installed software…');
  try{
   const result=await prepare({fresh});if(!current(g))return;
   if(result.registrationRequired){prepared=result;emit('registration-required','Register this verified installation with the Hub before continuing.');return;}
   if(!result.ready||!result.entryTicket)throw Error('The installed software could not be verified.');
   emit('warming','Preparing Requests…');await warm();if(!current(g))return;
   const checked=await check(result.entryTicket,false);if(checked?.validUntil)result.validUntil=checked.validUntil;if(!current(g))return;
   if(Date.parse(result.validUntil)-now()<=1000)throw Error("Preparation expired before Requests was ready.");
   prepared=result;emit('ready','Ready to open Requests.',{preparationMs:now()-started});
   later(heartbeat,Math.min(3000,Date.parse(result.validUntil)-now()-1000));
  }catch(e){if(current(g))emit('error',(e instanceof Error?e.message:'Preparation failed.')+' Retry preparation.');}
 }
 async function heartbeat(){
  if(disposed||!prepared?.entryTicket||working)return;
  if(!visible()){later(heartbeat,3000);return;}
  if(Date.parse(prepared.validUntil)-now()<=1000)return start();
  const g=generation;
  try{const checked=await check(prepared.entryTicket,false);if(current(g)&&checked?.validUntil)prepared.validUntil=checked.validUntil;if(current(g)&&!working)later(heartbeat,Math.min(3000,Date.parse(prepared.validUntil)-now()-1000));}
  catch{if(current(g)&&!working)void start();}
 }
 async function continueEntry(){
  if(disposed||working)return;
  if(prepared?.registrationRequired){
   working=true;clear();const g=++generation;emit('registering','Registering the verified installation…');
   try{await register(prepared);if(current(g))await start();}catch(e){if(current(g)){working=false;emit('error',e instanceof Error?e.message:'Registration failed. Retry preparation.');}}return;
  }
  if(!prepared?.entryTicket||Date.parse(prepared.validUntil)-now()<=1000){void start();return;}
  working=true;clear();const g=++generation;emit('entering','Opening Requests…');
  try{await check(prepared.entryTicket,true);if(current(g))navigate();}
  catch{if(current(g))void start();}
 }
 async function recheck({fresh=false}={}){
  if(disposed||working)return;
  if(fresh)return start({fresh:true});
  if(!prepared?.entryTicket||Date.parse(prepared.validUntil)-now()<=1000)return start();
  const g=++generation;clear();emit('preparing','Checking prepared entry…');
  try{const checked=await check(prepared.entryTicket,false);if(current(g)&&checked?.validUntil)prepared.validUntil=checked.validUntil;if(current(g)){emit('ready','Ready to open Requests.');later(heartbeat,Math.min(3000,Date.parse(prepared.validUntil)-now()-1000));}}
  catch{if(current(g))void start();}
 }
 return {start,continue:continueEntry,recheck,dispose(){disposed=true;++generation;clear();prepared=undefined;}};
}
