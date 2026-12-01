"use client";
import {MainHub} from '@/vendor/zenith-ui/MainHub/MainHub';
export default function LoadingHub(){return <MainHub showConversations={false} model={{loading:true,warnings:[],conversations:[],work:[]}} busy onSelectConversation={()=>{}} onRefresh={()=>{}}/>;}
