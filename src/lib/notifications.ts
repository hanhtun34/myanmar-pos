import type {
  Account,
  CloudSyncStatus,
  Customer,
  Expense,
  PosState,
  Product,
  Sale,
  ShiftRecord,
} from './posTypes';
import type { AuditLogEntry } from './security';
import {
  addDaysStr,
  computeDailyClosingBreakdown,
  formatKs,
  getDaysUntilExpiry,
  getExpiryStatus,
  getTodayStr,
  isDummyStorageKey,
  isLowStock,
} from './posCore';

export const NOTIFICATION_STORAGE_KEY = 'myanmar_pos_notifications_v1';
export const DUMMY_NOTIFICATION_STORAGE_KEY = 'myanmar_pos_dummy_notifications_v1';

export type NotificationPriority = 'critical' | 'today' | 'info';

export type NotificationCategory =
  | 'low_stock'
  | 'expiry'
  | 'debt'
  | 'shift'
  | 'sync_backup'
  | 'security'
  | 'sales_anomaly'
  | 'dead_stock'
  | 'restock_forecast'
  | 'daily_summary';

export type NotificationDeepLink =
  | 'stock'
  | 'stock_expired'
  | 'stock_low'
  | 'customer'
  | 'shift'
  | 'sync'
  | 'backup'
  | 'audit'
  | 'report';

export interface NotificationItem {
  id: string;
  dedupeKey: string;
  category: NotificationCategory;
  priority: NotificationPriority;
  title: string;
  reason: string;
  actionText: string;
  deepLink: NotificationDeepLink;
  deepLinkLabel: string;
  audience: 'owner' | 'both';
  dateKey: string;
  createdAt: string;
  read: boolean;
  dismissed: boolean;
  snoozedUntilMs: number;
  auditRefId?: string;
}

export interface NotificationCategoryToggles {
  low_stock: boolean;
  expiry: boolean;
  debt: boolean;
  shift: boolean;
  sync_backup: boolean;
  security: boolean;
  sales_anomaly: boolean;
  dead_stock: boolean;
  restock_forecast: boolean;
  daily_summary: boolean;
}

export interface NotificationThresholds {
  lowStockDays: number;
  expiryDays: number;
  debtOverdueDays: number;
  shiftVarianceKs: number;
  backupStaleHours: number;
  salesDropPct: number;
  salesSpikePct: number;
  marginDropPct: number;
  deadStockDays: number;
  maxDailyInfo: number;
  cooldownMinutes: number;
}

export interface NotificationSettings {
  categories: NotificationCategoryToggles;
  thresholds: NotificationThresholds;
  quietHoursEnabled: boolean;
  quietStart: string; // HH:MM
  quietEnd: string; // HH:MM
  allowCriticalDuringQuiet: boolean;
  morningSummaryTime: string; // HH:MM
  eveningSummaryTime: string; // HH:MM
}

export interface DailySummarySnapshot {
  period: 'morning' | 'evening';
  dateKey: string;
  generatedAt: string;
  source: 'ai' | 'deterministic';
  title: string;
  text: string;
  metrics: {
    revenue: number;
    profit: number;
    bills: number;
    yesterdayRevenue: number;
    bestSellerName: string;
    bestSellerQty: number;
    cashTotal: number;
    kpayTotal: number;
    waveTotal: number;
    creditTotal: number;
    riskCount: number;
  };
}

export interface NotificationStore {
  version: 1;
  items: NotificationItem[];
  settings: NotificationSettings;
  lastTriggeredByKey: Record<string, number>;
  lastBackupExportAt: string | null;
  lastSummary: DailySummarySnapshot | null;
}

export interface NotificationRuntimeContext {
  now?: Date;
  syncStatus?: CloudSyncStatus;
  syncErrorMessage?: string;
  lastSyncAt?: string | null;
  auditEntries?: AuditLogEntry[];
  cloudConnected?: boolean;
}

export const OWNER_ONLY_CATEGORIES: NotificationCategory[] = [
  'debt',
  'sync_backup',
  'security',
  'sales_anomaly',
  'dead_stock',
  'restock_forecast',
  'daily_summary',
];

export const CASHIER_ALLOWED_CATEGORIES: NotificationCategory[] = [
  'low_stock',
  'expiry',
  'shift',
];

export const MAX_NOTIFICATIONS = 120;

export function getNotificationStorageKey(posStorageKey: string): string {
  return isDummyStorageKey(posStorageKey)
    ? DUMMY_NOTIFICATION_STORAGE_KEY
    : NOTIFICATION_STORAGE_KEY;
}

export function createDefaultNotificationSettings(): NotificationSettings {
  return {
    categories: {
      low_stock: true,
      expiry: true,
      debt: true,
      shift: true,
      sync_backup: true,
      security: true,
      sales_anomaly: true,
      dead_stock: true,
      restock_forecast: true,
      daily_summary: true,
    },
    thresholds: {
      lowStockDays: 7,
      expiryDays: 30,
      debtOverdueDays: 14,
      shiftVarianceKs: 500,
      backupStaleHours: 48,
      salesDropPct: 30,
      salesSpikePct: 50,
      marginDropPct: 5,
      deadStockDays: 21,
      maxDailyInfo: 6,
      cooldownMinutes: 60,
    },
    quietHoursEnabled: false,
    quietStart: '22:00',
    quietEnd: '07:00',
    allowCriticalDuringQuiet: true,
    morningSummaryTime: '08:30',
    eveningSummaryTime: '20:30',
  };
}

export function createEmptyNotificationStore(): NotificationStore {
  return {
    version: 1,
    items: [],
    settings: createDefaultNotificationSettings(),
    lastTriggeredByKey: {},
    lastBackupExportAt: null,
    lastSummary: null,
  };
}

