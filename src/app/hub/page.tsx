import type {Metadata} from "next";
import {redirect} from "next/navigation";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"Zenith Hub",description:"Requests from connected room inboxes, with Hermes available throughout."};
export default async function Hub({searchParams}:{searchParams:Promise<{matrix?:string|string[]}>}){
 const {matrix}=await searchParams;
 if(typeof matrix==="string"&&matrix)redirect("/settings?matrix="+encodeURIComponent(matrix));
 redirect("/hub/requests");
}
