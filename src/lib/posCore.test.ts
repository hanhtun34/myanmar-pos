import test from 'node:test';
import assert from 'node:assert/strict';
import {
  calculateCartTotals,
  computeShiftStats,
  deductBatchesFEFO,
  deleteCategory,
  formatKs,
  getAllCategories,
  getDaysUntilExpiry,
  getExpiryStatus,
  getReorderItems,
  isLowStock,
  normalizeExcelRow,
  renameCategory,
  restoreAccountsPreservingPins,
  sanitizeBackupPayload,
  shouldSkipRemoteSync,
} from './posCore';
import type { PosState, Product, Sale, ShiftRecord } from './posTypes';

const SAMPLE_PRODUCTS: Product[] = [
  {
    id: 'p1',
    name: 'Sunday Coffee',
    category: 'ကော်ဖီ/လက်ဖက်ရည်',
    cost: 4000,
    price: 5000,
    wholesalePrice: 4600,
    packName: 'ဖာ',
    packSize: 10,
    packPrice: 45000,
    stock: 20,
    lowStock: 5,
    expiryDate: '2026-12-31',
    barcode: '8851001',
  },
  {
    id: 'p2',
    name: 'Low Stock Noodles',
    category: 'ခေါက်ဆွဲခြောက်',
    cost: 500,
    price: 750,
    stock: 3,
    lowStock: 5,
    expiryDate: '2026-06-15',
    barcode: '8851002',
  },
];

test('formatKs formats rounded integer values with Ks suffix', () => {
  assert.equal(formatKs(5000), '5,000 Ks');
  assert.equal(formatKs(1234.6), '1,235 Ks');
  assert.equal(formatKs(undefined), '0 Ks');
});

test('expiry status detects ok, expiring (<=30d), and expired items', () => {
  const today = '2026-12-01';
  assert.equal(getExpiryStatus('2026-11-30', today), 'expired');
  assert.equal(getExpiryStatus('2026-12-15', today), 'expiring');
  assert.equal(getExpiryStatus('2026-12-31', today), 'expiring');
  assert.equal(getExpiryStatus('2027-02-01', today), 'ok');
  assert.equal(getDaysUntilExpiry('2026-12-11', today), 10);
});

test('isLowStock and getReorderItems calculate restock suggestions', () => {
  assert.equal(isLowStock(SAMPLE_PRODUCTS[0]), false);
  assert.equal(isLowStock(SAMPLE_PRODUCTS[1]), true);
  const reorders = getReorderItems(SAMPLE_PRODUCTS);
  assert.equal(reorders.length, 1);
  assert.equal(reorders[0].id, 'p2');
  assert.equal(reorders[0].suggestedQty, 12);
});

test('calculateCartTotals handles retail, wholesale, pack deduction, and %/Ks discounts', () => {
  const retail = calculateCartTotals(
    [{ productId: 'p1', qty: 2, unitMode: 'base' }],
    SAMPLE_PRODUCTS,
    'retail',
    10,
    'pct',
  );
  assert.equal(retail.subtotal, 10000);
  assert.equal(retail.discountAmount, 1000);
  assert.equal(retail.total, 9000);
  assert.equal(retail.totalCost, 8000);
  assert.equal(retail.profit, 1000);
  assert.equal(retail.detailedItems[0].baseUnitsUsed, 2);

  const wholesale = calculateCartTotals(
    [{ productId: 'p1', qty: 2, unitMode: 'base' }],
    SAMPLE_PRODUCTS,
    'wholesale',
    200,
    'ks',
  );
  assert.equal(wholesale.subtotal, 9200);
  assert.equal(wholesale.total, 9000);

  const pack = calculateCartTotals(
    [{ productId: 'p1', qty: 1, unitMode: 'pack' }],
    SAMPLE_PRODUCTS,
    'retail',
    0,
    'ks',
  );
  assert.equal(pack.subtotal, 45000);
  assert.equal(pack.totalCost, 40000);
  assert.equal(pack.profit, 5000);
  assert.equal(pack.detailedItems[0].baseUnitsUsed, 10);
});

test('deductBatchesFEFO deducts earliest-expiring batch first', () => {
  const res = deductBatchesFEFO(
    [
      { id: 'b2', code: 'LATE', qty: 10, expiryDate: '2027-06-01' },
      { id: 'b1', code: 'EARLY', qty: 4, expiryDate: '2027-01-01' },
    ],
    6,
  );
  assert.equal(res.remainingBatches.length, 1);
  assert.equal(res.remainingBatches[0].id, 'b2');
  assert.equal(res.remainingBatches[0].qty, 8);
  assert.equal(res.earliestExpiry, '2027-06-01');
});

