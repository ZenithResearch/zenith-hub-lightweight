type ReadOptions={signal?:AbortSignal;force?:boolean};
type StatusReader={read:(url:string,options?:ReadOptions)=>Promise<any>;peek:(url:string)=>any|null;invalidate:()=>void};
export function createStatusReader(options?:{fetcher?:typeof fetch;clock?:()=>number;maxAge?:number;retention?:number;timeout?:number}):StatusReader;
export const hubStatusReader:StatusReader;
