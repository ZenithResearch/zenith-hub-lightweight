export type CaseViewScope={workspaceId:string;sourceKey:string;storeId:string;datasetEpoch:string;viewerId:string;authorityEpoch:string};
export function caseViewScope(scope:CaseViewScope):string;
export function createCaseViewCache(options:{validateSnapshot:(value:unknown,scope:CaseViewScope)=>boolean;clock?:()=>number;maxAge?:number;retention?:number;maxEntries?:number;maxBytes?:number}):{
 activate(scope:CaseViewScope):string;begin(scope:CaseViewScope,query:string):unknown;commit(ticket:unknown,value:unknown):boolean;
 peek(scope:CaseViewScope,query:string):{value:unknown;stale:boolean;observedAt:number}|null;failed(kind:string):void;clear():void;
};
