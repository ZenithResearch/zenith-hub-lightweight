export function caseReadFailure(error:unknown):{status:number;body:{error:string}};
export function admitCaseReadRequest(request:{url:string;headers:Pick<Headers,'get'>},env?:NodeJS.ProcessEnv):void;