export function hydrateNotificationStore(raw: unknown): NotificationStore {
  const defaults = createEmptyNotificationStore();
  if (!raw || typeof raw !== 'object') return defaults;
  const obj = raw as Partial<NotificationStore>;
  const rawSettings = (obj.settings || {}) as Partial<NotificationSettings>;
  const mergedCategories: NotificationCategoryToggles = {
    ...defaults.settings.categories,
    ...(rawSettings.categories || {}),
  };
  const mergedThresholds: NotificationThresholds = {
    ...defaults.settings.thresholds,
    ...(rawSettings.thresholds || {}),
  };
  // Clamp numeric thresholds safely
  mergedThresholds.lowStockDays = Math.max(1, Math.min(60, Number(mergedThresholds.lowStockDays) || 7));
  mergedThresholds.expiryDays = Math.max(1, Math.min(180, Number(mergedThresholds.expiryDays) || 30));
  mergedThresholds.debtOverdueDays = Math.max(1, Math.min(365, Number(mergedThresholds.debtOverdueDays) || 14));
  mergedThresholds.shiftVarianceKs = Math.max(0, Math.min(1_000_000, Number(mergedThresholds.shiftVarianceKs) || 500));
  mergedThresholds.backupStaleHours = Math.max(1, Math.min(720, Number(mergedThresholds.backupStaleHours) || 48));
  mergedThresholds.salesDropPct = Math.max(5, Math.min(95, Number(mergedThresholds.salesDropPct) || 30));
  mergedThresholds.salesSpikePct = Math.max(10, Math.min(500, Number(mergedThresholds.salesSpikePct) || 50));
  mergedThresholds.marginDropPct = Math.max(1, Math.min(50, Number(mergedThresholds.marginDropPct) || 5));
  mergedThresholds.deadStockDays = Math.max(3, Math.min(365, Number(mergedThresholds.deadStockDays) || 21));
  mergedThresholds.maxDailyInfo = Math.max(1, Math.min(30, Number(mergedThresholds.maxDailyInfo) || 6));
  mergedThresholds.cooldownMinutes = Math.max(1, Math.min(1440, Number(mergedThresholds.cooldownMinutes) || 60));

  const items: NotificationItem[] = Array.isArray(obj.items)
    ? obj.items
        .filter((it): it is NotificationItem => Boolean(it && it.id && it.dedupeKey && it.title))
        .slice(0, MAX_NOTIFICATIONS)
    : [];

  return {
    version: 1,
    items,
    settings: {
      categories: mergedCategories,
      thresholds: mergedThresholds,
      quietHoursEnabled: Boolean(rawSettings.quietHoursEnabled),
      quietStart: isValidTimeStr(rawSettings.quietStart) ? rawSettings.quietStart! : '22:00',
      quietEnd: isValidTimeStr(rawSettings.quietEnd) ? rawSettings.quietEnd! : '07:00',
      allowCriticalDuringQuiet:
        typeof rawSettings.allowCriticalDuringQuiet === 'boolean'
          ? rawSettings.allowCriticalDuringQuiet
          : true,
      morningSummaryTime: isValidTimeStr(rawSettings.morningSummaryTime)
        ? rawSettings.morningSummaryTime!
        : '08:30',
      eveningSummaryTime: isValidTimeStr(rawSettings.eveningSummaryTime)
        ? rawSettings.eveningSummaryTime!
        : '20:30',
    },
    lastTriggeredByKey:
      obj.lastTriggeredByKey && typeof obj.lastTriggeredByKey === 'object'
        ? { ...obj.lastTriggeredByKey }
        : {},
    lastBackupExportAt: typeof obj.lastBackupExportAt === 'string' ? obj.lastBackupExportAt : null,
    lastSummary:
      obj.lastSummary && typeof obj.lastSummary === 'object' && obj.lastSummary.text
        ? obj.lastSummary
        : null,
  };
}

export function isValidTimeStr(val: unknown): val is string {
  return typeof val === 'string' && /^\d{2}:\d{2}$/.test(val.trim());
}

function parseMinutesOfDay(hhmm: string): number {
  const [hStr, mStr] = hhmm.split(':');
  const h = Math.max(0, Math.min(23, Number(hStr) || 0));
  const m = Math.max(0, Math.min(59, Number(mStr) || 0));
  return h * 60 + m;
}

export function isInQuietHours(settings: NotificationSettings, now: Date = new Date()): boolean {
  if (!settings.quietHoursEnabled) return false;
  const currentMin = now.getHours() * 60 + now.getMinutes();
  const startMin = parseMinutesOfDay(settings.quietStart);
  const endMin = parseMinutesOfDay(settings.quietEnd);
  if (startMin === endMin) return false;
  if (startMin < endMin) {
    return currentMin >= startMin && currentMin < endMin;
  }
  // Overnight quiet window, e.g., 22:00 -> 07:00
  return currentMin >= startMin || currentMin < endMin;
}

export function canDeliverDuringQuietHours(
  item: Pick<NotificationItem, 'priority' | 'category'>,
  settings: NotificationSettings,
  now: Date = new Date(),
): boolean {
  if (!isInQuietHours(settings, now)) return true;
  if (
    settings.allowCriticalDuringQuiet &&
    item.priority === 'critical' &&
    (item.category === 'security' || item.category === 'sync_backup')
  ) {
    return true;
  }
  return false;
}

export function canRoleViewNotification(
  role: Account['role'] | null | undefined,
  item: Pick<NotificationItem, 'category' | 'audience'>,
): boolean {
  if (role === 'owner') return true;
  if (role === 'cashier') {
    return item.audience === 'both' && CASHIER_ALLOWED_CATEGORIES.includes(item.category);
  }
  return false;
}

export function canRoleAccessDeepLink(
  role: Account['role'] | null | undefined,
  deepLink: NotificationDeepLink,
): boolean {
  if (role === 'owner') return true;
  if (role === 'cashier') {
    return (
      deepLink === 'shift' ||
      deepLink === 'stock' ||
      deepLink === 'stock_low' ||
      deepLink === 'stock_expired'
    );
  }
  return false;
}

export function loadNotificationStore(posStorageKey: string): NotificationStore {
  try {
    const key = getNotificationStorageKey(posStorageKey);
    const raw = localStorage.getItem(key);
    if (!raw) return createEmptyNotificationStore();
    return hydrateNotificationStore(JSON.parse(raw));
  } catch {
    return createEmptyNotificationStore();
  }
}

export function saveNotificationStore(posStorageKey: string, store: NotificationStore): void {
  try {
    const key = getNotificationStorageKey(posStorageKey);
    const sanitized: NotificationStore = {
      ...store,
      items: store.items.slice(0, MAX_NOTIFICATIONS),
    };
    localStorage.setItem(key, JSON.stringify(sanitized));
  } catch {
    // Ignore storage write errors
  }
}

// ==================== DETERMINISTIC RULE HELPERS ====================

interface ProductVelocity {
  soldLast7: number;
  soldLast30: number;
  avgDaily: number;
  daysToStockout: number | null;
  lastSoldDate: string | null;
}

function computeProductVelocities(sales: Sale[], todayStr: string): Map<string, ProductVelocity> {
  const map = new Map<string, { s7: number; s30: number; lastDate: string | null }>();
  const d7 = addDaysStr(todayStr, -6);
  const d30 = addDaysStr(todayStr, -29);
  for (const s of sales) {
    if (s.status === 'voided' || !s.date) continue;
    for (const it of s.items || []) {
      const units = Number(it.baseUnitsUsed) || Number(it.qty) || 0;
      if (units <= 0) continue;
      let rec = map.get(it.productId);
      if (!rec) {
        rec = { s7: 0, s30: 0, lastDate: null };
        map.set(it.productId, rec);
      }
      if (s.date >= d30 && s.date <= todayStr) rec.s30 += units;
      if (s.date >= d7 && s.date <= todayStr) rec.s7 += units;
      if (!rec.lastDate || s.date > rec.lastDate) rec.lastDate = s.date;
    }
  }
  const out = new Map<string, ProductVelocity>();
  for (const [productId, rec] of map.entries()) {
    const avgDaily = rec.s7 > 0 ? rec.s7 / 7 : rec.s30 / 30;
    out.set(productId, {
      soldLast7: rec.s7,
      soldLast30: rec.s30,
      avgDaily,
      daysToStockout: null,
      lastSoldDate: rec.lastDate,
    });
  }
  return out;
}

function daysBetweenDateStr(olderStr: string, newerStr: string): number {
  const a = new Date(`${olderStr}T00:00:00`).getTime();
  const b = new Date(`${newerStr}T00:00:00`).getTime();
  if (Number.isNaN(a) || Number.isNaN(b)) return 0;
  return Math.max(0, Math.floor((b - a) / (1000 * 60 * 60 * 24)));
}

function getOldestUnpaidDebtDate(customer: Customer): string | null {
  if (!Array.isArray(customer.history) || customer.history.length === 0) return null;
  const debtDates = customer.history
    .filter((h) => h.type === 'debt' && h.amount > 0 && h.date)
    .map((h) => h.date)
    .sort();
  return debtDates.length > 0 ? debtDates[0] : null;
}

type CandidateNotification = Omit<
  NotificationItem,
  'id' | 'read' | 'dismissed' | 'snoozedUntilMs' | 'createdAt'
>;

