"use client";
import { useEffect, useState } from "react";
import { savePush } from "@/server/lockin-actions";
import c from "./lockin.module.css";

const bytes = (b64: string) => Uint8Array.from(atob(b64.replace(/-/g, "+").replace(/_/g, "/")), (x) => x.charCodeAt(0));

/** Turns on the morning brief and the afternoon nudge on this phone. */
export function LockinReminders({ publicKey }: { publicKey: string }) {
  const [s, set] = useState<"wait" | "install" | "off" | "busy" | "on" | "blocked" | "none">("wait");
  const [note, setNote] = useState("");
  useEffect(() => {
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window)) { set(/iPhone|iPad|Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1 ? "install" : "none"); return; }
    if (Notification.permission === "denied") { set("blocked"); return; }
    navigator.serviceWorker.getRegistration("/lockin").then((r) => r?.pushManager.getSubscription()).then((x) => set(x ? "on" : "off")).catch(() => set("off"));
  }, []);
  const turnOn = async () => {
    set("busy"); setNote("");
    try {
      if ((await Notification.requestPermission()) !== "granted") { set("blocked"); return; }
      const reg = await navigator.serviceWorker.register("/lockin-sw.js", { scope: "/lockin" });
      for (let i = 0; !reg.active && i < 50; i++) await new Promise((r) => setTimeout(r, 100));
      const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: bytes(publicKey) }));
      const r = await savePush(sub.toJSON() as { endpoint?: string; keys?: { p256dh?: string; auth?: string } });
      if (r.ok) set("on"); else { set("off"); setNote(r.error); }
    } catch { set("off"); setNote("Reminders could not be turned on. Try again."); }
  };
  if (s === "wait" || s === "none") return null;
  return (
    <p className={c.mnote} role="status">
      {s === "on" ? "Phone reminders are on: morning brief and late-afternoon follow-ups."
        : s === "install" ? "For phone reminders: press Share, then Add to Home Screen, and open LOCKIN.MODE from its icon."
        : s === "blocked" ? "Reminders are blocked for this app. Allow notifications in the phone's settings."
        : <button type="button" className={c.link} onClick={turnOn} disabled={s === "busy"}>{s === "busy" ? "Turning on…" : "Turn on phone reminders"}</button>}
      {note ? ` ${note}` : ""}
    </p>
  );
}
