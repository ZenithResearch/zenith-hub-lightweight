type ReadOptions={signal?:AbortSignal;force?:boolean};
type Change={reason:string;urls:string[]};
type StatusReader={read:(url:string,options?:ReadOptions)=>Promise<any>;peek:(url:string)=>any|null;invalidate:(urls?:string[],reason?:string)=>void;subscribe:(listener:(event:Change)=>void)=>()=>void};
export function createStatusReader(options?:{fetcher?:typeof fetch;clock?:()=>number;maxAge?:number;retention?:number;timeout?:number;maxBytes?:number}):StatusReader;
export const hubStatusReader:StatusReader;
