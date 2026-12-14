// Phone notifications for bill due dates and the evening "log your spending" nudge.
// Works only in the Android app; the web version shows the same things inside the app.
import { Capacitor } from "@capacitor/core";
import { LocalNotifications } from "@capacitor/local-notifications";
import type { Entry } from "./data";
import { dayKey } from "./analytics";
import { type AppSettings, billPaid } from "./settings";

export const canNotify = () => Capacitor.isNativePlatform();
const money = (c: number) => `$${(c / 100).toFixed(2)}`;

export async function askPermission(): Promise<boolean> {
  if (!canNotify()) return false;
  const p = await LocalNotifications.checkPermissions();
  if (p.display === "granted") return true;
  return (await LocalNotifications.requestPermissions()).display === "granted";
}

export async function reschedule(s: AppSettings, entries: Entry[]): Promise<void> {
  if (!canNotify()) return;
  try {
    if ((await LocalNotifications.checkPermissions()).display !== "granted") return;
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
    const now = new Date(), list: { id: number; title: string; body: string; schedule: { at: Date; allowWhileIdle: boolean } }[] = [];
    const at = (d: Date, hh: number, mm: number) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), hh, mm);
    if (s.remind.on) {
      const [hh, mm] = s.remind.time.split(":").map(Number);
      const loggedToday = entries.some((e) => dayKey(new Date(e.occurred_at)) === dayKey(now));
      for (let i = 0; i < 7; i++) {
        const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + i), t = at(d, hh || 20, mm || 0);
        if (t <= now || (i === 0 && loggedToday)) continue;
        list.push({ id: 1000 + i, title: "Log today's cash", body: "Anything spent today? Add it to ZDEP Cash so your balance stays right.", schedule: { at: t, allowWhileIdle: true } });
      }
    }
    s.bills.forEach((b, bi) => {
      if (!b.day) return;
      for (let m = 0; m < 2; m++) {
        const last = new Date(now.getFullYear(), now.getMonth() + m + 1, 0).getDate();
        const due = new Date(now.getFullYear(), now.getMonth() + m, Math.min(b.day!, last));
        if (m === 0 && billPaid(b, entries, now)) continue;
        const before = new Date(due.getFullYear(), due.getMonth(), due.getDate() - s.bill_days_before);
        const base = 2000 + bi * 10 + m * 2;
        if (s.bill_days_before > 0 && at(before, 9, 0) > now) list.push({ id: base, title: `${b.name} due in ${s.bill_days_before} days`, body: `${money(b.amount_cents)} due on ${due.getDate()} ${due.toLocaleString("en-GB", { month: "short" })}.`, schedule: { at: at(before, 9, 0), allowWhileIdle: true } });
        if (at(due, 9, 0) > now) list.push({ id: base + 1, title: `${b.name} is due today`, body: `${money(b.amount_cents)}. Tap Log it in ZDEP Cash once it's paid.`, schedule: { at: at(due, 9, 0), allowWhileIdle: true } });
      }
    });
    s.planned.forEach((pl, pi) => {
      if (!pl.date) return;
      const due = new Date(pl.date + "T00:00"), base = 3000 + pi * 2;
      const before = new Date(due.getFullYear(), due.getMonth(), due.getDate() - s.bill_days_before);
      if (s.bill_days_before > 0 && at(before, 9, 0) > now) list.push({ id: base, title: `${pl.name} coming up`, body: `${money(pl.amount_cents)} planned for ${due.getDate()} ${due.toLocaleString("en-GB", { month: "short" })}.`, schedule: { at: at(before, 9, 0), allowWhileIdle: true } });
      if (at(due, 9, 0) > now) list.push({ id: base + 1, title: `${pl.name} is planned for today`, body: `${money(pl.amount_cents)}. Tap Log it in ZDEP Cash once it's paid.`, schedule: { at: at(due, 9, 0), allowWhileIdle: true } });
    });
    if (list.length) await LocalNotifications.schedule({ notifications: list });
  } catch (e) { console.warn("reminders", e); }
}

export async function cancelReminders(): Promise<void> {
  if (!canNotify()) return;
  try {
    const pending = await LocalNotifications.getPending();
    if (pending.notifications.length) await LocalNotifications.cancel({ notifications: pending.notifications.map((n) => ({ id: n.id })) });
  } catch (e) { console.warn("reminders", e); }
}

export async function testNotification(): Promise<void> {
  if (!(await askPermission())) throw new Error("Notifications are turned off for ZDEP Cash. Turn them on in your phone's settings.");
  await LocalNotifications.schedule({ notifications: [{ id: 999, title: "ZDEP Cash reminders are on", body: "This is what a reminder looks like.", schedule: { at: new Date(Date.now() + 3000), allowWhileIdle: true } }] });
}