export function evaluateDeterministicNotifications(
  state: Pick<
    PosState,
    'products' | 'sales' | 'customers' | 'shifts' | 'activeShift' | 'expenses'
  >,
  settings: NotificationSettings,
  storeMeta: Pick<NotificationStore, 'lastBackupExportAt'>,
  ctx: NotificationRuntimeContext = {},
): CandidateNotification[] {
  const now = ctx.now || new Date();
  const todayStr = getTodayStr(now);
  const thr = settings.thresholds;
  const catOn = settings.categories;
  const candidates: CandidateNotification[] = [];
  const velocities = computeProductVelocities(state.sales || [], todayStr);

  // 1) Low stock + days-to-stockout + reorder qty
  if (catOn.low_stock) {
    const lowItems: Array<{
      p: Product;
      daysLeft: number | null;
      reorderQty: number;
      outOfStock: boolean;
    }> = [];
    for (const p of state.products || []) {
      const vel = velocities.get(p.id);
      const avgDaily = vel?.avgDaily || 0;
      const daysLeft = avgDaily > 0 ? Math.max(0, Math.floor((Number(p.stock) || 0) / avgDaily)) : null;
      const lowByThreshold = isLowStock(p);
      const lowByVelocity = daysLeft !== null && daysLeft <= thr.lowStockDays;
      if (lowByThreshold || lowByVelocity) {
        const targetCover = avgDaily > 0 ? Math.ceil(avgDaily * 14) : Math.max(10, (Number(p.lowStock) || 5) * 3);
        const reorderQty = Math.max(1, targetCover - Math.max(0, Number(p.stock) || 0));
        lowItems.push({
          p,
          daysLeft,
          reorderQty,
          outOfStock: (Number(p.stock) || 0) <= 0,
        });
      }
    }
    if (lowItems.length > 0) {
      lowItems.sort((a, b) => Number(b.outOfStock) - Number(a.outOfStock) || a.p.stock - b.p.stock);
      const top = lowItems.slice(0, 3);
      const hasZero = lowItems.some((x) => x.outOfStock);
      const hasUrgentDays = lowItems.some((x) => x.daysLeft !== null && x.daysLeft <= 2);
      const detail = top
        .map((x) => {
          const dayTxt = x.daysLeft !== null ? ` (~${x.daysLeft} ရက်စာ)` : '';
          return `${x.p.name}: ${x.p.stock} ခု${dayTxt} → ပြန်မှာရန် ${x.reorderQty}`;
        })
        .join('၊ ');
      candidates.push({
        dedupeKey: `low_stock:${todayStr}:${lowItems.map((x) => x.p.id).sort().join(',')}`,
        category: 'low_stock',
        priority: hasZero || hasUrgentDays ? 'critical' : 'today',
        title: hasZero
          ? `ပစ္စည်းကုန်နေ/လက်ကျန်နည်း (${lowItems.length} မျိုး)`
          : `လက်ကျန်နည်း သတိပေးချက် (${lowItems.length} မျိုး)`,
        reason: detail + (lowItems.length > 3 ? ` နှင့် အခြား ${lowItems.length - 3} မျိုး` : ''),
        actionText: 'ရောင်းအားကုန်မသွားမီ ပစ္စည်းပြန်ဖြည့်/မှာယူပါ။',
        deepLink: 'stock_low',
        deepLinkLabel: 'လက်ကျန်ကြည့်မည်',
        audience: 'both',
        dateKey: todayStr,
      });
    }
  }

  // 2) Expiry soon / expired (qty & tied cost value)
  if (catOn.expiry) {
    const expired = (state.products || []).filter((p) => {
      if (!p.expiryDate || (Number(p.stock) || 0) <= 0) return false;
      return getExpiryStatus(p.expiryDate, todayStr) === 'expired';
    });
    const expiringSoon = (state.products || []).filter((p) => {
      if (!p.expiryDate || (Number(p.stock) || 0) <= 0) return false;
      const days = getDaysUntilExpiry(p.expiryDate, todayStr);
      return days !== null && days >= 0 && days <= thr.expiryDays;
    });

    if (expired.length > 0) {
      const totalQty = expired.reduce((a, p) => a + Math.max(0, Number(p.stock) || 0), 0);
      const totalVal = expired.reduce(
        (a, p) => a + Math.max(0, Number(p.stock) || 0) * (Number(p.cost) || Number(p.price) || 0),
        0,
      );
      candidates.push({
        dedupeKey: `expiry_expired:${todayStr}:${expired.map((p) => p.id).sort().join(',')}`,
        category: 'expiry',
        priority: 'critical',
        title: `သက်တမ်းကုန်ပြီး ပစ္စည်း ${expired.length} မျိုး`,
        reason: `စုစုပေါင်း ${totalQty} ခု (တန်ဖိုး ${formatKs(totalVal)}) — ${expired
          .slice(0, 2)
          .map((p) => p.name)
          .join('၊ ')}`,
        actionText: 'စင်ပေါ်မှ ချက်ချင်းဖယ်ရှားပြီး စာရင်းထဲမှ လျှော့ပါ။',
        deepLink: 'stock_expired',
        deepLinkLabel: 'သက်တမ်းကုန်ကြည့်',
        audience: 'both',
        dateKey: todayStr,
      });
    }
    if (expiringSoon.length > 0) {
      const totalQty = expiringSoon.reduce((a, p) => a + Math.max(0, Number(p.stock) || 0), 0);
      const totalVal = expiringSoon.reduce(
        (a, p) => a + Math.max(0, Number(p.stock) || 0) * (Number(p.cost) || Number(p.price) || 0),
        0,
      );
      const soonest = expiringSoon
        .map((p) => ({ name: p.name, days: getDaysUntilExpiry(p.expiryDate, todayStr) ?? 999 }))
        .sort((a, b) => a.days - b.days)[0];
      candidates.push({
        dedupeKey: `expiry_soon:${todayStr}:${expiringSoon.map((p) => p.id).sort().join(',')}`,
        category: 'expiry',
        priority: soonest && soonest.days <= 7 ? 'critical' : 'today',
        title: `${thr.expiryDays} ရက်အတွင်း သက်တမ်းကုန်မည် (${expiringSoon.length} မျိုး)`,
        reason: `စုစုပေါင်း ${totalQty} ခု (တန်ဖိုး ${formatKs(totalVal)})၊ အနီးဆုံး: ${soonest.name} (${soonest.days} ရက်)`,
        actionText: 'FEFO အတိုင်း အရင်ရောင်းချပြီး လျှော့ဈေးပရိုမိုးရှင်း ပြုလုပ်ပါ။',
        deepLink: 'stock_expired',
        deepLinkLabel: 'ပစ္စည်းစစ်မည်',
        audience: 'both',
        dateKey: todayStr,
      });
    }
  }

  // 3) Customer debt due / overdue (amount & days) — owner only
  if (catOn.debt) {
    const debtors = (state.customers || []).filter((c) => (Number(c.balance) || 0) > 0);
    if (debtors.length > 0) {
      const totalDebt = debtors.reduce((a, c) => a + (Number(c.balance) || 0), 0);
      const overdue = debtors
        .map((c) => {
          const oldest = getOldestUnpaidDebtDate(c);
          const days = oldest ? daysBetweenDateStr(oldest, todayStr) : 0;
          return { c, days };
        })
        .filter((x) => x.days >= thr.debtOverdueDays)
        .sort((a, b) => b.days - a.days);

      if (overdue.length > 0) {
        const overdueTotal = overdue.reduce((a, x) => a + (Number(x.c.balance) || 0), 0);
        candidates.push({
          dedupeKey: `debt_overdue:${todayStr}:${overdue.map((x) => x.c.id).sort().join(',')}`,
          category: 'debt',
          priority: 'critical',
          title: `ရက်လွန်အကြွေး ${overdue.length} ဦး (${formatKs(overdueTotal)})`,
          reason: `အကြာဆုံး ${overdue[0].c.name}: ${formatKs(overdue[0].c.balance)} (${overdue[0].days} ရက်ကျော်) | စုစုပေါင်းအကြွေး ${formatKs(totalDebt)}`,
          actionText: 'ဖောက်သည်ထံ သတိပေးဆက်သွယ်ပြီး ငွေပြန်ကောက်ခံပါ။',
          deepLink: 'customer',
          deepLinkLabel: 'အကြွေးစာရင်းဖွင့်',
          audience: 'owner',
          dateKey: todayStr,
        });
      } else {
        candidates.push({
          dedupeKey: `debt_due:${todayStr}:${debtors.length}:${totalDebt}`,
          category: 'debt',
          priority: 'today',
          title: `ရရန်ရှိ အကြွေးစာရင်း (${debtors.length} ဦး)`,
          reason: `စုစုပေါင်း ရရန်ရှိငွေ ${formatKs(totalDebt)} (သတ်မှတ်ရက် ${thr.debtOverdueDays} ရက်မကျော်သေး)`,
          actionText: 'အကြွေးစာရင်းကို စစ်ဆေးပြီး ရက်ချိန်းအလိုက် သတိပေးပါ။',
          deepLink: 'customer',
          deepLinkLabel: 'အကြွေးစာရင်းကြည့်',
          audience: 'owner',
          dateKey: todayStr,
        });
      }
    }
  }

  // 4) Cash drawer / shift mismatch variance (both owner & cashier operational)
  if (catOn.shift) {
    const recentClosed = (state.shifts || []).find((sh) => sh.closedAt);
    if (recentClosed && typeof recentClosed.expectedCash === 'number' && typeof recentClosed.actualCash === 'number') {
      const variance = recentClosed.actualCash - recentClosed.expectedCash;
      if (Math.abs(variance) >= thr.shiftVarianceKs) {
        const dir = variance < 0 ? 'လိုငွေ' : 'ပိုငွေ';
        candidates.push({
          dedupeKey: `shift_mismatch:${recentClosed.id}:${variance}`,
          category: 'shift',
          priority: Math.abs(variance) >= thr.shiftVarianceKs * 5 || variance < 0 ? 'critical' : 'today',
          title: `အဆိုင်းငွေသေတ္တာ ကွာဟမှု (${dir})`,
          reason: `မျှော်မှန်း ${formatKs(recentClosed.expectedCash)} / လက်တွေ့ ${formatKs(recentClosed.actualCash)} → ${dir} ${formatKs(Math.abs(variance))}`,
          actionText: 'Pay In/Out မှတ်တမ်းနှင့် ငွေသေတ္တာကို ပြန်လည်စစ်ဆေးပါ။',
          deepLink: 'shift',
          deepLinkLabel: 'အဆိုင်းစစ်မည်',
          audience: 'both',
          dateKey: recentClosed.closedDate || todayStr,
        });
      }
    }
    if (state.activeShift) {
      const openHours = Math.floor((now.getTime() - new Date(state.activeShift.openedAt).getTime()) / 3_600_000);
      if (openHours >= 14) {
        candidates.push({
          dedupeKey: `shift_long_open:${state.activeShift.id}:${todayStr}`,
          category: 'shift',
          priority: 'today',
          title: `အဆိုင်းဖွင့်ထားသည်မှာ ${openHours} နာရီကျော်ပါပြီ`,
          reason: `ဖွင့်ငွေ ${formatKs(state.activeShift.openingCash)} (${state.activeShift.cashierName}) — မပိတ်ရသေးပါ`,
          actionText: 'နေ့စဉ်ငွေသေတ္တာ စာရင်းကိုက်ပြီး အဆိုင်းပိတ်ပါ။',
          deepLink: 'shift',
          deepLinkLabel: 'အဆိုင်းပိတ်မည်',
          audience: 'both',
          dateKey: todayStr,
        });
      }
    }
  }

  // 5) Sync / Backup fail or stale — owner only
  if (catOn.sync_backup) {
    if (ctx.syncStatus === 'error') {
      candidates.push({
        dedupeKey: `sync_fail:${todayStr}:${(ctx.syncErrorMessage || '').slice(0, 40)}`,
        category: 'sync_backup',
        priority: 'critical',
        title: 'Cloud Sync မအောင်မြင်ပါ',
        reason: ctx.syncErrorMessage
          ? `အမှား: ${ctx.syncErrorMessage.slice(0, 120)}`
          : 'Supabase Cloud Backup ချိတ်ဆက်မှု အခက်အခဲဖြစ်နေပါသည်။',
        actionText: 'အင်တာနက်/ချိတ်ဆက်မှုကို စစ်ဆေးပြီး ပြန်လည် Sync ပြုလုပ်ပါ။',
        deepLink: 'sync',
        deepLinkLabel: 'Sync စစ်မည်',
        audience: 'owner',
        dateKey: todayStr,
      });
    } else if (ctx.syncStatus === 'offline') {
      candidates.push({
        dedupeKey: `sync_offline:${todayStr}`,
        category: 'sync_backup',
        priority: 'today',
        title: 'Offline မုဒ်ဖြင့် အလုပ်လုပ်နေပါသည်',
        reason: 'အရောင်းဒေတာများကို စက်ထဲတွင်သာ သိမ်းဆည်းထားပြီး Cloud မတင်ရသေးပါ။',
        actionText: 'လိုင်းပြန်ကောင်းချိန်တွင် Backup/Sync ပြုလုပ်ပါ။',
        deepLink: 'sync',
        deepLinkLabel: 'Sync ကြည့်မည်',
        audience: 'owner',
        dateKey: todayStr,
      });
    }

    const latestBackupIso = [storeMeta.lastBackupExportAt, ctx.lastSyncAt]
      .filter((x): x is string => Boolean(x))
      .sort()
      .pop();
    if (!latestBackupIso) {
      if ((state.sales || []).length > 0) {
        candidates.push({
          dedupeKey: `backup_never:${todayStr}`,
          category: 'sync_backup',
          priority: 'today',
          title: 'Backup မထုတ်ရသေးပါ',
          reason: `လက်ရှိ အရောင်းဘောင်ချာ ${(state.sales || []).length} ခု ရှိနေသော်လည်း Backup မရှိသေးပါ။`,
          actionText: 'Settings → Backup JSON ထုတ်ယူ၍ သိမ်းဆည်းထားပါ။',
          deepLink: 'backup',
          deepLinkLabel: 'Backup ထုတ်မည်',
          audience: 'owner',
          dateKey: todayStr,
        });
      }
    } else {
      const staleHours = Math.floor((now.getTime() - new Date(latestBackupIso).getTime()) / 3_600_000);
      if (staleHours >= thr.backupStaleHours) {
        candidates.push({
          dedupeKey: `backup_stale:${todayStr}:${Math.floor(staleHours / 24)}`,
          category: 'sync_backup',
          priority: staleHours >= thr.backupStaleHours * 2 ? 'critical' : 'today',
          title: `Backup ဟောင်းနေပါပြီ (${staleHours} နာရီကျော်)`,
          reason: `နောက်ဆုံး Backup: ${latestBackupIso.slice(0, 10)} (သတ်မှတ်ချက် ${thr.backupStaleHours} နာရီ)`,
          actionText: 'ဒေတာမဆုံးရှုံးစေရန် Backup အသစ် ထုတ်ယူ/Sync ပြုလုပ်ပါ။',
          deepLink: 'backup',
          deepLinkLabel: 'Backup လုပ်မည်',
          audience: 'owner',
          dateKey: todayStr,
        });
      }
    }
  }

  // 6) Security audit alerts — owner only
  if (catOn.security && Array.isArray(ctx.auditEntries) && ctx.auditEntries.length > 0) {
    const cutoffMs = now.getTime() - 24 * 3_600_000;
    const recentAudits = ctx.auditEntries.filter((a) => {
      const t = new Date(a.timestamp).getTime();
      return !Number.isNaN(t) && t >= cutoffMs;
    });

    const lockouts = recentAudits.filter((a) => a.action === 'auth_lockout');
    const fails = recentAudits.filter((a) => a.action === 'login_fail');
    if (lockouts.length > 0 || fails.length >= 3) {
      const secTitle =
        fails.length === 0 && lockouts.length > 0
          ? `လုံခြုံရေး: အကောင့်ခေတ္တပိတ်မှု (${lockouts.length} ကြိမ်)`
          : `လုံခြုံရေး: PIN မှားယွင်းဝင်ရောက်မှု (${fails.length} ကြိမ်)`;
      candidates.push({
        dedupeKey: `sec_pin_fail:${todayStr}:${lockouts.length}:${fails.length}`,
        category: 'security',
        priority: 'critical',
        title: secTitle,
        reason:
          lockouts.length > 0
            ? fails.length > 0
              ? `24 နာရီအတွင်း Lockout ${lockouts.length} ကြိမ် ဖြစ်ပွားပြီး PIN မှား ${fails.length} ကြိမ် ရှိပါသည်။`
              : `24 နာရီအတွင်း PIN မှားယွင်းမှုကြောင့် Lockout ${lockouts.length} ကြိမ် ဖြစ်ပွားထားပါသည်။`
            : `24 နာရီအတွင်း PIN မှားယွင်းမှု ${fails.length} ကြိမ် တွေ့ရှိရပါသည်။`,
        actionText: 'Audit Log ကို ချက်ချင်းစစ်ဆေးပြီး လိုအပ်ပါက PIN ပြောင်းပါ။',
        deepLink: 'audit',
        deepLinkLabel: 'Audit ကြည့်မည်',
        audience: 'owner',
        dateKey: todayStr,
        auditRefId: (lockouts[0] || fails[0])?.id,
      });
    }

    const cashierVoids = recentAudits.filter(
      (a) =>
        (a.action === 'void_sale' || a.action === 'refund_sale') &&
        (a.actorRole === 'cashier' || a.level === 'warning' || a.level === 'danger'),
    );
    if (cashierVoids.length >= 2) {
      candidates.push({
        dedupeKey: `sec_void_anomaly:${todayStr}:${cashierVoids.length}`,
        category: 'security',
        priority: 'critical',
        title: `Void/Refund မူမမှန်မှု (${cashierVoids.length} ကြိမ်)`,
        reason: `24 နာရီအတွင်း ပယ်ဖျက်/ပြန်အမ်းမှု ${cashierVoids.length} ကြိမ် ရှိနေပါသည်။`,
        actionText: 'ဘောင်ချာများနှင့် ခွင့်ပြုသူမှတ်တမ်းကို စစ်ဆေးပါ။',
        deepLink: 'audit',
        deepLinkLabel: 'Audit စစ်မည်',
        audience: 'owner',
        dateKey: todayStr,
        auditRefId: cashierVoids[0]?.id,
      });
    }

    const sensitiveChanges = recentAudits.filter(
      (a) =>
        a.action === 'backup_export' ||
        a.action === 'backup_import' ||
        a.action === 'role_change' ||
        a.action === 'pin_change',
    );
    if (sensitiveChanges.length > 0) {
      const latest = sensitiveChanges[0];
      candidates.push({
        dedupeKey: `sec_sensitive:${latest.id}`,
        category: 'security',
        priority: latest.action === 'role_change' || latest.action === 'pin_change' ? 'today' : 'info',
        title: 'အရေးကြီး လုံခြုံရေးပြောင်းလဲမှု မှတ်တမ်း',
        reason: `${sensitiveChanges.length} ခု — နောက်ဆုံး: ${latest.detail.slice(0, 90)}`,
        actionText: 'ကိုယ်တိုင်ပြုလုပ်ထားခြင်း ဟုတ်/မဟုတ် Audit တွင် အတည်ပြုပါ။',
        deepLink: 'audit',
        deepLinkLabel: 'Audit ဖွင့်မည်',
        audience: 'owner',
        dateKey: todayStr,
        auditRefId: latest.id,
      });
    }
  }

  // 7) Sales anomaly vs 7-day average, payment shift, margin drop — owner only
  if (catOn.sales_anomaly) {
    const todayBreakdown = computeDailyClosingBreakdown(state.sales || [], todayStr);
    const prevRevs: number[] = [];
    const prevMargins: number[] = [];
    const prevCashShares: number[] = [];
    for (let i = 1; i <= 7; i += 1) {
      const d = addDaysStr(todayStr, -i);
      const b = computeDailyClosingBreakdown(state.sales || [], d);
      if (b.orders > 0 && b.totalRevenue > 0) {
        prevRevs.push(b.totalRevenue);
        prevMargins.push((b.totalProfit / b.totalRevenue) * 100);
        prevCashShares.push((b.byMethod.Cash.total / b.totalRevenue) * 100);
      }
    }
    if (prevRevs.length >= 2 && todayBreakdown.orders > 0) {
      const avgRev = prevRevs.reduce((a, b) => a + b, 0) / prevRevs.length;
      const pctDiff = avgRev > 0 ? ((todayBreakdown.totalRevenue - avgRev) / avgRev) * 100 : 0;
      if (pctDiff <= -thr.salesDropPct) {
        candidates.push({
          dedupeKey: `sales_drop:${todayStr}`,
          category: 'sales_anomaly',
          priority: 'today',
          title: `ဒီနေ့အရောင်း ပျမ်းမျှထက် ${Math.abs(Math.round(pctDiff))}% ကျဆင်းနေ`,
          reason: `ဒီနေ့ ${formatKs(todayBreakdown.totalRevenue)} vs ပျမ်းမျှ ${formatKs(avgRev)} (${prevRevs.length} ရက်ပျမ်းမျှ)`,
          actionText: 'အရောင်းရဆုံး ပစ္စည်းလက်ကျန်နှင့် ပရိုမိုးရှင်းများကို စစ်ဆေးပါ။',
          deepLink: 'report',
          deepLinkLabel: 'အစီရင်ခံစာကြည့်',
          audience: 'owner',
          dateKey: todayStr,
        });
      } else if (pctDiff >= thr.salesSpikePct) {
        candidates.push({
          dedupeKey: `sales_spike:${todayStr}`,
          category: 'sales_anomaly',
          priority: 'info',
          title: `ဒီနေ့အရောင်း ပျမ်းမျှထက် ${Math.round(pctDiff)}% မြင့်တက်နေ`,
          reason: `ဒီနေ့ ${formatKs(todayBreakdown.totalRevenue)} vs ပျမ်းမျှ ${formatKs(avgRev)} (${todayBreakdown.orders} ဘောင်ချာ)`,
          actionText: 'ရောင်းအားကောင်းနေသော ပစ္စည်းများ လက်ကျန်လုံလောက်မှုကို စစ်ဆေးပါ။',
          deepLink: 'report',
          deepLinkLabel: 'ရောင်းအားကြည့်',
          audience: 'owner',
          dateKey: todayStr,
        });
      }

      const avgMargin = prevMargins.reduce((a, b) => a + b, 0) / prevMargins.length;
      const todayMargin =
        todayBreakdown.totalRevenue > 0
          ? (todayBreakdown.totalProfit / todayBreakdown.totalRevenue) * 100
          : 0;
      if (avgMargin - todayMargin >= thr.marginDropPct) {
        candidates.push({
          dedupeKey: `margin_drop:${todayStr}`,
          category: 'sales_anomaly',
          priority: 'today',
          title: `အမြတ်ရာခိုင်နှုန်း ${(avgMargin - todayMargin).toFixed(1)}% ကျဆင်း`,
          reason: `ဒီနေ့ ${todayMargin.toFixed(1)}% (${formatKs(todayBreakdown.totalProfit)}) vs ပျမ်းမျှ ${avgMargin.toFixed(1)}%`,
          actionText: 'လျှော့ဈေးပမာဏနှင့် ဝယ်ဈေးအပြောင်းအလဲကို ပြန်စစ်ပါ။',
          deepLink: 'report',
          deepLinkLabel: 'အမြတ်စစ်မည်',
          audience: 'owner',
          dateKey: todayStr,
        });
      }

      const avgCashShare = prevCashShares.reduce((a, b) => a + b, 0) / prevCashShares.length;
      const todayCashShare =
        todayBreakdown.totalRevenue > 0
          ? (todayBreakdown.byMethod.Cash.total / todayBreakdown.totalRevenue) * 100
          : 0;
      if (Math.abs(todayCashShare - avgCashShare) >= 25) {
        candidates.push({
          dedupeKey: `payment_shift:${todayStr}`,
          category: 'sales_anomaly',
          priority: 'info',
          title: 'ငွေပေးချေမှု အချိုးအစား ပြောင်းလဲ',
          reason: `Cash အချိုး ${todayCashShare.toFixed(0)}% (ပျမ်းမျှ ${avgCashShare.toFixed(0)}%) | KPay ${formatKs(todayBreakdown.byMethod.KPay.total)} · Wave ${formatKs(todayBreakdown.byMethod.WavePay.total)}`,
          actionText: 'ငွေသေတ္တာနှင့် KPay/WavePay လက်ကျန်ကို ညှိစစ်ပါ။',
          deepLink: 'report',
          deepLinkLabel: 'Payment ကြည့်မည်',
          audience: 'owner',
          dateKey: todayStr,
        });
      }
    }

    // Discount anomaly check on today's completed bills
    const todayCompleted = (state.sales || []).filter(
      (s) => s.date === todayStr && s.status !== 'voided',
    );
    const highDiscBills = todayCompleted.filter(
      (s) => s.subtotal > 0 && (s.discount || 0) / s.subtotal >= 0.2,
    );
    if (highDiscBills.length > 0) {
      candidates.push({
        dedupeKey: `discount_anomaly:${todayStr}:${highDiscBills.length}`,
        category: 'security',
        priority: 'today',
        title: `လျှော့ဈေးများသော ဘောင်ချာ ${highDiscBills.length} ခု`,
        reason: `20% နှင့်အထက် လျှော့ပေးထားသော ဘောင်ချာ (${highDiscBills.map((s) => s.invoiceNo).slice(0, 2).join('၊ ')})`,
        actionText: 'လျှော့ဈေးပေးရသည့် အကြောင်းအရင်းကို စစ်ဆေးပါ။',
        deepLink: 'audit',
        deepLinkLabel: 'ဘောင်ချာ/Audit ကြည့်',
        audience: 'owner',
        dateKey: todayStr,
      });
    }
  }

  // 8) Dead stock tied value — owner only
  if (catOn.dead_stock) {
    const deadItems = (state.products || []).filter((p) => {
      if ((Number(p.stock) || 0) <= 0) return false;
      const vel = velocities.get(p.id);
      if (!vel || !vel.lastSoldDate) {
        if (!p.purchaseDate) return false;
        return daysBetweenDateStr(p.purchaseDate, todayStr) >= thr.deadStockDays;
      }
      return daysBetweenDateStr(vel.lastSoldDate, todayStr) >= thr.deadStockDays;
    });
    if (deadItems.length > 0) {
      const tiedValue = deadItems.reduce(
        (a, p) => a + Math.max(0, Number(p.stock) || 0) * (Number(p.cost) || 0),
        0,
      );
      if (tiedValue > 0) {
        candidates.push({
          dedupeKey: `dead_stock:${todayStr}:${deadItems.length}`,
          category: 'dead_stock',
          priority: 'info',
          title: `မရောင်းရသေးသော ကုန်စတော့ ${deadItems.length} မျိုး`,
          reason: `${thr.deadStockDays} ရက်အတွင်း အရောင်းမရှိ — ပိတ်မိနေသောတန်ဖိုး ${formatKs(tiedValue)} (${deadItems.slice(0, 2).map((p) => p.name).join('၊ ')})`,
          actionText: 'အတွဲလိုက်/လျှော့ဈေး ပရိုမိုးရှင်းဖြင့် ငွေပြန်ဖော်ပါ။',
          deepLink: 'stock',
          deepLinkLabel: 'ကုန်စတော့ကြည့်',
          audience: 'owner',
          dateKey: todayStr,
        });
      }
    }
  }

  // 9) Restock velocity forecast — owner only
  if (catOn.restock_forecast) {
    const fastRunners = (state.products || [])
      .map((p) => {
        const vel = velocities.get(p.id);
        if (!vel || vel.avgDaily <= 0 || isLowStock(p)) return null;
        const daysLeft = Math.floor((Number(p.stock) || 0) / vel.avgDaily);
        if (daysLeft <= 14 && daysLeft > thr.lowStockDays) {
          return { p, daysLeft, avgDaily: vel.avgDaily, need: Math.ceil(vel.avgDaily * 14) };
        }
        return null;
      })
      .filter((x): x is NonNullable<typeof x> => Boolean(x))
      .sort((a, b) => a.daysLeft - b.daysLeft);

    if (fastRunners.length > 0) {
      const top = fastRunners[0];
      candidates.push({
        dedupeKey: `restock_forecast:${todayStr}:${top.p.id}`,
        category: 'restock_forecast',
        priority: 'info',
        title: `ကြိုတင်ပြန်မှာရန် ခန့်မှန်း (${fastRunners.length} မျိုး)`,
        reason: `${top.p.name}: ပျမ်းမျှ ${top.avgDaily.toFixed(1)} ခု/ရက် → ~${top.daysLeft} ရက်အတွင်း ကုန်နိုင် (၂ ပတ်စာ ${top.need} ခု)`,
        actionText: 'ပေးသွင်းသူထံ ကြိုတင်အော်ဒါတင်ရန် ပြင်ဆင်ပါ။',
        deepLink: 'stock',
        deepLinkLabel: 'ပစ္စည်းကြည့်မည်',
        audience: 'owner',
        dateKey: todayStr,
      });
    }
  }

  return candidates;
}

