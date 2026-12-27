import "server-only";
/** Phone reminders for LOCKIN.MODE (Web Push). The signing keys are made once and stay in PIP's own database. */
import webpush from "web-push";
import { eq } from "drizzle-orm";
import { db } from "@/db";
import { appSettings, pushSubscriptions } from "@/db/schema";

type Keys = { publicKey: string; privateKey: string };
const KEY = "lockin_push_keys";

async function keys(): Promise<Keys> {
  const read = async () => (await db.select({ v: appSettings.value }).from(appSettings).where(eq(appSettings.key, KEY)))[0]?.v as Keys | undefined;
  const have = await read();
  if (have) return have;
  await db.insert(appSettings).values({ key: KEY, value: webpush.generateVAPIDKeys() }).onConflictDoNothing();
  return (await read())!;
}
export const pushPublicKey = async () => (await keys()).publicKey;

export async function sendPush(title: string, body: string, url: string) {
  const subs = await db.select().from(pushSubscriptions);
  if (!subs.length) return { sent: 0, failed: 0 };
  const k = await keys();
  const site = process.env.VERCEL_PROJECT_PRODUCTION_URL;
  let sent = 0, failed = 0;
  await Promise.all(subs.map(async (s) => {
    try {
      await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, JSON.stringify({ title, body, url }),
        { TTL: 6 * 3600, timeout: 10_000, vapidDetails: { subject: `https://${site || "pip-woad.vercel.app"}`, publicKey: k.publicKey, privateKey: k.privateKey } });
      sent++;
    } catch (e) {
      failed++;
      const code = (e as { statusCode?: number }).statusCode;
      if (code === 404 || code === 410) await db.delete(pushSubscriptions).where(eq(pushSubscriptions.id, s.id)); // that phone turned them off
      else console.error(`Reminder not delivered (${code ?? "network"})`);
    }
  }));
  return { sent, failed };
}
