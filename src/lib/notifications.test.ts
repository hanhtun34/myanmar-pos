import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildDeterministicDailySummary,
  buildSafeAiSummaryPrompt,
  buildSafeDailySummaryAggregate,
  canDeliverDuringQuietHours,
  canRoleAccessDeepLink,
  canRoleViewNotification,
  clearReadNotifications,
  createDefaultNotificationSettings,
  createEmptyNotificationStore,
  dismissNotification,
  DUMMY_NOTIFICATION_STORAGE_KEY,
  evaluateDeterministicNotifications,
  getNotificationStorageKey,
  getUnreadNotificationCount,
  getVisibleNotifications,
  groupNotificationsByPriorityAndDate,
  hydrateNotificationStore,
  isInQuietHours,
  markAllVisibleRead,
  markNotificationRead,
  mergeNotificationCandidates,
  NOTIFICATION_STORAGE_KEY,
  snoozeNotification,
} from './notifications';
import { DUMMY_STORAGE_KEY, NORMAL_STORAGE_KEY } from './posCore';
import type { Customer, Product, Sale, ShiftRecord } from './posTypes';
import type { AuditLogEntry } from './security';

const NOW = new Date('2026-12-29T10:30:00');
const TODAY = '2026-12-29';

function makeSale(overrides: Partial<Sale> = {}): Sale {
  return {
    id: 's_' + Math.random().toString(36).slice(2, 7),
    invoiceNo: 'INV-261229-001',
    date: TODAY,
    timestamp: NOW.toISOString(),
    items: [
      {
        productId: 'p_fast',
        name: 'ကော်ဖီထုပ်',
        category: 'အချိုရည်',
        icon: '',
        image: '',
        price: 3000,
        cost: 2000,
        qty: 5,
        unitMode: 'base',
        baseUnitsUsed: 5,
        hasPack: false,
        packLabel: '',
        lineTotal: 15000,
      },
    ],
    subtotal: 15000,
    discount: 0,
    total: 15000,
    totalCost: 10000,
    profit: 5000,
    paymentMethod: 'Cash',
    received: 15000,
    change: 0,
    status: 'completed',
    ...overrides,
  };
}

