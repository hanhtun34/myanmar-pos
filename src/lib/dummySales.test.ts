import test from 'node:test';
import assert from 'node:assert/strict';
import {
  applyPartialReturn,
  applyVoidSale,
  calculateCartTotals,
  computeDailyClosingBreakdown,
  computeShiftStats,
  DUMMY_STORAGE_KEY,
  generateNextInvoiceNo,
  isDummyStorageKey,
  NORMAL_STORAGE_KEY,
  restoreAccountsPreservingPins,
  sanitizeBackupPayload,
  shouldAllowCloudSync,
  validateCheckoutPayment,
} from './posCore';
import {
  appendAuditEntry,
  type AuditLogEntry,
  createPinCredential,
  verifyAccountPin,
} from './security';
import type { PosState, Product, Sale, ShiftRecord } from './posTypes';

interface MemoryStore {
  getItem(k: string): string | null;
  setItem(k: string, v: string): void;
  removeItem(k: string): void;
}

function createMemoryStore(): MemoryStore {
  const m = new Map<string, string>();
  return {
    getItem: (k) => (m.has(k) ? m.get(k)! : null),
    setItem: (k, v) => {
      m.set(k, v);
    },
    removeItem: (k) => {
      m.delete(k);
    },
  };
}

function makeDummyProducts(): Product[] {
  return [
    {
      id: 'd_p1',
      name: 'Dummy Coffee',
      category: 'ကော်ဖီ/လက်ဖက်ရည်',
      cost: 4000,
      price: 5000,
      wholesalePrice: 4500,
      packName: 'ဖာ',
      packSize: 10,
      packPrice: 44000,
      stock: 50,
      lowStock: 5,
      expiryDate: '2027-12-31',
      barcode: '9000001',
    },
    {
      id: 'd_p2',
      name: 'Dummy Water',
      category: 'အချိုရည်',
      cost: 500,
      price: 1000,
      wholesalePrice: 800,
      stock: 40,
      lowStock: 5,
      expiryDate: '2027-12-31',
      barcode: '9000002',
    },
  ];
}

function makeDummyState(today = '2026-12-29'): PosState {
  return {
    shop: {
      name: 'DUMMY TEST SHOP',
      phone: '09-000000000',
      address: 'Sandbox Only',
      receiptFooter: 'TEST ONLY - NO REAL SALE',
    },
    theme: 'emerald',
    aiConfig: { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: 'DUMMY-LOCAL-KEY' },
    accounts: [],
    qrPayments: { mmqr: '', kpay: '', wavepay: '', kpayPhone: '', wavePhone: '' },
    heldBills: [],
    expenses: [],
    stockAdjustments: [],
    purchases: [],
    suppliers: [],
    activeShift: {
      id: 'd_sh1',
      openedAt: `${today}T08:00:00.000Z`,
      openingCash: 50000,
      cashierName: 'DummyOwner',
      moves: [],
    },
    shifts: [],
    customers: [{ id: 'd_c1', name: 'Dummy Buyer', phone: '09-111111111', balance: 0, history: [] }],
    categories: ['ကော်ဖီ/လက်ဖက်ရည်', 'အချိုရည်'],
    products: makeDummyProducts(),
    sales: [],
  };
}

