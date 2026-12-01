type Drafts=Record<string,string>;
type DraftCache={read:(scope:string)=>Promise<Drafts>;write:(scope:string,value:Drafts)=>Promise<void>};
export function createEncryptedDrafts(options:{storage:Pick<Storage,'getItem'|'setItem'|'removeItem'>;key:()=>Promise<CryptoKey>;crypto?:Crypto;clock?:()=>number}):DraftCache;
export function browserEncryptedDrafts():DraftCache;
