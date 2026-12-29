import type {
  Account,
  CartItem,
  DetailedCartItem,
  PosState,
  Product,
  ProductBatch,
  Sale,
  ShiftRecord,
} from './posTypes';

export function getTodayStr(now: Date = new Date()): string {
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  const day = String(now.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function addDaysStr(baseDateStr: string, days: number): string {
  const d = new Date(`${baseDateStr}T00:00:00`);
  d.setDate(d.getDate() + days);
  return getTodayStr(d);
}

export function formatKs(num: number | string | undefined | null): string {
  const n = Math.round(Number(num) || 0);
  return `${n.toLocaleString('en-US')} Ks`;
}

export function escapeHtml(str: unknown): string {
  return String(str ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

export function getExpiryStatus(
  expiryDate?: string,
  todayStr: string = getTodayStr(),
): 'ok' | 'expiring' | 'expired' {
  if (!expiryDate) return 'ok';
  const today = new Date(`${todayStr}T00:00:00`);
  const exp = new Date(`${expiryDate}T00:00:00`);
  if (Number.isNaN(exp.getTime())) return 'ok';
  const diffDays = Math.floor((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
  if (diffDays < 0) return 'expired';
  if (diffDays <= 30) return 'expiring';
  return 'ok';
}

export function getDaysUntilExpiry(
  expiryDate?: string,
  todayStr: string = getTodayStr(),
): number | null {
  if (!expiryDate) return null;
  const today = new Date(`${todayStr}T00:00:00`);
  const exp = new Date(`${expiryDate}T00:00:00`);
  if (Number.isNaN(exp.getTime())) return null;
  return Math.floor((exp.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

export function isLowStock(product: Pick<Product, 'stock' | 'lowStock'>): boolean {
  const threshold = Number(product.lowStock) > 0 ? Number(product.lowStock) : 5;
  return Number(product.stock) <= threshold;
}

export function getReorderItems(products: Product[]): Array<Product & { suggestedQty: number }> {
  return products
    .filter((p) => isLowStock(p))
    .map((p) => ({
      ...p,
      suggestedQty: Math.max(10, (Number(p.lowStock) || 5) * 3 - Number(p.stock)),
    }));
}

export interface CartCalculationResult {
  subtotal: number;
  discountAmount: number;
  total: number;
  totalCost: number;
  profit: number;
  totalUnits: number;
  detailedItems: DetailedCartItem[];
}

export function calculateCartTotals(
  cart: CartItem[],
  products: Product[],
  priceMode: 'retail' | 'wholesale',
  discountValue: number,
  discountType: 'ks' | 'pct',
): CartCalculationResult {
  let subtotal = 0;
  let totalCost = 0;
  let totalUnits = 0;
  const detailedItems: DetailedCartItem[] = [];

  for (const item of cart) {
    const prod = products.find((p) => p.id === item.productId);
    if (!prod) continue;
    const unitMode: 'base' | 'pack' = item.unitMode === 'pack' ? 'pack' : 'base';
    const packSize = Number(prod.packSize) > 1 ? Number(prod.packSize) : 1;
    let effPrice = Number(prod.price) || 0;
    let effLabel = prod.unitName || 'ခု';
    let baseUnitsUsed = item.qty;
    let effCost = (Number(prod.cost) || 0) * item.qty;

    if (unitMode === 'pack' && packSize > 1 && Number(prod.packPrice) > 0) {
      effPrice = Number(prod.packPrice);
      effLabel = prod.packName || 'ဖာ';
      baseUnitsUsed = item.qty * packSize;
      effCost = (Number(prod.cost) || 0) * baseUnitsUsed;
    } else if (priceMode === 'wholesale' && Number(prod.wholesalePrice) > 0) {
      effPrice = Number(prod.wholesalePrice);
    }

    const lineTotal = effPrice * item.qty;
    subtotal += lineTotal;
    totalCost += effCost;
    totalUnits += item.qty;
    detailedItems.push({
      productId: prod.id,
      name: unitMode === 'pack' ? `${prod.name} [${effLabel}]` : prod.name,
      category: prod.category,
      icon: prod.icon || '',
      image: prod.image || '',
      price: effPrice,
      cost: baseUnitsUsed > 0 ? Math.round(effCost / item.qty) : prod.cost,
      qty: item.qty,
      unitMode,
      baseUnitsUsed,
      hasPack: packSize > 1 && Number(prod.packPrice) > 0,
      packLabel: prod.packName || 'ဖာ',
      lineTotal,
    });
  }

  const cleanDiscVal = Math.max(0, Number(discountValue) || 0);
  let discountAmount =
    discountType === 'pct'
      ? Math.round((subtotal * Math.min(cleanDiscVal, 100)) / 100)
      : Math.min(cleanDiscVal, subtotal);
  if (discountAmount < 0) discountAmount = 0;

  const total = Math.max(0, subtotal - discountAmount);
  const profit = total - totalCost;
  return { subtotal, discountAmount, total, totalCost, profit, totalUnits, detailedItems };
}

export function deductBatchesFEFO(
  batches: ProductBatch[],
  unitsToDeduct: number,
): { remainingBatches: ProductBatch[]; earliestExpiry: string | null } {
  let remaining = Math.max(0, unitsToDeduct);
  const sorted = batches
    .map((b) => ({ ...b }))
    .sort((a, b) => (a.expiryDate || '9999-99-99').localeCompare(b.expiryDate || '9999-99-99'));

  for (const batch of sorted) {
    if (remaining <= 0) break;
    const take = Math.min(batch.qty, remaining);
    batch.qty -= take;
    remaining -= take;
  }

  const remainingBatches = sorted.filter((b) => b.qty > 0);
  const earliestExpiry = remainingBatches.length > 0 ? remainingBatches[0].expiryDate : null;
  return { remainingBatches, earliestExpiry };
}

export function computeShiftStats(
  shift: ShiftRecord | null,
  sales: Sale[],
  nowMs: number = Date.now(),
): { opening: number; cashSales: number; payIn: number; payOut: number; expected: number } {
  if (!shift) return { opening: 0, cashSales: 0, payIn: 0, payOut: 0, expected: 0 };
  const startMs = new Date(shift.openedAt).getTime();
  const endMs = shift.closedAt ? new Date(shift.closedAt).getTime() : nowMs;
  let cashSales = 0;

  for (const s of sales) {
    if (s.status === 'voided') continue;
    const t = new Date(s.timestamp).getTime();
    if (t < startMs || t > endMs) continue;
    if (s.paymentMethod === 'Cash') cashSales += s.total;
    else if (s.paymentMethod === 'Split' && s.splitDetails) cashSales += s.splitDetails.cash || 0;
    else if (s.paymentMethod === 'Credit' && (s.creditDownPayment || 0) > 0) {
      cashSales += s.creditDownPayment || 0;
    }
  }

  const moves = Array.isArray(shift.moves) ? shift.moves : [];
  const payIn = moves.filter((m) => m.type === 'in').reduce((a, m) => a + m.amount, 0);
  const payOut = moves.filter((m) => m.type === 'out').reduce((a, m) => a + m.amount, 0);
  const opening = shift.openingCash || 0;
  const expected = opening + cashSales + payIn - payOut;
  return { opening, cashSales, payIn, payOut, expected };
}

export function sanitizeBackupPayload(
  source: PosState,
  _stripSecrets = true,
  syncMeta?: { deviceId?: string; updatedAt?: string },
): PosState {
  const payload = JSON.parse(JSON.stringify(source)) as PosState;
  // Security policy: AI API keys, plaintext PINs, and PIN hashes/salts NEVER leave the device
  if (payload.aiConfig) {
    payload.aiConfig.apiKey = '';
  }
  if (Array.isArray(payload.accounts)) {
    payload.accounts = payload.accounts.map((a) => ({
      id: a.id,
      username: a.username,
      fullName: a.fullName,
      role: a.role,
      ...(a.cloudUid ? { cloudUid: a.cloudUid } : {}),
    }));
  }
  if (syncMeta) {
    payload._syncMeta = {
      ...(payload._syncMeta || {}),
      ...syncMeta,
    };
  }
  return payload;
}

export function restoreAccountsPreservingPins(
  incomingAccounts: Account[] | undefined,
  previousAccounts: Account[],
  defaultAccounts: Account[],
): Account[] {
  if (!Array.isArray(incomingAccounts) || incomingAccounts.length === 0) {
    if (Array.isArray(previousAccounts) && previousAccounts.length > 0) {
      return previousAccounts.map((a) => ({ ...a }));
    }
    return defaultAccounts.map((a) => ({ ...a }));
  }
  return incomingAccounts.map((a) => {
    const prev = previousAccounts.find(
      (pa) =>
        pa.id === a.id ||
        (pa.username && a.username && pa.username.toLowerCase() === a.username.toLowerCase()),
    );
    const restored: Account = {
      id: a.id,
      username: a.username,
      fullName: a.fullName,
      role: a.role === 'owner' ? 'owner' : 'cashier',
      ...(a.cloudUid ? { cloudUid: a.cloudUid } : {}),
    };
    if (prev?.pinHash && prev?.pinSalt) {
      restored.pinHash = prev.pinHash;
      restored.pinSalt = prev.pinSalt;
      if (prev.mustChangePin) restored.mustChangePin = true;
      if (prev.legacyMigrated) restored.legacyMigrated = true;
    } else if (prev?.password) {
      // Preserve unmigrated legacy credential locally so user can log in once and be forced to change PIN
      restored.password = prev.password;
      restored.mustChangePin = true;
      restored.legacyMigrated = true;
    } else if (a.pinHash && a.pinSalt) {
      restored.pinHash = a.pinHash;
      restored.pinSalt = a.pinSalt;
      if (a.mustChangePin) restored.mustChangePin = true;
    } else if (a.password) {
      // Incoming legacy plaintext PIN (from older backup JSON) -> migrate on next login & force change
      restored.password = a.password;
      restored.mustChangePin = true;
      restored.legacyMigrated = true;
    }
    return restored;
  });
}

export function normalizeExcelRow(
  raw: Record<string, unknown>,
  todayStr: string = getTodayStr(),
): Omit<Product, 'id'> | null {
  const getVal = (keys: string[]): unknown => {
    for (const k of keys) {
      for (const rk of Object.keys(raw)) {
        if (rk.trim().toLowerCase() === k.toLowerCase()) return raw[rk];
      }
    }
    return '';
  };
  const name = String(getVal(['name', 'အမည်', 'ပစ္စည်းအမည်', 'product']) || '').trim();
  if (!name) return null;
  return {
    name,
    category: String(getVal(['category', 'အမျိုးအစား']) || 'အထွေထွေ').trim(),
    cost: Math.max(0, Number(getVal(['cost', 'ဝယ်ဈေး', 'buy'])) || 0),
    price: Math.max(0, Number(getVal(['price', 'ရောင်းဈေး', 'sell'])) || 0),
    stock: Math.max(0, Number(getVal(['stock', 'လက်ကျန်', 'qty'])) || 0),
    lowStock: 5,
    purchaseDate: String(getVal(['purchaseDate', 'ဝယ်ရက်', 'purchase_date']) || todayStr).trim(),
    expiryDate: String(
      getVal(['expiryDate', 'သက်တမ်းကုန်ရက်', 'expiry_date', 'expiry']) || '',
    ).trim(),
    barcode: String(getVal(['barcode', 'ဘားကုဒ်', 'code']) || '').trim(),
  };
}

export function shouldSkipRemoteSync(params: {
  localDeviceId: string;
  remoteDeviceId?: string;
  lastAppliedUpdatedAt?: string | null;
  remoteUpdatedAt?: string | null;
  hasPendingLocalChanges?: boolean;
}): boolean {
  const {
    localDeviceId,
    remoteDeviceId,
    lastAppliedUpdatedAt,
    remoteUpdatedAt,
    hasPendingLocalChanges,
  } = params;
  // Never overwrite unsynced local changes while offline/pending
  if (hasPendingLocalChanges) return true;
  // Echo guard: ignore our own push arriving back over Realtime
  if (remoteDeviceId && remoteDeviceId === localDeviceId) return true;
  // Idempotency guard: ignore identical or older timestamps
  if (remoteUpdatedAt && lastAppliedUpdatedAt) {
    const remoteMs = new Date(remoteUpdatedAt).getTime();
    const localMs = new Date(lastAppliedUpdatedAt).getTime();
    if (!Number.isNaN(remoteMs) && !Number.isNaN(localMs) && remoteMs <= localMs) {
      return true;
    }
  }
  return false;
}

export function getAllCategories(
  savedCategories: string[] | undefined,
  products: Pick<Product, 'category'>[],
): string[] {
  const seen = new Set<string>();
  const result: string[] = [];
  const push = (raw?: string) => {
    const clean = String(raw ?? '').trim();
    if (!clean || seen.has(clean)) return;
    seen.add(clean);
    result.push(clean);
  };
  (Array.isArray(savedCategories) ? savedCategories : []).forEach(push);
  (Array.isArray(products) ? products : []).forEach((p) => push(p.category));
  return result;
}

export function renameCategory(
  categories: string[],
  products: Product[],
  oldName: string,
  newName: string,
): { categories: string[]; products: Product[]; changed: boolean } {
  const from = String(oldName ?? '').trim();
  const to = String(newName ?? '').trim();
  if (!from || !to || from === to) {
    return { categories: categories.slice(), products: products.slice(), changed: false };
  }
  const seen = new Set<string>();
  const nextCategories: string[] = [];
  for (const c of categories) {
    const mapped = c.trim() === from ? to : c.trim();
    if (mapped && !seen.has(mapped)) {
      seen.add(mapped);
      nextCategories.push(mapped);
    }
  }
  if (!seen.has(to)) {
    nextCategories.push(to);
  }
  const nextProducts = products.map((p) =>
    p.category.trim() === from ? { ...p, category: to } : p,
  );
  return { categories: nextCategories, products: nextProducts, changed: true };
}

export function deleteCategory(
  categories: string[],
  products: Product[],
  targetName: string,
  fallback = 'အထွေထွေ',
): { categories: string[]; products: Product[]; affectedCount: number } {
  const target = String(targetName ?? '').trim();
  const fb = String(fallback ?? '').trim() || 'အထွေထွေ';
  let affectedCount = 0;
  const nextProducts = products.map((p) => {
    if (p.category.trim() === target) {
      affectedCount += 1;
      return { ...p, category: fb };
    }
    return p;
  });
  const nextCategories = categories
    .map((c) => c.trim())
    .filter((c) => c && c !== target);
  if (affectedCount > 0 && !nextCategories.includes(fb)) {
    nextCategories.push(fb);
  }
  return { categories: nextCategories, products: nextProducts, affectedCount };
}

// ==================== ISOLATED DUMMY / CHECKOUT / REVERSAL HELPERS ====================

export const NORMAL_STORAGE_KEY = 'myanmar_pos_state_v1';
export const DUMMY_STORAGE_KEY = 'myanmar_pos_dummy_test_v1';

export function isDummyStorageKey(key: string): boolean {
  return key === DUMMY_STORAGE_KEY || key.startsWith('myanmar_pos_dummy_');
}

export function shouldAllowCloudSync(storageKey: string, syncEnabled: boolean): boolean {
  // Hard isolation rule: Dummy/test namespaces NEVER sync to Supabase or cloud backends
  if (isDummyStorageKey(storageKey)) return false;
  return Boolean(syncEnabled);
}

export function generateNextInvoiceNo(
  existingSales: Pick<Sale, 'invoiceNo'>[],
  now: Date = new Date(),
): string {
  const prefix =
    'INV-' +
    String(now.getFullYear()).slice(-2) +
    String(now.getMonth() + 1).padStart(2, '0') +
    String(now.getDate()).padStart(2, '0') +
    '-';
  let maxSeq = 0;
  for (const s of existingSales) {
    if (!s.invoiceNo || !s.invoiceNo.startsWith(prefix)) continue;
    const seq = Number.parseInt(s.invoiceNo.slice(prefix.length), 10);
    if (Number.isFinite(seq) && seq > maxSeq) maxSeq = seq;
  }
  return prefix + String(maxSeq + 1).padStart(3, '0');
}

export type PaymentValidationResult =
  | {
      ok: true;
      received: number;
      change: number;
      splitDetails: Sale['splitDetails'];
      creditDownPayment: number;
      debtAmount: number;
    }
  | { ok: false; error: string };

export function validateCheckoutPayment(params: {
  paymentMethod: Sale['paymentMethod'];
  total: number;
  rawReceived: number;
  rawSplitCash?: number;
  splitDigitalMethod?: string;
  hasCustomer?: boolean;
  rawCreditDownPayment?: number;
}): PaymentValidationResult {
  const total = Math.max(0, Number(params.total) || 0);
  let received = Math.max(0, Number(params.rawReceived) || 0);
  let splitDetails: Sale['splitDetails'] = null;
  let creditDownPayment = 0;
  let debtAmount = 0;

  if (params.paymentMethod === 'Credit') {
    if (!params.hasCustomer) {
      return {
        ok: false,
        error: 'အကြွေးရောင်းရန် ဖောက်သည်အမည် ရွေးချယ်ပါ သို့မဟုတ် အသစ်ထည့်ပါ',
      };
    }
    creditDownPayment = Math.max(0, Math.min(total, Number(params.rawCreditDownPayment) || 0));
    debtAmount = Math.max(0, total - creditDownPayment);
    received = creditDownPayment;
    return { ok: true, received, change: 0, splitDetails: null, creditDownPayment, debtAmount };
  }

  if (params.paymentMethod === 'Split') {
    const splitCash = Math.max(0, Number(params.rawSplitCash) || 0);
    if (splitCash <= 0 || splitCash >= total) {
      return {
        ok: false,
        error: 'ခွဲပေးစနစ်တွင် ငွေသားပမာဏသည် 0 ထက်ကြီးပြီး ကျသင့်ငွေထက် နည်းရပါမည်',
      };
    }
    const digitalMethod = params.splitDigitalMethod || 'KPay';
    splitDetails = {
      cash: splitCash,
      digitalMethod,
      digitalAmount: total - splitCash,
    };
    return { ok: true, received: total, change: 0, splitDetails, creditDownPayment: 0, debtAmount: 0 };
  }

  if (params.paymentMethod === 'Cash') {
    if (received > 0 && received < total) {
      return { ok: false, error: 'ပေးငွေသည် ကျသင့်ငွေထက် နည်းနေပါသည်။' };
    }
    if (received === 0) received = total;
    return {
      ok: true,
      received,
      change: Math.max(0, received - total),
      splitDetails: null,
      creditDownPayment: 0,
      debtAmount: 0,
    };
  }

  // KPay / WavePay exact payment by default
  if (received === 0) received = total;
  if (received < total) {
    return { ok: false, error: 'ပေးငွေသည် ကျသင့်ငွေထက် နည်းနေပါသည်။' };
  }
  return {
    ok: true,
    received,
    change: Math.max(0, received - total),
    splitDetails: null,
    creditDownPayment: 0,
    debtAmount: 0,
  };
}

export function applyVoidSale(
  state: Pick<PosState, 'sales' | 'products' | 'customers'>,
  saleId: string,
  todayStr: string = getTodayStr(),
): { ok: boolean; reversedDebt: number; restoredUnits: number } {
  const sale = state.sales.find((s) => s.id === saleId);
  if (!sale || sale.status === 'voided') {
    return { ok: false, reversedDebt: 0, restoredUnits: 0 };
  }
  sale.status = 'voided';
  let restoredUnits = 0;
  sale.items.forEach((item) => {
    const prod = state.products.find((p) => p.id === item.productId);
    const units = item.baseUnitsUsed || item.qty;
    if (prod) {
      prod.stock += units;
      restoredUnits += units;
    }
  });
  let reversedDebt = 0;
  if (sale.paymentMethod === 'Credit' && sale.creditCustomerId) {
    const debt = Math.max(0, sale.total - (sale.creditDownPayment || 0));
    if (debt > 0) {
      const cust = state.customers.find((c) => c.id === sale.creditCustomerId);
      if (cust) {
        reversedDebt = Math.min(cust.balance || 0, debt);
        cust.balance = Math.max(0, (cust.balance || 0) - debt);
        cust.history = cust.history || [];
        cust.history.unshift({
          date: todayStr,
          type: 'repay',
          amount: reversedDebt,
          note: `ဘောင်ချာ ${sale.invoiceNo} Void ပြန်လျှော့`,
        });
      }
    }
  }
  return { ok: true, reversedDebt, restoredUnits };
}

export function applyPartialReturn(
  state: Pick<PosState, 'sales' | 'products' | 'customers'>,
  saleId: string,
  returnQtyByIndex: Record<number, number>,
  todayStr: string = getTodayStr(),
): { ok: boolean; refundTotal: number; restoredBaseUnits: number; fullyVoided: boolean } {
  const sale = state.sales.find((s) => s.id === saleId);
  if (!sale || sale.status === 'voided') {
    return { ok: false, refundTotal: 0, restoredBaseUnits: 0, fullyVoided: false };
  }
  let refundTotal = 0;
  let restoredBaseUnits = 0;
  let returnedAny = false;

  sale.items.forEach((it, idx) => {
    const rawQty = Number(returnQtyByIndex[idx]) || 0;
    const q = Math.max(0, Math.min(it.qty, Math.floor(rawQty)));
    if (q <= 0) return;
    returnedAny = true;
    const basePerUnit = it.qty > 0 ? Math.max(1, Math.round((it.baseUnitsUsed || it.qty) / it.qty)) : 1;
    const restoreUnits = q * basePerUnit;
    refundTotal += q * it.price;
    const prod = state.products.find((p) => p.id === it.productId);
    if (prod) prod.stock += restoreUnits;
    restoredBaseUnits += restoreUnits;
    it.qty -= q;
    it.baseUnitsUsed = Math.max(0, (it.baseUnitsUsed || 0) - restoreUnits);
    it.lineTotal = it.qty * it.price;
  });

  if (!returnedAny) {
    return { ok: false, refundTotal: 0, restoredBaseUnits: 0, fullyVoided: false };
  }

  sale.items = sale.items.filter((it) => it.qty > 0);
  sale.total = Math.max(0, sale.total - refundTotal);
  sale.totalCost = sale.items.reduce((a, i) => a + i.cost * i.qty, 0);
  sale.profit = sale.total - sale.totalCost;
  const fullyVoided = sale.items.length === 0;
  if (fullyVoided) sale.status = 'voided';

  if (sale.paymentMethod === 'Credit' && sale.creditCustomerId && refundTotal > 0) {
    const cust = state.customers.find((c) => c.id === sale.creditCustomerId);
    if (cust && (cust.balance || 0) > 0) {
      const reduceDebt = Math.min(cust.balance, refundTotal);
      cust.balance = Math.max(0, cust.balance - reduceDebt);
      cust.history = cust.history || [];
      cust.history.unshift({
        date: todayStr,
        type: 'repay',
        amount: reduceDebt,
        note: `ဘောင်ချာ ${sale.invoiceNo} ပစ္စည်းပြန်အပ် ပြန်လျှော့`,
      });
    }
  }
  return { ok: true, refundTotal, restoredBaseUnits, fullyVoided };
}

export interface DailyClosingBreakdown {
  orders: number;
  voided: number;
  totalRevenue: number;
  totalCost: number;
  totalDiscount: number;
  totalProfit: number;
  byMethod: {
    Cash: { total: number; count: number };
    KPay: { total: number; count: number };
    WavePay: { total: number; count: number };
    Credit: { total: number; count: number };
  };
}

export function computeDailyClosingBreakdown(sales: Sale[], dateStr: string): DailyClosingBreakdown {
  const daySales = sales.filter((s) => s.date === dateStr);
  const completed = daySales.filter((s) => s.status !== 'voided');
  const byMethod = {
    Cash: { total: 0, count: 0 },
    KPay: { total: 0, count: 0 },
    WavePay: { total: 0, count: 0 },
    Credit: { total: 0, count: 0 },
  };
  for (const s of completed) {
    if (s.paymentMethod === 'Split' && s.splitDetails) {
      if (s.splitDetails.cash > 0) {
        byMethod.Cash.total += s.splitDetails.cash;
        byMethod.Cash.count += 1;
      }
      const dk =
        s.splitDetails.digitalMethod === 'WavePay'
          ? 'WavePay'
          : 'KPay';
      if (s.splitDetails.digitalAmount > 0) {
        byMethod[dk].total += s.splitDetails.digitalAmount;
        byMethod[dk].count += 1;
      }
    } else {
      const k: keyof typeof byMethod =
        s.paymentMethod === 'KPay' || s.paymentMethod === 'WavePay' || s.paymentMethod === 'Credit'
          ? s.paymentMethod
          : 'Cash';
      byMethod[k].total += s.total;
      byMethod[k].count += 1;
    }
  }
  return {
    orders: completed.length,
    voided: daySales.filter((s) => s.status === 'voided').length,
    totalRevenue: completed.reduce((a, s) => a + s.total, 0),
    totalCost: completed.reduce((a, s) => a + s.totalCost, 0),
    totalDiscount: completed.reduce((a, s) => a + (s.discount || 0), 0),
    totalProfit: completed.reduce((a, s) => a + s.profit, 0),
    byMethod,
  };
}


