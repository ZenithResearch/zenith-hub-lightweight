import {ProjectManagementPage} from '@/components/hub/ProjectManagementPage';
export default async function Projects({searchParams}:{searchParams:Promise<{view?:string}>}){const {view}=await searchParams;return <ProjectManagementPage view={view}/>;}
