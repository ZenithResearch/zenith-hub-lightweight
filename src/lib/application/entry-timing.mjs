/** Opt-in, operation-local timings. Labels are implementation constants, never paths/IDs/content. */
import {AsyncLocalStorage} from 'node:async_hooks';
import {performance} from 'node:perf_hooks';
const active=new AsyncLocalStorage();
export const entryNow=()=>performance.now();
const numeric=counts=>Object.fromEntries(Object.entries(counts||{}).filter(([,v])=>Number.isFinite(v)&&v>=0));
export function entryMeasure(stage,start,counts={}){
 const trace=active.getStore();if(!trace)return;
 if(!Object.hasOwn(trace.totals,stage)&&Object.keys(trace.totals).length>=128)return;
 const total=trace.totals[stage] ||= {count:0,durationMs:0};total.count++;total.durationMs+=Math.max(0,performance.now()-start);
 for(const [key,value]of Object.entries(numeric(counts)))if(!['count','durationMs'].includes(key))total[key]=(total[key]||0)+value;
}
export function entryDuration(stage,start,counts={}){
 entryMeasure(stage,start,counts);const trace=active.getStore();
 if(trace&&trace.stages.length<256)trace.stages.push({stage,startMs:Math.max(0,start-trace.start),durationMs:Math.max(0,performance.now()-start),...numeric(counts)});
}
export async function timeEntry(stage,fn,counts){const start=performance.now();try{return await fn();}finally{entryDuration(stage,start,counts);}}
export function timeEntrySync(stage,fn,counts){const start=performance.now();try{return fn();}finally{entryDuration(stage,start,counts);}}
export async function traceEntry(fn){const trace={start:performance.now(),stages:[],totals:Object.create(null)};const value=await active.run(trace,fn);return {value,timings:{durationMs:performance.now()-trace.start,stages:trace.stages,totals:trace.totals}};}
