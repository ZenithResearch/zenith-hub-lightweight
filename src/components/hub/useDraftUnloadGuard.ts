"use client";
import {useEffect} from "react";
/** Drafts stay in memory; warn before a full reload can discard them. */
export function useDraftUnloadGuard(dirty:boolean) {
  useEffect(()=>{
    if(!dirty)return;
    const warn=(event:BeforeUnloadEvent)=>{event.preventDefault();event.returnValue="";};
    window.addEventListener("beforeunload",warn);
    return()=>window.removeEventListener("beforeunload",warn);
  },[dirty]);
}
