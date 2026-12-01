export const requestsController:{admit(request:{url:string;headers:Headers},write?:boolean):void;start():Promise<void>;poll():Promise<void>;get(request:{url:string;headers:Headers}):Promise<unknown>;post(request:{url:string;headers:Headers},body:unknown):Promise<unknown>};

export const inboxController:typeof requestsController;
