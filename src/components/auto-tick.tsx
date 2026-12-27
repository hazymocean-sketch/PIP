"use client";
import { useEffect } from "react";

/** While PIP is open, quietly start any scheduled job that is due (a backup for the server's timer). */
export function AutoTick() {
  useEffect(() => {
    let stop = false, busy = false;
    const run = async () => {
      if (busy || stop || document.visibilityState === "hidden") return;
      busy = true;
      try {
        for (let i = 0; i < 20 && !stop; i++) { // each call does what fits in the time limit; keep going until all are done
          const r = await fetch("/api/tick", { method: "POST" });
          if (!r.ok || !((await r.json()) as { more?: boolean }).more) break;
        }
      } catch { /* offline: try again later */ }
      busy = false;
    };
    const first = setTimeout(run, 4000), every = setInterval(run, 10 * 60_000);
    return () => { stop = true; clearTimeout(first); clearInterval(every); };
  }, []);
  return null;
}
