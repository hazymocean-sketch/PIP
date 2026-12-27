/* LOCKIN.MODE phone reminders only. Nothing is cached: tasks are always read live. */
self.addEventListener("push", (e) => {
  let d = {}; try { d = e.data.json(); } catch { /* empty message */ }
  e.waitUntil(self.registration.showNotification(d.title || "LOCKIN.MODE", { body: d.body || "", icon: "/lockin-icon-192.png", data: { url: d.url || "/lockin/agenda" } }));
});
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  const url = new URL(e.notification.data.url, self.location.origin).href;
  e.waitUntil(self.clients.matchAll({ type: "window" }).then((w) => { const c = w.find((x) => x.url.includes("/lockin")); return c ? c.navigate(url).then((x) => x && x.focus()) : self.clients.openWindow(url); }));
});