export function mergeNotificationCandidates(
  store: NotificationStore,
  candidates: CandidateNotification[],
  now: Date = new Date(),
): { next: NotificationStore; addedCount: number } {
  const nowMs = now.getTime();
  const todayStr = getTodayStr(now);
  const cooldownMs = Math.max(1, store.settings.thresholds.cooldownMinutes) * 60_000;
  const maxDailyInfo = Math.max(1, store.settings.thresholds.maxDailyInfo);

  const items = store.items.map((it) => ({ ...it }));
  const lastTriggeredByKey = { ...store.lastTriggeredByKey };
  let addedCount = 0;

  let currentDailyInfoCount = items.filter(
    (it) => it.priority === 'info' && it.dateKey === todayStr && !it.dismissed,
  ).length;

  for (const cand of candidates) {
    // Check quiet hours suppression (only critical security/sync bypass if owner enabled)
    if (!canDeliverDuringQuietHours(cand, store.settings, now)) {
      continue;
    }

    // Dedupe: existing active item with same key -> update text in place without duplicating or resetting read/snooze
    const existing = items.find((it) => it.dedupeKey === cand.dedupeKey);
    if (existing) {
      existing.title = cand.title;
      existing.reason = cand.reason;
      existing.actionText = cand.actionText;
      existing.priority = cand.priority;
      continue;
    }

    // Cooldown check per dedupeKey
    const lastTs = lastTriggeredByKey[cand.dedupeKey] || 0;
    if (lastTs && nowMs - lastTs < cooldownMs) {
      continue;
    }

    // Daily info cap anti-spam
    if (cand.priority === 'info' && currentDailyInfoCount >= maxDailyInfo) {
      continue;
    }

    const newItem: NotificationItem = {
      ...cand,
      id: `ntf_${nowMs.toString(36)}_${Math.random().toString(36).slice(2, 7)}`,
      createdAt: now.toISOString(),
      read: false,
      dismissed: false,
      snoozedUntilMs: 0,
    };
    items.unshift(newItem);
    lastTriggeredByKey[cand.dedupeKey] = nowMs;
    addedCount += 1;
    if (cand.priority === 'info') currentDailyInfoCount += 1;
  }

  return {
    next: {
      ...store,
      items: items.slice(0, MAX_NOTIFICATIONS),
      lastTriggeredByKey,
    },
    addedCount,
  };
}

