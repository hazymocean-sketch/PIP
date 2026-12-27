"use client";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { Hint } from "./client";

type Opt = { value: string; label: string };
type Phase = "idle" | "starting" | "running" | "done" | "error" | "picking";

export function DiscoveryRunner({ sectors, locations, providerLabel }: { sectors: Opt[]; locations: string[]; providerLabel: string | null }) {
  const router = useRouter();
  const [phase, setPhase] = useState<Phase>("idle");
  const [queries, setQueries] = useState<string[]>([]);
  const [step, setStep] = useState(0);
  const [stats, setStats] = useState<{ created: number; skipped: number; issues: number; picking?: boolean }>({ created: 0, skipped: 0, issues: 0 });
  const [eta, setEta] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const started = useRef(0);

  async function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    const body = Object.fromEntries(fd.entries());
    setPhase("starting"); setError(null); setStats({ created: 0, skipped: 0, issues: 0 }); setStep(0); setEta(null);
    try {
      const res = await fetch("/api/discovery/start", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) });
      if (!res.ok) throw new Error(res.status === 401 ? "Your session expired — sign in again." : "Could not start the search.");
      const s = (await res.json()) as { sessionId: string; queries: string[]; provider: { label: string } | null };
      setSessionId(s.sessionId);
      if (!s.provider) { router.push(`/discoveries?error=${encodeURIComponent("No search provider is connected (Settings → Integrations)")}`); setPhase("idle"); return; }
      setQueries(s.queries); setPhase("running"); started.current = Date.now();
      const totals = { created: 0, skipped: 0, errors: [] as string[] };
      let picking = false, found = 0;
      for (let i = 0; i < s.queries.length; i++) {
        setStep(i);
        const t0 = Date.now();
        try {
          const r = await fetch("/api/discovery/query", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: s.sessionId, query: s.queries[i] }) });
          const j = (await r.json()) as { created: number; skipped: number; staged?: number; errors: string[] };
          totals.created += j.created ?? 0; totals.skipped += j.skipped ?? 0; totals.errors.push(...(j.errors ?? []));
          if (typeof j.staged === "number") { picking = true; found += j.staged; }
        } catch { totals.errors.push(`Search “${s.queries[i]}” could not be reached`); }
        setStats({ created: picking ? found : totals.created, skipped: totals.skipped, issues: totals.errors.length, picking });
        const avg = (Date.now() - started.current) / (i + 1);
        setEta(Math.max(0, Math.round((avg * (s.queries.length - i - 1)) / 1000)));
        void t0;
      }
      setStep(s.queries.length);
      if (picking) setPhase("picking");
      // Checking takes a few calls: each one saves its progress, so this simply asks again until it is done
      let fin: { created?: number; shortLead?: number; done?: boolean; paused?: string | null; status?: string } = {};
      for (let k = 0; k < 12; k++) {
        fin = await fetch("/api/discovery/finish", { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ sessionId: s.sessionId, ...totals }) }).then((r) => r.json()).catch(() => ({ done: false }));
        if (!picking || fin.done || fin.paused) break;
        await new Promise((r) => setTimeout(r, 2000));
      }
      setPhase("done");
      const msg = picking && fin.paused ? "The AI did not answer. Your search results are kept and PIP will try again by itself." : picking && !fin.done ? "Still checking. The results will appear here when it's finished." : picking && fin.status === "failed" ? "The search failed. Open the report to see why." : picking ? `AI kept the best ${fin.created ?? 0} of ${found} results · ${fin.shortLead ?? 0} short lead time` : `${totals.created} new discoveries saved · ${totals.skipped} duplicates skipped`;
      setTimeout(() => { router.push(`/discoveries?status=all&run=${s.sessionId}&ok=${encodeURIComponent(msg)}`); setPhase("idle"); }, 1600);
    } catch (err) {
      setError((err as Error).message); setPhase("error");
    }
  }

  const total = queries.length || 1;
  const pct = phase === "done" ? 100 : phase === "picking" ? 95 : phase === "running" ? Math.round((step / total) * 90) : 0;
  const busy = phase === "starting" || phase === "running" || phase === "picking";

  return (
    <form onSubmit={onSubmit} className="stack" style={{ gap: 12 }}>
      <fieldset disabled={busy} style={{ border: 0, padding: 0, margin: 0 }}>
        <div className="fields">
          <div className="field wide"><label htmlFor="dq">What to look for (optional)</label><input id="dq" name="query" placeholder="e.g. new upcoming hotels Riyadh" /></div>
          <div className="field"><label>Sector <Hint text="Pick a sector to run its ready-made searches (up to 6). Leave it on Any to search only your own words — or general project news if you type nothing." /></label><select name="sectorId"><option value="">Any</option>{sectors.map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}</select></div>
          <div className="field"><label>Location</label><input name="location" list="disc-locs" placeholder="UAE" /><datalist id="disc-locs">{locations.map((l) => <option key={l} value={l} />)}</datalist></div>
          <div className="field"><label>Published from</label><input type="date" name="dateFrom" min="2000-01-01" max="9999-12-31" /></div>
        </div>
      </fieldset>

      {phase === "idle" || phase === "error" ? (
        <div className="row">
          <button className="btn primary" type="submit"><svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M15.5 8.5l-2 5-5 2 2-5z" /></svg>Run discovery</button>
          {error ? <span className="small" style={{ color: "var(--bad)" }}>{error}</span> : null}
        </div>
      ) : (
        <div className="search-progress" role="status" aria-live="polite">
          <div className="sp-top">
            <span className={`sp-pulse${phase === "done" ? " done" : ""}`} />
            <span className="sp-state">{phase === "starting" ? "Preparing searches…" : phase === "picking" ? "AI picking the best finds…" : phase === "done" ? "Search complete" : `Searching the web via ${providerLabel ?? "search"}…`}</span>
            <span className="sp-pct">{pct}<small>%</small></span>
          </div>
          <div className="sp-bar"><span style={{ width: `${pct}%` }} className={phase === "done" ? "done" : ""} /></div>
          <div className="sp-meta">
            {phase === "running" && queries[step] ? <span className="sp-q">Search {step + 1} of {queries.length}: “{queries[step]}”</span> : <span className="sp-q">{phase === "picking" ? "AI reads every result, keeps the best, then looks up developer, contractor and handover date…" : phase === "done" ? `Opening results…` : " "}</span>}
            <span className="sp-eta">{phase === "running" ? (eta === null ? "estimating time…" : eta > 0 ? `~${eta}s left` : "almost done") : ""}</span>
          </div>
          <div className="sp-stats">
            <span><b>{stats.created}</b> {stats.picking ? "results found" : "new"}</span>{stats.picking ? null : <span><b>{stats.skipped}</b> duplicates skipped</span>}{stats.issues ? <span className="bad"><b>{stats.issues}</b> issues</span> : null}
          </div>
          {phase === "done" && sessionId ? <a className="btn sm" href={`/discoveries?status=all&run=${sessionId}`}>View results now</a> : null}
        </div>
      )}
    </form>
  );
}
