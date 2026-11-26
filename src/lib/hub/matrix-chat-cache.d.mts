import type {MatrixChatModel} from '../../vendor/zenith-ui/MatrixChat/MatrixChat';
type Selection={accountKey:string;spaceId:string|null;roomId:string|null};
type StorageLike=Pick<Storage,'getItem'|'setItem'>;
export const matrixChatCacheKey:string;
export function matrixChatStorage():StorageLike;
export function matrixChatAccountKey(instance:any):string;
export function readMatrixChatCache(storage:StorageLike,now?:number):{savedAt:number;pinned:boolean;selection:Selection|null;recipient?:Selection|null;hiddenHistory?:Record<string,string[]>;model:MatrixChatModel}|null;
export function writeMatrixChatCache(storage:StorageLike,patch:{pinned?:boolean;selection?:Selection|null;recipient?:Selection|null;hiddenHistory?:Record<string,string[]>;model?:MatrixChatModel},now?:number):void;
export function retainMatrixChatModel(current:MatrixChatModel,previous:MatrixChatModel|null,snapshot:unknown):MatrixChatModel;
