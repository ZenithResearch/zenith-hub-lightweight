export function visiblePoll(read:()=>unknown,options?:{interval?:number;document?:Document;window?:Window;schedule?:typeof setInterval;cancel?:typeof clearInterval;clock?:()=>number}):()=>void;
