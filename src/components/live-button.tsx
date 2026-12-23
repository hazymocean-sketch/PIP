"use client";
import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";

type State = "live" | "pursue" | "stock" | "lost";

/** Project label. Stock: a quiet "Pursue" button. Pursue: blue (click to put back in Stock). Live: red, opens the Live project. */
export function StateButton({ projectId, state, researching, name, wonId }: { projectId: string; state: State; researching: boolean; name: string; wonId?: string | null }) {
  const router = useRouter();
  const [busy, setBusy] = useState<null | "on" | "off">(null);
  const post = (path: string, body?: object) => fetch(`/api/projects/${projectId}/${path}`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body ?? {}) }).then((r) => r.json());

  if (state === "live") return <Link className="onair live" href={wonId ? `/won/${wonId}` : "/won"} title="Won. Open the Live project."><i />Live</Link>;

  async function click() {
    if (busy) return;
    if (state === "pursue") {
      if (!window.confirm(`Move “${name}” back to Stock? Its deal is put on hold in the CRM; Pursue resumes it.`)) return;
      setBusy("off"); await post("live", { on: false });
    } else {
      setBusy("on");
      const r = await post("live", { on: true });
      if (r.research) void post("research").then(() => router.refresh());
    }
    setBusy(null); router.refresh();
  }
  const on = state === "pursue";
  return <button type="button" className={`onair ${on ? "pursue" : "quiet"}`} onClick={click} disabled={!!busy} aria-pressed={on}
    title={on ? "You're chasing this project. Click to move it back to Stock." : "Start chasing: adds it to the CRM and looks up missing details."}>
    {on ? <i /> : null}{busy ? "Saving" : researching && on ? "Pursue ·  checking" : "Pursue"}</button>;
}

/** Look up missing facts on the web. */
export function FindDetails({ projectId, className = "link-btn" }: { projectId: string; className?: string }) {
  const router = useRouter();
  const [busy, setBusy] = useState(false);
  return <button type="button" className={className} disabled={busy} onClick={async () => {
    setBusy(true); await fetch(`/api/projects/${projectId}/research`, { method: "POST" }); setBusy(false); router.refresh();
  }}>{busy ? "Looking it up…" : "Find missing details"}</button>;
}