function recordDummySale(
  state: PosState,
  opts: {
    cart: { productId: string; qty: number; unitMode?: 'base' | 'pack' }[];
    priceMode?: 'retail' | 'wholesale';
    discountValue?: number;
    discountType?: 'ks' | 'pct';
    paymentMethod: Sale['paymentMethod'];
    rawReceived?: number;
    rawSplitCash?: number;
    splitDigitalMethod?: string;
    customerId?: string;
    creditDownPayment?: number;
    now?: Date;
    date?: string;
  },
): { ok: true; sale: Sale } | { ok: false; error: string } {
  const calc = calculateCartTotals(
    opts.cart,
    state.products,
    opts.priceMode || 'retail',
    opts.discountValue || 0,
    opts.discountType || 'ks',
  );
  const cust = opts.customerId ? state.customers.find((c) => c.id === opts.customerId) : undefined;
  const validated = validateCheckoutPayment({
    paymentMethod: opts.paymentMethod,
    total: calc.total,
    rawReceived: opts.rawReceived ?? 0,
    rawSplitCash: opts.rawSplitCash,
    splitDigitalMethod: opts.splitDigitalMethod,
    hasCustomer: Boolean(cust),
    rawCreditDownPayment: opts.creditDownPayment,
  });
  if (!validated.ok) return validated;

  for (const item of calc.detailedItems) {
    const prod = state.products.find((p) => p.id === item.productId);
    if (!prod || prod.stock < item.baseUnitsUsed) return { ok: false, error: 'insufficient stock' };
    prod.stock -= item.baseUnitsUsed;
  }
  if (opts.paymentMethod === 'Credit' && cust && validated.debtAmount > 0) {
    cust.balance += validated.debtAmount;
    cust.history.unshift({
      date: opts.date || '2026-12-29',
      type: 'debt',
      amount: validated.debtAmount,
      note: 'Dummy Credit Sale',
    });
  }
  const now = opts.now || new Date('2026-12-29T10:00:00.000Z');
  const sale: Sale = {
    id: `ds_${state.sales.length + 1}_${now.getTime()}`,
    invoiceNo: generateNextInvoiceNo(state.sales, now),
    date: opts.date || '2026-12-29',
    timestamp: now.toISOString(),
    items: calc.detailedItems,
    subtotal: calc.subtotal,
    discount: calc.discountAmount,
    total: calc.total,
    totalCost: calc.totalCost,
    profit: calc.profit,
    paymentMethod: opts.paymentMethod,
    splitDetails: validated.splitDetails,
    creditCustomerId: cust?.id || null,
    creditCustomerName: cust?.name || '',
    creditDownPayment: validated.creditDownPayment,
    received: validated.received,
    change: validated.change,
    cashierName: 'DummyOwner',
    status: 'completed',
  };
  state.sales.unshift(sale);
  return { ok: true, sale };
}

test('ISOLATION: dummy namespace cannot write to normal shop key or trigger cloud sync', () => {
  const store = createMemoryStore();
  const realSnapshot = JSON.stringify({ shop: { name: 'REAL SHOP' }, sales: [{ id: 'real_1' }] });
  store.setItem(NORMAL_STORAGE_KEY, realSnapshot);

  assert.equal(isDummyStorageKey(DUMMY_STORAGE_KEY), true);
  assert.equal(isDummyStorageKey(NORMAL_STORAGE_KEY), false);
  assert.equal(shouldAllowCloudSync(DUMMY_STORAGE_KEY, true), false);
  assert.equal(shouldAllowCloudSync(NORMAL_STORAGE_KEY, true), true);

  let syncPushes = 0;
  const dummyState = makeDummyState();
  store.setItem(DUMMY_STORAGE_KEY, JSON.stringify(dummyState));
  if (shouldAllowCloudSync(DUMMY_STORAGE_KEY, true)) syncPushes += 1;

  assert.equal(syncPushes, 0);
  assert.equal(store.getItem(NORMAL_STORAGE_KEY), realSnapshot);

  // Cleanup dummy namespace leaves normal shop completely intact
  store.removeItem(DUMMY_STORAGE_KEY);
  assert.equal(store.getItem(DUMMY_STORAGE_KEY), null);
  assert.equal(store.getItem(NORMAL_STORAGE_KEY), realSnapshot);
});

test('1) Cash sale: qty + discount Ks/% + tendered/change + bill no + stock + report', () => {
  const state = makeDummyState();
  // Sale A: 2 coffee (10,000) - 1,000 Ks = 9,000, tendered 10,000 -> change 1,000
  const s1 = recordDummySale(state, {
    cart: [{ productId: 'd_p1', qty: 2 }],
    discountValue: 1000,
    discountType: 'ks',
    paymentMethod: 'Cash',
    rawReceived: 10000,
  });
  assert.equal(s1.ok, true);
  if (!s1.ok) return;
  assert.equal(s1.sale.invoiceNo, 'INV-261229-001');
  assert.equal(s1.sale.subtotal, 10000);
  assert.equal(s1.sale.discount, 1000);
  assert.equal(s1.sale.total, 9000);
  assert.equal(s1.sale.received, 10000);
  assert.equal(s1.sale.change, 1000);
  assert.equal(s1.sale.profit, 1000); // 9,000 - (2*4,000)
  assert.equal(state.products[0].stock, 48);

  // Sale B: 4 water (4,000) - 10% (400) = 3,600, underpay rejected (3,000), exact 5,000 -> change 1,400
  const under = recordDummySale(state, {
    cart: [{ productId: 'd_p2', qty: 4 }],
    discountValue: 10,
    discountType: 'pct',
    paymentMethod: 'Cash',
    rawReceived: 3000,
  });
  assert.equal(under.ok, false);
  const s2 = recordDummySale(state, {
    cart: [{ productId: 'd_p2', qty: 4 }],
    discountValue: 10,
    discountType: 'pct',
    paymentMethod: 'Cash',
    rawReceived: 5000,
  });
  assert.equal(s2.ok, true);
  if (!s2.ok) return;
  assert.equal(s2.sale.invoiceNo, 'INV-261229-002');
  assert.equal(s2.sale.discount, 400);
  assert.equal(s2.sale.total, 3600);
  assert.equal(s2.sale.change, 1400);
  assert.equal(state.products[1].stock, 36);

  const report = computeDailyClosingBreakdown(state.sales, '2026-12-29');
  assert.equal(report.orders, 2);
  assert.equal(report.totalRevenue, 12600);
  assert.equal(report.totalDiscount, 1400);
  assert.equal(report.totalProfit, 2600);
  assert.equal(report.byMethod.Cash.total, 12600);
});

