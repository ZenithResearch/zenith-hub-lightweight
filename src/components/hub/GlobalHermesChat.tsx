"use client";
import {visiblePoll} from "@/lib/hub/visible-poll.mjs";
import { useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { appendPageContext } from "@/lib/setup/chat-message.mjs";
import { capturePageContext } from "@/lib/setup/page-context";
import { HermesChatHud } from "@/vendor/zenith-ui/HubSetup/HubSetup";
import {
  hermesChatState,
  hermesQuickTargets,
  type HermesChatSnapshot,
} from "@/lib/setup/hermes-chat-state.mjs";
import { GlobalMatrixChat } from "./GlobalMatrixChat";
import {matrixChatStorage,readMatrixChatCache,writeMatrixChatCache} from "@/lib/hub/matrix-chat-cache.mjs";
import {hubStatusReader} from "@/lib/hub/status-reader.mjs";
const snapshotEvent = "zenith:hub-setup-snapshot";
const refreshEvent = "zenith:hub-setup-refresh";
export function GlobalHermesChat() {
  const [snapshot, setSnapshot] = useState<HermesChatSnapshot | null>(null);
  const [openSignal, setOpenSignal] = useState(0);
  const [receiverId,setReceiverId] = useState<string|undefined>();
  const [matrixMode, setMatrixMode] = useState<"closed"|"preview"|"pinned">("closed");
  const matrixModeRef = useRef(matrixMode);
  const matrixLeaveTimer = useRef<ReturnType<typeof setTimeout>|null>(null);
  function cancelMatrixLeave(){
    if(matrixLeaveTimer.current!==null){clearTimeout(matrixLeaveTimer.current);matrixLeaveTimer.current=null;}
  }
  function changeMatrixMode(mode:"closed"|"preview"|"pinned"){
    matrixModeRef.current=mode;setMatrixMode(mode);if(mode!=="preview")writeMatrixChatCache(matrixChatStorage(),{pinned:mode==="pinned"});
  }
  useEffect(()=>{if(readMatrixChatCache(matrixChatStorage())?.pinned)changeMatrixMode("pinned");},[]);
  function previewMatrix(){
    cancelMatrixLeave();
    if(matrixModeRef.current==="closed")changeMatrixMode("preview");
  }
  function holdMatrix(){cancelMatrixLeave();}
  function leaveMatrix(){
    cancelMatrixLeave();
    if(matrixModeRef.current!=="preview")return;
    matrixLeaveTimer.current=setTimeout(()=>{
      matrixLeaveTimer.current=null;
      if(matrixModeRef.current!=="preview")return;
      const active=document.activeElement;
      const dial=active instanceof Element?active.closest(".zn-hermes-dial"):null;
      if(active instanceof Element&&(active.closest("#zenith-matrix-chat")||active.matches(".zn-hermes-dial__choice")&&dial&&!dial.classList.contains("is-suppressed")))return;
      changeMatrixMode("closed");
    },280);
  }
  function pinMatrix(focus=false){
    cancelMatrixLeave();changeMatrixMode("pinned");
    if(focus)requestAnimationFrame(()=>document.getElementById("zenith-matrix-chat")?.focus());
  }
  useEffect(()=>{
    const outside=(event:PointerEvent)=>{
      if(matrixModeRef.current!=="preview")return;
      if(!(event.target instanceof Element)||!event.target.closest(".zn-hermes-hud,#zenith-matrix-chat")){cancelMatrixLeave();changeMatrixMode("closed");}
    };
    const escape=(event:KeyboardEvent)=>{
      if(!event.defaultPrevented&&event.key==="Escape"&&matrixModeRef.current==="preview"){cancelMatrixLeave();changeMatrixMode("closed");}
    };
    document.addEventListener("pointerdown",outside);
    document.addEventListener("keydown",escape);
    return()=>{document.removeEventListener("pointerdown",outside);document.removeEventListener("keydown",escape);cancelMatrixLeave();};
  },[]);
  useEffect(()=>{const attention=()=>pinMatrix(false);window.addEventListener("zenith:matrix-device-attention",attention);return()=>window.removeEventListener("zenith:matrix-device-attention",attention);},[]);
  const [portalHost, setPortalHost] = useState<HTMLDivElement | null>(null);
  const [receivedAt, setReceivedAt] = useState(0);
  const [now, setNow] = useState(Date.now());
  const inFlight = useRef<AbortController | null>(null);
  const mounted = useRef(false);
  const pending = useRef<Promise<HermesChatSnapshot | null> | null>(null);
  function receive(value: HermesChatSnapshot) {
    if (!mounted.current) return;
    setSnapshot(value);
    setReceivedAt(Date.now());
  }
  function refresh(): Promise<HermesChatSnapshot | null> {
    if (pending.current) return pending.current;
    const abort = new AbortController();
    inFlight.current = abort;
    const timeout = setTimeout(() => abort.abort(), 8000);
    const task = (async () => {
      try {
        const value = await hubStatusReader.read("/api/setup", {signal: abort.signal});
        if (inFlight.current === abort) receive(value);
        return value as HermesChatSnapshot;
      } catch {
        if (mounted.current && inFlight.current === abort) setReceivedAt(0);
        return null;
      } finally {
        clearTimeout(timeout);
        if (inFlight.current === abort) {
          inFlight.current = null;
          pending.current = null;
        }
      }
    })();
    pending.current = task;
    return task;
  }
  useEffect(() => {
    const host = document.createElement("div");
    host.setAttribute("data-zenith-hermes-portal", "");
    function move(event?: Event) {
      const target = event
        ? (event as CustomEvent<{ host: HTMLDivElement | null }>).detail?.host
        : document.querySelector<HTMLDivElement>(
            "dialog[open] [data-zenith-guide-host]",
          );
      if (
        target instanceof HTMLElement &&
        target.isConnected &&
        target.closest("dialog[open]")
      )
        target.appendChild(host);
      else document.body.appendChild(host);
    }
    move();
    setPortalHost(host);
    window.addEventListener("zenith:hermes-guide-host", move);
    return () => {
      window.removeEventListener("zenith:hermes-guide-host", move);
      host.remove();
    };
  }, []);
  useEffect(() => {
    mounted.current = true;
    const stop=visiblePoll(refresh);
    const tick = setInterval(() => setNow(Date.now()), 2000);
    const focus = () => void refresh();
    const receiveEvent = (event: Event) => {
      const value = (event as CustomEvent<HermesChatSnapshot>).detail;
      if (value?.root && Array.isArray(value.instances) && value.csrf)
        receive(value);
    };
    const openChat = () => {
      cancelMatrixLeave();changeMatrixMode("closed");
      setOpenSignal((n) => n + 1);
      void refresh();
    };
    window.addEventListener("zenith:hermes-chat-open", openChat);
    const unsubscribe=hubStatusReader.subscribe(({reason}: {reason:string})=>{inFlight.current?.abort();inFlight.current=null;pending.current=null;setReceivedAt(0);if(reason==="session")setSnapshot(null);void refresh();});
    window.addEventListener(snapshotEvent, receiveEvent);
    return () => {
      mounted.current = false;
      stop();unsubscribe();
      clearInterval(tick);
      const cancelled = inFlight.current;
      inFlight.current = null;
      pending.current = null;
      cancelled?.abort();
      window.removeEventListener("zenith:hermes-chat-open", openChat);

      window.removeEventListener(snapshotEvent, receiveEvent);
    };
  }, []);
  const state = hermesChatState(snapshot, receivedAt, now, receiverId);
  const quickTargets = hermesQuickTargets(snapshot);
  async function sendMessage(message: string) {
    // MVP ONLY: Appending page content is a temporary context bridge.
    // TODO: Improve context injection for agents and generalize inputs around the
    // eventual secS message contract for both agent and non-agent receivers.
    // Keep domain input, attached context and Hermes/provider bindings distinct.
    const contextualMessage = appendPageContext(message, capturePageContext());
    const fresh = await refresh();
    const target = hermesChatState(fresh, Date.now(), Date.now(), state.instance?.instanceId);
    if (!fresh?.csrf || !target.available || target.identity !== state.identity)
      throw Error("hermes_unavailable");
    const response = await fetch("/api/setup", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        "X-Zenith-CSRF": fresh.csrf,
      },
      body: JSON.stringify({
        schema: "zenith.hub-setup-action.v1",
        operation: "chat",
        instanceId: target.instance?.instanceId,
        message: contextualMessage,
      }),
      signal: AbortSignal.timeout(180000),
    });
    const reply = await response.json();
    if (!response.ok || typeof reply.message !== "string")
      throw Error("hermes_unavailable");
    receive(reply);
    window.dispatchEvent(new Event(refreshEvent));
    return reply.message;
  }
  function closeMatrix(){
    cancelMatrixLeave();changeMatrixMode("closed");
    requestAnimationFrame(()=>portalHost?.querySelector<HTMLButtonElement>(".zn-hermes-hud__orb")?.focus());
  }
  if (!portalHost) return null;
  const hudStatus=state.status || (snapshot ? "Configure Hermes to use its input. Matrix is available from the dial." : "Checking the Hermes connection.");
  return createPortal(
    <>
    <HermesChatHud
      key={state.identity || "hub-hud"}
      quickTargets={quickTargets}
      activeQuickId={state.instance?.instanceId}
      onSelectQuick={id=>{if(quickTargets.some(t=>t.id===id)){setReceiverId(id);setOpenSignal(n=>n+1);}}}
      connected={state.available}
      openSignal={openSignal}
      busy={snapshot?.busy === true}
      status={hudStatus}
      matrixOpen={matrixMode!=="closed"}
      onOpenMatrix={()=>pinMatrix(true)}
      onPreviewMatrix={previewMatrix}
      matrixHover={{onEnter:holdMatrix,onLeave:leaveMatrix}}
      onCloseMatrix={closeMatrix}
      onSend={sendMessage}
    />
    <GlobalMatrixChat open={matrixMode!=="closed"} preview={matrixMode==="preview"} onClose={closeMatrix}
      onHoverEnter={holdMatrix} onHoverLeave={leaveMatrix} onInteract={()=>pinMatrix()}/>
    </>,
    portalHost,
  );
}
