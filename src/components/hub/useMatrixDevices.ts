"use client";
import {useCallback,useEffect,useRef,useState} from "react";
import type {MatrixDeviceAction,MatrixDevicesModel} from "@/vendor/zenith-ui/MatrixChat/MatrixDevices";
type Target={instanceId:string;userId:string;deviceId:string};
type Payload=MatrixDevicesModel&{schema:string;instanceId:string;userId:string;binding:string;observedAt:string};
export function useMatrixDevices({target,csrf}:{target:Target|null;csrf:string}){
 const key=target?JSON.stringify(target):"",current=useRef(target);current.current=target;
 const [entry,setEntry]=useState<{key:string;value:Payload}|null>(null),[error,setError]=useState(""),[readError,setReadError]=useState(""),[busy,setBusy]=useState(false);
 const reading=useRef(false),mutating=useRef(false),seen=useRef(new Set<string>()),entryRef=useRef(entry);entryRef.current=entry;
 const validate=(value:Payload,expected:Target)=>{
  if(value.schema!=="zenith.hub-matrix-devices.v1"||value.instanceId!==expected.instanceId||value.userId!==expected.userId||value.deviceId!==expected.deviceId||typeof value.binding!=="string"||!Array.isArray(value.devices)||value.devices.length>100||!Array.isArray(value.flows)||value.flows.length>32||!Array.isArray(value.requests)||value.requests.length>100)throw Error("The account changed. Refresh Matrix settings.");
  const device=(d:Payload["devices"][number])=>d&&d.userId===expected.userId&&typeof d.deviceId==="string"&&typeof d.ed25519==="string"&&typeof d.curve25519==="string"&&typeof d.verified==="boolean";
  if(!value.devices.every(device)||!value.flows.every(f=>device(f.device))||!value.requests.every(r=>device(r.device)))throw Error("The device response could not be verified.");
  return value;
 };
 const request=useCallback(async(body:Record<string,unknown>,expected:Target)=>{
  const response=await fetch('/api/matrix/devices',{method:'POST',cache:'no-store',headers:{'content-type':'application/json','x-zenith-csrf':csrf},body:JSON.stringify({schema:'zenith.hub-matrix-device-action.v1',instanceId:expected.instanceId,...body}),signal:AbortSignal.timeout(70000)});
  const value=await response.json();if(!response.ok)throw Error(value.error==='matrix_chat_device_unverified'?'Verify this device before sharing room keys.':value.error==='matrix_chat_device_changed'?'The requesting device changed. Verify it again.':value.error==='matrix_chat_key_request_changed'?'This room-key request ended or changed. It will not be sent again.':value.error==='matrix_chat_device_action_unknown'?'The action did not finish. Check its delivery status before trying again.':'Matrix device setup could not be checked. Your existing keys are retained.');
  return validate(value,expected);
 },[csrf]);
 const read=useCallback(async()=>{
  const t=current.current;if(!t||!csrf||reading.current||mutating.current)return;reading.current=true;
  try{const value=await request({operation:'state'},t);if(JSON.stringify(current.current)!==JSON.stringify(t))return;setEntry({key:JSON.stringify(t),value});setReadError("");
   for(const f of value.flows)if(!['verified','cancelled','expired'].includes(f.state)&&!seen.current.has(f.flowId)){seen.current.add(f.flowId);window.dispatchEvent(new Event('zenith:matrix-device-attention'));}
  }catch(e){if(JSON.stringify(current.current)===JSON.stringify(t))setReadError((e as Error).message);}finally{reading.current=false;}
 },[csrf,request]);
 useEffect(()=>{seen.current.clear();setError("");setReadError("");if(!key)return;void read();const timer=setInterval(()=>{if(!document.hidden)void read();},4000);return()=>clearInterval(timer);},[key,read]);
 async function act(action:MatrixDeviceAction){
  const t=current.current,old=entryRef.current;if(!t||!old||old.key!==JSON.stringify(t)||mutating.current)return;
  if(Date.now()-Date.parse(old.value.observedAt)>30000){setError('Refresh devices before approving this action.');void read();return;}
  mutating.current=true;setBusy(true);setError("");
  try{const value=await request({operation:action.operation,actionId:action.actionId||'device_'+crypto.randomUUID(),binding:old.value.binding,device:{deviceId:action.device.deviceId,ed25519:action.device.ed25519,curve25519:action.device.curve25519},flowId:action.flowId||'',requestId:action.requestId||''},t);if(JSON.stringify(current.current)===JSON.stringify(t))setEntry({key:JSON.stringify(t),value});}
  catch(e){if(JSON.stringify(current.current)===JSON.stringify(t))setError((e as Error).message);}
  finally{mutating.current=false;setBusy(false);void read();}
 }
 const model=entry?.key===key?{...entry.value,busy,error:error||readError}:undefined;
 return {model,act};
}