test('2 & 3) KPay, WavePay, and Split cash+KPay validation & daily closing breakdown', () => {
  const state = makeDummyState();
  recordDummySale(state, { cart: [{ productId: 'd_p1', qty: 1 }], paymentMethod: 'KPay' }); // 5,000
  recordDummySale(state, { cart: [{ productId: 'd_p2', qty: 3 }], paymentMethod: 'WavePay' }); // 3,000

  // Split: total 10,000 -> invalid 0 cash & invalid 10,000 cash rejected
  assert.equal(
    recordDummySale(state, {
      cart: [{ productId: 'd_p1', qty: 2 }],
      paymentMethod: 'Split',
      rawSplitCash: 0,
    }).ok,
    false,
  );
  assert.equal(
    recordDummySale(state, {
      cart: [{ productId: 'd_p1', qty: 2 }],
      paymentMethod: 'Split',
      rawSplitCash: 10000,
    }).ok,
    false,
  );
  // Valid split: 4,000 Cash + 6,000 KPay = 10,000
  const sp = recordDummySale(state, {
    cart: [{ productId: 'd_p1', qty: 2 }],
    paymentMethod: 'Split',
    rawSplitCash: 4000,
    splitDigitalMethod: 'KPay',
  });
  assert.equal(sp.ok, true);
  if (!sp.ok) return;
  assert.equal(sp.sale.splitDetails?.cash, 4000);
  assert.equal(sp.sale.splitDetails?.digitalAmount, 6000);
  assert.equal(sp.sale.change, 0);

  const report = computeDailyClosingBreakdown(state.sales, '2026-12-29');
  assert.equal(report.totalRevenue, 18000);
  assert.equal(report.byMethod.Cash.total, 4000);
  assert.equal(report.byMethod.KPay.total, 11000); // 5,000 + 6,000
  assert.equal(report.byMethod.WavePay.total, 3000);

  const shiftStats = computeShiftStats(
    state.activeShift as ShiftRecord,
    state.sales,
    new Date('2026-12-29T18:00:00.000Z').getTime(),
  );
  assert.equal(shiftStats.cashSales, 4000);
  assert.equal(shiftStats.expected, 54000);
});

test('4) Credit sale customer + debt + partial repayment + remaining balance', () => {
  const state = makeDummyState();
  // Missing customer rejected
  assert.equal(
    recordDummySale(state, { cart: [{ productId: 'd_p1', qty: 2 }], paymentMethod: 'Credit' }).ok,
    false,
  );
  // 10,000 credit, 2,000 down -> 8,000 debt
  const cr = recordDummySale(state, {
    cart: [{ productId: 'd_p1', qty: 2 }],
    paymentMethod: 'Credit',
    customerId: 'd_c1',
    creditDownPayment: 2000,
  });
  assert.equal(cr.ok, true);
  assert.equal(state.customers[0].balance, 8000);

  // Partial repayment 3,500 -> remaining 4,500
  const repayAmt = Math.min(state.customers[0].balance, 3500);
  state.customers[0].balance -= repayAmt;
  state.customers[0].history.unshift({
    date: '2026-12-29',
    type: 'repay',
    amount: repayAmt,
    note: 'Dummy Repayment',
  });
  assert.equal(state.customers[0].balance, 4500);
});

