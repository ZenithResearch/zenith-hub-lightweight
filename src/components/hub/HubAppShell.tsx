"use client";
import type {ReactNode, MouseEvent} from "react";
import {usePathname,useRouter} from "next/navigation";
import {HubSidebar} from "@/vendor/zenith-ui/MainHub/HubSidebar";
/** Persistent shell: route changes preserve the global Hermes and Matrix widgets. */
export function HubAppShell({children}:{children:ReactNode}) {
  const path=usePathname(),router=useRouter();
  function navigate(event:MouseEvent<HTMLDivElement>) {
    if(event.defaultPrevented||event.button!==0||event.metaKey||event.ctrlKey||event.altKey||event.shiftKey)return;
    const a=event.target instanceof Element?event.target.closest("a"):null;
    if(!a||a.hasAttribute("download")||a.target&&a.target!=="_self")return;
    const href=a.getAttribute("href");
    if(href?.startsWith("/")&&!href.startsWith("//")){event.preventDefault();router.push(href);}
  }
  if(path==="/")return children;
  return <HubSidebar path={path} onNavigate={href=>router.push(href)}><div onClick={navigate}>{children}</div></HubSidebar>;
}