function makeFixtures() {
  const products: Product[] = [
    {
      id: 'p_low',
      name: 'ဆန် (2kg)',
      category: 'အခြေခံ',
      cost: 4000,
      price: 5000,
      stock: 2,
      lowStock: 5,
      purchaseDate: '2026-12-20',
    },
    {
      id: 'p_exp',
      name: 'နို့ဘူး',
      category: 'အချိုရည်',
      cost: 1200,
      price: 1800,
      stock: 4,
      lowStock: 2,
      expiryDate: '2026-12-25', // expired 4 days ago
    },
    {
      id: 'p_soon',
      name: 'ပေါင်မုန့်',
      category: 'မုန့်',
      cost: 800,
      price: 1200,
      stock: 10,
      lowStock: 3,
      expiryDate: '2027-01-03', // 5 days left -> critical
    },
    {
      id: 'p_dead',
      name: 'ထီးဟောင်း',
      category: 'အထွေထွေ',
      cost: 6000,
      price: 9000,
      stock: 5,
      lowStock: 1,
      purchaseDate: '2026-10-01', // > 21 days old with no sales
    },
    {
      id: 'p_fast',
      name: 'ကော်ဖီထုပ်',
      category: 'အချိုရည်',
      cost: 2000,
      price: 3000,
      stock: 30, // avg daily 20/7 = 2.86 => ~10 days left (>7, <=14)
      lowStock: 3,
      purchaseDate: '2026-12-20',
    },
  ];

  const customers: Customer[] = [
    {
      id: 'c_overdue',
      name: 'ဦးမောင်',
      phone: '09999888777',
      balance: 45000,
      history: [{ date: '2026-12-01', type: 'debt', amount: 45000, note: 'အကြွေး' }],
    },
  ];

  const shifts: ShiftRecord[] = [
    {
      id: 'sh_1',
      openedAt: '2026-12-28T08:00:00',
      closedAt: '2026-12-28T20:00:00',
      closedDate: '2026-12-28',
      openingCash: 50000,
      cashierName: 'Cashier',
      moves: [],
      expectedCash: 100000,
      actualCash: 95000, // -5000 shortage -> critical
    },
  ];

  const sales: Sale[] = [
    // Previous 3 days with higher revenue and margin (avg 100,000/day, 40% margin, 100% Cash)
    makeSale({ id: 's_d1', date: '2026-12-26', subtotal: 100000, total: 100000, totalCost: 60000, profit: 40000, paymentMethod: 'Cash' }),
    makeSale({ id: 's_d2', date: '2026-12-27', subtotal: 100000, total: 100000, totalCost: 60000, profit: 40000, paymentMethod: 'Cash' }),
    makeSale({ id: 's_d3', date: '2026-12-28', subtotal: 100000, total: 100000, totalCost: 60000, profit: 40000, paymentMethod: 'Cash' }),
    // Today drop + margin drop + payment shift to KPay + high discount
    makeSale({
      id: 's_today',
      invoiceNo: 'INV-261229-009',
      date: TODAY,
      subtotal: 60000,
      discount: 15000, // 25% discount
      total: 45000,
      totalCost: 35000,
      profit: 10000, // ~22.2% margin vs 40%
      paymentMethod: 'KPay',
    }),
  ];

  const auditEntries: AuditLogEntry[] = [
    {
      id: 'aud_lock',
      timestamp: '2026-12-29T09:00:00',
      actor: 'guest',
      actorRole: 'system',
      action: 'auth_lockout',
      detail: 'PIN မှား ၅ ကြိမ်',
      level: 'danger',
    },
    {
      id: 'aud_f1',
      timestamp: '2026-12-29T08:55:00',
      actor: 'guest',
      actorRole: 'system',
      action: 'login_fail',
      detail: 'PIN မှား',
      level: 'warning',
    },
    {
      id: 'aud_f2',
      timestamp: '2026-12-29T08:56:00',
      actor: 'guest',
      actorRole: 'system',
      action: 'login_fail',
      detail: 'PIN မှား',
      level: 'warning',
    },
    {
      id: 'aud_f3',
      timestamp: '2026-12-29T08:57:00',
      actor: 'guest',
      actorRole: 'system',
      action: 'login_fail',
      detail: 'PIN မှား',
      level: 'warning',
    },
    {
      id: 'aud_v1',
      timestamp: '2026-12-29T09:10:00',
      actor: 'cashier1',
      actorRole: 'cashier',
      action: 'void_sale',
      detail: 'ဘောင်ချာ INV-1 Void',
      level: 'warning',
    },
    {
      id: 'aud_v2',
      timestamp: '2026-12-29T09:20:00',
      actor: 'cashier1',
      actorRole: 'cashier',
      action: 'refund_sale',
      detail: 'ဘောင်ချာ INV-2 Refund',
      level: 'warning',
    },
    {
      id: 'aud_bk',
      timestamp: '2026-12-29T09:30:00',
      actor: 'owner',
      actorRole: 'owner',
      action: 'backup_export',
      detail: 'Backup JSON ထုတ်ယူသည်',
      level: 'info',
    },
  ];

  return { products, customers, shifts, sales, expenses: [], activeShift: null, auditEntries };
}

test('notification storage key isolates dummy namespace from normal shop storage', () => {
  assert.equal(getNotificationStorageKey(NORMAL_STORAGE_KEY), NOTIFICATION_STORAGE_KEY);
  assert.equal(getNotificationStorageKey(DUMMY_STORAGE_KEY), DUMMY_NOTIFICATION_STORAGE_KEY);
  assert.notEqual(NOTIFICATION_STORAGE_KEY, DUMMY_NOTIFICATION_STORAGE_KEY);
});

