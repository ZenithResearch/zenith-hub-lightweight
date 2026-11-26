import type {Metadata} from "next";
import {HermesWelcomePage} from "@/components/hub/HermesWelcomePage";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"Hermes settings | Zenith Hub"};
export default async function HermesSettings({searchParams}:{searchParams:Promise<{instance?:string}>}){
 const {instance}=await searchParams;
 return <HermesWelcomePage key={instance||"select"} configurationOnly initialInstanceId={instance}/>;
}
