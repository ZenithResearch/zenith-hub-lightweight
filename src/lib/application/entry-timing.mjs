/** Opt-in, operation-local stage timings. Never records paths, IDs, credentials or file contents. */
import {AsyncLocalStorage} from 'node:async_hooks';
import {performance} from 'node:perf_hooks';
const active=new AsyncLocalStorage();
export const entryNow=()=>performance.now();
export function entryDuration(stage,start,counts={}){const trace=active.getStore();if(trace&&trace.stages.length<256)trace.stages.push({stage,startMs:Math.max(0,start-trace.start),durationMs:Math.max(0,performance.now()-start),...Object.fromEntries(Object.entries(counts).filter(([,v])=>Number.isFinite(v)&&v>=0))});}
export async function timeEntry(stage,fn,counts){const start=performance.now();try{return await fn();}finally{entryDuration(stage,start,counts);}}
export async function traceEntry(fn){const trace={start:performance.now(),stages:[]};const value=await active.run(trace,fn);return {value,timings:{durationMs:performance.now()-trace.start,stages:trace.stages}};}