test('all deterministic triggers fire with exact numbers and proper priorities', () => {
  const fx = makeFixtures();
  const settings = createDefaultNotificationSettings();
  const cands = evaluateDeterministicNotifications(
    fx,
    settings,
    { lastBackupExportAt: '2026-12-25T00:00:00Z' }, // stale > 48h
    { now: NOW, syncStatus: 'error', syncErrorMessage: 'Network timeout', auditEntries: fx.auditEntries },
  );

  const byKeyPrefix = (prefix: string) => cands.find((c) => c.dedupeKey.startsWith(prefix));
  assert.ok(byKeyPrefix('low_stock:'), 'low_stock should fire');
  assert.ok(byKeyPrefix('expiry_expired:'), 'expired should fire');
  assert.ok(byKeyPrefix('expiry_soon:'), 'expiring soon should fire');
  assert.ok(byKeyPrefix('debt_overdue:'), 'overdue debt should fire');
  assert.equal(byKeyPrefix('debt_overdue:')?.priority, 'critical');
  assert.match(byKeyPrefix('debt_overdue:')?.reason || '', /45,000 Ks/);
  assert.ok(byKeyPrefix('shift_mismatch:'), 'shift mismatch should fire');
  assert.match(byKeyPrefix('shift_mismatch:')?.reason || '', /5,000 Ks/);
  assert.ok(byKeyPrefix('sync_fail:'), 'sync_fail should fire');
  assert.ok(byKeyPrefix('backup_stale:'), 'backup_stale should fire');
  assert.ok(byKeyPrefix('sec_pin_fail:'), 'security pin fail/lockout should fire');
  assert.ok(byKeyPrefix('sec_void_anomaly:'), 'void anomaly should fire');
  assert.ok(byKeyPrefix('sec_sensitive:'), 'backup export audit should fire');
  assert.ok(byKeyPrefix('sales_drop:'), 'sales drop anomaly should fire');
  assert.ok(byKeyPrefix('margin_drop:'), 'margin drop anomaly should fire');
  assert.ok(byKeyPrefix('payment_shift:'), 'payment shift should fire');
  assert.ok(byKeyPrefix('discount_anomaly:'), 'discount anomaly should fire');
  assert.ok(byKeyPrefix('dead_stock:'), 'dead stock tied value should fire');
  assert.match(byKeyPrefix('dead_stock:')?.reason || '', /30,000 Ks/);
  assert.ok(byKeyPrefix('restock_forecast:'), 'restock forecast should fire');
});

test('role-based logic strictly isolates owner vs cashier notifications and deep links', () => {
  const fx = makeFixtures();
  const settings = createDefaultNotificationSettings();
  const cands = evaluateDeterministicNotifications(
    fx,
    settings,
    { lastBackupExportAt: null },
    { now: NOW, syncStatus: 'error', auditEntries: fx.auditEntries },
  );
  const { next } = mergeNotificationCandidates(createEmptyNotificationStore(), cands, NOW);

  const ownerItems = getVisibleNotifications(next, 'owner', 'all', NOW.getTime());
  const cashierItems = getVisibleNotifications(next, 'cashier', 'all', NOW.getTime());

  assert.ok(ownerItems.length > cashierItems.length);
  for (const it of cashierItems) {
    assert.ok(['low_stock', 'expiry', 'shift'].includes(it.category), `Cashier must not see ${it.category}`);
    assert.equal(canRoleViewNotification('cashier', it), true);
  }
  assert.equal(canRoleAccessDeepLink('cashier', 'audit'), false);
  assert.equal(canRoleAccessDeepLink('cashier', 'backup'), false);
  assert.equal(canRoleAccessDeepLink('cashier', 'sync'), false);
  assert.equal(canRoleAccessDeepLink('cashier', 'report'), false);
  assert.equal(canRoleAccessDeepLink('cashier', 'customer'), false);
  assert.equal(canRoleAccessDeepLink('cashier', 'stock_low'), true);
  assert.equal(canRoleAccessDeepLink('cashier', 'shift'), true);
  assert.equal(canRoleAccessDeepLink('owner', 'audit'), true);
});

