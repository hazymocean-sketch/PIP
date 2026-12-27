import Link from "next/link";
import c from "@/components/lockin.module.css";

export const metadata = { title: "LEVEL.MODE" };

export default function Level() {
  return (<>
    <header>
      <div className={c.top}><span className={c.eyebrow}>LOCKIN.MODE · Mohamed</span><nav className={c.nav}><Link href="/lockin" className={c.quiet}>Menu</Link><Link href="/" className={c.quiet}>← PIP</Link></nav></div>
      <h1>LEVEL.MODE</h1>
    </header>
    <section className={c.block}><div className={c.time}>6 hours a week</div><div><h3 className={c.bhead}>Saturday 6:00–9:00 PM and Sunday 3:00–6:00 PM</h3><p className={c.mnote}>Your learning plan is not added yet.</p></div></section>
  </>);
}