test('computeShiftStats combines opening cash, cash/split/credit sales, and pay in/out', () => {
  const shift: ShiftRecord = {
    id: 'sh1',
    openedAt: '2026-12-01T08:00:00.000Z',
    openingCash: 50000,
    cashierName: 'Admin',
    moves: [
      { type: 'in', amount: 10000, note: 'Change', timestamp: '2026-12-01T09:00:00.000Z' },
      { type: 'out', amount: 5000, note: 'Ice', timestamp: '2026-12-01T10:00:00.000Z' },
    ],
  };
  const baseSale = {
    invoiceNo: 'INV-1',
    date: '2026-12-01',
    timestamp: '2026-12-01T09:30:00.000Z',
    items: [],
    subtotal: 10000,
    discount: 0,
    totalCost: 7000,
    profit: 3000,
    received: 10000,
    change: 0,
    status: 'completed' as const,
  };
  const sales: Sale[] = [
    { ...baseSale, id: 's1', total: 10000, paymentMethod: 'Cash' },
    {
      ...baseSale,
      id: 's2',
      total: 12000,
      paymentMethod: 'Split',
      splitDetails: { cash: 4000, digitalMethod: 'KPay', digitalAmount: 8000 },
    },
    {
      ...baseSale,
      id: 's3',
      total: 15000,
      paymentMethod: 'Credit',
      creditDownPayment: 3000,
    },
    { ...baseSale, id: 's4', total: 99999, paymentMethod: 'KPay' },
    { ...baseSale, id: 's5', total: 50000, paymentMethod: 'Cash', status: 'voided' },
  ];
  const st = computeShiftStats(shift, sales, new Date('2026-12-01T18:00:00.000Z').getTime());
  assert.equal(st.cashSales, 17000);
  assert.equal(st.payIn, 10000);
  assert.equal(st.payOut, 5000);
  assert.equal(st.expected, 72000);
});

test('sanitizeBackupPayload always strips secrets/PINs/hashes and restoreAccountsPreservingPins keeps local hashed credentials without fallback PINs', () => {
  const state: PosState = {
    shop: { name: 'Shop', phone: '09', address: 'YGN' },
    theme: 'emerald',
    aiConfig: { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'SECRET-KEY' },
    accounts: [
      {
        id: 'acc_owner',
        username: 'shopowner',
        pinHash: 'hash_owner_1',
        pinSalt: 'salt_owner_1',
        fullName: 'Owner',
        role: 'owner',
      },
      {
        id: 'acc_staff',
        username: 'staff1',
        password: 'legacy-value',
        fullName: 'Staff',
        role: 'cashier',
      },
    ],
    qrPayments: { mmqr: '', kpay: '', wavepay: '', kpayPhone: '', wavePhone: '' },
    heldBills: [],
    expenses: [],
    stockAdjustments: [],
    purchases: [],
    suppliers: [],
    activeShift: null,
    shifts: [],
    customers: [],
    products: [],
    sales: [],
  };

  // Even if caller passes false, sensitive credentials must STILL be stripped
  const sanitized = sanitizeBackupPayload(state, false, {
    deviceId: 'dev_1',
    updatedAt: '2026-12-01T10:00:00.000Z',
  });
  assert.equal(sanitized.aiConfig.apiKey, '');
  assert.equal(sanitized.accounts[0].password, undefined);
  assert.equal(sanitized.accounts[0].pinHash, undefined);
  assert.equal(sanitized.accounts[0].pinSalt, undefined);
  assert.equal(sanitized.accounts[1].password, undefined);
  assert.equal(state.aiConfig.apiKey, 'SECRET-KEY'); // Original untouched
  assert.equal(sanitized._syncMeta?.deviceId, 'dev_1');

  const restored = restoreAccountsPreservingPins(sanitized.accounts, state.accounts, []);
  assert.equal(restored[0].pinHash, 'hash_owner_1');
  assert.equal(restored[0].pinSalt, 'salt_owner_1');
  assert.equal(restored[1].password, 'legacy-value');
  assert.equal(restored[1].mustChangePin, true);

  // Unknown incoming account with no credentials gets NO hardcoded fallback PIN
  const noFallback = restoreAccountsPreservingPins(
    [{ id: 'acc_new', username: 'mystery', fullName: 'Mystery', role: 'owner' }],
    [],
    [],
  );
  assert.equal(noFallback[0].password, undefined);
  assert.equal(noFallback[0].pinHash, undefined);
});

test('normalizeExcelRow supports both Burmese and English headers', () => {
  const row = normalizeExcelRow(
    {
      'ပစ္စည်းအမည်': 'လက်ဖက်ရည်ထုပ်',
      'အမျိုးအစား': 'ကော်ဖီ/လက်ဖက်ရည်',
      'ဝယ်ဈေး': '3000',
      'ရောင်းဈေး': '4000',
      'လက်ကျန်': '15',
      'ဘားကုဒ်': '8859999',
    },
    '2026-12-01',
  );
  assert.ok(row);
  assert.equal(row.name, 'လက်ဖက်ရည်ထုပ်');
  assert.equal(row.cost, 3000);
  assert.equal(row.price, 4000);
  assert.equal(row.stock, 15);
  assert.equal(row.barcode, '8859999');
  assert.equal(row.purchaseDate, '2026-12-01');
  assert.equal(normalizeExcelRow({ cost: 100 }), null);
});

