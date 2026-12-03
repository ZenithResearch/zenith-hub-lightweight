export function casesControllerForEnv(env?:NodeJS.ProcessEnv):Promise<{get(request:{url:string;headers:Pick<Headers,'get'>}):Promise<unknown>}>;