test('dedupe, cooldown, max daily info cap, quiet hours, and critical bypass work properly', () => {
  const settings = createDefaultNotificationSettings();
  settings.thresholds.maxDailyInfo = 2;
  settings.thresholds.cooldownMinutes = 60;
  let store = { ...createEmptyNotificationStore(), settings };

  const cands = [
    {
      dedupeKey: 'k1',
      category: 'dead_stock' as const,
      priority: 'info' as const,
      title: 'Info 1',
      reason: 'r1',
      actionText: 'a1',
      deepLink: 'stock' as const,
      deepLinkLabel: 'Open',
      audience: 'owner' as const,
      dateKey: TODAY,
    },
    {
      dedupeKey: 'k2',
      category: 'restock_forecast' as const,
      priority: 'info' as const,
      title: 'Info 2',
      reason: 'r2',
      actionText: 'a2',
      deepLink: 'stock' as const,
      deepLinkLabel: 'Open',
      audience: 'owner' as const,
      dateKey: TODAY,
    },
    {
      dedupeKey: 'k3',
      category: 'sales_anomaly' as const,
      priority: 'info' as const,
      title: 'Info 3 Capped',
      reason: 'r3',
      actionText: 'a3',
      deepLink: 'report' as const,
      deepLinkLabel: 'Open',
      audience: 'owner' as const,
      dateKey: TODAY,
    },
  ];

  // 1) Max daily info cap stops 3rd info item
  const r1 = mergeNotificationCandidates(store, cands, NOW);
  assert.equal(r1.addedCount, 2);
  store = r1.next;

  // 2) Dedupe updates existing item without adding duplicate
  const r2 = mergeNotificationCandidates(store, [{ ...cands[0], title: 'Info 1 Updated' }], NOW);
  assert.equal(r2.addedCount, 0);
  assert.equal(r2.next.items.find((i) => i.dedupeKey === 'k1')?.title, 'Info 1 Updated');

  // 3) Quiet hours suppression + critical security/sync bypass toggle
  const nightSettings = createDefaultNotificationSettings();
  nightSettings.quietHoursEnabled = true;
  nightSettings.quietStart = '22:00';
  nightSettings.quietEnd = '07:00';
  nightSettings.allowCriticalDuringQuiet = true;
  const nightNow = new Date('2026-12-29T23:30:00');
  assert.equal(isInQuietHours(nightSettings, nightNow), true);
  assert.equal(canDeliverDuringQuietHours({ priority: 'info', category: 'dead_stock' }, nightSettings, nightNow), false);
  assert.equal(canDeliverDuringQuietHours({ priority: 'critical', category: 'security' }, nightSettings, nightNow), true);
  assert.equal(canDeliverDuringQuietHours({ priority: 'critical', category: 'sync_backup' }, nightSettings, nightNow), true);
  assert.equal(canDeliverDuringQuietHours({ priority: 'critical', category: 'low_stock' }, nightSettings, nightNow), false);

  nightSettings.allowCriticalDuringQuiet = false;
  assert.equal(canDeliverDuringQuietHours({ priority: 'critical', category: 'security' }, nightSettings, nightNow), false);

  // 4) Cooldown blocks re-adding removed item within cooldown window
  store = { ...store, items: [] };
  const r3 = mergeNotificationCandidates(store, [cands[0]], new Date(NOW.getTime() + 10 * 60_000));
  assert.equal(r3.addedCount, 0);
  const r4 = mergeNotificationCandidates(store, [cands[0]], new Date(NOW.getTime() + 90 * 60_000));
  assert.equal(r4.addedCount, 1);
});