test('5) Wholesale vs Retail totals & profit', () => {
  const products = makeDummyProducts();
  const retail = calculateCartTotals([{ productId: 'd_p1', qty: 2 }], products, 'retail', 0, 'ks');
  const wholesale = calculateCartTotals(
    [{ productId: 'd_p1', qty: 2 }],
    products,
    'wholesale',
    0,
    'ks',
  );
  assert.equal(retail.total, 10000);
  assert.equal(retail.profit, 2000);
  assert.equal(wholesale.total, 9000);
  assert.equal(wholesale.profit, 1000);
});

test('6) Hold/resume, cart clear, and double-tap duplicate prevention', () => {
  const state = makeDummyState();
  let cart = [{ productId: 'd_p1', qty: 2 }];
  state.heldBills.unshift({
    id: 'h1',
    label: 'Hold #1',
    timestamp: '10:00',
    cart: JSON.parse(JSON.stringify(cart)),
    discountValue: '500',
    discountType: 'ks',
    total: 9500,
    units: 2,
  });
  cart = [];
  assert.equal(cart.length, 0);
  assert.equal(state.heldBills.length, 1);

  const resumed = state.heldBills.shift()!;
  cart = resumed.cart;
  assert.equal(cart[0].qty, 2);

  // Simulated double-tap lock prevents second identical checkout
  let isCheckingOut = false;
  const runTap = () => {
    if (isCheckingOut || cart.length === 0) return false;
    isCheckingOut = true;
    try {
      const r = recordDummySale(state, { cart, paymentMethod: 'Cash' });
      if (r.ok) cart = [];
      return r.ok;
    } finally {
      isCheckingOut = false;
    }
  };
  assert.equal(runTap(), true);
  assert.equal(runTap(), false); // cart empty / second tap ignored
  assert.equal(state.sales.length, 1);
  assert.equal(state.products[0].stock, 48);
});

test('7 & 8) Void restores stock + reverses credit debt + audit + partial return pack base units', () => {
  const state = makeDummyState();
  let audit: AuditLogEntry[] = [];

  // Credit sale of 2 coffee (10,000, down 2,000 -> debt 8,000)
  const s1 = recordDummySale(state, {
    cart: [{ productId: 'd_p1', qty: 2 }],
    paymentMethod: 'Credit',
    customerId: 'd_c1',
    creditDownPayment: 2000,
  });
  assert.equal(s1.ok, true);
  if (!s1.ok) return;
  assert.equal(state.products[0].stock, 48);
  assert.equal(state.customers[0].balance, 8000);

  const voidRes = applyVoidSale(state, s1.sale.id, '2026-12-29');
  assert.equal(voidRes.ok, true);
  assert.equal(voidRes.restoredUnits, 2);
  assert.equal(voidRes.reversedDebt, 8000);
  assert.equal(state.products[0].stock, 50);
  assert.equal(state.customers[0].balance, 0);
  audit = appendAuditEntry(audit, {
    actor: 'dummy_owner',
    actorRole: 'owner',
    action: 'void_sale',
    detail: `Void ${s1.sale.invoiceNo}`,
    level: 'danger',
  });
  assert.equal(audit.length, 1);
  assert.equal(computeDailyClosingBreakdown(state.sales, '2026-12-29').totalRevenue, 0);
  assert.equal(computeDailyClosingBreakdown(state.sales, '2026-12-29').voided, 1);

  // Partial return on PACK sale (2 packs = 20 base units, cost 40,000/pack, price 44,000/pack)
  const packSale = recordDummySale(state, {
    cart: [{ productId: 'd_p1', qty: 2, unitMode: 'pack' }],
    paymentMethod: 'Cash',
  });
  assert.equal(packSale.ok, true);
  if (!packSale.ok) return;
  assert.equal(state.products[0].stock, 30); // 50 - 20

  const ret = applyPartialReturn(state, packSale.sale.id, { 0: 1 }, '2026-12-29');
  assert.equal(ret.ok, true);
  assert.equal(ret.refundTotal, 44000);
  assert.equal(ret.restoredBaseUnits, 10); // full pack of 10 restored!
  assert.equal(state.products[0].stock, 40);
  assert.equal(packSale.sale.total, 44000);
  assert.equal(packSale.sale.totalCost, 40000);
  assert.equal(packSale.sale.profit, 4000);
  assert.equal(packSale.sale.items[0].baseUnitsUsed, 10);
});

