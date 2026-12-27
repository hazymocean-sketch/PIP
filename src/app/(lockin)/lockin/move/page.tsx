import Link from "next/link";
import { shortDay } from "@/lib/lockin";
import { previewMove, runMove } from "@/server/lockin-move";
import { MoveButton } from "@/components/lockin-move-button";
import c from "@/components/lockin.module.css";

export const metadata = { title: "Move old tasks" };
export const maxDuration = 120;
const NAME: Record<string, string> = { moog: "MOOG", calibro: "Calibro", all: "Both", vanta: "Vanta", life: "Personal" };

/** One-time page: mark the old app's open tasks, then copy them into PIP. */
export default async function Move({ searchParams }: { searchParams: Promise<Record<string, string>> }) {
  const sp = await searchParams;
  const m = await previewMove().catch((e) => { console.error(e); return null; });
  const left = m?.open.filter((e) => !e.moved) ?? [];
  return (<>
    <header>
      <div className={c.top}><span className={c.eyebrow}>LOCKIN.MODE · Mohamed</span><nav className={c.nav}><Link href="/lockin" className={c.quiet}>Menu</Link><Link href="/lockin/agenda" className={c.quiet}>Agenda</Link></nav></div>
      <h1>Move old tasks</h1>
    </header>
    {sp.ok ? <p className={`${c.plannote} ${c.good}`} role="status">{sp.ok}</p> : null}{sp.error ? <p className={`${c.plannote} ${c.warn}`} role="alert">{sp.error}</p> : null}
    {!m ? <p className={c.plannote}>The old app could not be read right now. Nothing was changed. Reload to try again.</p> : <>
      <p className={c.mnote}>{left.length} open and {m.done} finished tasks from {m.weeks} saved weeks. Finished ones are added as history.{m.doneVanta ? ` ${m.doneVanta} finished Vanta tasks stay in the backup only.` : ""} The old app is only read, never changed.</p>
      <form action={runMove}>
        {left.map((e) => (
          <div key={e.key} className={c.moverow}>
            <div><span className={`${c.tag} ${c.fwdtag}`}>From {shortDay(e.day)}</span><span className={`${c.tag} ${c[e.biz]}`}>{NAME[e.biz]}</span>{e.top ? <span className={`${c.tag} ${c.flag}`}>Top</span> : null}{e.proj ? <><span className={c.proj}>{e.proj}</span> · </> : null}{e.text}</div>
            <div className={c.pick}>
              <select name={`act:${e.key}`} aria-label={`What to do with ${e.text}`} defaultValue={e.biz === "vanta" ? "drop" : "keep"}><option value="keep">Keep open</option><option value="done">Already done</option><option value="drop">Leave out</option></select>
              <select name={`proj:${e.key}`} aria-label={`Project for ${e.text}`} defaultValue={e.match ?? ""}><option value="">No PIP project</option>{m.projects.map((p) => <option key={p.value} value={p.value}>{p.label}</option>)}</select>
            </div>
          </div>))}
        <div style={{ paddingTop: 16 }}><MoveButton /></div>
      </form>
    </>}
  </>);
}
