import type {Metadata} from "next";
import {MatrixAdministrationPage} from "@/components/hub/MatrixAdministrationPage";
export const dynamic="force-dynamic";
export const metadata:Metadata={title:"Matrix administration | Zenith Hub"};
export default async function Administration({params}:{params:Promise<{instanceId:string}>}){const {instanceId}=await params;return <MatrixAdministrationPage key={instanceId} instanceId={instanceId}/>;}
