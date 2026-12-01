/** Presentation only. Submitted JSON never establishes local status, identity or authority. */
export type RequestValue = string | number | boolean | null | RequestValue[] | {[key:string]:RequestValue};
export type RequestSectionModel = {title:string; value:RequestValue; wide?:boolean};
export type RequestPresentation = {format:"json"|"website-text"|"text"; sections:RequestSectionModel[]; organization?:string;title?:string};
const groupNames=["Request","Organization","Contact","Scheduling","Submission","Additional information"];
function group(key:string) {
  const k=key.replace(/[_\s-]/g,"").toLowerCase();
  if(["request","requestedoutcome","description","message","details","requirements","scope"].includes(k))return 0;
  if(["organization","organisation","company","industry"].includes(k))return 1;
  if(["contact","email","submittedemail","name","contactname","phone","telephone"].includes(k))return 2;
  if(["schedule","scheduling","startpreference","preferredtimes","timezone","availability"].includes(k))return 3;
  if(["submission","submissionid","submittedat","source","schemaversion"].includes(k))return 4;
  return 5;
}
function bounded(value:unknown):value is RequestValue {
  let remaining=512;
  const visit=(v:unknown,depth:number):boolean=>{
    if(--remaining<0||depth>8)return false;
    if(v===null||typeof v==="boolean"||typeof v==="string")return true;
    if(typeof v==="number")return Number.isFinite(v);
    if(Array.isArray(v))return v.length<=64&&v.every(x=>visit(x,depth+1));
    return typeof v==="object"&&Object.keys(v as object).length<=64&&Object.entries(v as object).every(([k,x])=>k.length<=160&&visit(x,depth+1));
  };
  return visit(value,0);
}
function jsonPresentation(value:RequestValue):RequestPresentation {
  if(value===null||typeof value!=="object"||Array.isArray(value))return {format:"json",sections:[{title:"Submitted data",value,wide:true}]};
  const groups=groupNames.map(()=>Object.create(null) as Record<string,RequestValue>);
  for(const [key,v]of Object.entries(value))groups[group(key)][key]=v;
  const org=value.organization??value.company;
  const title=typeof value.title==="string"&&value.title.trim()&&value.title.length<=200?value.title:undefined;
  return {format:"json",sections:groups.every(g=>!Object.keys(g).length)?[{title:"Submitted data",value,wide:true}]:groups.flatMap((fields,i)=>Object.keys(fields).length?[{title:groupNames[i],value:fields,wide:i===0||i>=4}]:[]),...(typeof org==="string"?{organization:org}:{}),...(title?{title}:{})};
}
/** Exact compatibility reader for the existing website formatter; no stored message is rewritten. */
function websiteText(body:string):RequestPresentation|null {
  const marker="\n\nSubmitted request\n",split=body.indexOf(marker);
  if(split<0||!body.startsWith("Zenith website deployment-map request\n\n"))return null;
  const lines=body.slice(0,split).split("\n").slice(2),fields=Object.create(null) as Record<string,string>;
  for(const line of lines){const colon=line.indexOf(": ");if(colon<1)return null;const k=line.slice(0,colon);if(Object.hasOwn(fields,k))return null;fields[k]=line.slice(colon+2);}
  const keys=["Submission","Source","Organization","Submitted email","Industry","Start preference","Preferred times"];
  if(Object.keys(fields).length!==keys.length||keys.some(k=>!Object.hasOwn(fields,k))||!/^[-a-f0-9]{36}$/i.test(fields.Submission)||fields.Source!=="https://zenith-research.ca · deployment map")return null;
  try {
    const organization=JSON.parse(fields.Organization),email=JSON.parse(fields["Submitted email"]),industry=JSON.parse(fields.Industry),start=JSON.parse(fields["Start preference"]);
    if([organization,email,industry,start].some(v=>typeof v!=="string"))return null;
    const times=fields["Preferred times"].match(/^(.*?) \(("(?:\\.|[^"\\])*")\)$/);
    if(!times)return null;
    const timezone=JSON.parse(times[2]);if(typeof timezone!=="string")return null;
    return {format:"website-text",organization,sections:[
      {title:"Request",wide:true,value:body.slice(split+marker.length)},
      {title:"Organization",value:{name:organization,industry}},
      {title:"Contact",value:{email}},
      {title:"Scheduling",wide:true,value:{startPreference:start,preferredTimes:times[1]?times[1].split(", "):[],timezone}},
      {title:"Submission",wide:true,value:{submissionId:fields.Submission,source:{site:"https://zenith-research.ca",form:"deployment-map"}}}
    ]};
  } catch {return null;}
}
export function requestPresentation(body:string):RequestPresentation {
  if(body.length<=16000){
    try{const value:unknown=JSON.parse(body);if(bounded(value))return jsonPresentation(value);}catch{/* Existing readable messages remain supported. */}
    const old=websiteText(body);if(old)return old;
  }
  return {format:"text",sections:[{title:"Request",value:body,wide:true}]};
}
export const requestFieldLabel=(key:string)=>key.replace(/([a-z0-9])([A-Z])/g,"$1 $2").replace(/[_-]/g," ").replace(/^./,c=>c.toUpperCase());

/** A raw JSON first line is source data, not a useful visual heading. The stored summary is unchanged. */
export function requestHeadline(title:string,body:string):string {
  if(!/^[\s]*[\[{]/.test(title))return title;
  const parsed=requestPresentation(body);return parsed.format==="json"?parsed.title||"Submitted request":title;
}