test('priority sorting, grouping, mark read/unread, snooze, dismiss, and clear read', () => {
  let store = createEmptyNotificationStore();
  const base = {
    actionText: 'Act',
    deepLink: 'stock' as const,
    deepLinkLabel: 'View',
    audience: 'owner' as const,
    dateKey: TODAY,
  };
  store = mergeNotificationCandidates(
    store,
    [
      { ...base, dedupeKey: 'i', category: 'dead_stock', priority: 'info', title: 'Info', reason: 'r' },
      { ...base, dedupeKey: 'c', category: 'expiry', priority: 'critical', title: 'Critical', reason: 'r' },
      { ...base, dedupeKey: 't', category: 'low_stock', priority: 'today', title: 'Today', reason: 'r' },
    ],
    NOW,
  ).next;

  const sorted = getVisibleNotifications(store, 'owner', 'all', NOW.getTime());
  assert.deepEqual(sorted.map((x) => x.priority), ['critical', 'today', 'info']);
  assert.equal(getUnreadNotificationCount(store, 'owner', NOW.getTime()), 3);

  const groups = groupNotificationsByPriorityAndDate(sorted);
  assert.equal(groups.length, 3);
  assert.equal(groups[0].priority, 'critical');

  // Mark read / unread
  const critId = sorted[0].id;
  store = markNotificationRead(store, critId, true);
  assert.equal(getUnreadNotificationCount(store, 'owner', NOW.getTime()), 2);
  store = markNotificationRead(store, critId, false);
  assert.equal(getUnreadNotificationCount(store, 'owner', NOW.getTime()), 3);

  // Snooze hides item until expiry
  const todayId = sorted[1].id;
  store = snoozeNotification(store, todayId, 60 * 60_000, NOW.getTime());
  assert.equal(getVisibleNotifications(store, 'owner', 'all', NOW.getTime()).length, 2);
  assert.equal(getVisibleNotifications(store, 'owner', 'all', NOW.getTime() + 61 * 60_000).length, 3);

  // Dismiss hides permanently
  store = dismissNotification(store, sorted[2].id);
  assert.equal(getVisibleNotifications(store, 'owner', 'all', NOW.getTime()).length, 1);

  // Mark all visible read + clear read
  store = markAllVisibleRead(store, 'owner', NOW.getTime());
  assert.equal(getUnreadNotificationCount(store, 'owner', NOW.getTime()), 0);
  store = clearReadNotifications(store, 'owner');
  assert.equal(getVisibleNotifications(store, 'owner', 'all', NOW.getTime()).length, 0);
});

test('daily summary aggregate strips phone/PIN/keys and deterministic fallback works', () => {
  const fx = makeFixtures();
  const agg = buildSafeDailySummaryAggregate(fx, 'evening', NOW);
  assert.equal(agg.revenue, 45000);
  assert.equal(agg.yesterdayRevenue, 100000);
  assert.equal(agg.revChangePct, -55);
  assert.equal(agg.kpayTotal, 45000);
  assert.equal(agg.debtTotal, 45000);

  const prompt = buildSafeAiSummaryPrompt(agg);
  assert.ok(!prompt.includes('09999888777'), 'Phone number must never enter AI prompt');
  assert.ok(!prompt.includes('ဦးမောင်'), 'Customer name must never enter AI prompt');
  assert.ok(!prompt.includes('pinHash'), 'No PIN hash in AI prompt');
  assert.ok(!prompt.includes('apiKey'), 'No API key in AI prompt');

  const summary = buildDeterministicDailySummary(agg, NOW);
  assert.equal(summary.source, 'deterministic');
  assert.match(summary.text, /45,000 Ks/);
  assert.match(summary.text, /-55%/);
  assert.match(summary.text, /KPay/);
  assert.match(summary.text, /အကြွေး/);
});

test('hydrateNotificationStore safely migrates partial/corrupt data without crashing', () => {
  const empty = hydrateNotificationStore(null);
  assert.equal(empty.version, 1);
  assert.equal(empty.settings.categories.low_stock, true);

  const partial = hydrateNotificationStore({
    settings: {
      thresholds: { lowStockDays: -5, maxDailyInfo: 999 },
      quietStart: 'invalid',
    },
    items: [{ id: 'x', dedupeKey: 'dk', category: 'low_stock', priority: 'today', title: 'T', reason: 'R' }],
  });
  assert.equal(partial.settings.thresholds.lowStockDays, 1);
  assert.equal(partial.settings.thresholds.maxDailyInfo, 30);
  assert.equal(partial.settings.quietStart, '22:00');
  assert.equal(partial.items.length, 1);
});
