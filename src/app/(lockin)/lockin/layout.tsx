import type { Metadata, Viewport } from "next";
import { AutoTick } from "@/components/auto-tick";
import { requireAdmin } from "@/server/auth";
import c from "@/components/lockin.module.css";

export const dynamic = "force-dynamic";
export const metadata: Metadata = {
  title: { default: "LOCKIN.MODE", template: "%s · LOCKIN.MODE" }, manifest: "/lockin.webmanifest",
  icons: { icon: "/lockin-icon-192.png", apple: "/lockin-icon-180.png" }, appleWebApp: { capable: true, title: "LOCKIN.MODE", statusBarStyle: "default" },
};
export const viewport: Viewport = { width: "device-width", initialScale: 1, viewportFit: "cover", themeColor: "#ffffff" };

/** Its own space: none of PIP's frame, colours or menu. */
export default async function LockinLayout({ children }: { children: React.ReactNode }) {
  await requireAdmin();
  return (<>
    <style>{"html,body{background:#fff;color-scheme:light}body::before{display:none}"}</style>
    <AutoTick />
    <div className={c.lk}><div className={c.wrap}>{children}</div></div>
  </>);
}