export const PRIORITY_RANK: Record<NotificationPriority, number> = {
  critical: 0,
  today: 1,
  info: 2,
};

export function getVisibleNotifications(
  store: NotificationStore,
  role: Account['role'] | null | undefined,
  filter: 'all' | NotificationPriority = 'all',
  nowMs: number = Date.now(),
): NotificationItem[] {
  return (store.items || [])
    .filter((it) => {
      if (it.dismissed) return false;
      if (it.snoozedUntilMs && it.snoozedUntilMs > nowMs) return false;
      if (!canRoleViewNotification(role, it)) return false;
      if (filter !== 'all' && it.priority !== filter) return false;
      return true;
    })
    .sort((a, b) => {
      const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
      if (pDiff !== 0) return pDiff;
      return new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime();
    });
}

export function getUnreadNotificationCount(
  store: NotificationStore,
  role: Account['role'] | null | undefined,
  nowMs: number = Date.now(),
): number {
  return getVisibleNotifications(store, role, 'all', nowMs).filter((it) => !it.read).length;
}

export function groupNotificationsByPriorityAndDate(
  items: NotificationItem[],
): Array<{ priority: NotificationPriority; dateKey: string; items: NotificationItem[] }> {
  const buckets = new Map<string, { priority: NotificationPriority; dateKey: string; items: NotificationItem[] }>();
  for (const it of items) {
    const key = `${it.priority}|${it.dateKey}`;
    let b = buckets.get(key);
    if (!b) {
      b = { priority: it.priority, dateKey: it.dateKey, items: [] };
      buckets.set(key, b);
    }
    b.items.push(it);
  }
  return Array.from(buckets.values()).sort((a, b) => {
    const pDiff = PRIORITY_RANK[a.priority] - PRIORITY_RANK[b.priority];
    if (pDiff !== 0) return pDiff;
    return b.dateKey.localeCompare(a.dateKey);
  });
}