test('shouldSkipRemoteSync prevents echo loops and protects pending local edits', () => {
  assert.equal(
    shouldSkipRemoteSync({
      localDeviceId: 'dev_A',
      remoteDeviceId: 'dev_A',
      remoteUpdatedAt: '2026-12-01T12:00:00.000Z',
    }),
    true,
  );
  assert.equal(
    shouldSkipRemoteSync({
      localDeviceId: 'dev_A',
      remoteDeviceId: 'dev_B',
      hasPendingLocalChanges: true,
      remoteUpdatedAt: '2026-12-01T12:00:00.000Z',
    }),
    true,
  );
  assert.equal(
    shouldSkipRemoteSync({
      localDeviceId: 'dev_A',
      remoteDeviceId: 'dev_B',
      lastAppliedUpdatedAt: '2026-12-01T12:00:00.000Z',
      remoteUpdatedAt: '2026-12-01T11:59:00.000Z',
    }),
    true,
  );
  assert.equal(
    shouldSkipRemoteSync({
      localDeviceId: 'dev_A',
      remoteDeviceId: 'dev_B',
      lastAppliedUpdatedAt: '2026-12-01T11:00:00.000Z',
      remoteUpdatedAt: '2026-12-01T12:00:00.000Z',
    }),
    false,
  );
});

test('category helpers merge, rename, and delete categories across products', () => {
  const merged = getAllCategories(['အချိုရည်', 'မုန့်'], SAMPLE_PRODUCTS);
  assert.deepEqual(merged, ['အချိုရည်', 'မုန့်', 'ကော်ဖီ/လက်ဖက်ရည်', 'ခေါက်ဆွဲခြောက်']);

  const renamed = renameCategory(merged, SAMPLE_PRODUCTS, 'ကော်ဖီ/လက်ဖက်ရည်', 'ကော်ဖီ');
  assert.equal(renamed.changed, true);
  assert.equal(renamed.categories.includes('ကော်ဖီ/လက်ဖက်ရည်'), false);
  assert.equal(renamed.categories.includes('ကော်ဖီ'), true);
  assert.equal(renamed.products[0].category, 'ကော်ဖီ');
  assert.equal(renamed.products[1].category, 'ခေါက်ဆွဲခြောက်');

  const unchanged = renameCategory(merged, SAMPLE_PRODUCTS, 'မုန့်', '   ');
  assert.equal(unchanged.changed, false);

  const deleted = deleteCategory(renamed.categories, renamed.products, 'ခေါက်ဆွဲခြောက်');
  assert.equal(deleted.affectedCount, 1);
  assert.equal(deleted.categories.includes('ခေါက်ဆွဲခြောက်'), false);
  assert.equal(deleted.categories.includes('အထွေထွေ'), true);
  assert.equal(deleted.products[1].category, 'အထွေထွေ');
});

test('icon style resolver supports all 5 styles, defaults to premium, and preserves classic set', async () => {
  const {
    COOL_ICONS,
    getCategoryVisual,
    getIconLibrary,
    ICON_STYLES,
    PREMIUM_ICONS,
    resolveIconStyle,
  } = await import('./posData');
  assert.deepEqual(
    ICON_STYLES.map((s) => s.id),
    ['premium', 'material', 'lively', 'neon', 'silver'],
  );
  assert.equal(resolveIconStyle(undefined), 'premium');
  assert.equal(resolveIconStyle('unknown'), 'premium');
  assert.equal(resolveIconStyle('material'), 'material');
  assert.equal(resolveIconStyle('lively'), 'lively');
  assert.equal(resolveIconStyle('neon'), 'neon');
  assert.equal(resolveIconStyle('silver'), 'silver');
  assert.equal(resolveIconStyle('classic'), 'classic');
  assert.equal(getIconLibrary('premium'), COOL_ICONS);
  assert.equal(getIconLibrary('material'), COOL_ICONS);
  assert.equal(getIconLibrary('lively'), COOL_ICONS);
  assert.equal(getIconLibrary('neon'), COOL_ICONS);
  assert.equal(getIconLibrary('silver'), COOL_ICONS);
  assert.equal(getIconLibrary('classic'), PREMIUM_ICONS);

  const premVis = getCategoryVisual('ကော်ဖီ/လက်ဖက်ရည်');
  assert.equal(premVis.key, 'coffee');
  assert.ok(premVis.grad.includes('#0f213d')); // dark navy surface
  assert.ok(premVis.svg.includes('#67E8F9')); // cool cyan accent

  const classicVis = getCategoryVisual('ကော်ဖီ/လက်ဖက်ရည်', '', '', 'classic');
  assert.equal(classicVis.key, 'coffee');
  assert.equal(classicVis.grad, PREMIUM_ICONS.coffee.grad);
});

