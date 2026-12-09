type View={sourceKey:string;selectedCaseId:string;stateFilter:'all'|'open'|'planned'|'closed';section:'overview'|'progress'|'plan'|'activity'|'evidence'};
export function defaultCasesView():View;
export function readCasesView(storage:Pick<Storage,'getItem'>,workspaceId:string):View;
export function saveCasesView(storage:Pick<Storage,'setItem'>,workspaceId:string,view:View):boolean;
export function selectCaseSource(view:View,sourceKey:string):View;
export function restoreCasesView(saved:View,route?:{sourceKey?:string;caseId?:string;defaultSourceKey?:string}):View;