export function markNotificationRead(
  store: NotificationStore,
  id: string,
  read: boolean,
): NotificationStore {
  return {
    ...store,
    items: store.items.map((it) => (it.id === id ? { ...it, read } : it)),
  };
}

export function markAllVisibleRead(
  store: NotificationStore,
  role: Account['role'] | null | undefined,
  nowMs: number = Date.now(),
): NotificationStore {
  const visibleIds = new Set(getVisibleNotifications(store, role, 'all', nowMs).map((x) => x.id));
  return {
    ...store,
    items: store.items.map((it) => (visibleIds.has(it.id) ? { ...it, read: true } : it)),
  };
}

export function dismissNotification(store: NotificationStore, id: string): NotificationStore {
  return {
    ...store,
    items: store.items.map((it) => (it.id === id ? { ...it, dismissed: true, read: true } : it)),
  };
}

export function snoozeNotification(
  store: NotificationStore,
  id: string,
  durationMs: number,
  nowMs: number = Date.now(),
): NotificationStore {
  const until = nowMs + Math.max(60_000, durationMs);
  return {
    ...store,
    items: store.items.map((it) =>
      it.id === id ? { ...it, snoozedUntilMs: until, read: true } : it,
    ),
  };
}

export function clearReadNotifications(
  store: NotificationStore,
  role: Account['role'] | null | undefined,
): NotificationStore {
  return {
    ...store,
    items: store.items.filter((it) => {
      if (!canRoleViewNotification(role, it)) return true;
      return !it.read || it.dismissed;
    }),
  };
}

