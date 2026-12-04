/** Navigation only. No retained plan content, credentials or read admission. */
import {caseViewScope} from './view-cache.mjs';
export const defaultCaseGraphView=()=>({mode:'handling',selectedNodeId:'',nodePage:0,cursor:null,executionCursor:null,mapCursor:null,map:null});
const fields=['mode','selectedNodeId','nodePage','cursor','executionCursor','mapCursor','map'];
const encoded=(v,max)=>v===null||typeof v==='string'&&v.length<=max&&/^[A-Za-z0-9_-]+$/.test(v);
function valid(v){return v&&typeof v==='object'&&!Array.isArray(v)&&Object.keys(v).length===fields.length&&fields.every(k=>Object.hasOwn(v,k))&&['handling','execution'].includes(v.mode)&&typeof v.selectedNodeId==='string'&&/^(?:[A-Za-z0-9][A-Za-z0-9._:-]{0,127})?$/.test(v.selectedNodeId)&&Number.isSafeInteger(v.nodePage)&&v.nodePage>=0&&v.nodePage<=400&&encoded(v.cursor,2048)&&encoded(v.executionCursor,2048)&&encoded(v.map,8192)&&(v.mapCursor===null||typeof v.mapCursor==='string'&&v.mapCursor.length>0&&v.mapCursor.length<=8192);}
function binding(scope,caseId,planId){if(!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(caseId)||planId!==null&&!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(planId))throw Error('invalid_case_graph_view');return JSON.stringify([caseViewScope(scope),caseId,planId]);}
export function readCaseGraphView(storage,scope,caseId,planId){
 const bound=binding(scope,caseId,planId);
 try{const bytes=storage.getItem('zenith:case-graph:view:v2')||storage.getItem('zenith:case-graph:view:v1');if(!bytes||bytes.length>24576)return defaultCaseGraphView();const value=JSON.parse(bytes),view={...defaultCaseGraphView(),...value.view};return ['zenith.hub-case-graph-view.v1','zenith.hub-case-graph-view.v2'].includes(value.schema)&&Object.keys(value).length===3&&value.binding===bound&&valid(view)?structuredClone(view):defaultCaseGraphView();}catch{return defaultCaseGraphView();}
}
export function saveCaseGraphView(storage,scope,caseId,planId,view){
 const bound=binding(scope,caseId,planId);view={...defaultCaseGraphView(),...view};if(!valid(view))throw Error('invalid_case_graph_view');
 try{storage.setItem('zenith:case-graph:view:v2',JSON.stringify({schema:'zenith.hub-case-graph-view.v2',binding:bound,view}));return true;}catch{return false;}
}
