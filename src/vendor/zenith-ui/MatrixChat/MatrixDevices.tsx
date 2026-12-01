"use client";
import {useState} from "react";
export type MatrixDevice={userId:string;deviceId:string;name?:string|null;ed25519:string;curve25519:string;verified:boolean;crossSigned:boolean;deleted:boolean};
export type MatrixDeviceFlow={flowId:string;device:MatrixDevice;state:string;weStarted:boolean;retryAt?:number|null;emoji?:{symbol:string;description:string}[]|null;decimals?:number[]|null};
export type MatrixDeviceRequest={id:string;device:MatrixDevice;roomId:string;state:string;expires:number;canShare:boolean};
export type MatrixDeviceAction={operation:string;device:MatrixDevice;flowId?:string;requestId?:string;actionId?:string};
export type MatrixDevicesModel={supported:boolean;deviceId:string;devices:MatrixDevice[];flows:MatrixDeviceFlow[];requests:MatrixDeviceRequest[];pending?:{actionId:string;device:MatrixDevice;roomId?:string|null}[];error?:string;busy?:boolean};
export function MatrixDevices({model,onAction}:{model:MatrixDevicesModel;onAction:(action:MatrixDeviceAction)=>void}){
 const [expanded,setExpanded]=useState(false);
 const active=model.flows.filter(f=>["requested","accepted","comparing","awaiting-peer"].includes(f.state));
 const latest=model.flows.at(-1),outcome=latest&&!active.some(f=>f.flowId===latest.flowId)?latest:null;
 const requests=model.requests.filter(r=>r.state==="requested"),attention=active.length+requests.length;
 const visible=expanded||attention>0||!!model.error;
 return <section className="zn-matrix-devices" data-hermes-context="exclude" aria-label="Matrix devices and room keys">
  <button className="zn-matrix-devices__toggle" type="button" aria-expanded={visible} onClick={()=>setExpanded(v=>!v)}>Devices{attention>0&&<span> · {attention} pending</span>}</button>
  {outcome&&!attention&&<p role="status">{outcome.state==="verified"?"Device verified.":outcome.state==="cancelled"?"Verification cancelled.":outcome.state==="expired"?"Verification expired.":outcome.state==="interrupted"&&outcome.retryAt?"This verification was interrupted by a Hub restart. Wait for the previous request to expire before trying again.":"Verification interrupted or trust changed. Start again from the other client."}</p>}
  {visible&&<div className="zn-matrix-devices__body">
   {model.error&&<p role="status">{model.error}</p>}
   {!model.supported?<p>Device verification requires the qualified native messaging runtime. Your existing chat and keys are retained.</p>:<>
    {(expanded?model.flows:active).map(f=><div className="zn-matrix-devices__flow" key={f.flowId}>
     <strong>{f.device.name||f.device.deviceId}</strong><small>{f.device.userId} · {f.device.deviceId}</small>
     <details><summary>Device fingerprints</summary><code>Ed25519 {f.device.ed25519}</code><code>Curve25519 {f.device.curve25519}</code></details>
     {f.state==="requested"&&!f.weStarted?<><p>This device wants to verify with your Hub.</p><div><button type="button" disabled={model.busy} onClick={()=>onAction({operation:"accept",device:f.device,flowId:f.flowId})}>Accept</button><button type="button" disabled={model.busy} onClick={()=>onAction({operation:"cancel",device:f.device,flowId:f.flowId})}>Decline</button></div></>:f.state==="comparing"?<>
      <p>Compare with the other client and confirm on both. This comparison expires after one minute of inactivity.</p>
      {f.emoji?.length?<div className="zn-matrix-devices__emoji">{f.emoji.map((e,i)=><span key={i} title={e.description}><b>{e.symbol}</b><small>{e.description}</small></span>)}</div>:<p className="zn-matrix-devices__numbers">{f.decimals?.join(" · ")}</p>}
      <div><button type="button" disabled={model.busy} onClick={()=>onAction({operation:"match",device:f.device,flowId:f.flowId})}>They match</button><button type="button" disabled={model.busy} onClick={()=>onAction({operation:"mismatch",device:f.device,flowId:f.flowId})}>Do not match</button></div>
     </>:<p role="status">{f.state==="verified"?"Device verified. Room-key requests still require your approval.":f.state==="awaiting-peer"?"Waiting for confirmation on the other device…":f.state==="accepted"?"Waiting for the other client to begin comparison…":f.state==="trust-unconfirmed"?"Comparison completed; peer trust is not confirmed.":f.state==="requested"?"Waiting for the other device to accept…":f.state==="cancelled"?"Verification cancelled.":f.state==="expired"?"Verification expired. Start again from the other client.":"Verification could not be completed."}</p>}
     {["accepted","awaiting-peer"].includes(f.state)&&<button type="button" disabled={model.busy} onClick={()=>onAction({operation:"cancel",device:f.device,flowId:f.flowId})}>Cancel</button>}
    </div>)}
    {requests.map(r=><div className="zn-matrix-devices__flow" key={r.id}><strong>{r.device.name||r.device.deviceId} requests room keys</strong><small>{r.device.userId} · {r.device.deviceId}</small><p>{r.roomId}</p><small>Request {r.id.slice(0,12)}</small><p>Share only this requested room session with this device.</p>{!r.canShare&&<p>Verify this device before sharing.</p>}<div><button type="button" aria-label={"Share room keys for request "+r.id} disabled={model.busy||!r.canShare} onClick={()=>onAction({operation:"share",device:r.device,requestId:r.id})}>Share room keys</button><button type="button" aria-label={"Decline key request "+r.id} disabled={model.busy} onClick={()=>onAction({operation:"deny",device:r.device,requestId:r.id})}>Decline</button></div></div>)}
    {model.pending?.map(p=><button type="button" key={p.actionId} disabled={model.busy} onClick={()=>onAction({operation:"retry",device:p.device,actionId:p.actionId})}>Retry the same delivery to {p.device.name||p.device.deviceId}</button>)}
    {expanded&&<ul>{model.devices.map(d=>{const verifying=active.some(f=>f.device.deviceId===d.deviceId),blocked=model.flows.some(f=>f.state==="interrupted"&&f.device.deviceId===d.deviceId&&!!f.retryAt);return <li key={d.deviceId}><span>{d.name||d.deviceId}{d.deviceId===model.deviceId?" (this Hub)":""}</span><small>{d.verified?"Verified for this device":"Unverified"}{d.crossSigned?" · cross-signed":""}</small>{d.deviceId!==model.deviceId&&!d.deleted&&(verifying?<small role="status">Verification pending</small>:blocked?<small role="status">Waiting for expiry</small>:<button type="button" disabled={model.busy} onClick={()=>onAction({operation:"request",device:d})}>Verify</button>)}</li>})}</ul>}
   </>}
  </div>}
 </section>;
}