// ==================== SAFE AGGREGATE-ONLY AI DAILY SUMMARY ====================

export interface SafeDailySummaryAggregate {
  period: 'morning' | 'evening';
  dateKey: string;
  revenue: number;
  profit: number;
  expenses: number;
  netProfit: number;
  bills: number;
  yesterdayRevenue: number;
  revChangePct: number | null;
  bestSellerName: string;
  bestSellerQty: number;
  cashTotal: number;
  kpayTotal: number;
  waveTotal: number;
  creditTotal: number;
  lowStockCount: number;
  expiredCount: number;
  debtTotal: number;
  debtCustomerCount: number;
}

export function buildSafeDailySummaryAggregate(
  state: Pick<PosState, 'sales' | 'expenses' | 'products' | 'customers'>,
  period: 'morning' | 'evening',
  now: Date = new Date(),
): SafeDailySummaryAggregate {
  const todayStr = getTodayStr(now);
  const yesterdayStr = addDaysStr(todayStr, -1);
  // Morning summary reviews yesterday's closing + today's risks; Evening reviews today's full sales
  const targetDate = period === 'morning' ? yesterdayStr : todayStr;
  const compareDate = addDaysStr(targetDate, -1);

  const cur = computeDailyClosingBreakdown(state.sales || [], targetDate);
  const prev = computeDailyClosingBreakdown(state.sales || [], compareDate);

  const dayExpenses = (state.expenses || [])
    .filter((e: Expense) => e.date === targetDate)
    .reduce((a, e) => a + (Number(e.amount) || 0), 0);

  const productQty = new Map<string, { name: string; qty: number }>();
  for (const s of state.sales || []) {
    if (s.date !== targetDate || s.status === 'voided') continue;
    for (const it of s.items || []) {
      const rec = productQty.get(it.productId) || { name: it.name, qty: 0 };
      rec.qty += Number(it.qty) || 0;
      productQty.set(it.productId, rec);
    }
  }
  const best = Array.from(productQty.values()).sort((a, b) => b.qty - a.qty)[0];
  const lowStockCount = (state.products || []).filter((p) => isLowStock(p)).length;
  const expiredCount = (state.products || []).filter(
    (p) => p.expiryDate && (Number(p.stock) || 0) > 0 && getExpiryStatus(p.expiryDate, todayStr) === 'expired',
  ).length;
  const debtors = (state.customers || []).filter((c) => (Number(c.balance) || 0) > 0);
  const debtTotal = debtors.reduce((a, c) => a + (Number(c.balance) || 0), 0);

  const revChangePct =
    prev.totalRevenue > 0
      ? Math.round(((cur.totalRevenue - prev.totalRevenue) / prev.totalRevenue) * 100)
      : null;

  return {
    period,
    dateKey: targetDate,
    revenue: cur.totalRevenue,
    profit: cur.totalProfit,
    expenses: dayExpenses,
    netProfit: cur.totalProfit - dayExpenses,
    bills: cur.orders,
    yesterdayRevenue: prev.totalRevenue,
    revChangePct,
    bestSellerName: best ? best.name : 'မရှိသေးပါ',
    bestSellerQty: best ? best.qty : 0,
    cashTotal: cur.byMethod.Cash.total,
    kpayTotal: cur.byMethod.KPay.total,
    waveTotal: cur.byMethod.WavePay.total,
    creditTotal: cur.byMethod.Credit.total,
    lowStockCount,
    expiredCount,
    debtTotal,
    debtCustomerCount: debtors.length,
  };
}