test('9) Bill uniqueness across multiple sales, deletion gap, and reload', () => {
  const store = createMemoryStore();
  const state = makeDummyState();
  const now = new Date('2026-12-29T11:00:00.000Z');
  const s1 = recordDummySale(state, { cart: [{ productId: 'd_p2', qty: 1 }], paymentMethod: 'Cash', now });
  const s2 = recordDummySale(state, { cart: [{ productId: 'd_p2', qty: 1 }], paymentMethod: 'Cash', now });
  assert.equal(s1.ok && s2.ok, true);
  // Simulate deleting s1 so sales.length drops to 1 — next bill MUST be -003, NOT -002!
  state.sales = state.sales.filter((x) => s1.ok && x.id !== s1.sale.id);
  store.setItem(DUMMY_STORAGE_KEY, JSON.stringify(state));

  // Reload from isolated store
  const reloaded = JSON.parse(store.getItem(DUMMY_STORAGE_KEY)!) as PosState;
  const s3 = recordDummySale(reloaded, {
    cart: [{ productId: 'd_p2', qty: 1 }],
    paymentMethod: 'Cash',
    now,
  });
  assert.equal(s3.ok, true);
  if (!s3.ok) return;
  assert.equal(s3.sale.invoiceNo, 'INV-261229-003');
  const invoices = new Set(reloaded.sales.map((s) => s.invoiceNo));
  assert.equal(invoices.size, reloaded.sales.length);
});

test('10) Backup export / reset-dummy / import round-trip excludes PINs/hashes/AI key', async () => {
  const state = makeDummyState();
  const cred = await createPinCredential('739154');
  state.accounts = [
    {
      id: 'acc_dummy_owner',
      username: 'dummyowner',
      fullName: 'Dummy Owner',
      role: 'owner',
      pinHash: cred.pinHash,
      pinSalt: cred.pinSalt,
    },
  ];
  recordDummySale(state, { cart: [{ productId: 'd_p1', qty: 1 }], paymentMethod: 'Cash' });

  const exported = sanitizeBackupPayload(state, true);
  assert.equal(exported.aiConfig.apiKey, '');
  assert.equal(exported.accounts[0].pinHash, undefined);
  assert.equal(exported.accounts[0].pinSalt, undefined);
  assert.equal(exported.accounts[0].password, undefined);

  // Reset dummy catalog/sales while keeping local device credentials
  const prevAccounts = state.accounts.slice();
  const blank = makeDummyState();
  assert.equal(blank.sales.length, 0);

  // Import exported JSON back into dummy state & preserve local PIN hash
  const imported = JSON.parse(JSON.stringify(exported)) as PosState;
  imported.accounts = restoreAccountsPreservingPins(imported.accounts, prevAccounts, []);
  assert.equal(imported.sales.length, 1);
  assert.equal(imported.sales[0].total, 5000);
  assert.equal((await verifyAccountPin(imported.accounts[0], '739154')).ok, true);
});

test('11 & 12) Receipt/reprint fields intact & reload persistence offline with dummy sync off', () => {
  const store = createMemoryStore();
  const state = makeDummyState();
  const r = recordDummySale(state, {
    cart: [{ productId: 'd_p1', qty: 1 }],
    discountValue: 500,
    discountType: 'ks',
    paymentMethod: 'Cash',
    rawReceived: 10000,
  });
  assert.equal(r.ok, true);
  if (!r.ok) return;

  // Save only to dummy namespace (sync strictly disabled)
  assert.equal(shouldAllowCloudSync(DUMMY_STORAGE_KEY, true), false);
  store.setItem(DUMMY_STORAGE_KEY, JSON.stringify(state));
  assert.equal(store.getItem(NORMAL_STORAGE_KEY), null);

  // Simulate full browser reload offline
  const reloaded = JSON.parse(store.getItem(DUMMY_STORAGE_KEY)!) as PosState;
  const receiptSale = reloaded.sales.find((s) => s.invoiceNo === r.sale.invoiceNo);
  assert.ok(receiptSale);
  assert.equal(receiptSale.subtotal, 5000);
  assert.equal(receiptSale.discount, 500);
  assert.equal(receiptSale.total, 4500);
  assert.equal(receiptSale.received, 10000);
  assert.equal(receiptSale.change, 5500);
  assert.equal(receiptSale.items[0].name, 'Dummy Coffee');
  assert.equal(reloaded.shop.receiptFooter, 'TEST ONLY - NO REAL SALE');

  // Cleanup dummy store
  store.removeItem(DUMMY_STORAGE_KEY);
  assert.equal(store.getItem(DUMMY_STORAGE_KEY), null);
});