export function buildSafeAiSummaryPrompt(agg: SafeDailySummaryAggregate): string {
  // Aggregate metrics ONLY — strictly NO phone numbers, PINs, hashes, keys, or customer PII
  const safePayload = {
    period: agg.period,
    date: agg.dateKey,
    revenueKs: agg.revenue,
    profitKs: agg.profit,
    expensesKs: agg.expenses,
    netProfitKs: agg.netProfit,
    bills: agg.bills,
    previousDayRevenueKs: agg.yesterdayRevenue,
    revenueChangePct: agg.revChangePct,
    bestSeller: { name: agg.bestSellerName, qty: agg.bestSellerQty },
    paymentsKs: {
      cash: agg.cashTotal,
      kpay: agg.kpayTotal,
      wavepay: agg.waveTotal,
      credit: agg.creditTotal,
    },
    risks: {
      lowStockItems: agg.lowStockCount,
      expiredItems: agg.expiredCount,
      debtCustomers: agg.debtCustomerCount,
      debtTotalKs: agg.debtTotal,
    },
  };
  return `အောက်ပါ ဆိုင်စုစုပေါင်းအကျဉ်းဒေတာ (aggregate only) ကို အခြေခံ၍ သဘာဝကျပြီး တိုတိုတုတ်တုတ် လက်တွေ့အသုံးဝင်သော မြန်မာဘာသာ နေ့စဉ်အကျဉ်းချုပ် (အရောင်း၊ အမြတ်၊ အန္တရာယ်၊ လုပ်ဆောင်ရန်အချက် ၂-၃ ချက်) ရေးပေးပါ။\n${JSON.stringify(safePayload)}`;
}

export function buildDeterministicDailySummary(
  agg: SafeDailySummaryAggregate,
  now: Date = new Date(),
): DailySummarySnapshot {
  const periodLabel = agg.period === 'morning' ? 'နံနက်ပိုင်း အကျဉ်းချုပ် (မနေ့က)' : 'ညနေပိုင်း အကျဉ်းချုပ် (ဒီနေ့)';
  const vsLine =
    agg.revChangePct === null
      ? `ယခင်ရက်အရောင်း: ${formatKs(agg.yesterdayRevenue)}`
      : agg.revChangePct >= 0
        ? `ယခင်ရက်ထက် +${agg.revChangePct}% တက် (${formatKs(agg.yesterdayRevenue)} မှ)`
        : `ယခင်ရက်ထက် ${agg.revChangePct}% ကျ (${formatKs(agg.yesterdayRevenue)} မှ)`;
  const risks: string[] = [];
  if (agg.expiredCount > 0) risks.push(`သက်တမ်းကုန် ${agg.expiredCount} မျိုး`);
  if (agg.lowStockCount > 0) risks.push(`လက်ကျန်နည်း ${agg.lowStockCount} မျိုး`);
  if (agg.debtTotal > 0) risks.push(`အကြွေးရရန်ရှိ ${formatKs(agg.debtTotal)} (${agg.debtCustomerCount} ဦး)`);

  const actions: string[] = [];
  if (agg.expiredCount > 0) actions.push('သက်တမ်းကုန်ပစ္စည်းများကို စင်ပေါ်မှ ဖယ်ရှားပါ');
  if (agg.lowStockCount > 0) actions.push('လက်ကျန်နည်းပစ္စည်းများ ပြန်မှာရန် စီစဉ်ပါ');
  if (agg.debtTotal > 0) actions.push('အကြွေးစာရင်း ပြန်ကောက်ခံရန် သတိပေးပါ');
  if (actions.length === 0) actions.push('လက်ရှိလည်ပတ်မှု ကောင်းမွန်နေပါသည် — အရောင်းရဆုံးပစ္စည်းလက်ကျန်ကို ဆက်ထိန်းပါ');

  const text = [
    `• အရောင်း: ${formatKs(agg.revenue)} (${agg.bills} ဘောင်ချာ) | ${vsLine}`,
    `• အမြတ်: ${formatKs(agg.profit)} (အသုံးစရိတ် ${formatKs(agg.expenses)} → အသားတင် ${formatKs(agg.netProfit)})`,
    `• အရောင်းရဆုံး: ${agg.bestSellerName}${agg.bestSellerQty > 0 ? ` (${agg.bestSellerQty} ခု)` : ''}`,
    `• ငွေပေးချေမှု: Cash ${formatKs(agg.cashTotal)} · KPay ${formatKs(agg.kpayTotal)} · Wave ${formatKs(agg.waveTotal)} · Credit ${formatKs(agg.creditTotal)}`,
    `• သတိပြုရန်: ${risks.length > 0 ? risks.join('၊ ') : 'လက်ရှိ အန္တရာယ်မရှိပါ'}`,
    `• လုပ်ဆောင်ရန်: ${actions.join('၊ ')}`,
  ].join('\n');

  return {
    period: agg.period,
    dateKey: agg.dateKey,
    generatedAt: now.toISOString(),
    source: 'deterministic',
    title: `${periodLabel} — ${agg.dateKey}`,
    text,
    metrics: {
      revenue: agg.revenue,
      profit: agg.profit,
      bills: agg.bills,
      yesterdayRevenue: agg.yesterdayRevenue,
      bestSellerName: agg.bestSellerName,
      bestSellerQty: agg.bestSellerQty,
      cashTotal: agg.cashTotal,
      kpayTotal: agg.kpayTotal,
      waveTotal: agg.waveTotal,
      creditTotal: agg.creditTotal,
      riskCount: risks.length,
    },
  };
}

export function getSuggestedSummaryPeriod(
  settings: NotificationSettings,
  now: Date = new Date(),
): 'morning' | 'evening' {
  const curMin = now.getHours() * 60 + now.getMinutes();
  const eveningMin = parseMinutesOfDay(settings.eveningSummaryTime);
  const midday = Math.min(eveningMin, 15 * 60);
  return curMin < midday ? 'morning' : 'evening';
}

export function sanitizeShiftVarianceCheck(shift: ShiftRecord | null | undefined): number {
  if (!shift || typeof shift.expectedCash !== 'number' || typeof shift.actualCash !== 'number') {
    return 0;
  }
  return shift.actualCash - shift.expectedCash;
}
