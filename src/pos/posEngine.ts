import Chart from 'chart.js/auto';
import { createIcons, icons } from 'lucide';
import * as XLSX from 'xlsx';
import {
  addDaysStr,
  applyPartialReturn,
  applyVoidSale,
  calculateCartTotals,
  computeShiftStats,
  deductBatchesFEFO,
  deleteCategory,
  escapeHtml,
  formatKs,
  generateNextInvoiceNo,
  getAllCategories,
  getDaysUntilExpiry,
  getExpiryStatus,
  getReorderItems,
  getTodayStr,
  isLowStock,
  normalizeExcelRow,
  renameCategory,
  restoreAccountsPreservingPins,
  sanitizeBackupPayload,
  shouldAllowCloudSync,
  validateCheckoutPayment,
} from '../lib/posCore';
import {
  createDefaultAccounts,
  createDefaultState,
  DEFAULT_RECEIPT_FOOTER,
  getCategoryVisual,
  getIconLibrary,
  ICON_STYLE_STORAGE_KEY,
  ICON_STYLES,
  type IconStyle,
  resolveIconStyle,
  THEMES,
} from '../lib/posData';
import type {
  Account,
  AiChatMessage,
  CartItem,
  CloudSyncStatus,
  PaymentMethod,
  PosState,
  Product,
  Sale,
} from '../lib/posTypes';
import {
  clearLockoutState,
  computeNextLockoutState,
  createPinCredential,
  getDeviceAiKey,
  getLockoutRemainingSec,
  hasConfiguredOwner,
  hasLegacyPlaintextPin,
  loadLocalAuditLog,
  loadLockoutState,
  LOCKOUT_THRESHOLD,
  recordLocalAudit,
  saveLockoutState,
  setDeviceAiKey,
  validatePinStrength,
  verifyAccountPin,
} from '../lib/security';
import {
  createRealtimeSyncController,
  getSbConfig,
  getSbSession,
  saveSbConfig,
  saveSbSession,
  SB_SETUP_SQL,
  sbAuthRequest,
  sbPullBackup,
  sbPushBackup,
  SUPABASE_DEFAULT_URL,
  getOrCreateDeviceId,
  isForbiddenSupabaseKey,
} from '../lib/supabaseSync';
import {
  buildDeterministicDailySummary,
  buildSafeAiSummaryPrompt,
  buildSafeDailySummaryAggregate,
  canRoleAccessDeepLink,
  clearReadNotifications,
  dismissNotification,
  evaluateDeterministicNotifications,
  getSuggestedSummaryPeriod,
  getUnreadNotificationCount,
  getVisibleNotifications,
  groupNotificationsByPriorityAndDate,
  loadNotificationStore,
  markAllVisibleRead,
  markNotificationRead,
  mergeNotificationCandidates,
  type NotificationCategory,
  type NotificationDeepLink,
  type NotificationPriority,
  type NotificationStore,
  saveNotificationStore,
  snoozeNotification,
} from '../lib/notifications';
import {
  shouldRenderPosShell,
  validateFirstRunSetupForm,
  validateForcePinForm,
  validateLoginForm,
} from '../lib/authValidation';

const STORAGE_KEY = 'myanmar_pos_state_v1';
const SESSION_KEY = 'myanmar_pos_session_uid_v1';

const AI_DEFAULT_WELCOME: AiChatMessage = {
  role: 'assistant',
  text: 'မင်္ဂလာပါ! ကျွန်တော်က သင့်ဆိုင်ရဲ့ **AI စီးပွားရေးလက်ထောက်** ပါ။\n• ဒီနေ့/လချုပ် အရောင်း၊ အသုံးစရိတ်နဲ့ **အသားတင်အမြတ်**\n• ပြန်မှာရမယ့် လက်ကျန်နည်းပစ္စည်းနဲ့ **ပရိုမိုးရှင်း အကြံပြုချက်**\n• ဖောက်သည်အကြွေး သတိပေးစာ ရေးပေးခြင်း\nတို့ကို ချက်ချင်းမေးမြန်းနိုင်ပါသည်။ အပေါ်မှ **API Key** ချိတ်ဆက်၍လည်း အဆင့်မြင့် AI သုံးသပ်ချက်များ ရယူနိုင်ပါသည်။',
};

function renderLucideIcons(): void {
  try {
    createIcons({ icons });
  } catch {
    // Ignore icon hydration errors on detached nodes
  }
}

function hydrateState(parsed: Partial<PosState>): PosState {
  const defaults = createDefaultState();
  const next = parsed as PosState;
  if (!next.shop) next.shop = defaults.shop;
  if (!next.theme) next.theme = 'emerald';
  if (!Array.isArray(next.accounts)) {
    next.accounts = createDefaultAccounts();
  }
  if (!next.aiConfig) next.aiConfig = { provider: 'gemini', model: 'gemini-2.5-flash', apiKey: '' };
  // Never keep AI API keys inside synced/persisted PosState
  next.aiConfig.apiKey = '';
  // Flag unmigrated legacy plaintext credentials for forced PIN change on next login
  next.accounts = next.accounts.map((acc) => {
    if (hasLegacyPlaintextPin(acc)) {
      return { ...acc, mustChangePin: true, legacyMigrated: true };
    }
    return acc;
  });
  if (!next.qrPayments) {
    next.qrPayments = { mmqr: '', kpay: '', wavepay: '', kpayPhone: '', wavePhone: '' };
  }
  if (!Array.isArray(next.heldBills)) next.heldBills = [];
  if (!Array.isArray(next.shifts)) next.shifts = [];
  if (!Array.isArray(next.customers)) next.customers = [];
  if (!Array.isArray(next.expenses)) next.expenses = [];
  if (!Array.isArray(next.stockAdjustments)) next.stockAdjustments = [];
  if (!Array.isArray(next.purchases)) next.purchases = [];
  if (!Array.isArray(next.suppliers)) next.suppliers = [];
  if (typeof next.activeShift === 'undefined') next.activeShift = null;
  if (!Array.isArray(next.products)) next.products = defaults.products;
  if (!Array.isArray(next.sales)) next.sales = [];
  if (typeof next.shop.receiptFooter !== 'string') {
    next.shop.receiptFooter = DEFAULT_RECEIPT_FOOTER;
  }
  if (!Array.isArray(next.categories)) {
    next.categories = getAllCategories(defaults.categories, next.products);
  }
  return next;
}

export function mountPosEngine(): () => void {
  const TODAY = getTodayStr();
  let state: PosState = createDefaultState();
  let currentUser: Account | null = null;
  let disposed = false;
  let lockoutTimerId: number | null = null;
  let ownerApprovalCallback: ((approver: Account) => void) | null = null;
  let isCheckingOut = false;
  let iconStyle: IconStyle = 'premium';
  try {
    iconStyle = resolveIconStyle(localStorage.getItem(ICON_STYLE_STORAGE_KEY));
  } catch {
    iconStyle = 'premium';
  }
  let notifStore: NotificationStore = loadNotificationStore(STORAGE_KEY);
  let notifFilter: 'all' | NotificationPriority = 'all';
  let lastSyncStatus: CloudSyncStatus = 'disconnected';
  let lastSyncErrorMsg = '';
  let notifSummaryBusy = false;

  try {
    const saved = localStorage.getItem(STORAGE_KEY);
    if (saved) {
      const parsed = JSON.parse(saved) as Partial<PosState>;
      if (parsed && Array.isArray(parsed.products) && Array.isArray(parsed.sales)) {
        // Migrate any legacy AI API key out of PosState into device-only storage
        const legacyAiKey = parsed.aiConfig?.apiKey?.trim();
        if (legacyAiKey && !getDeviceAiKey()) {
          setDeviceAiKey(legacyAiKey);
        }
        state = hydrateState(parsed);
        if (legacyAiKey) {
          try {
            localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
          } catch {
            // Ignore write error during migration
          }
        }
      }
    }
  } catch {
    // Fallback to in-memory default state
  }

  // UI state
  let activeTab: 'pos' | 'inventory' | 'sales' | 'reports' = 'pos';
  let posCategory = 'အားလုံး';
  let posSearch = '';
  let cart: CartItem[] = Array.isArray(state.savedCart) ? [...state.savedCart] : [];
  let paymentMethod: PaymentMethod = 'Cash';
  let receiptSize: '58mm' | '80mm' = '80mm';
  let currentReceiptSaleId: string | null = null;
  let reportMode: 'daily' | 'monthly' | 'yearly' = 'daily';
  let activeQrTab: 'mmqr' | 'kpay' | 'wavepay' = 'mmqr';
  let priceMode: 'retail' | 'wholesale' = 'retail';
  let yearlyChartInstance: Chart | null = null;
  let paymentChartInstance: Chart | null = null;
  let productChartInstance: Chart | null = null;
  let activeReturnSaleId: string | null = null;
  let pendingExcelRows: Array<Omit<Product, 'id'>> = [];
  let confirmCallback: (() => void) | null = null;
  let scannerStream: MediaStream | null = null;
  let scannerAnimFrame: number | null = null;
  let aiMessages: AiChatMessage[] =
    Array.isArray(state.aiChatHistory) && state.aiChatHistory.length > 0
      ? [...state.aiChatHistory]
      : [AI_DEFAULT_WELCOME];
  let aiBusy = false;

  const $ = <T extends HTMLElement = HTMLElement>(id: string) =>
    document.getElementById(id) as T;
  const $input = (id: string) => document.getElementById(id) as HTMLInputElement;
  const $select = (id: string) => document.getElementById(id) as HTMLSelectElement;

  const deviceId = getOrCreateDeviceId();

  // Helper to update the header Realtime Sync status pill
  function updateHeaderSyncBadge(syncStatus: CloudSyncStatus, message?: string): void {
    const pill = document.getElementById('btn-header-sync-status');
    const dot = document.getElementById('header-sync-dot');
    const label = document.getElementById('header-sync-label');
    if (!pill || !dot || !label) return;

    const sess = getSbSession();
    if (!sess && syncStatus === 'disconnected') {
      pill.classList.add('hidden');
      pill.classList.remove('sm:inline-flex');
      return;
    }

    pill.classList.remove('hidden');
    pill.classList.add('sm:inline-flex');
    if (message) pill.title = message;

    const cfgMap: Record<
      CloudSyncStatus,
      { pill: string; dot: string; text: string }
    > = {
      disconnected: {
        pill: 'border-slate-200 bg-slate-50 text-slate-600',
        dot: 'bg-slate-400',
        text: 'Cloud',
      },
      offline: {
        pill: 'border-amber-200 bg-amber-50 text-amber-700',
        dot: 'bg-amber-500',
        text: 'Offline',
      },
      syncing: {
        pill: 'border-blue-200 bg-blue-50 text-blue-700',
        dot: 'bg-blue-500 animate-pulse',
        text: 'Syncing...',
      },
      pending: {
        pill: 'border-amber-200 bg-amber-50 text-amber-700',
        dot: 'bg-amber-500 animate-pulse',
        text: 'Pending',
      },
      synced: {
        pill: 'border-emerald-200 bg-emerald-50 text-emerald-700',
        dot: 'bg-emerald-500',
        text: 'Sync',
      },
      error: {
        pill: 'border-rose-200 bg-rose-50 text-rose-700',
        dot: 'bg-rose-500',
        text: 'Error',
      },
    };
    const style = cfgMap[syncStatus] || cfgMap.disconnected;
    pill.setAttribute('data-status', syncStatus);
    pill.className = `inline-flex items-center gap-1 px-2 py-1.5 rounded-xl border text-[10px] font-semibold whitespace-nowrap shrink-0 transition-colors ${style.pill}`;
    dot.className = `w-1.5 h-1.5 rounded-full shrink-0 ${style.dot}`;
    label.textContent = style.text;
  }

  function applyRemoteBackup(incoming: PosState, updatedAt: string): void {
    const prevAccounts = Array.isArray(state.accounts) ? state.accounts.slice() : [];
    const prevCart = cart;
    state = hydrateState(incoming);
    state.aiConfig.apiKey = '';
    state.accounts = restoreAccountsPreservingPins(
      state.accounts,
      prevAccounts,
      createDefaultAccounts(),
    );
    // Keep active checkout cart untouched on this device so live sync doesn't wipe a cashier's current bill
    cart = prevCart;
    state.savedCart = prevCart;
    state._syncMeta = { ...(state._syncMeta || {}), updatedAt };
    try {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore storage error
    }
    applyTheme(state.theme || 'emerald', false);
    if (currentUser) {
      const updatedUser = state.accounts.find(
        (a) => a.id === currentUser?.id || a.username === currentUser?.username,
      );
      if (updatedUser) currentUser = updatedUser;
    }
    updateAuthUI();
    renderSupabaseUI();
    renderAll();
    showToast('အခြားစက်မှ အရောင်း/စာရင်း အသစ်များ Real-Time ဝင်ရောက်လာပါပြီ', 'info');
  }

  const realtimeSync = createRealtimeSyncController({
    getState: () => state,
    onRemoteState: (payload, updatedAt) => {
      if (disposed) return;
      applyRemoteBackup(payload, updatedAt);
    },
    onStatusChange: (status, message) => {
      if (disposed) return;
      lastSyncStatus = status;
      lastSyncErrorMsg = status === 'error' ? String(message || 'Sync error') : '';
      updateHeaderSyncBadge(status, message);
      if (status === 'synced') {
        const lastSyncEl = document.getElementById('sb-last-sync');
        const sess = getSbSession();
        if (lastSyncEl && sess?.last_backup_at) {
          lastSyncEl.textContent = `နောက်ဆုံး Backup: ${new Date(sess.last_backup_at).toLocaleString('my-MM')}`;
        }
      }
      refreshNotifications(false);
    },
  });

  function saveLocalOnly(): void {
    try {
      state.savedCart = cart;
      if (state.aiConfig) state.aiConfig.apiKey = '';
      localStorage.setItem(STORAGE_KEY, JSON.stringify(state));
    } catch {
      // Ignore quota / sandbox restrictions
    }
  }

  function saveState(options?: { syncNow?: boolean; skipSync?: boolean }): void {
    saveLocalOnly();
    if (shouldAllowCloudSync(STORAGE_KEY, !options?.skipSync)) {
      realtimeSync.schedulePush(Boolean(options?.syncNow));
    }
  }

  // ==================== UI HELPERS ====================
  function showToast(
    message: string,
    type: 'success' | 'error' | 'warning' | 'info' = 'success',
    actionLabel = '',
    onAction: (() => void) | null = null,
  ): void {
    const container = document.getElementById('toast-container');
    if (!container) return;
    const toast = document.createElement('div');
    const styles = {
      success: 'bg-emerald-700 text-white',
      error: 'bg-red-600 text-white',
      warning: 'bg-amber-600 text-white',
      info: 'bg-slate-800 text-white',
    };
    const iconsMap = { success: '✓', error: '✕', warning: '!', info: 'i' };
    toast.className = `pointer-events-auto px-4 py-3 rounded-xl shadow-lg text-xs sm:text-sm font-medium flex items-center justify-between gap-3 transition-all duration-200 ${styles[type] || styles.info}`;
    const msgWrap = document.createElement('span');
    msgWrap.className = 'flex items-center gap-2';
    msgWrap.innerHTML = `<span class="w-5 h-5 rounded-full bg-white/20 flex items-center justify-center text-[11px] font-bold shrink-0">${iconsMap[type] || 'i'}</span><span>${escapeHtml(message)}</span>`;
    toast.appendChild(msgWrap);
    if (actionLabel && typeof onAction === 'function') {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className =
        'px-2.5 py-1 rounded-lg bg-white/20 hover:bg-white/30 text-white text-xs font-bold shrink-0 transition-colors';
      btn.textContent = actionLabel;
      btn.addEventListener('click', () => {
        onAction();
        toast.remove();
      });
      toast.appendChild(btn);
    }
    container.appendChild(toast);
    window.setTimeout(() => {
      toast.style.opacity = '0';
      toast.style.transform = 'translateY(8px)';
      window.setTimeout(() => toast.remove(), 220);
    }, actionLabel ? 5000 : 3200);
  }

  function openModal(id: string): void {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.remove('hidden');
    el.classList.add('flex');
  }

  function closeModal(id: string): void {
    const el = document.getElementById(id);
    if (!el) return;
    el.classList.add('hidden');
    el.classList.remove('flex');
    if (id === 'modal-barcode') stopCameraScanner();
  }

  function showConfirm(title: string, message: string, onConfirm: () => void): void {
    $('confirm-title').textContent = title;
    $('confirm-message').textContent = message;
    confirmCallback = onConfirm;
    openModal('modal-confirm');
  }

  function paymentLabel(method: string): string {
    if (method === 'Cash') return 'ငွေသား';
    if (method === 'KPay') return 'KPay';
    if (method === 'WavePay') return 'WavePay';
    if (method === 'Split') return 'ခွဲပေး (Split)';
    if (method === 'Credit') return 'အကြွေး';
    return method;
  }

  function paymentBadgeHtml(
    method: string,
    splitDetails?: { digitalMethod?: string } | null,
  ): string {
    if (method === 'KPay') {
      return '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-blue-100 text-blue-700">KPay</span>';
    }
    if (method === 'WavePay') {
      return '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">WavePay</span>';
    }
    if (method === 'Split') {
      const dName = splitDetails && splitDetails.digitalMethod ? splitDetails.digitalMethod : 'Digital';
      return `<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-violet-100 text-violet-700">ငွေသား+${escapeHtml(dName)}</span>`;
    }
    if (method === 'Credit') {
      return '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-rose-100 text-rose-700">အကြွေး</span>';
    }
    return '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">ငွေသား</span>';
  }

  function renderProductThumbHtml(
    item: { category?: string; icon?: string; name?: string; image?: string } | null | undefined,
    boxClass = 'w-12 h-12 rounded-2xl',
    iconClass = 'w-7 h-7',
  ): string {
    if (item && item.image) {
      return `<img src="${item.image}" alt="${escapeHtml(item.name || '')}" class="${boxClass} shrink-0 object-cover border border-slate-200 bg-white shadow-xs" />`;
    }
    const vis = getCategoryVisual(item?.category || '', item?.icon || '', item?.name || '', iconStyle);
    return `<span class="premium-icon-tile ${boxClass} shrink-0 flex items-center justify-center" style="background:${vis.grad}; --tile-shadow:${vis.shadow};"><span class="${iconClass} block">${vis.svg}</span></span>`;
  }

  function renderProdIconPicker(): void {
    const grid = document.getElementById('prod-icon-picker-grid');
    if (!grid) return;
    const selected = $input('prod-icon').value || '';
    const lib = getIconLibrary(iconStyle);
    const keys = [
      'coffee', 'cup-soda', 'droplets', 'utensils', 'cookie', 'milk',
      'shopping-bag', 'pill', 'apple', 'shirt', 'smartphone', 'package',
    ];
    grid.innerHTML = keys
      .map((k) => {
        const item = lib[k];
        const isSel = selected === k;
        return `
          <button type="button" data-pick-icon="${k}" title="${escapeHtml(item.label)}" class="action-ico-btn p-1.5 rounded-xl border flex flex-col items-center gap-1 transition-all ${isSel ? 'border-sky-500 ring-2 ring-sky-400/50 bg-white shadow-xs' : 'border-transparent hover:bg-white/80'}">
            <span class="premium-icon-tile w-8 h-8 rounded-xl flex items-center justify-center" style="background:${item.grad}; --tile-shadow:${item.shadow};"><span class="w-5 h-5 block">${item.svg}</span></span>
            <span class="text-[9px] font-medium text-slate-600 truncate w-full text-center">${escapeHtml(item.label)}</span>
          </button>
        `;
      })
      .join('');
  }

  function compressImageFile(file: File, maxDim = 320, quality = 0.8): Promise<string> {
    return new Promise((resolve, reject) => {
      const reader = new FileReader();
      reader.onerror = () => reject(new Error('File read error'));
      reader.onload = (ev) => {
        const img = new Image();
        img.onerror = () => reject(new Error('Invalid image'));
        img.onload = () => {
          let w = img.width;
          let h = img.height;
          if (w > maxDim || h > maxDim) {
            if (w >= h) {
              h = Math.round((h * maxDim) / w);
              w = maxDim;
            } else {
              w = Math.round((w * maxDim) / h);
              h = maxDim;
            }
          }
          const canvas = document.createElement('canvas');
          canvas.width = w;
          canvas.height = h;
          const ctx = canvas.getContext('2d');
          ctx?.drawImage(img, 0, 0, w, h);
          resolve(canvas.toDataURL('image/jpeg', quality));
        };
        img.src = String(ev.target?.result || '');
      };
      reader.readAsDataURL(file);
    });
  }

  function updateProdPhotoPreview(dataUrl: string): void {
    const preview = $('prod-photo-preview');
    const clearBtn = $('btn-clear-prod-photo');
    $input('prod-photo-data').value = dataUrl || '';
    if (dataUrl) {
      preview.innerHTML = `<img src="${dataUrl}" alt="Preview" class="w-full h-full object-cover" />`;
      clearBtn.classList.remove('hidden');
    } else {
      const cat = $input('prod-category').value;
      const icon = $input('prod-icon').value;
      const name = $input('prod-name').value;
      const vis = getCategoryVisual(cat, icon, name, iconStyle);
      preview.innerHTML = `<span class="premium-icon-tile w-full h-full flex items-center justify-center" style="background:${vis.grad}; --tile-shadow:${vis.shadow};"><span class="w-9 h-9 block">${vis.svg}</span></span>`;
      clearBtn.classList.add('hidden');
    }
  }

  // ==================== ICON STYLE ENGINE (5 cool-toned styles + classic fallback) ====================
  function buildIconStyleChooserHtml(): string {
    return ICON_STYLES.map((st) => {
      const isActive = iconStyle === st.id;
      return `
        <button type="button" data-select-icon-style="${st.id}" aria-pressed="${isActive ? 'true' : 'false'}" class="icon-style-opt ${isActive ? 'is-active' : 'border-slate-200 bg-white'} p-2.5 rounded-xl border text-left space-y-2 transition-colors w-full">
          <div class="flex items-center justify-between gap-2 min-w-0">
            <div class="min-w-0">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="text-xs font-bold text-slate-900 leading-normal">${escapeHtml(st.name)}</span>
                <span class="text-[10px] font-medium text-slate-500 leading-normal">${escapeHtml(st.labelMm)}</span>
              </div>
              <p class="text-[10px] text-slate-500 leading-normal mt-0.5">${escapeHtml(st.descMm)}</p>
            </div>
            <span class="icon-style-check shrink-0 px-1.5 py-0.5 rounded-md bg-sky-600 text-white text-[10px] font-bold items-center gap-0.5">✓ ရွေးထား</span>
          </div>
          <div class="icon-preview-strip flex items-center gap-1.5 flex-wrap" data-preview-style="${st.id}" aria-hidden="true">
            <span class="mat-ico-chip w-7 h-7 rounded-lg" title="Tab"><i data-lucide="store" class="w-3.5 h-3.5"></i></span>
            <span class="mat-ico-chip w-7 h-7 rounded-lg" title="Payment"><i data-lucide="banknote" class="w-3.5 h-3.5"></i></span>
            <span class="mat-ico-chip w-7 h-7 rounded-lg" title="Product"><i data-lucide="package" class="w-3.5 h-3.5"></i></span>
            <span class="mat-ico-chip w-7 h-7 rounded-lg" title="Report"><i data-lucide="bar-chart-3" class="w-3.5 h-3.5"></i></span>
            <span class="mat-ico-chip w-7 h-7 rounded-lg" title="Settings"><i data-lucide="settings" class="w-3.5 h-3.5"></i></span>
          </div>
        </button>
      `;
    }).join('');
  }

  function renderIconStylePicker(): void {
    const html = buildIconStyleChooserHtml();
    const themeDrawer = document.getElementById('icon-style-drawer');
    if (themeDrawer) themeDrawer.innerHTML = html;
    const settingsDrawer = document.getElementById('settings-icon-style-drawer');
    if (settingsDrawer) settingsDrawer.innerHTML = html;
    const publicDrawer = document.getElementById('public-icon-style-drawer');
    if (publicDrawer) publicDrawer.innerHTML = html;
    const def = ICON_STYLES.find((x) => x.id === iconStyle);
    const activeName = def ? def.name : 'Classic';
    const curLabel = document.getElementById('settings-icon-style-current');
    if (curLabel) curLabel.textContent = activeName;
    const loginCurLabel = document.getElementById('login-icon-style-current');
    if (loginCurLabel) loginCurLabel.textContent = activeName;
    renderLucideIcons();
  }

  function applyIconStyle(nextStyle: IconStyle, persist = true): void {
    iconStyle = resolveIconStyle(nextStyle);
    document.body.setAttribute('data-icon-style', iconStyle);
    if (persist) {
      try {
        localStorage.setItem(ICON_STYLE_STORAGE_KEY, iconStyle);
      } catch {
        // Ignore storage error
      }
    }
    renderIconStylePicker();
    if (canShowPosShell()) {
      renderPosCategories();
      renderPosProducts();
      renderProdIconPicker();
      updateNotificationBadge();
    }
    renderLucideIcons();
  }

  function canShowPosShell(): boolean {
    return shouldRenderPosShell({
      hasAuthenticatedUser: Boolean(currentUser),
      mustChangePin: Boolean(currentUser?.mustChangePin),
    });
  }

  function setFieldError(errId: string, inputId: string, message?: string): void {
    const errEl = document.getElementById(errId);
    const inpEl = document.getElementById(inputId);
    if (message) {
      if (errEl) {
        errEl.textContent = message;
        errEl.classList.remove('hidden');
      }
      if (inpEl) {
        inpEl.setAttribute('aria-invalid', 'true');
        inpEl.classList.add('border-rose-500', 'ring-1', 'ring-rose-200');
      }
    } else {
      if (errEl) {
        errEl.textContent = '';
        errEl.classList.add('hidden');
      }
      if (inpEl) {
        inpEl.removeAttribute('aria-invalid');
        inpEl.classList.remove('border-rose-500', 'ring-1', 'ring-rose-200');
      }
    }
  }

  function clearSummaryError(errId: string): void {
    const el = document.getElementById(errId);
    if (el) {
      el.textContent = '';
      el.classList.add('hidden');
    }
  }

  function clearUnauthenticatedShellDom(): void {
    const grid = document.getElementById('pos-product-grid');
    if (grid) grid.innerHTML = '';
    const cats = document.getElementById('pos-category-pills');
    if (cats) cats.innerHTML = '';
    const cartList = document.getElementById('cart-items-list');
    if (cartList) cartList.innerHTML = '';
    const mBar = document.getElementById('mobile-cart-bar');
    if (mBar) mBar.classList.add('hidden');
    const badge = document.getElementById('alert-badge-count');
    if (badge) {
      badge.textContent = '';
      badge.classList.add('hidden');
    }
  }

  // ==================== THEME ENGINE ====================
  function applyTheme(themeId: string, persist = true): void {
    const found = THEMES.find((t) => t.id === themeId) || THEMES[0];
    state.theme = found.id;
    document.body.setAttribute('data-theme', found.id);
    const metaTheme = document.querySelector('meta[name="theme-color"]');
    if (metaTheme) metaTheme.setAttribute('content', found.accent);
    if (persist) saveState();
    renderThemePickers();
    if (activeTab === 'reports') renderReports();
  }

  function renderThemePickers(): void {
    const grid = document.getElementById('theme-grid');
    if (grid) {
      grid.innerHTML = THEMES.map((t) => {
        const active = state.theme === t.id;
        return `
          <button type="button" data-select-theme="${t.id}" class="p-3 rounded-2xl border text-left transition-all flex items-center gap-3 ${active ? 'border-emerald-600 ring-2 ring-emerald-500 bg-emerald-50' : 'border-slate-200 hover:border-slate-400'}">
            <span class="w-9 h-9 rounded-xl shrink-0 flex items-center justify-center shadow-xs border border-black/10" style="background:${t.bg}">
              <span class="w-4 h-4 rounded-full" style="background:${t.accent}"></span>
            </span>
            <div class="min-w-0">
              <p class="text-xs font-bold text-slate-900 truncate">${escapeHtml(t.name)}</p>
              <p class="text-[10px] text-slate-500 truncate">${escapeHtml(t.sub)}</p>
            </div>
          </button>
        `;
      }).join('');
    }

    const loginSwatches = document.getElementById('login-theme-swatches');
    if (loginSwatches) {
      loginSwatches.innerHTML = THEMES.map((t) => {
        const active = state.theme === t.id;
        return `
          <button type="button" data-select-theme="${t.id}" aria-label="${escapeHtml(t.name)}" title="${escapeHtml(t.name)} (${escapeHtml(t.sub)})" class="w-8 h-8 rounded-full border-2 flex items-center justify-center transition-all ${active ? 'scale-110 ring-2 ring-offset-2 ring-slate-400 shadow-sm' : 'hover:scale-105 opacity-85 hover:opacity-100'}" style="background:${t.bg}; border-color:${t.accent}">
            <span class="w-4 h-4 rounded-full flex items-center justify-center text-white text-[9px] font-bold" style="background:${t.accent}">${active ? '✓' : ''}</span>
          </button>
        `;
      }).join('');
    }
  }

  // ==================== AUTH, RBAC, LOCKOUT & AUDIT LOG ====================
  function isOwner(): boolean {
    return Boolean(currentUser && currentUser.role === 'owner' && !currentUser.mustChangePin);
  }

  function logAudit(
    action: string,
    detail: string,
    level: 'info' | 'warning' | 'danger' = 'info',
    actorOverride?: { actor: string; actorRole: 'owner' | 'cashier' | 'system' },
  ): void {
    recordLocalAudit({
      actor: actorOverride?.actor || currentUser?.username || 'guest',
      actorRole: actorOverride?.actorRole || currentUser?.role || 'system',
      action,
      detail,
      level,
    });
    const backupModal = document.getElementById('modal-backup');
    if (backupModal && !backupModal.classList.contains('hidden') && isOwner()) {
      renderAuditLog();
    }
    if (
      action === 'login_fail' ||
      action === 'auth_lockout' ||
      action === 'void_sale' ||
      action === 'refund_sale' ||
      action === 'backup_export' ||
      action === 'backup_import' ||
      action === 'role_change' ||
      action === 'pin_change'
    ) {
      refreshNotifications(false);
    }
  }

  function requireOwner(featureLabel = 'ဤလုပ်ဆောင်ချက်'): boolean {
    if (isOwner()) return true;
    showToast(`${featureLabel} ကို ဆိုင်ရှင် (Owner) သာ အသုံးပြုနိုင်ပါသည်`, 'warning');
    logAudit('access_denied', `${featureLabel} — ခွင့်ပြုချက်မရှိပါ`, 'warning');
    return false;
  }

  function requestOwnerApproval(desc: string, onApproved: (approver: Account) => void): void {
    if (isOwner() && currentUser) {
      onApproved(currentUser);
      return;
    }
    ownerApprovalCallback = onApproved;
    const descEl = document.getElementById('owner-approval-desc');
    if (descEl) descEl.textContent = desc;
    const errEl = document.getElementById('owner-approval-error');
    if (errEl) errEl.classList.add('hidden');
    const uEl = document.getElementById('owner-approval-username') as HTMLInputElement | null;
    const pEl = document.getElementById('owner-approval-pin') as HTMLInputElement | null;
    if (uEl) uEl.value = '';
    if (pEl) pEl.value = '';
    openModal('modal-owner-approval');
    renderLucideIcons();
    uEl?.focus();
  }

  const AUDIT_LABELS: Record<string, string> = {
    owner_setup: 'ဆိုင်ရှင်အကောင့် စတင်သတ်မှတ်',
    login_success: 'အကောင့်ဝင် အောင်မြင်',
    login_fail: 'အကောင့်ဝင် မအောင်မြင်',
    auth_lockout: 'PIN မှားယွင်းမှုကြောင့် ခေတ္တပိတ်',
    logout: 'အကောင့်ထွက်',
    pin_change: 'PIN ပြောင်းလဲ',
    legacy_migration: 'အကောင့်ဟောင်း Hash ပြောင်းလဲ',
    void_sale: 'ဘောင်ချာ Void/ပယ်ဖျက်',
    refund_sale: 'ပစ္စည်းပြန်အပ်/ငွေပြန်အမ်း',
    price_change: 'ဈေးနှုန်းပြောင်းလဲ',
    stock_change: 'လက်ကျန်ပြင်ဆင်',
    product_create: 'ပစ္စည်းအသစ်ထည့်',
    product_delete: 'ပစ္စည်းဖျက်',
    backup_export: 'Backup ထုတ်ယူ',
    backup_import: 'Backup ပြန်သွင်း',
    role_change: 'ရာထူးပြောင်းလဲ',
    account_create: 'အကောင့်အသစ်ဖန်တီး',
    account_delete: 'အကောင့်ဖျက်',
    owner_approval_ok: 'ဆိုင်ရှင်ခွင့်ပြုချက် အောင်မြင်',
    owner_approval_fail: 'ဆိုင်ရှင်ခွင့်ပြုချက် ငြင်းပယ်',
    access_denied: 'ခွင့်ပြုချက်မရှိ ဝင်ရောက်ရန်ကြိုးစားမှု',
  };

  function renderAuditLog(): void {
    const container = document.getElementById('settings-audit-list');
    const countEl = document.getElementById('audit-count-label');
    const filterEl = document.getElementById('audit-filter-level') as HTMLSelectElement | null;
    if (!container) return;
    if (!isOwner()) {
      container.innerHTML = '';
      return;
    }
    const filter = filterEl?.value || 'all';
    const entries = loadLocalAuditLog().filter((e) => (filter === 'all' ? true : e.level === filter));
    if (countEl) countEl.textContent = `${entries.length} ခု`;
    if (entries.length === 0) {
      container.innerHTML =
        '<p class="text-xs text-slate-400 text-center py-4 bg-slate-50 border border-slate-200 rounded-xl">မှတ်တမ်း မရှိသေးပါ</p>';
      return;
    }
    container.innerHTML = entries
      .slice(0, 100)
      .map((entry) => {
        const dt = new Date(entry.timestamp);
        const timeStr = Number.isNaN(dt.getTime())
          ? entry.timestamp
          : `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}-${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
        const badgeCls =
          entry.level === 'danger'
            ? 'bg-rose-100 text-rose-800 border-rose-200'
            : entry.level === 'warning'
              ? 'bg-amber-100 text-amber-800 border-amber-200'
              : 'bg-slate-100 text-slate-700 border-slate-200';
        const label = AUDIT_LABELS[entry.action] || entry.action;
        return `
          <div class="p-2 rounded-xl bg-white border border-slate-200 flex items-start justify-between gap-2 text-[11px]">
            <div class="min-w-0 space-y-0.5">
              <div class="flex items-center gap-1.5 flex-wrap">
                <span class="px-1.5 py-0.5 rounded-md border font-semibold ${badgeCls}">${escapeHtml(label)}</span>
                <span class="font-mono text-slate-600">@${escapeHtml(entry.actor)}</span>
                <span class="text-slate-400">(${escapeHtml(entry.actorRole)})</span>
              </div>
              <p class="text-slate-700 break-words">${escapeHtml(entry.detail)}</p>
            </div>
            <span class="text-[10px] font-mono text-slate-400 whitespace-nowrap shrink-0">${escapeHtml(timeStr)}</span>
          </div>
        `;
      })
      .join('');
  }

  function refreshLockoutBanner(): number {
    const lockMsg = document.getElementById('login-lockout-msg');
    const submitBtn = document.querySelector<HTMLButtonElement>('#form-login button[type="submit"]');
    const lockState = loadLockoutState();
    const remSec = getLockoutRemainingSec(lockState);
    if (remSec > 0) {
      if (lockMsg) {
        lockMsg.textContent = `PIN မှားယွင်းမှု များပြားနေပါသဖြင့် ${remSec} စက္ကန့် စောင့်ပြီးမှ ပြန်ကြိုးစားပါ။`;
        lockMsg.classList.remove('hidden');
      }
      if (submitBtn) submitBtn.disabled = true;
      if (lockoutTimerId === null) {
        lockoutTimerId = window.setInterval(() => {
          if (disposed) return;
          const left = refreshLockoutBanner();
          if (left <= 0 && lockoutTimerId !== null) {
            window.clearInterval(lockoutTimerId);
            lockoutTimerId = null;
          }
        }, 1000);
      }
    } else {
      if (lockMsg) lockMsg.classList.add('hidden');
      if (submitBtn) submitBtn.disabled = false;
      if (lockoutTimerId !== null) {
        window.clearInterval(lockoutTimerId);
        lockoutTimerId = null;
      }
    }
    return remSec;
  }

  function openForcePinModal(acc: Account): void {
    const descEl = document.getElementById('force-pin-desc');
    if (descEl) {
      descEl.textContent = acc.legacyMigrated
        ? `"${acc.fullName}" (@${acc.username}) အကောင့်ဟောင်းကို လုံခြုံစွာ ပြောင်းလဲထားပါသည်။ ဆက်သုံးရန် အနည်းဆုံး ဂဏန်း ၆ လုံးပါ ခိုင်မာသော PIN အသစ် သတ်မှတ်ပါ။`
        : `"${acc.fullName}" (@${acc.username}) ၏ PIN သည် လုံခြုံမှုအားနည်းနေပါသည်။ ဆက်သုံးရန် ဂဏန်း ၆ လုံးအထက် PIN အသစ် ပြောင်းလဲပါ။`;
    }
    clearSummaryError('force-pin-error');
    setFieldError('err-force-pin', 'force-pin-new');
    setFieldError('err-force-pin-confirm', 'force-pin-confirm');
    const p1 = document.getElementById('force-pin-new') as HTMLInputElement | null;
    const p2 = document.getElementById('force-pin-confirm') as HTMLInputElement | null;
    if (p1) p1.value = '';
    if (p2) p2.value = '';
    openModal('modal-force-pin');
    renderLucideIcons();
    p1?.focus();
  }

  function updateAuthUI(): void {
    const loginScreen = $('login-screen');
    const posShell = document.getElementById('pos-shell-root');
    const loginShopName = document.getElementById('login-shop-name');
    if (loginShopName) loginShopName.textContent = state.shop.name || 'မြန်မာ POS';

    const needsOwnerSetup = !hasConfiguredOwner(state.accounts);
    const firstRunForm = document.getElementById('form-first-run-owner');
    const loginForm = document.getElementById('form-login');
    const regForm = document.getElementById('form-register');
    const tabLoginBtn = document.getElementById('btn-auth-tab-login');
    const tabRegBtn = document.getElementById('btn-auth-tab-register');
    const forceModal = document.getElementById('modal-force-pin');
    const showShell = canShowPosShell();

    // Public self-registration tab stays closed whenever an owner exists (or during first-run setup)
    if (tabRegBtn) tabRegBtn.classList.add('hidden');
    if (regForm) regForm.classList.add('hidden');
    if (tabLoginBtn) {
      tabLoginBtn.textContent = needsOwnerSetup ? 'ဆိုင်ရှင်သတ်မှတ်ရန်' : 'အကောင့်ဝင်ရန်';
    }

    // Never expose POS shell, sample products, prices, or actions before valid auth & PIN change
    if (posShell) {
      if (showShell) {
        posShell.classList.remove('hidden');
        posShell.classList.add('flex');
        posShell.removeAttribute('aria-hidden');
        posShell.removeAttribute('inert');
      } else {
        posShell.classList.add('hidden');
        posShell.classList.remove('flex');
        posShell.setAttribute('aria-hidden', 'true');
        posShell.setAttribute('inert', '');
        clearUnauthenticatedShellDom();
      }
    }

    document.body.setAttribute(
      'data-auth-state',
      showShell
        ? 'authenticated'
        : needsOwnerSetup
          ? 'setup'
          : currentUser?.mustChangePin
            ? 'force-pin'
            : 'login',
    );

    if (!currentUser) {
      if (forceModal) {
        forceModal.classList.add('hidden');
        forceModal.classList.remove('flex');
      }
      loginScreen.classList.remove('hidden');
      loginScreen.classList.add('flex');
      if (needsOwnerSetup) {
        firstRunForm?.classList.remove('hidden');
        loginForm?.classList.add('hidden');
        const cloudForm = document.getElementById('form-cloud-login');
        if (cloudForm && !cloudForm.classList.contains('hidden')) {
          firstRunForm?.classList.add('hidden');
        }
        const shopEl = document.getElementById('first-owner-shop') as HTMLInputElement | null;
        if (shopEl && !shopEl.value) shopEl.value = state.shop.name || '';
      } else {
        firstRunForm?.classList.add('hidden');
        const cloudForm = document.getElementById('form-cloud-login');
        if (cloudForm && cloudForm.classList.contains('hidden')) {
          loginForm?.classList.remove('hidden');
        }
        refreshLockoutBanner();
      }
      renderLucideIcons();
      return;
    }

    loginScreen.classList.add('hidden');
    loginScreen.classList.remove('flex');

    if (currentUser.mustChangePin) {
      openForcePinModal(currentUser);
      return;
    } else if (forceModal) {
      forceModal.classList.add('hidden');
      forceModal.classList.remove('flex');
    }

    $('header-user-name').textContent = currentUser.fullName;
    $('header-user-role').textContent = isOwner() ? 'ဆိုင်ရှင် (Admin)' : 'အရောင်းဝန်ထမ်း';

    const ownerOnlyTabs = ['inventory', 'reports'];
    document.querySelectorAll<HTMLButtonElement>('.nav-tab, .nav-tab-mobile').forEach((btn) => {
      if (btn.dataset.tab && ownerOnlyTabs.includes(btn.dataset.tab)) {
        btn.classList.toggle('hidden', !isOwner());
      }
    });
    const mobNav = document.getElementById('mobile-nav-bar');
    if (mobNav) {
      mobNav.classList.toggle('grid-cols-4', isOwner());
      mobNav.classList.toggle('grid-cols-2', !isOwner());
    }
    $('btn-open-backup').classList.toggle('hidden', !isOwner());
    // Bell Notification Center is available to both owner & cashier (logic strictly filters visibility)
    $('btn-alerts-shortcut').classList.remove('hidden');

    if (!isOwner() && ownerOnlyTabs.includes(activeTab)) {
      activeTab = 'pos';
    }
  }

  async function loginWithCredentials(
    username: string,
    password: string,
  ): Promise<{ ok: boolean; error?: string; lockedSec?: number }> {
    const lockBefore = loadLockoutState();
    const remBefore = getLockoutRemainingSec(lockBefore);
    if (remBefore > 0) {
      refreshLockoutBanner();
      return {
        ok: false,
        lockedSec: remBefore,
        error: `PIN မှားယွင်းမှု များနေသဖြင့် ${remBefore} စက္ကန့် စောင့်ပြီးမှ ပြန်ကြိုးစားပါ။`,
      };
    }

    const u = String(username || '').trim().toLowerCase();
    const p = String(password || '').trim();
    const acc = state.accounts.find((a) => a.username.toLowerCase() === u);

    let verified = { ok: false, legacy: false, weak: false };
    if (acc) {
      verified = await verifyAccountPin(acc, p);
    }

    if (!acc || !verified.ok) {
      const { next, justLocked, lockDurationSec } = computeNextLockoutState(lockBefore);
      saveLockoutState(next);
      logAudit(
        justLocked ? 'auth_lockout' : 'login_fail',
        justLocked
          ? `Username "${u || '-'}" မှားယွင်းမှု ၅ ကြိမ်ပြည့်၍ ${lockDurationSec}s ပိတ်ထားသည်`
          : `Username "${u || '-'}" ဝင်ရောက်မှု မအောင်မြင်ပါ`,
        justLocked ? 'danger' : 'warning',
        { actor: u || 'unknown', actorRole: 'system' },
      );
      if (justLocked) {
        refreshLockoutBanner();
        return {
          ok: false,
          lockedSec: lockDurationSec,
          error: `PIN မှားယွင်းမှု ${LOCKOUT_THRESHOLD} ကြိမ်ပြည့်သဖြင့် ${lockDurationSec} စက္ကန့် ခေတ္တပိတ်ထားပါသည်။`,
        };
      }
      const leftTries = Math.max(1, LOCKOUT_THRESHOLD - next.failedCount);
      return {
        ok: false,
        error: `Username သို့မဟုတ် PIN မမှန်ကန်ပါ။ (ကျန်ရှိသော အခွင့်အရေး: ${leftTries} ကြိမ်)`,
      };
    }

    clearLockoutState();
    refreshLockoutBanner();

    if (verified.legacy) {
      const cred = await createPinCredential(p);
      acc.pinHash = cred.pinHash;
      acc.pinSalt = cred.pinSalt;
      delete acc.password;
      acc.mustChangePin = true;
      acc.legacyMigrated = true;
      saveLocalOnly();
      logAudit(
        'legacy_migration',
        `@${acc.username} အကောင့်ဟောင်းအား Salted Hash ပြောင်းပြီး PIN အသစ်ပြောင်းရန် သတ်မှတ်ထားသည်`,
        'warning',
        { actor: acc.username, actorRole: acc.role },
      );
    } else if (verified.weak) {
      acc.mustChangePin = true;
      saveLocalOnly();
    }

    currentUser = acc;
    try {
      localStorage.setItem(SESSION_KEY, acc.id);
    } catch {
      // Ignore storage error
    }
    logAudit('login_success', `${acc.fullName} (@${acc.username}) ဝင်ရောက်သည်`, 'info', {
      actor: acc.username,
      actorRole: acc.role,
    });
    updateAuthUI();
    if (!acc.mustChangePin) {
      switchTab('pos');
      showToast(`ကြိုဆိုပါတယ် ${acc.fullName}!`, 'success');
    } else {
      showToast('လုံခြုံရေးအတွက် PIN အသစ် ပြောင်းလဲပေးပါ', 'warning');
    }
    return { ok: true };
  }

  function logoutUser(): void {
    if (currentUser) {
      logAudit('logout', `${currentUser.fullName} (@${currentUser.username}) အကောင့်မှ ထွက်သည်`, 'info');
    }
    currentUser = null;
    try {
      localStorage.removeItem(SESSION_KEY);
    } catch {
      // Ignore storage error
    }
    cart = [];
    $input('login-username').value = '';
    $input('login-password').value = '';
    const cpw = document.getElementById('login-cloud-password') as HTMLInputElement | null;
    if (cpw) cpw.value = '';
    $('login-error-msg').classList.add('hidden');
    updateAuthUI();
    showToast('အကောင့်မှ ထွက်ပြီးပါပြီ', 'info');
  }

  function renderAccountsList(): void {
    const container = document.getElementById('settings-accounts-list');
    if (!container) return;
    if (!isOwner()) {
      container.innerHTML = '';
      return;
    }
    container.innerHTML = state.accounts
      .map((acc) => {
        const isCurrent = currentUser && currentUser.id === acc.id;
        const statusTag = acc.mustChangePin
          ? '<span class="text-[10px] text-amber-700 font-semibold">• PIN ပြောင်းရန်လို</span>'
          : acc.pinHash
            ? '<span class="text-[10px] text-emerald-700 font-semibold">• Hash</span>'
            : acc.password
              ? '<span class="text-[10px] text-amber-700 font-semibold">• Legacy</span>'
              : '';
        return `
          <div class="acc-row flex items-center justify-between gap-2 p-2.5 rounded-xl bg-slate-50 border border-slate-200 text-xs">
            <div class="min-w-0">
              <p class="font-bold text-slate-900 truncate">${escapeHtml(acc.fullName)} ${isCurrent ? '<span class="text-[10px] text-emerald-700 font-semibold">(လက်ရှိ)</span>' : ''}</p>
              <p class="text-[11px] text-slate-500 font-mono truncate">@${escapeHtml(acc.username)} • ${acc.role === 'owner' ? 'ဆိုင်ရှင် (Admin)' : 'ဝန်ထမ်း (Cashier)'} ${statusTag}</p>
            </div>
            <div class="flex items-center gap-1 shrink-0 flex-wrap justify-end">
              ${!isCurrent ? `<select data-role-acc="${escapeHtml(acc.id)}" class="px-1.5 py-1 rounded-lg border border-slate-200 bg-white text-[10px] font-semibold text-slate-700" title="ရာထူးပြောင်းရန်">
                <option value="cashier" ${acc.role === 'cashier' ? 'selected' : ''}>Cashier</option>
                <option value="owner" ${acc.role === 'owner' ? 'selected' : ''}>Owner</option>
              </select>` : ''}
              ${!acc.cloudUid ? `<button type="button" data-edit-pin-acc="${escapeHtml(acc.id)}" class="px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-emerald-50 hover:border-emerald-300 text-slate-700 text-[10px] font-semibold" title="PIN ပြောင်းရန်">PIN ပြောင်း</button>` : ''}
              ${!isCurrent ? `<button type="button" data-del-acc="${escapeHtml(acc.id)}" class="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50" title="အကောင့်ဖျက်ရန်"><i data-lucide="trash-2" class="w-4 h-4"></i></button>` : ''}
            </div>
          </div>
        `;
      })
      .join('');
    renderLucideIcons();
  }

  // ==================== AI ASSISTANT ====================
  function formatAiRichText(raw: string): string {
    return escapeHtml(raw || '').replace(
      /\*\*(.+?)\*\*/g,
      '<strong class="font-bold text-slate-900">$1</strong>',
    );
  }

  function persistAiChat(): void {
    state.aiChatHistory = aiMessages.slice(-40);
    saveState({ skipSync: true });
  }

  function updateAiStatusUI(): void {
    const pill = document.getElementById('ai-status-pill');
    if (!pill) return;
    const cfg = state.aiConfig;
    const devKey = getDeviceAiKey();
    if (devKey) {
      const provName = cfg.provider === 'openai' ? 'OpenAI' : 'Gemini';
      pill.textContent = `ချိတ်ဆက်ထားသည် (ဤစက်တွင်းသာ): ${provName} (${cfg.model || 'default'})`;
      pill.className = 'text-[11px] font-semibold text-emerald-700';
    } else {
      pill.textContent = 'API Key မချိတ်ရသေးပါ (စက်တွင်းအခြေခံသုံးသပ်ချက်)';
      pill.className = 'text-[11px] text-slate-500';
    }
  }

  function renderAiMessages(): void {
    const box = document.getElementById('ai-chat-messages');
    if (!box) return;
    box.innerHTML = aiMessages
      .map((m, idx) => {
        if (m.role === 'user') {
          return `
            <div class="flex justify-end">
              <div class="max-w-[85%] rounded-2xl px-3.5 py-2.5 text-xs sm:text-sm leading-relaxed whitespace-pre-wrap bg-emerald-600 text-white rounded-br-sm shadow-xs">${escapeHtml(m.text)}</div>
            </div>
          `;
        }
        return `
          <div class="flex justify-start">
            <div class="max-w-[88%] rounded-2xl px-4 py-3 text-xs sm:text-sm leading-relaxed bg-white border border-slate-200 text-slate-800 rounded-bl-sm shadow-xs space-y-2">
              <div class="whitespace-pre-wrap">${formatAiRichText(m.text)}</div>
              <div class="flex justify-end pt-1 border-t border-slate-100">
                <button type="button" data-copy-ai="${idx}" class="text-[10px] font-semibold text-slate-500 hover:text-emerald-700 inline-flex items-center gap-1 transition-colors">
                  <i data-lucide="copy" class="w-3 h-3"></i>
                  <span>ကူးယူမည်</span>
                </button>
              </div>
            </div>
          </div>
        `;
      })
      .join('');
    renderLucideIcons();
    if (aiBusy) {
      box.innerHTML += `
        <div class="flex justify-start">
          <div class="rounded-2xl px-4 py-3 text-xs bg-white border border-slate-200 text-slate-600 flex items-center gap-2 shadow-xs">
            <span class="flex items-center gap-1"><span class="typing-dot"></span><span class="typing-dot"></span><span class="typing-dot"></span></span>
            <span>AI သုံးသပ်နေပါသည်...</span>
          </div>
        </div>
      `;
    }
    box.scrollTop = box.scrollHeight;
  }

  function buildPosContextSummary(): string {
    const today = getTodayStr();
    const todaySales = state.sales.filter((s) => s.date === today && s.status !== 'voided');
    const todayRev = todaySales.reduce((a, s) => a + s.total, 0);
    const todayProfit = todaySales.reduce((a, s) => a + s.profit, 0);
    const lowItems = state.products.filter((p) => isLowStock(p)).map((p) => `${p.name} (ကျန် ${p.stock})`);
    const expItems = state.products
      .filter((p) => getExpiryStatus(p.expiryDate) === 'expiring')
      .map((p) => `${p.name} (${getDaysUntilExpiry(p.expiryDate)} ရက်ကျန်)`);
    const expiredItems = state.products
      .filter((p) => getExpiryStatus(p.expiryDate) === 'expired')
      .map((p) => p.name);
    const invCost = state.products.reduce((a, p) => a + p.cost * p.stock, 0);

    const thisMonth = today.slice(0, 7);
    const monthSales = state.sales.filter(
      (s) => (s.date || '').startsWith(thisMonth) && s.status !== 'voided',
    );
    const monthRev = monthSales.reduce((a, s) => a + s.total, 0);
    const monthGross = monthSales.reduce((a, s) => a + s.profit, 0);
    const monthExp = (state.expenses || [])
      .filter((e) => (e.date || '').startsWith(thisMonth))
      .reduce((a, e) => a + (Number(e.amount) || 0), 0);
    const totalCreditOwed = (state.customers || []).reduce((a, c) => a + Math.max(0, c.balance || 0), 0);
    const totalSupplierDue = (state.purchases || []).reduce((a, po) => a + Math.max(0, po.dueAmount || 0), 0);

    const prodStats: Record<string, { qty: number; rev: number }> = {};
    monthSales.forEach((s) =>
      s.items.forEach((it) => {
        if (!prodStats[it.name]) prodStats[it.name] = { qty: 0, rev: 0 };
        prodStats[it.name].qty += it.qty;
        prodStats[it.name].rev += it.lineTotal;
      }),
    );
    const topProds = Object.entries(prodStats)
      .sort((a, b) => b[1].rev - a[1].rev)
      .slice(0, 5)
      .map(([n, v]) => `${n} (${v.qty} ခု / ${formatKs(v.rev)})`);

    return [
      `ဆိုင်အမည်: ${state.shop.name}`,
      `ရက်စွဲ: ${today}`,
      `ဒီနေ့အရောင်း: ${formatKs(todayRev)} (ဘောင်ချာ ${todaySales.length} ခု)၊ ဒီနေ့အမြတ်: ${formatKs(todayProfit)}`,
      `ယခုလ (${thisMonth}) အရောင်း: ${formatKs(monthRev)}၊ အကြမ်းအမြတ်: ${formatKs(monthGross)}၊ အသုံးစရိတ်: ${formatKs(monthExp)}၊ အသားတင်အမြတ်: ${formatKs(monthGross - monthExp)}`,
      `အရောင်းရဆုံး ပစ္စည်းများ: ${topProds.length ? topProds.join(', ') : 'မရှိသေးပါ'}`,
      `ဖောက်သည် ရရန်အကြွေးစုစုပေါင်း: ${formatKs(totalCreditOwed)}`,
      `ကုန်ပေးသွင်းသူ ပေးရန်ကျန်ငွေ: ${formatKs(totalSupplierDue)}`,
      `စုစုပေါင်းပစ္စည်းအမျိုးအစား: ${state.products.length} မျိုး၊ လက်ကျန်တန်ဖိုး(အရင်း): ${formatKs(invCost)}`,
      `လက်ကျန်နည်းပစ္စည်းများ: ${lowItems.length ? lowItems.join(', ') : 'မရှိပါ'}`,
      `သက်တမ်းကုန်ခါနီး (၃၀ ရက်အတွင်း): ${expItems.length ? expItems.join(', ') : 'မရှိပါ'}`,
      `သက်တမ်းကုန်ပြီး (ရောင်းမရ): ${expiredItems.length ? expiredItems.join(', ') : 'မရှိပါ'}`,
    ].join('\n');
  }

  function generateLocalSmartReply(prompt: string): string {
    const today = getTodayStr();
    const todaySales = state.sales.filter((s) => s.date === today && s.status !== 'voided');
    const todayRev = todaySales.reduce((a, s) => a + s.total, 0);
    const todayProfit = todaySales.reduce((a, s) => a + s.profit, 0);
    const lowItems = state.products.filter((p) => isLowStock(p));
    const expItems = state.products.filter((p) => getExpiryStatus(p.expiryDate) === 'expiring');
    const expiredItems = state.products.filter((p) => getExpiryStatus(p.expiryDate) === 'expired');

    const thisMonth = today.slice(0, 7);
    const monthSales = state.sales.filter(
      (s) => (s.date || '').startsWith(thisMonth) && s.status !== 'voided',
    );
    const monthRev = monthSales.reduce((a, s) => a + s.total, 0);
    const monthGross = monthSales.reduce((a, s) => a + s.profit, 0);
    const monthExp = (state.expenses || [])
      .filter((e) => (e.date || '').startsWith(thisMonth))
      .reduce((a, e) => a + (Number(e.amount) || 0), 0);
    const debtors = (state.customers || []).filter((c) => (c.balance || 0) > 0);
    const totalCredit = debtors.reduce((a, c) => a + c.balance, 0);
    const supplierDue = (state.purchases || []).reduce((a, po) => a + Math.max(0, po.dueAmount || 0), 0);

    const p = prompt.toLowerCase();
    if (p.includes('အကြွေး') || p.includes('သတိပေးစာ')) {
      if (debtors.length === 0) {
        return 'လက်ရှိတွင် ဖောက်သည်အကြွေးကျန်စာရင်း မရှိပါ။ အားလုံး ရှင်းလင်းပြီးဖြစ်ပါသည်။';
      }
      const listTxt = debtors
        .map((c, i) => `${i + 1}. ${c.name} — **${formatKs(c.balance)}** (${c.phone || 'ဖုန်းမရှိ'})`)
        .join('\n');
      return `**လက်ရှိ အကြွေးကျန်ဖောက်သည်များ (စုစုပေါင်း ${formatKs(totalCredit)})**\n${listTxt}\n\n**ယဉ်ကျေးသော အကြွေးသတိပေးစာ နမူနာ:**\n"မင်္ဂလာပါ ${debtors[0].name}၊ ${state.shop.name} မှ ဆက်သွယ်ခြင်းဖြစ်ပါတယ်။ လက်ရှိအကြွေးကျန် ${formatKs(debtors[0].balance)} အဆင်ပြေသည့်အချိန် ရှင်းပေးနိုင်ရန် မေတ္တာဖြင့် သတိပေးအပ်ပါတယ်။ ဝယ်ယူအားပေးမှုအတွက် ကျေးဇူးတင်ပါတယ်။"`;
    }
    if (p.includes('အသုံးစရိတ်') || p.includes('ကုန်သည်')) {
      return `**အသုံးစရိတ်နှင့် ကုန်ပေးသွင်းသူ အခြေအနေ (${thisMonth})**\n• ယခုလ အသုံးစရိတ်: **${formatKs(monthExp)}**\n• ယခုလ အကြမ်းအမြတ်: **${formatKs(monthGross)}**\n• ယခုလ အသားတင်အမြတ်: **${formatKs(monthGross - monthExp)}**\n• ကုန်သည်ဆီ ပေးရန်ကျန်ငွေ: **${formatKs(supplierDue)}**`;
    }
    if (p.includes('အရောင်းရဆုံး') || p.includes('လချုပ်')) {
      const prodMap: Record<string, { qty: number; rev: number }> = {};
      monthSales.forEach((s) =>
        s.items.forEach((it) => {
          if (!prodMap[it.name]) prodMap[it.name] = { qty: 0, rev: 0 };
          prodMap[it.name].qty += it.qty;
          prodMap[it.name].rev += it.lineTotal;
        }),
      );
      const top = Object.entries(prodMap)
        .sort((a, b) => b[1].rev - a[1].rev)
        .slice(0, 5);
      const topStr = top.length
        ? top.map(([n, v], i) => `${i + 1}. ${n} — ${v.qty} ခု (**${formatKs(v.rev)}**)`).join('\n')
        : 'ယခုလအတွင်း အရောင်းမှတ်တမ်း မရှိသေးပါ';
      return `**ယခုလ (${thisMonth}) လချုပ် အနှစ်ချုပ်**\n• စုစုပေါင်းအရောင်း: **${formatKs(monthRev)}** (${monthSales.length} ဘောင်ချာ)\n• အကြမ်းအမြတ်: **${formatKs(monthGross)}** | အသုံးစရိတ်: **${formatKs(monthExp)}**\n• အသားတင်အမြတ်: **${formatKs(monthGross - monthExp)}**\n\n**အရောင်းရဆုံး ပစ္စည်းများ:**\n${topStr}`;
    }
    if (p.includes('ပြန်မှာ') || p.includes('လက်ကျန်')) {
      if (lowItems.length === 0) {
        return 'လက်ရှိတွင် လက်ကျန်နည်းနေသော ပစ္စည်းမရှိပါ။ ပစ္စည်းအားလုံး လက်ကျန်လုံလောက်နေပါသည်။';
      }
      return (
        `ပြန်လည်မှာယူသင့်သော လက်ကျန်နည်းပစ္စည်း ${lowItems.length} မျိုး တွေ့ရှိပါသည်:\n` +
        lowItems
          .map((it, i) => `${i + 1}. ${it.name} — လက်ကျန် ${it.stock} ခု (ဝယ်ဈေး ${formatKs(it.cost)})`)
          .join('\n') +
        '\n\n(အသေးစိတ် AI သုံးသပ်ချက်အတွက် အပေါ်မှ API Key ချိတ်ဆက်နိုင်ပါသည်။)'
      );
    }
    if (p.includes('သက်တမ်း') || p.includes('ပရိုမိုးရှင်း')) {
      const lines: string[] = [];
      if (expItems.length > 0) {
        lines.push(
          `သက်တမ်းကုန်ခါနီး ပစ္စည်း ${expItems.length} မျိုး:\n` +
            expItems
              .map(
                (it) =>
                  `• ${it.name} (${getDaysUntilExpiry(it.expiryDate)} ရက်ကျန်) — 10% မှ 20% လျှော့ဈေး သို့မဟုတ် တွဲရောင်း (Bundle) ပြုလုပ်ရန် အကြံပြုပါသည်။`,
              )
              .join('\n'),
        );
      }
      if (expiredItems.length > 0) {
        lines.push(
          `သက်တမ်းကုန်ပြီး ပစ္စည်း ${expiredItems.length} မျိုး (${expiredItems.map((x) => x.name).join('၊ ')}) ကို စင်ပေါ်မှ ဖယ်ရှားထားရန် လိုအပ်ပါသည်။`,
        );
      }
      return lines.length ? lines.join('\n\n') : 'လက်ရှိတွင် သက်တမ်းကုန်ခါနီး ပစ္စည်းမရှိပါ။';
    }
    return `လက်ရှိဆိုင်အကျဉ်းချုပ် (${today}):
• ဒီနေ့အရောင်း: ${formatKs(todayRev)} (${todaySales.length} ဘောင်ချာ)
• ဒီနေ့အမြတ်: ${formatKs(todayProfit)}
• လက်ကျန်နည်း: ${lowItems.length} မျိုး | သက်တမ်းကုန်ခါနီး: ${expItems.length} မျိုး | သက်တမ်းကုန်: ${expiredItems.length} မျိုး

💡 ပိုမိုပြည့်စုံသော စီးပွားရေးအကြံဉာဏ်များအတွက် အပေါ်မှ "API Key" တွင် Gemini သို့မဟုတ် OpenAI API Key ထည့်သွင်းအသုံးပြုနိုင်ပါသည်။`;
  }

  async function callLiveAiApi(userPrompt: string): Promise<string | null> {
    const cfg = state.aiConfig;
    const apiKey = getDeviceAiKey();
    if (!apiKey) return null;

    const systemInstruction =
      'You are a helpful Myanmar retail POS business assistant. Always reply concisely and practically in natural Burmese based on the live shop data provided.';
    const fullUserMessage = `လက်ရှိဆိုင်ဒေတာ:\n${buildPosContextSummary()}\n\nအသုံးပြုသူမေးခွန်း: ${userPrompt}`;

    if (cfg.provider === 'openai') {
      const model = (cfg.model || 'gpt-4o-mini').trim();
      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model,
          messages: [
            { role: 'system', content: systemInstruction },
            { role: 'user', content: fullUserMessage },
          ],
          temperature: 0.6,
        }),
      });
      const data = (await res.json()) as any;
      if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
      return data?.choices?.[0]?.message?.content || 'AI မှ အဖြေမရရှိပါ။';
    }
    const model = (cfg.model || 'gemini-2.5-flash').trim();
    const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
    const res = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: systemInstruction }] },
        contents: [{ role: 'user', parts: [{ text: fullUserMessage }] }],
      }),
    });
    const data = (await res.json()) as any;
    if (!res.ok) throw new Error(data?.error?.message || `HTTP ${res.status}`);
    return data?.candidates?.[0]?.content?.parts?.[0]?.text || 'AI မှ အဖြေမရရှိပါ။';
  }

  async function sendAiMessage(text: string): Promise<void> {
    const q = String(text || '').trim();
    if (!q || aiBusy) return;
    aiMessages.push({ role: 'user', text: q });
    aiBusy = true;
    ($('btn-ai-send') as HTMLButtonElement).disabled = true;
    renderAiMessages();

    try {
      const liveReply = await callLiveAiApi(q);
      aiMessages.push({
        role: 'assistant',
        text: liveReply || generateLocalSmartReply(q),
      });
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Network/Key error';
      aiMessages.push({
        role: 'assistant',
        text: `⚠️ API ချိတ်ဆက်မှု မအောင်မြင်ပါ (${msg})။\n\nစက်တွင်းသုံးသပ်ချက်:\n${generateLocalSmartReply(q)}`,
      });
    } finally {
      aiBusy = false;
      ($('btn-ai-send') as HTMLButtonElement).disabled = false;
      persistAiChat();
      renderAiMessages();
    }
  }

  // ==================== NAVIGATION & HEADER ====================
  function switchTab(tab: 'pos' | 'inventory' | 'sales' | 'reports'): void {
    if (!isOwner() && (tab === 'inventory' || tab === 'reports')) {
      showToast('ဤစာမျက်နှာကို ဆိုင်ရှင် (Owner) သာ ဝင်ရောက်နိုင်ပါသည်', 'warning');
      tab = 'pos';
    }
    activeTab = tab;
    document.querySelectorAll('.view-section').forEach((sec) => {
      sec.classList.toggle('hidden', sec.id !== `view-${tab}`);
    });
    document.querySelectorAll<HTMLButtonElement>('.nav-tab').forEach((btn) => {
      const isActive = btn.dataset.tab === tab;
      btn.classList.toggle('is-active', isActive);
      btn.classList.toggle('bg-white', isActive);
      btn.classList.toggle('text-emerald-700', isActive);
      btn.classList.toggle('shadow-sm', isActive);
      btn.classList.toggle('text-slate-600', !isActive);
      btn.classList.toggle('hover:text-slate-900', !isActive);
    });
    document.querySelectorAll<HTMLButtonElement>('.nav-tab-mobile').forEach((btn) => {
      const isActive = btn.dataset.tab === tab;
      btn.classList.toggle('is-active', isActive);
      btn.classList.toggle('bg-emerald-50', isActive);
      btn.classList.toggle('text-emerald-700', isActive);
      btn.classList.toggle('text-slate-500', !isActive);
    });
    const mBar = document.getElementById('mobile-cart-bar');
    if (mBar && tab !== 'pos') mBar.classList.add('hidden');
    renderAll();
  }

  function syncShopIdentity(): void {
    const shopName = state.shop.name?.trim() || 'မြန်မာ POS';
    const headerEl = document.getElementById('header-shop-name');
    if (headerEl) headerEl.textContent = shopName;
    const loginEl = document.getElementById('login-shop-name');
    if (loginEl) loginEl.textContent = shopName;
    document.title = `${shopName} — မြန်မာ POS`;
  }

  // ==================== AI NOTIFICATION CENTER ====================
  const NOTIF_PRIORITY_META: Record<
    NotificationPriority,
    { label: string; badgeCls: string; cardCls: string; icon: string }
  > = {
    critical: {
      label: 'အရေးကြီး',
      badgeCls: 'notif-badge-critical',
      cardCls: 'notif-card-critical',
      icon: 'alert-octagon',
    },
    today: {
      label: 'ဒီနေ့',
      badgeCls: 'notif-badge-today',
      cardCls: 'notif-card-today',
      icon: 'clock-alert',
    },
    info: {
      label: 'အချက်အလက်',
      badgeCls: 'notif-badge-info',
      cardCls: 'notif-card-info',
      icon: 'info',
    },
  };

  function getActiveRole(): Account['role'] | null {
    if (!currentUser) return null;
    return isOwner() ? 'owner' : 'cashier';
  }

  function updateNotificationBadge(): void {
    if (!canShowPosShell()) {
      const badge = document.getElementById('alert-badge-count');
      if (badge) {
        badge.textContent = '';
        badge.classList.add('hidden');
      }
      return;
    }
    const role = getActiveRole();
    const unread = getUnreadNotificationCount(notifStore, role);
    const badge = document.getElementById('alert-badge-count');
    if (badge) {
      if (unread > 0) {
        badge.textContent = unread > 99 ? '99+' : String(unread);
        badge.classList.remove('hidden');
      } else {
        badge.classList.add('hidden');
      }
    }
    const pill = document.getElementById('notif-unread-pill');
    if (pill) {
      if (unread > 0) {
        pill.textContent = `${unread} အသစ်`;
        pill.classList.remove('hidden');
      } else {
        pill.classList.add('hidden');
      }
    }
  }

  function refreshNotifications(forceRender = true): void {
    try {
      const sess = getSbSession();
      const candidates = evaluateDeterministicNotifications(
        state,
        notifStore.settings,
        { lastBackupExportAt: notifStore.lastBackupExportAt },
        {
          now: new Date(),
          syncStatus: lastSyncStatus,
          syncErrorMessage: lastSyncErrorMsg,
          lastSyncAt: sess?.last_backup_at || null,
          auditEntries: loadLocalAuditLog(),
          cloudConnected: Boolean(sess),
        },
      );
      const { next } = mergeNotificationCandidates(notifStore, candidates, new Date());
      notifStore = next;
      saveNotificationStore(STORAGE_KEY, notifStore);
      updateNotificationBadge();
      if (forceRender) {
        const modal = document.getElementById('modal-notifications');
        if (modal && !modal.classList.contains('hidden')) {
          renderNotificationsModal();
        }
      }
    } catch {
      // Never break POS operations due to notification evaluation error
    }
  }

  function formatNotifTimestamp(iso: string): string {
    const dt = new Date(iso);
    if (Number.isNaN(dt.getTime())) return iso;
    return `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')} · ${dt.getMonth() + 1}/${dt.getDate()}`;
  }

  function renderNotificationSettingsUI(): void {
    const owner = isOwner();
    const noteEl = document.getElementById('notif-settings-role-note');
    if (noteEl) noteEl.textContent = owner ? 'ဆိုင်ရှင် (အားလုံးမြင်ရ)' : 'ဝန်ထမ်း (လုပ်ငန်းပိုင်းသာ)';

    document
      .querySelectorAll<HTMLElement>('#notif-settings-panel [data-owner-only-setting="true"]')
      .forEach((el) => {
        el.classList.toggle('hidden', !owner);
      });

    const cats = notifStore.settings.categories;
    document
      .querySelectorAll<HTMLInputElement>('#notif-category-toggles input[data-notif-cat]')
      .forEach((inp) => {
        const key = inp.dataset.notifCat as NotificationCategory;
        if (key in cats) inp.checked = Boolean(cats[key]);
      });

    const thr = notifStore.settings.thresholds;
    const setVal = (id: string, val: string | number) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      if (el) el.value = String(val);
    };
    setVal('ntf-thr-low-days', thr.lowStockDays);
    setVal('ntf-thr-exp-days', thr.expiryDays);
    setVal('ntf-thr-shift-ks', thr.shiftVarianceKs);
    setVal('ntf-thr-debt-days', thr.debtOverdueDays);
    setVal('ntf-thr-backup-hrs', thr.backupStaleHours);
    setVal('ntf-thr-dead-days', thr.deadStockDays);
    setVal('ntf-thr-sales-drop', thr.salesDropPct);
    setVal('ntf-thr-margin-drop', thr.marginDropPct);
    setVal('ntf-thr-max-info', thr.maxDailyInfo);

    const qe = document.getElementById('ntf-quiet-enabled') as HTMLInputElement | null;
    if (qe) qe.checked = notifStore.settings.quietHoursEnabled;
    setVal('ntf-quiet-start', notifStore.settings.quietStart);
    setVal('ntf-quiet-end', notifStore.settings.quietEnd);
    const qb = document.getElementById('ntf-quiet-bypass') as HTMLInputElement | null;
    if (qb) qb.checked = notifStore.settings.allowCriticalDuringQuiet;
    setVal('ntf-sum-morning', notifStore.settings.morningSummaryTime);
    setVal('ntf-sum-evening', notifStore.settings.eveningSummaryTime);
  }

  function renderDailySummaryCard(): void {
    const owner = isOwner();
    const section = document.getElementById('notif-daily-summary-section');
    if (section) section.classList.toggle('hidden', !owner);
    if (!owner) return;

    const sel = document.getElementById('notif-summary-period') as HTMLSelectElement | null;
    if (sel && !sel.dataset.touched) {
      sel.value = getSuggestedSummaryPeriod(notifStore.settings);
    }

    const titleEl = document.getElementById('notif-summary-title');
    const srcEl = document.getElementById('notif-summary-source');
    const bodyEl = document.getElementById('notif-summary-body');
    const sum = notifStore.lastSummary;
    if (sum && titleEl && srcEl && bodyEl) {
      titleEl.textContent = sum.title;
      srcEl.textContent =
        sum.source === 'ai'
          ? `AI သုံးသပ်ချက် (${formatNotifTimestamp(sum.generatedAt)})`
          : `စက်တွင်းသုံးသပ်ချက် (${formatNotifTimestamp(sum.generatedAt)})`;
      bodyEl.textContent = sum.text;
    }
  }

  function renderNotificationsModal(): void {
    const role = getActiveRole();
    const subEl = document.getElementById('notif-role-subtitle');
    if (subEl) {
      subEl.textContent = isOwner()
        ? 'ဆိုင်ရှင်မုဒ် — အရောင်း၊ အမြတ်၊ လုံခြုံရေး၊ Sync & Backup အားလုံး (In-App)'
        : 'ဝန်ထမ်းမုဒ် — လက်ကျန်နည်း၊ သက်တမ်းကုန်နှင့် အဆိုင်းစာရင်းများသာ';
    }

    renderDailySummaryCard();
    updateNotificationBadge();

    document.querySelectorAll<HTMLButtonElement>('[data-notif-filter]').forEach((btn) => {
      const f = (btn.dataset.notifFilter || 'all') as 'all' | NotificationPriority;
      btn.classList.toggle('is-active', f === notifFilter);
      btn.setAttribute('aria-selected', f === notifFilter ? 'true' : 'false');
    });

    const visible = getVisibleNotifications(notifStore, role, notifFilter);
    const allVisible = getVisibleNotifications(notifStore, role, 'all');
    const countsEl = document.getElementById('notif-summary-counts');
    if (countsEl) {
      const critC = allVisible.filter((x) => x.priority === 'critical').length;
      const todayC = allVisible.filter((x) => x.priority === 'today').length;
      const infoC = allVisible.filter((x) => x.priority === 'info').length;
      countsEl.textContent = `စုစုပေါင်း ${allVisible.length} ခု (အရေးကြီး ${critC} · ဒီနေ့ ${todayC} · အချက်အလက် ${infoC})`;
    }

    const listEl = document.getElementById('notif-list');
    if (!listEl) return;

    if (visible.length === 0) {
      listEl.innerHTML = `
        <div class="rounded-2xl border border-dashed border-slate-200 bg-slate-50 px-4 py-10 text-center space-y-2">
          <span class="mat-ico-chip w-11 h-11 rounded-2xl mx-auto"><i data-lucide="bell-off" class="w-5 h-5"></i></span>
          <p class="text-sm font-bold text-slate-800">သတိပေးချက် မရှိသေးပါ</p>
          <p class="text-xs text-slate-500">လက်ရှိအခြေအနေ ကောင်းမွန်နေပါသည်။ အခြား Filter များကို ပြောင်းကြည့်နိုင်ပါသည်။</p>
        </div>
      `;
      renderLucideIcons();
      return;
    }

    const groups = groupNotificationsByPriorityAndDate(visible);
    listEl.innerHTML = groups
      .map((grp) => {
        const meta = NOTIF_PRIORITY_META[grp.priority];
        const cardsHtml = grp.items
          .map((it) => {
            const canLink = canRoleAccessDeepLink(role, it.deepLink);
            return `
              <div class="notif-card ${meta.cardCls} ${it.read ? 'is-read' : 'is-unread'} rounded-2xl border border-slate-200 bg-white p-3 space-y-2 shadow-2xs" data-notif-id="${escapeHtml(it.id)}">
                <div class="flex items-start gap-2.5">
                  <span class="mat-ico-chip w-8 h-8 rounded-xl shrink-0 mt-0.5"><i data-lucide="${meta.icon}" class="w-4 h-4"></i></span>
                  <div class="flex-1 min-w-0 space-y-1">
                    <div class="flex items-center justify-between gap-2">
                      <div class="flex items-center gap-1.5 min-w-0">
                        <span class="px-1.5 py-0.5 rounded-md border text-[10px] font-bold shrink-0 ${meta.badgeCls}">${meta.label}</span>
                        ${it.read ? '' : '<span class="w-2 h-2 rounded-full bg-sky-500 shrink-0" title="မဖတ်ရသေး"></span>'}
                      </div>
                      <span class="text-[10px] font-mono text-slate-400 whitespace-nowrap shrink-0">${escapeHtml(formatNotifTimestamp(it.createdAt))}</span>
                    </div>
                    <h4 class="text-xs sm:text-sm font-bold text-slate-900 leading-snug break-words">${escapeHtml(it.title)}</h4>
                    <p class="text-[11px] sm:text-xs text-slate-700 leading-relaxed break-words">${escapeHtml(it.reason)}</p>
                    <p class="text-[11px] text-slate-500 leading-relaxed break-words">💡 ${escapeHtml(it.actionText)}</p>
                  </div>
                </div>
                <div class="flex items-center justify-between gap-1.5 flex-wrap pt-1 border-t border-slate-100">
                  <div class="flex items-center gap-1.5 flex-wrap">
                    ${
                      canLink
                        ? `<button type="button" data-notif-action="deeplink" data-notif-id="${escapeHtml(it.id)}" data-deeplink="${escapeHtml(it.deepLink)}" class="action-ico-btn notif-action-btn sync-pill-cool px-2.5 py-1 rounded-lg text-[11px] font-bold inline-flex items-center gap-1">${escapeHtml(it.deepLinkLabel)}</button>`
                        : ''
                    }
                    <button type="button" data-notif-action="toggle-read" data-notif-id="${escapeHtml(it.id)}" class="action-ico-btn notif-action-btn px-2.5 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-700 text-[11px] font-semibold">
                      ${it.read ? 'မဖတ်ရသေး' : 'ဖတ်ပြီး'}
                    </button>
                  </div>
                  <div class="flex items-center gap-1">
                    <button type="button" data-notif-action="snooze-1h" data-notif-id="${escapeHtml(it.id)}" title="1 နာရီ ဆိုင်းငံ့" class="action-ico-btn notif-action-btn px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[10px] font-semibold">1နာရီ</button>
                    <button type="button" data-notif-action="snooze-1d" data-notif-id="${escapeHtml(it.id)}" title="မနက်ဖြန်အထိ ဆိုင်းငံ့" class="action-ico-btn notif-action-btn px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-slate-50 text-slate-600 text-[10px] font-semibold">မနက်ဖြန်</button>
                    <button type="button" data-notif-action="dismiss" data-notif-id="${escapeHtml(it.id)}" aria-label="ပယ်ဖျက်မည်" title="ပယ်ဖျက်မည်" class="action-ico-btn notif-action-btn px-2 py-1 rounded-lg border border-slate-200 bg-white hover:bg-rose-50 text-rose-600 text-[11px] font-bold inline-flex items-center justify-center">
                      <i data-lucide="x" class="w-3.5 h-3.5"></i>
                    </button>
                  </div>
                </div>
              </div>
            `;
          })
          .join('');
        return `
          <div class="space-y-1.5">
            <div class="flex items-center justify-between px-1">
              <span class="text-[11px] font-bold text-slate-700 flex items-center gap-1.5">
                <span class="px-1.5 py-0.5 rounded-md border text-[10px] ${meta.badgeCls}">${meta.label}</span>
                <span class="font-mono text-slate-500">${escapeHtml(grp.dateKey)}</span>
              </span>
              <span class="text-[10px] text-slate-400">${grp.items.length} ခု</span>
            </div>
            <div class="space-y-2">${cardsHtml}</div>
          </div>
        `;
      })
      .join('');
    renderLucideIcons();
  }

  function openNotificationsModal(): void {
    const panel = document.getElementById('notif-settings-panel');
    const toggleBtn = document.getElementById('btn-toggle-notif-settings');
    if (panel) panel.classList.add('hidden');
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
    refreshNotifications(false);
    renderNotificationSettingsUI();
    renderNotificationsModal();
    openModal('modal-notifications');
    renderLucideIcons();
  }

  function handleNotificationDeepLink(deepLink: NotificationDeepLink, notifId: string): void {
    const role = getActiveRole();
    if (!canRoleAccessDeepLink(role, deepLink)) {
      showToast('ဤလုပ်ဆောင်ချက်ကို ဆိုင်ရှင် (Owner) သာ ဝင်ရောက်နိုင်ပါသည်', 'warning');
      logAudit('access_denied', `Notification deep link (${deepLink}) — ခွင့်ပြုချက်မရှိပါ`, 'warning');
      return;
    }
    notifStore = markNotificationRead(notifStore, notifId, true);
    saveNotificationStore(STORAGE_KEY, notifStore);
    updateNotificationBadge();
    closeModal('modal-notifications');

    if (deepLink === 'shift') {
      renderShiftModal();
      openModal('modal-shift');
      return;
    }
    if (deepLink === 'customer') {
      renderCreditModal();
      openModal('modal-credit');
      return;
    }
    if (deepLink === 'report') {
      switchTab('reports');
      return;
    }
    if (deepLink === 'sync' || deepLink === 'backup' || deepLink === 'audit') {
      openBackupSettingsModal();
      window.setTimeout(() => {
        const targetId =
          deepLink === 'audit'
            ? 'settings-audit-list'
            : deepLink === 'backup'
              ? 'btn-export-backup'
              : 'sb-last-sync';
        document.getElementById(targetId)?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }, 120);
      return;
    }
    // stock / stock_low / stock_expired
    if (isOwner()) {
      const invFilter = document.getElementById('inv-filter') as HTMLSelectElement | null;
      if (invFilter) {
        invFilter.value = deepLink === 'stock_expired' ? 'expired' : deepLink === 'stock_low' ? 'low' : 'all';
      }
      switchTab('inventory');
    } else {
      switchTab('pos');
      showToast('လက်ကျန်နည်း/သက်တမ်းကုန် ပစ္စည်းများကို ဆိုင်ရှင်ထံ အကြောင်းကြားပေးပါ', 'info');
    }
  }

  async function generateDailySummaryWithAi(period: 'morning' | 'evening'): Promise<void> {
    if (!requireOwner('နေ့စဉ် AI အကျဉ်းချုပ်')) return;
    if (notifSummaryBusy) return;
    notifSummaryBusy = true;
    const btn = document.getElementById('btn-gen-daily-summary') as HTMLButtonElement | null;
    if (btn) btn.disabled = true;
    const srcEl = document.getElementById('notif-summary-source');
    if (srcEl) srcEl.textContent = 'အကျဉ်းချုပ် ပြင်ဆင်နေပါသည်...';

    const agg = buildSafeDailySummaryAggregate(state, period, new Date());
    let summary = buildDeterministicDailySummary(agg, new Date());

    // Enhance with AI ONLY if a device-only key is configured; payload contains aggregates only (no PII/PIN/keys)
    const apiKey = getDeviceAiKey();
    if (apiKey) {
      try {
        const cfg = state.aiConfig;
        const prompt = buildSafeAiSummaryPrompt(agg);
        const sys =
          'You are a concise Myanmar retail POS advisor. Use ONLY the provided aggregate numbers. Reply naturally in Burmese with short bullet points.';
        let aiText: string | null = null;
        if (cfg.provider === 'openai') {
          const model = (cfg.model || 'gpt-4o-mini').trim();
          const res = await fetch('https://api.openai.com/v1/chat/completions', {
            method: 'POST',
            headers: {
              'Content-Type': 'application/json',
              Authorization: `Bearer ${apiKey}`,
            },
            body: JSON.stringify({
              model,
              messages: [
                { role: 'system', content: sys },
                { role: 'user', content: prompt },
              ],
              temperature: 0.4,
            }),
          });
          const data = (await res.json()) as any;
          if (res.ok && data?.choices?.[0]?.message?.content) {
            aiText = String(data.choices[0].message.content).trim();
          }
        } else {
          const model = (cfg.model || 'gemini-2.5-flash').trim();
          const url = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent?key=${encodeURIComponent(apiKey)}`;
          const res = await fetch(url, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              systemInstruction: { parts: [{ text: sys }] },
              contents: [{ role: 'user', parts: [{ text: prompt }] }],
            }),
          });
          const data = (await res.json()) as any;
          if (res.ok && data?.candidates?.[0]?.content?.parts?.[0]?.text) {
            aiText = String(data.candidates[0].content.parts[0].text).trim();
          }
        }
        if (aiText) {
          summary = {
            ...summary,
            source: 'ai',
            text: aiText,
          };
        }
      } catch {
        // Silent graceful fallback to deterministic summary template
      }
    }

    notifStore = {
      ...notifStore,
      lastSummary: summary,
    };
    saveNotificationStore(STORAGE_KEY, notifStore);
    notifSummaryBusy = false;
    if (btn) btn.disabled = false;
    renderDailySummaryCard();
    showToast(
      summary.source === 'ai'
        ? 'AI နေ့စဉ်အကျဉ်းချုပ် ထုတ်ယူပြီးပါပြီ'
        : 'စက်တွင်း စုစုပေါင်းအကျဉ်းချုပ် ထုတ်ယူပြီးပါပြီ',
      'success',
    );
  }

  function updateHeaderAndAlerts(): void {
    syncShopIdentity();
    if (!canShowPosShell()) return;
    updateHeldBadge();
    updateShiftAndCreditBadges();
    refreshNotifications(false);
  }

  function getShopCategories(): string[] {
    return getAllCategories(state.categories, state.products);
  }

  function syncCategoryDropdowns(): void {
    const cats = getShopCategories();
    const datalist = document.getElementById('category-suggestions');
    if (datalist) {
      datalist.innerHTML = cats.map((c) => `<option value="${escapeHtml(c)}"></option>`).join('');
    }
    const sel = document.getElementById('set-item-category') as HTMLSelectElement | null;
    if (sel) {
      const prev = sel.value;
      const opts = cats.length > 0 ? cats : ['အထွေထွေ'];
      sel.innerHTML = opts
        .map((c) => `<option value="${escapeHtml(c)}">${escapeHtml(c)}</option>`)
        .join('');
      if (prev && opts.includes(prev)) sel.value = prev;
    }
  }

  // ==================== POS RENDER & LOGIC ====================
  function renderPosCategories(): void {
    if (!canShowPosShell()) return;
    syncCategoryDropdowns();
    const categories = ['အားလုံး', ...getShopCategories()];
    if (!categories.includes(posCategory)) posCategory = 'အားလုံး';
    const container = $('pos-category-pills');
    container.innerHTML = categories
      .map((cat) => {
        const active = cat === posCategory;
        const vis = getCategoryVisual(cat, '', '', iconStyle);
        return `<button type="button" data-cat="${escapeHtml(cat)}" class="pos-cat-btn action-ico-btn shrink-0 pl-1.5 pr-3 py-1.5 rounded-full text-xs font-semibold inline-flex items-center gap-1.5 transition-all ${active ? 'sync-pill-cool text-white shadow-sm' : 'bg-slate-100 text-slate-700 hover:bg-slate-200'}"><span class="w-5 h-5 rounded-full flex items-center justify-center shrink-0 overflow-hidden border border-sky-300/30" style="background:${vis.grad}"><span class="w-3.5 h-3.5 block">${vis.svg}</span></span><span>${escapeHtml(cat)}</span></button>`;
      })
      .join('');
    renderLucideIcons();
  }

  function renderPosProducts(): void {
    if (!canShowPosShell()) return;
    const grid = $('pos-product-grid');
    const q = posSearch.trim().toLowerCase();
    const filtered = state.products.filter((p) => {
      const matchCat = posCategory === 'အားလုံး' || p.category === posCategory;
      const matchSearch =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q);
      return matchCat && matchSearch;
    });

    if (filtered.length === 0) {
      grid.innerHTML = `<div class="col-span-full bg-white rounded-2xl border border-slate-200 p-10 text-center text-slate-500 text-sm">ရှာဖွေထားသော ပစ္စည်းမတွေ့ပါ</div>`;
      return;
    }

    grid.innerHTML = filtered
      .map((p) => {
        const expStatus = getExpiryStatus(p.expiryDate);
        const expired = expStatus === 'expired';
        const expiring = expStatus === 'expiring';
        const outOfStock = p.stock <= 0;
        const low = !outOfStock && isLowStock(p);
        const inCart = cart.find((c) => c.productId === p.id);
        const disabled = expired || outOfStock;

        let statusBadge = '';
        if (expired) {
          statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded-md bg-red-100 text-red-700 text-[10px] font-bold whitespace-nowrap leading-tight">သက်တမ်းကုန်</span>`;
        } else if (outOfStock) {
          statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded-md bg-slate-200 text-slate-700 text-[10px] font-bold whitespace-nowrap leading-tight">လက်ကျန်ကုန်</span>`;
        } else if (expiring) {
          const days = getDaysUntilExpiry(p.expiryDate);
          statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold whitespace-nowrap leading-tight">${days} ရက်ကျန်</span>`;
        } else if (low) {
          statusBadge = `<span class="inline-flex items-center px-1.5 py-0.5 rounded-md bg-amber-100 text-amber-800 text-[10px] font-bold whitespace-nowrap leading-tight">လက်ကျန်နည်း</span>`;
        }

        return `
          <button type="button" data-add-prod="${escapeHtml(p.id)}" class="pos-prod-card text-left p-3.5 rounded-2xl border transition-all flex flex-col justify-between gap-2.5 relative ${disabled ? 'bg-slate-50 border-red-200/80 opacity-75 cursor-not-allowed' : inCart ? 'bg-emerald-50/40 border-emerald-500 ring-1 ring-emerald-500 shadow-sm' : 'bg-white border-slate-200 hover:border-emerald-400 hover:shadow-md'}">
            ${inCart ? `<span class="absolute -top-2 -right-2 w-6 h-6 rounded-full bg-emerald-600 text-white text-xs font-bold flex items-center justify-center shadow">${inCart.qty}</span>` : ''}
            <div class="space-y-2 min-w-0">
              <div class="flex items-center gap-2.5 min-w-0">
                ${renderProductThumbHtml(p, 'w-11 h-11 rounded-2xl', 'w-6 h-6')}
                <div class="min-w-0 flex flex-col items-start gap-0.5">
                  <span class="text-[10px] font-medium text-slate-400 truncate max-w-full leading-tight">${escapeHtml(p.category || '-')}</span>
                  ${statusBadge}
                </div>
              </div>
              <h3 class="font-semibold text-slate-900 text-xs sm:text-sm leading-snug line-clamp-2">${escapeHtml(p.name)}</h3>
            </div>
            <div class="pt-1.5 border-t border-slate-100 space-y-1.5">
              <div class="flex items-end justify-between gap-1">
                <div>
                  <p class="text-sm sm:text-base font-bold ${expired ? 'text-red-600 line-through' : 'text-emerald-700'}">${formatKs(p.price)}</p>
                  <p class="text-[10px] text-slate-400 font-mono">${escapeHtml(p.barcode || '-')}</p>
                </div>
                <span class="text-[11px] font-semibold ${outOfStock ? 'text-red-600' : low ? 'text-amber-600' : 'text-slate-500'}">ကျန် ${p.stock}</span>
              </div>
              <div class="w-full h-1 rounded-full bg-slate-100 overflow-hidden">
                <div class="h-full rounded-full transition-all" style="width:${Math.min(100, Math.round((Math.max(0, p.stock) / Math.max(10, (Number(p.lowStock) || 5) * 4)) * 100))}%; background-color:${outOfStock ? '#dc2626' : low ? '#d97706' : 'var(--accent)'};"></div>
              </div>
            </div>
          </button>
        `;
      })
      .join('');
    renderLucideIcons();
  }

  function addToCart(productId: string): void {
    const prod = state.products.find((p) => p.id === productId);
    if (!prod) return;

    if (getExpiryStatus(prod.expiryDate) === 'expired') {
      showToast(`"${prod.name}" သည် သက်တမ်းကုန်နေပြီဖြစ်၍ ရောင်းချ၍မရပါ။`, 'error');
      return;
    }
    if (prod.stock <= 0) {
      showToast(`"${prod.name}" လက်ကျန်မရှိတော့ပါ။`, 'warning');
      return;
    }

    const existing = cart.find((c) => c.productId === productId);
    if (existing) {
      if (existing.qty >= prod.stock) {
        showToast(`လက်ကျန် (${prod.stock}) ခုထက် ပို၍ ရောင်း၍မရပါ။`, 'warning');
        return;
      }
      existing.qty += 1;
    } else {
      cart.push({ productId: prod.id, qty: 1 });
    }
    renderPosProducts();
    renderCart();
  }

  function setCartQty(productId: string, rawVal: string): void {
    const idx = cart.findIndex((c) => c.productId === productId);
    if (idx === -1) return;
    const prod = state.products.find((p) => p.id === productId);
    const parsed = parseInt(rawVal, 10);
    if (Number.isNaN(parsed) || parsed <= 0) {
      cart.splice(idx, 1);
    } else if (prod && parsed > prod.stock) {
      cart[idx].qty = prod.stock;
      showToast(`လက်ကျန် (${prod.stock}) ခုသာ ရှိ၍ အများဆုံးအရေအတွက် ထည့်ပေးထားပါသည်`, 'warning');
    } else {
      cart[idx].qty = parsed;
    }
    renderPosProducts();
    renderCart();
  }

  function updateCartQty(productId: string, delta: number): void {
    const idx = cart.findIndex((c) => c.productId === productId);
    if (idx === -1) return;
    const prod = state.products.find((p) => p.id === productId);
    const nextQty = cart[idx].qty + delta;
    if (nextQty <= 0) {
      cart.splice(idx, 1);
    } else if (prod && nextQty > prod.stock) {
      showToast(`လက်ကျန် (${prod.stock}) ခုသာ ရှိပါသည်။`, 'warning');
      return;
    } else {
      cart[idx].qty = nextQty;
    }
    renderPosProducts();
    renderCart();
  }

  function getCartCalculations() {
    const discVal = Math.max(0, Number($input('cart-discount-value').value) || 0);
    const discType = ($select('cart-discount-type').value === 'pct' ? 'pct' : 'ks') as 'ks' | 'pct';
    return calculateCartTotals(cart, state.products, priceMode, discVal, discType);
  }

  // ==================== HELD BILLS ====================
  function updateHeldBadge(): void {
    const badge = document.getElementById('held-badge-count');
    if (!badge) return;
    const count = Array.isArray(state.heldBills) ? state.heldBills.length : 0;
    if (count > 0) {
      badge.textContent = String(count);
      badge.classList.remove('hidden');
    } else {
      badge.classList.add('hidden');
    }
  }

  function holdCurrentCart(): void {
    const calc = getCartCalculations();
    if (calc.detailedItems.length === 0) {
      showToast('ခဏသိမ်းရန် ခြင်းတောင်းထဲတွင် ပစ္စည်းမရှိသေးပါ', 'warning');
      return;
    }
    const now = new Date();
    const timeStr = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
    const label = `ဘောင်ချာ #${state.heldBills.length + 1} (${timeStr})`;
    state.heldBills.unshift({
      id: 'h_' + Date.now(),
      label,
      timestamp: now.toISOString(),
      cart: JSON.parse(JSON.stringify(cart)),
      discountValue: $input('cart-discount-value').value || '0',
      discountType: ($select('cart-discount-type').value === 'pct' ? 'pct' : 'ks') as 'ks' | 'pct',
      total: calc.total,
      units: calc.totalUnits,
    });
    cart = [];
    $input('cart-discount-value').value = '0';
    $input('cart-received').value = '';
    saveState();
    renderPosProducts();
    renderCart();
    updateHeldBadge();
    showToast(`"${label}" ကို ခဏဆိုင်းထားပြီးပါပြီ`, 'info');
  }

  function renderHeldBillsList(): void {
    const container = document.getElementById('held-bills-list');
    if (!container) return;
    if (!state.heldBills || state.heldBills.length === 0) {
      container.innerHTML = `<div class="py-10 text-center text-xs text-slate-400">ဆိုင်းထားသော ဘောင်ချာ မရှိသေးပါ</div>`;
      return;
    }
    container.innerHTML = state.heldBills
      .map((hb) => {
        const previewNames = hb.cart
          .map((ci) => {
            const p = state.products.find((x) => x.id === ci.productId);
            return p ? `${p.name} ×${ci.qty}` : `×${ci.qty}`;
          })
          .join('၊ ');
        return `
          <div class="p-3 rounded-2xl border border-slate-200 bg-slate-50 space-y-2">
            <div class="flex items-start justify-between gap-2">
              <div class="min-w-0">
                <p class="text-xs font-bold text-slate-900">${escapeHtml(hb.label)}</p>
                <p class="text-[11px] text-slate-500 truncate mt-0.5">${escapeHtml(previewNames)}</p>
              </div>
              <span class="text-sm font-bold text-emerald-700 shrink-0">${formatKs(hb.total)}</span>
            </div>
            <div class="flex justify-end gap-1.5">
              <button type="button" data-del-held="${escapeHtml(hb.id)}" class="px-2.5 py-1 rounded-lg border border-red-200 text-red-600 hover:bg-red-50 text-[11px] font-semibold">ဖျက်မည်</button>
              <button type="button" data-resume-held="${escapeHtml(hb.id)}" class="px-3 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold">ပြန်ဖွင့်ရောင်းမည်</button>
            </div>
          </div>
        `;
      })
      .join('');
  }

  // ==================== QR PAYMENT ====================
  function renderQrSettingsPreviews(): void {
    const qrp = state.qrPayments;
    (['mmqr', 'kpay', 'wavepay'] as const).forEach((key) => {
      const box = document.getElementById(`qr-set-preview-${key}`);
      if (!box) return;
      if (qrp[key]) {
        box.innerHTML = `<img src="${qrp[key]}" alt="${key}" class="w-full h-full object-contain bg-white" />`;
      } else {
        box.innerHTML = `<span class="text-[10px] text-slate-400 font-semibold">${key.toUpperCase()}</span>`;
      }
    });
    $input('set-kpay-phone').value = qrp.kpayPhone || '';
    $input('set-wave-phone').value = qrp.wavePhone || '';
  }

  function renderQrDisplayModal(): void {
    const calc = getCartCalculations();
    let amountToShow = calc.total;
    if (paymentMethod === 'Split') {
      const sc = Math.max(0, Math.min(calc.total, Number($input('split-cash-input').value) || 0));
      amountToShow = Math.max(0, calc.total - sc);
    }
    $('qr-amount-display').textContent = formatKs(amountToShow);
    $('qr-shop-display').textContent = state.shop.name || '';

    document.querySelectorAll<HTMLButtonElement>('.qr-tab-btn').forEach((btn) => {
      const active = btn.dataset.qrTab === activeQrTab;
      btn.className = `qr-tab-btn py-1.5 rounded-lg transition-all ${active ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'}`;
    });

    const qrp = state.qrPayments;
    const imgData = qrp[activeQrTab] || '';
    const frame = $('qr-display-frame');
    if (imgData) {
      frame.className =
        'w-56 h-56 mx-auto rounded-2xl border border-slate-200 bg-white flex items-center justify-center p-2 overflow-hidden shadow-xs';
      frame.innerHTML = `<img src="${imgData}" alt="${activeQrTab} QR" class="w-full h-full object-contain" />`;
    } else {
      frame.className =
        'w-56 h-56 mx-auto rounded-2xl border-2 border-dashed border-slate-300 bg-slate-50 flex flex-col items-center justify-center p-4 text-center space-y-2';
      frame.innerHTML = `<p class="text-xs font-semibold text-slate-600">${activeQrTab.toUpperCase()} QR ပုံ မထည့်ရသေးပါ</p><p class="text-[11px] text-slate-400">အောက်ပါ "QR ပုံထည့်ရန်" မှတစ်ဆင့် သင့်ဆိုင်၏ QR ပုံကို တင်ထားနိုင်ပါသည်။</p>`;
    }

    const phoneEl = $('qr-phone-display');
    if (activeQrTab === 'kpay' && qrp.kpayPhone) phoneEl.textContent = `KPay: ${qrp.kpayPhone}`;
    else if (activeQrTab === 'wavepay' && qrp.wavePhone) phoneEl.textContent = `WavePay: ${qrp.wavePhone}`;
    else phoneEl.textContent = state.shop.phone ? `ဖုန်း: ${state.shop.phone}` : '';
  }

  // ==================== SHIFT & CREDIT ====================
  function updateShiftAndCreditBadges(): void {
    const dot = document.getElementById('shift-status-dot');
    if (dot) {
      dot.className = state.activeShift
        ? 'w-2 h-2 rounded-full bg-emerald-500 shadow-[0_0_6px_#10b981]'
        : 'w-2 h-2 rounded-full bg-slate-400';
    }
    const cBadge = document.getElementById('credit-badge-count');
    if (cBadge) {
      const pendingCount = (state.customers || []).filter((c) => (c.balance || 0) > 0).length;
      if (pendingCount > 0) {
        cBadge.textContent = String(pendingCount);
        cBadge.classList.remove('hidden');
      } else {
        cBadge.classList.add('hidden');
      }
    }
  }

  function renderShiftModal(): void {
    const openForm = $('form-open-shift');
    const activePanel = $('shift-active-panel');
    if (!state.activeShift) {
      openForm.classList.remove('hidden');
      activePanel.classList.add('hidden');
    } else {
      openForm.classList.add('hidden');
      activePanel.classList.remove('hidden');
      const st = computeShiftStats(state.activeShift, state.sales);
      $('shift-stat-open').textContent = formatKs(st.opening);
      $('shift-stat-cash-sales').textContent = formatKs(st.cashSales);
      $('shift-stat-inout').textContent = `${formatKs(st.payIn - st.payOut)}`;
      $('shift-stat-expected').textContent = formatKs(st.expected);

      const movesList = $('shift-moves-list');
      const moves = state.activeShift.moves || [];
      movesList.innerHTML = moves.length
        ? moves
            .map(
              (m) => `
          <div class="flex items-center justify-between text-[11px] bg-white px-2.5 py-1.5 rounded-lg border border-slate-200">
            <span><strong class="${m.type === 'in' ? 'text-emerald-700' : 'text-red-600'}">${m.type === 'in' ? 'သွင်း' : 'ထုတ်'}</strong> • ${escapeHtml(m.note)}</span>
            <span class="font-bold">${m.type === 'in' ? '+' : '-'}${formatKs(m.amount)}</span>
          </div>
        `,
            )
            .join('')
        : '<p class="text-[11px] text-slate-400">ငွေသွင်း/ထုတ် မှတ်တမ်း မရှိသေးပါ</p>';

      const actualRaw = $input('shift-actual-cash').value;
      const actualInp = Number(actualRaw);
      const diffEl = $('shift-diff-preview');
      if (!Number.isNaN(actualInp) && actualRaw !== '') {
        const diff = actualInp - st.expected;
        if (diff === 0) diffEl.textContent = '✓ စာရင်းနှင့် လက်တွေ့ငွေ အတိအကျ ကိုက်ညီပါသည်';
        else if (diff > 0) diffEl.textContent = `ပိုငွေ: +${formatKs(diff)}`;
        else diffEl.textContent = `လိုငွေ: ${formatKs(diff)}`;
      } else {
        diffEl.textContent = '';
      }
    }

    const histList = $('shift-history-list');
    if (!state.shifts || state.shifts.length === 0) {
      histList.innerHTML =
        '<p class="text-xs text-slate-400 py-3 text-center">ပိတ်ပြီးသော အဆိုင်းမှတ်တမ်း မရှိသေးပါ</p>';
    } else {
      histList.innerHTML = state.shifts
        .slice(0, 10)
        .map((sh) => {
          const diff = (sh.actualCash || 0) - (sh.expectedCash || 0);
          const dCls = diff === 0 ? 'text-emerald-700' : diff > 0 ? 'text-blue-700' : 'text-red-600';
          const dStr =
            diff === 0 ? 'ကိုက်ညီ' : diff > 0 ? `ပို +${formatKs(diff)}` : `လို ${formatKs(diff)}`;
          return `
            <div class="p-3 rounded-xl border border-slate-200 bg-slate-50 text-xs flex items-center justify-between gap-2">
              <div>
                <p class="font-bold text-slate-900">${escapeHtml(sh.closedDate || '')} • ${escapeHtml(sh.cashierName || '-')}</p>
                <p class="text-[11px] text-slate-500">ရှိသင့် ${formatKs(sh.expectedCash)} | လက်တွေ့ ${formatKs(sh.actualCash)}</p>
              </div>
              <span class="font-bold ${dCls} shrink-0">${dStr}</span>
            </div>
          `;
        })
        .join('');
    }
  }

  function renderCreditCustomerSelect(): void {
    const sel = document.getElementById('credit-customer-select') as HTMLSelectElement | null;
    if (!sel) return;
    const currVal = sel.value;
    sel.innerHTML =
      '<option value="">-- ဖောက်သည် ရွေးပါ --</option>' +
      (state.customers || [])
        .map(
          (c) =>
            `<option value="${escapeHtml(c.id)}">${escapeHtml(c.name)} ${c.balance > 0 ? `(ကျန် ${formatKs(c.balance)})` : ''}</option>`,
        )
        .join('');
    if (currVal && (state.customers || []).some((c) => c.id === currVal)) sel.value = currVal;
  }

  function renderCreditModal(): void {
    const totalOwed = (state.customers || []).reduce((a, c) => a + Math.max(0, c.balance || 0), 0);
    $('credit-total-summary').textContent = `စုစုပေါင်း ရရန်အကြွေး: ${formatKs(totalOwed)}`;
    const list = $('credit-customers-list');
    if (!state.customers || state.customers.length === 0) {
      list.innerHTML = '<p class="text-xs text-slate-400 text-center py-8">ဖောက်သည်စာရင်း မရှိသေးပါ</p>';
      return;
    }
    list.innerHTML = state.customers
      .map(
        (c) => `
      <div class="p-3.5 rounded-2xl border ${c.balance > 0 ? 'border-rose-200 bg-rose-50/30' : 'border-slate-200 bg-slate-50'} space-y-2.5">
        <div class="flex items-start justify-between gap-2">
          <div>
            <p class="font-bold text-slate-900 text-sm">${escapeHtml(c.name)}</p>
            <p class="text-[11px] text-slate-500 font-mono">${escapeHtml(c.phone || 'ဖုန်းနံပါတ်မရှိ')}</p>
          </div>
          <div class="text-right">
            <p class="text-[10px] text-slate-500">အကြွေးကျန်</p>
            <p class="text-base font-bold ${c.balance > 0 ? 'text-rose-600' : 'text-emerald-700'}">${formatKs(c.balance)}</p>
          </div>
        </div>
        ${
          c.balance > 0
            ? `
          <div class="flex items-center gap-2 pt-2 border-t border-slate-200/70">
            <input type="number" inputmode="numeric" min="1" max="${c.balance}" id="repay-amt-${escapeHtml(c.id)}" placeholder="ဆပ်ငွေ (Ks)" class="flex-1 px-2.5 py-1.5 bg-white border border-slate-200 rounded-lg text-xs font-semibold" />
            <button type="button" data-repay-cust="${escapeHtml(c.id)}" class="px-3 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold shrink-0">ငွေဆပ်မှတ်မည်</button>
          </div>
        `
            : ''
        }
        ${
          (c.history || []).length > 0
            ? `
          <div class="space-y-1 pt-1 max-h-24 overflow-y-auto">
            ${c.history
              .slice(0, 4)
              .map(
                (h) => `
              <div class="flex justify-between text-[10px] text-slate-600">
                <span>${escapeHtml(h.date)} • ${escapeHtml(h.note)}</span>
                <span class="font-semibold ${h.type === 'debt' ? 'text-rose-600' : 'text-emerald-700'}">${h.type === 'debt' ? '+' : '-'}${formatKs(h.amount)}</span>
              </div>
            `,
              )
              .join('')}
          </div>
        `
            : ''
        }
      </div>
    `,
      )
      .join('');
  }

  // ==================== CART & CHECKOUT ====================
  function updateChangeDisplay(total: number): void {
    const received = Number($input('cart-received').value) || 0;
    const changeEl = $('cart-change');
    if (paymentMethod !== 'Cash' && received === 0) {
      changeEl.textContent = '0 Ks';
      changeEl.className = 'font-bold text-slate-900';
      return;
    }
    const change = received - total;
    if (received === 0 && total > 0) {
      changeEl.textContent = '0 Ks';
      changeEl.className = 'font-bold text-slate-900';
    } else if (change < 0) {
      changeEl.textContent = `လိုငွေ ${formatKs(Math.abs(change))}`;
      changeEl.className = 'font-bold text-red-600';
    } else {
      changeEl.textContent = formatKs(change);
      changeEl.className = 'font-bold text-emerald-700';
    }
  }

  function renderCart(): void {
    if (!canShowPosShell()) return;
    const listEl = $('cart-items-list');
    const calc = getCartCalculations();
    $('cart-item-count').textContent = String(calc.totalUnits);

    if (calc.detailedItems.length === 0) {
      listEl.innerHTML = `
        <div class="py-10 text-center text-slate-400 space-y-1.5">
          <i data-lucide="shopping-cart" class="w-8 h-8 mx-auto opacity-40"></i>
          <p class="text-xs">ပစ္စည်းများကို နှိပ်၍ သို့မဟုတ် Barcode စကန်ဖတ်၍ ထည့်ပါ</p>
        </div>
      `;
    } else {
      listEl.innerHTML = calc.detailedItems
        .map(
          (item) => `
          <div class="pt-2.5 first:pt-0 flex items-center justify-between gap-2">
            <div class="flex items-center gap-2 min-w-0 flex-1">
              ${renderProductThumbHtml(item, 'w-8 h-8 rounded-xl', 'w-5 h-5')}
              <div class="min-w-0 flex-1">
                <p class="text-xs font-semibold text-slate-900 truncate">${escapeHtml(item.name)}</p>
                <p class="text-[11px] text-slate-500">${formatKs(item.price)} × ${item.qty} = <span class="font-semibold text-slate-800">${formatKs(item.lineTotal)}</span>${item.hasPack ? ` <button type="button" data-toggle-unit="${escapeHtml(item.productId)}" class="ml-1 px-1.5 py-0.5 rounded bg-blue-50 text-blue-700 font-bold text-[10px] hover:bg-blue-100">${item.unitMode === 'pack' ? item.packLabel : 'ခု'} ⇄</button>` : ''}</p>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button type="button" data-qty-dec="${escapeHtml(item.productId)}" aria-label="အရေအတွက်လျှော့ရန်" class="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-base flex items-center justify-center">−</button>
              <input type="number" inputmode="numeric" min="1" value="${item.qty}" data-qty-input="${escapeHtml(item.productId)}" aria-label="အရေအတွက်" class="w-12 h-9 text-center text-sm font-bold text-slate-900 bg-white border border-slate-200 rounded-xl focus:outline-none focus:ring-2 focus:ring-emerald-500" />
              <button type="button" data-qty-inc="${escapeHtml(item.productId)}" aria-label="အရေအတွက်တိုးရန်" class="w-9 h-9 rounded-xl bg-slate-100 hover:bg-slate-200 text-slate-700 font-bold text-base flex items-center justify-center">+</button>
            </div>
          </div>
        `,
        )
        .join('');
    }

    $('cart-subtotal').textContent = formatKs(calc.subtotal);
    $('cart-total').textContent = formatKs(calc.total);

    document.querySelectorAll<HTMLButtonElement>('.pay-method-btn').forEach((btn) => {
      const active = btn.dataset.pay === paymentMethod;
      btn.classList.remove(
        'is-active', 'is-active-cool', 'is-active-kpay', 'is-active-wave',
        'border-emerald-600', 'bg-emerald-50', 'text-emerald-700',
        'border-blue-600', 'bg-blue-50', 'text-blue-700',
        'border-amber-500', 'bg-amber-50', 'text-amber-800',
        'border-violet-600', 'bg-violet-50', 'text-violet-700',
        'border-rose-600', 'bg-rose-50', 'text-rose-700',
        'border-slate-200', 'bg-white', 'text-slate-600',
      );
      if (active) {
        btn.classList.add('is-active');
        if (paymentMethod === 'KPay') btn.classList.add('is-active-kpay');
        else if (paymentMethod === 'WavePay') btn.classList.add('is-active-wave');
        else btn.classList.add('is-active-cool');
      } else {
        btn.classList.add('border-slate-200', 'bg-white', 'text-slate-600');
      }
    });

    const isSplit = paymentMethod === 'Split';
    const isCredit = paymentMethod === 'Credit';
    const isDigital = paymentMethod === 'KPay' || paymentMethod === 'WavePay' || isSplit;
    $('split-payment-box').classList.toggle('hidden', !isSplit);
    $('credit-customer-box').classList.toggle('hidden', !isCredit);
    $('payment-ref-box').classList.toggle('hidden', !isDigital);
    $('cash-received-section').classList.toggle('hidden', isSplit || isCredit);

    if (isCredit) {
      renderCreditCustomerSelect();
      const dp = Math.max(0, Math.min(calc.total, Number($input('credit-down-payment').value) || 0));
      $('credit-remaining-display').textContent = formatKs(Math.max(0, calc.total - dp));
    }
    if (isSplit) {
      const splitCash = Math.max(0, Math.min(calc.total, Number($input('split-cash-input').value) || 0));
      $('split-digital-amount').textContent = formatKs(Math.max(0, calc.total - splitCash));
    }

    const bRet = document.getElementById('btn-price-retail');
    const bWho = document.getElementById('btn-price-wholesale');
    if (bRet && bWho) {
      bRet.className = `px-2.5 py-1 rounded-md font-bold transition-all ${priceMode === 'retail' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'}`;
      bWho.className = `px-2.5 py-1 rounded-md font-bold transition-all ${priceMode === 'wholesale' ? 'bg-white text-blue-700 shadow-xs' : 'text-slate-600'}`;
    }

    updateChangeDisplay(calc.total);
    ($('btn-checkout') as HTMLButtonElement).disabled = calc.detailedItems.length === 0;

    const mBar = document.getElementById('mobile-cart-bar');
    if (mBar) {
      const showMobileBar = activeTab === 'pos' && calc.totalUnits > 0 && Boolean(currentUser);
      mBar.classList.toggle('hidden', !showMobileBar);
      if (showMobileBar) {
        $('mobile-cart-meta').textContent = `ခြင်းတောင်းထဲတွင် ${calc.totalUnits} ခု`;
        $('mobile-cart-total').textContent = formatKs(calc.total);
      }
    }
    saveLocalOnly();
    renderLucideIcons();
  }

  function handleCheckout(): void {
    if (isCheckingOut) return;
    const calc = getCartCalculations();
    if (calc.detailedItems.length === 0) return;

    isCheckingOut = true;
    const checkoutBtn = document.getElementById('btn-checkout') as HTMLButtonElement | null;
    if (checkoutBtn) checkoutBtn.disabled = true;

    try {
      for (const item of calc.detailedItems) {
        const prod = state.products.find((p) => p.id === item.productId);
        if (!prod || getExpiryStatus(prod.expiryDate) === 'expired') {
          showToast(`"${item.name}" သက်တမ်းကုန်နေ၍ ရောင်းချ၍မရပါ။`, 'error');
          return;
        }
        if (prod.stock < item.baseUnitsUsed) {
          showToast(`"${item.name}" လက်ကျန်မလုံလောက်ပါ။`, 'error');
          return;
        }
      }

      const paymentRef = ($input('cart-payment-ref').value || '').trim();
      const rawReceived = Number($input('cart-received').value) || 0;
      const rawSplitCash = Number($input('split-cash-input').value) || 0;
      const splitDigitalMethod = $select('split-digital-method').value || 'KPay';
      const rawCreditDown = Number($input('credit-down-payment').value) || 0;

      let creditCust = null;
      let shouldCreateNewCust = false;
      const newName = ($input('credit-new-name').value || '').trim();
      const newPhone = ($input('credit-new-phone').value || '').trim();

      if (paymentMethod === 'Credit') {
        const selId = $select('credit-customer-select').value;
        creditCust = state.customers.find((c) => c.id === selId) || null;
        if (!creditCust && newName) {
          shouldCreateNewCust = true;
        }
      }

      const validated = validateCheckoutPayment({
        paymentMethod,
        total: calc.total,
        rawReceived,
        rawSplitCash,
        splitDigitalMethod,
        hasCustomer: Boolean(creditCust || shouldCreateNewCust),
        rawCreditDownPayment: rawCreditDown,
      });
      if (!validated.ok) {
        showToast(validated.error, 'warning');
        return;
      }

      let creditCustomerId: string | null = null;
      let creditCustomerName = '';
      if (paymentMethod === 'Credit') {
        if (!creditCust && shouldCreateNewCust) {
          creditCust = {
            id: 'c_' + Date.now() + '_' + Math.random().toString(36).slice(2, 5),
            name: newName,
            phone: newPhone,
            balance: 0,
            history: [],
          };
          state.customers.unshift(creditCust);
        }
        if (creditCust) {
          creditCustomerId = creditCust.id;
          creditCustomerName = creditCust.name;
          if (validated.debtAmount > 0) {
            creditCust.balance = (creditCust.balance || 0) + validated.debtAmount;
            creditCust.history = creditCust.history || [];
            creditCust.history.unshift({
              date: getTodayStr(),
              type: 'debt',
              amount: validated.debtAmount,
              note: 'အကြွေးဝယ်ယူမှု',
            });
          }
        }
      }

      // Deduct stock (baseUnitsUsed for pack/unit & FEFO earliest-expiry batch first)
      calc.detailedItems.forEach((item) => {
        const prod = state.products.find((p) => p.id === item.productId);
        if (!prod) return;
        const toDeduct = item.baseUnitsUsed || item.qty;
        prod.stock = Math.max(0, prod.stock - toDeduct);
        if (Array.isArray(prod.batches) && prod.batches.length > 0) {
          const res = deductBatchesFEFO(prod.batches, toDeduct);
          prod.batches = res.remainingBatches;
          if (res.earliestExpiry) prod.expiryDate = res.earliestExpiry;
        }
      });

      const now = new Date();
      const invoiceNo = generateNextInvoiceNo(state.sales, now);

      const sale: Sale = {
        id: 's_' + Date.now() + '_' + Math.random().toString(36).slice(2, 6),
        invoiceNo,
        date: getTodayStr(),
        timestamp: now.toISOString(),
        items: calc.detailedItems,
        subtotal: calc.subtotal,
        discount: calc.discountAmount,
        total: calc.total,
        totalCost: calc.totalCost,
        profit: calc.profit,
        paymentMethod,
        paymentRef,
        splitDetails: validated.splitDetails,
        creditCustomerId,
        creditCustomerName,
        creditDownPayment: validated.creditDownPayment,
        received: validated.received,
        change: validated.change,
        cashierName: currentUser ? currentUser.fullName : 'Admin',
        status: 'completed',
      };

      state.sales.unshift(sale);
      cart = [];
      // Immediate real-time cloud push on every sale (skipped automatically for dummy namespace)
      saveState({ syncNow: true });

      $input('cart-discount-value').value = '0';
      $input('cart-received').value = '';
      $input('cart-payment-ref').value = '';
      $input('split-cash-input').value = '';
      $input('credit-down-payment').value = '0';
      $input('credit-new-name').value = '';
      $input('credit-new-phone').value = '';
      renderAll();
      showToast(`အရောင်းအောင်မြင်ပါသည် (${invoiceNo})`, 'success');
      openReceiptModal(sale.id);
    } finally {
      isCheckingOut = false;
      if (checkoutBtn) checkoutBtn.disabled = getCartCalculations().detailedItems.length === 0;
    }
  }

  function handleBarcodeLookup(code: string): boolean {
    const clean = String(code || '').trim();
    if (!clean) return false;
    const prod = state.products.find((p) => (p.barcode || '').toLowerCase() === clean.toLowerCase());
    if (!prod) {
      showToast(`Barcode "${clean}" နှင့် ကိုက်ညီသော ပစ္စည်းမတွေ့ပါ`, 'error');
      return false;
    }
    addToCart(prod.id);
    return true;
  }

  // ==================== RECEIPT MODAL & PNG EXPORT ====================
  function openReceiptModal(saleId: string): void {
    currentReceiptSaleId = saleId;
    renderReceiptContent();
    openModal('modal-receipt');
  }

  function renderReceiptContent(): void {
    const sale = state.sales.find((s) => s.id === currentReceiptSaleId);
    if (!sale) return;
    const area = $('receipt-print-area');
    area.className = `receipt-paper ${receiptSize === '58mm' ? 'receipt-58mm' : 'receipt-80mm'}`;

    $('btn-size-58').className = `px-2.5 py-1 rounded-md font-semibold ${receiptSize === '58mm' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'}`;
    $('btn-size-80').className = `px-2.5 py-1 rounded-md font-semibold ${receiptSize === '80mm' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'}`;

    const dt = new Date(sale.timestamp);
    const dtStr = `${sale.date} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;

    area.innerHTML = `
      <div style="text-align:center; border-bottom:1px dashed #94a3b8; padding-bottom:8px; margin-bottom:8px;">
        <div style="font-weight:700; font-size:1.15em;">${escapeHtml(state.shop.name)}</div>
        ${state.shop.address ? `<div>${escapeHtml(state.shop.address)}</div>` : ''}
        ${state.shop.phone ? `<div>ဖုန်း: ${escapeHtml(state.shop.phone)}</div>` : ''}
        ${sale.status === 'voided' ? `<div style="margin-top:4px; color:#dc2626; font-weight:700;">*** ပယ်ဖျက်ပြီး (VOIDED) ***</div>` : ''}
      </div>
      <div style="margin-bottom:8px; border-bottom:1px dashed #94a3b8; padding-bottom:6px;">
        <div style="display:flex; justify-content:space-between;"><span>ဘောင်ချာ:</span><span>${escapeHtml(sale.invoiceNo)}</span></div>
        <div style="display:flex; justify-content:space-between;"><span>ရက်စွဲ:</span><span>${dtStr}</span></div>
        <div style="display:flex; justify-content:space-between;"><span>ငွေပေးချေပုံ:</span><span>${paymentLabel(sale.paymentMethod)}</span></div>
        ${sale.splitDetails ? `<div style="display:flex; justify-content:space-between;"><span>• ငွေသား / ${escapeHtml(sale.splitDetails.digitalMethod)}:</span><span>${formatKs(sale.splitDetails.cash)} / ${formatKs(sale.splitDetails.digitalAmount)}</span></div>` : ''}
        ${sale.creditCustomerName ? `<div style="display:flex; justify-content:space-between;"><span>ဖောက်သည်:</span><span>${escapeHtml(sale.creditCustomerName)}</span></div>` : ''}
        ${sale.paymentRef ? `<div style="display:flex; justify-content:space-between;"><span>ငွေလွှဲအမှတ်:</span><span>${escapeHtml(sale.paymentRef)}</span></div>` : ''}
        ${sale.cashierName ? `<div style="display:flex; justify-content:space-between;"><span>ဝန်ထမ်း:</span><span>${escapeHtml(sale.cashierName)}</span></div>` : ''}
      </div>
      <div style="margin-bottom:8px; border-bottom:1px dashed #94a3b8; padding-bottom:6px;">
        ${sale.items
          .map(
            (it) => `
          <div style="margin-bottom:4px;">
            <div style="font-weight:600;">${escapeHtml(it.name)}</div>
            <div style="display:flex; justify-content:space-between;">
              <span>${it.qty} × ${it.price.toLocaleString('en-US')}</span>
              <span>${it.lineTotal.toLocaleString('en-US')}</span>
            </div>
          </div>
        `,
          )
          .join('')}
      </div>
      <div>
        <div style="display:flex; justify-content:space-between;"><span>စုစုပေါင်း:</span><span>${formatKs(sale.subtotal)}</span></div>
        ${sale.discount > 0 ? `<div style="display:flex; justify-content:space-between;"><span>လျှော့ငွေ:</span><span>-${formatKs(sale.discount)}</span></div>` : ''}
        <div style="display:flex; justify-content:space-between; font-weight:700; font-size:1.1em; margin-top:4px; padding-top:4px; border-top:1px solid #cbd5e1;">
          <span>ကျသင့်ငွေ:</span><span>${formatKs(sale.total)}</span>
        </div>
        <div style="display:flex; justify-content:space-between; margin-top:3px;"><span>ပေးငွေ:</span><span>${formatKs(sale.received)}</span></div>
        <div style="display:flex; justify-content:space-between;"><span>ပြန်အမ်းငွေ:</span><span>${formatKs(sale.change)}</span></div>
      </div>
      <div style="text-align:center; margin-top:10px; padding-top:8px; border-top:1px dashed #94a3b8;">
        ${escapeHtml(state.shop.receiptFooter?.trim() || DEFAULT_RECEIPT_FOOTER)}
      </div>
    `;
  }

  function downloadReceiptAsPng(): void {
    const sale = state.sales.find((s) => s.id === currentReceiptSaleId);
    if (!sale) return;
    const width = receiptSize === '58mm' ? 360 : 480;
    const lineH = 26;
    type ReceiptLine = {
      text?: string;
      bold?: boolean;
      center?: boolean;
      color?: string;
      size?: number;
      divider?: boolean;
      left?: string;
      right?: string;
    };
    const lines: ReceiptLine[] = [];
    lines.push({ text: state.shop.name || 'မြန်မာ POS', bold: true, center: true, size: 22 });
    if (state.shop.address) lines.push({ text: state.shop.address, center: true, size: 14 });
    if (state.shop.phone) lines.push({ text: 'ဖုန်း: ' + state.shop.phone, center: true, size: 14 });
    if (sale.status === 'voided') {
      lines.push({ text: '*** ပယ်ဖျက်ပြီး (VOIDED) ***', bold: true, center: true, color: '#dc2626', size: 15 });
    }
    lines.push({ divider: true });
    lines.push({ left: 'ဘောင်ချာ', right: sale.invoiceNo });
    const dt = new Date(sale.timestamp);
    lines.push({
      left: 'ရက်စွဲ',
      right: `${sale.date} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`,
    });
    lines.push({ left: 'ငွေပေးချေပုံ', right: paymentLabel(sale.paymentMethod) });
    if (sale.creditCustomerName) lines.push({ left: 'ဖောက်သည်', right: sale.creditCustomerName });
    if (sale.paymentRef) lines.push({ left: 'ငွေလွှဲအမှတ်', right: sale.paymentRef });
    lines.push({ divider: true });
    sale.items.forEach((it) => {
      lines.push({ text: it.name, bold: true, size: 14 });
      lines.push({ left: `${it.qty} × ${it.price.toLocaleString('en-US')}`, right: it.lineTotal.toLocaleString('en-US') });
    });
    lines.push({ divider: true });
    lines.push({ left: 'စုစုပေါင်း', right: formatKs(sale.subtotal) });
    if (sale.discount > 0) lines.push({ left: 'လျှော့ငွေ', right: '-' + formatKs(sale.discount) });
    lines.push({ left: 'ကျသင့်ငွေ', right: formatKs(sale.total), bold: true, size: 18 });
    lines.push({ left: 'ပေးငွေ', right: formatKs(sale.received) });
    lines.push({ left: 'ပြန်အမ်းငွေ', right: formatKs(sale.change) });
    lines.push({ divider: true });
    lines.push({ text: state.shop.receiptFooter?.trim() || DEFAULT_RECEIPT_FOOTER, center: true, size: 14 });

    const height = 60 + lines.length * lineH + 30;
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);

    let y = 38;
    const pad = 24;
    lines.forEach((ln) => {
      if (ln.divider) {
        ctx.save();
        ctx.setLineDash([5, 4]);
        ctx.strokeStyle = '#94a3b8';
        ctx.beginPath();
        ctx.moveTo(pad, y - 6);
        ctx.lineTo(width - pad, y - 6);
        ctx.stroke();
        ctx.restore();
        y += 16;
        return;
      }
      const sz = ln.size || 14;
      ctx.font = `${ln.bold ? '700' : '400'} ${sz}px "Noto Sans Myanmar", "Inter", sans-serif`;
      ctx.fillStyle = ln.color || '#0f172a';
      if (ln.left !== undefined && ln.right !== undefined) {
        ctx.textAlign = 'left';
        ctx.fillText(ln.left, pad, y);
        ctx.textAlign = 'right';
        ctx.fillText(ln.right, width - pad, y);
      } else if (ln.center && ln.text) {
        ctx.textAlign = 'center';
        ctx.fillText(ln.text, width / 2, y);
      } else if (ln.text) {
        ctx.textAlign = 'left';
        ctx.fillText(ln.text, pad, y);
      }
      y += sz + 12;
    });

    const a = document.createElement('a');
    a.href = canvas.toDataURL('image/png');
    a.download = `receipt-${sale.invoiceNo}.png`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    showToast('ဘောင်ချာပုံ (PNG) သိမ်းဆည်းပြီးပါပြီ', 'success');
  }

  // ==================== INVENTORY ====================
  function renderInventory(): void {
    const totalItems = state.products.length;
    const totalUnits = state.products.reduce((s, p) => s + (Number(p.stock) || 0), 0);
    const totalCostVal = state.products.reduce((s, p) => s + (Number(p.cost) || 0) * (Number(p.stock) || 0), 0);
    const totalRetailVal = state.products.reduce((s, p) => s + (Number(p.price) || 0) * (Number(p.stock) || 0), 0);
    const lowCount = state.products.filter((p) => isLowStock(p)).length;
    const expCount = state.products.filter((p) => getExpiryStatus(p.expiryDate) !== 'ok').length;

    $('inv-kpi-count').textContent = `${totalItems} မျိုး`;
    $('inv-kpi-units').textContent = `စုစုပေါင်း ${totalUnits.toLocaleString('en-US')} ခု`;
    $('inv-kpi-cost-value').textContent = formatKs(totalCostVal);
    $('inv-kpi-retail-value').textContent = formatKs(totalRetailVal);
    $('inv-kpi-potential-profit').textContent = `ခန့်မှန်းအမြတ် ${formatKs(totalRetailVal - totalCostVal)}`;
    $('inv-kpi-alerts').textContent = String(lowCount + expCount);
    $('inv-kpi-alerts-sub').textContent = `လက်ကျန်နည်း ${lowCount} • သက်တမ်းသတိပေး ${expCount}`;

    const q = $input('inv-search').value.trim().toLowerCase();
    const filter = $select('inv-filter').value;

    const filtered = state.products.filter((p) => {
      const matchQ =
        !q ||
        p.name.toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q);
      if (!matchQ) return false;
      if (filter === 'low') return isLowStock(p);
      if (filter === 'expiring') return getExpiryStatus(p.expiryDate) === 'expiring';
      if (filter === 'expired') return getExpiryStatus(p.expiryDate) === 'expired';
      return true;
    });

    const tbody = $('inv-table-body');
    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="8" class="py-10 text-center text-slate-400">ပစ္စည်းစာရင်း မတွေ့ပါ</td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((p) => {
        const expStatus = getExpiryStatus(p.expiryDate);
        const low = isLowStock(p);
        const badges: string[] = [];
        if (expStatus === 'expired') {
          badges.push('<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-700">သက်တမ်းကုန်</span>');
        } else if (expStatus === 'expiring') {
          badges.push(`<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">${getDaysUntilExpiry(p.expiryDate)} ရက်ကျန်</span>`);
        }
        if (p.stock <= 0) {
          badges.push('<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-slate-200 text-slate-700">ကုန်ပြီ</span>');
        } else if (low) {
          badges.push('<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-100 text-amber-800">လက်ကျန်နည်း</span>');
        }
        if (badges.length === 0) {
          badges.push('<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">ပုံမှန်</span>');
        }

        return `
          <tr class="hover:bg-slate-50/80 transition-colors">
            <td class="py-3 px-4">
              <div class="flex items-center gap-2.5">
                <button type="button" data-edit-prod="${escapeHtml(p.id)}" class="shrink-0 group relative" title="ပုံ သို့မဟုတ် အချက်အလက် ပြောင်းရန်">
                  ${renderProductThumbHtml(p, 'w-10 h-10 rounded-xl', 'w-6 h-6')}
                </button>
                <div class="min-w-0">
                  <p class="font-semibold text-slate-900">${escapeHtml(p.name)}</p>
                  <p class="text-[11px] text-slate-400 font-mono">${escapeHtml(p.barcode || '-')}</p>
                </div>
              </div>
            </td>
            <td class="py-3 px-3 text-slate-600 text-xs">${escapeHtml(p.category || '-')}</td>
            <td class="py-3 px-3 text-right text-slate-600">${formatKs(p.cost)}</td>
            <td class="py-3 px-3 text-right font-semibold text-slate-900">${formatKs(p.price)}</td>
            <td class="py-3 px-3 text-center">
              <span class="font-bold ${p.stock <= 0 ? 'text-red-600' : low ? 'text-amber-600' : 'text-slate-900'}">${p.stock}</span>
            </td>
            <td class="py-3 px-3 text-xs text-slate-500">
              <div>ဝယ်: ${escapeHtml(p.purchaseDate || '-')}</div>
              <div class="${expStatus === 'expired' ? 'text-red-600 font-semibold' : expStatus === 'expiring' ? 'text-amber-700 font-semibold' : ''}">ကုန်: ${escapeHtml(p.expiryDate || '-')}</div>
            </td>
            <td class="py-3 px-3"><div class="flex flex-wrap gap-1">${badges.join('')}</div></td>
            <td class="py-3 px-4 text-right whitespace-nowrap">
              <button type="button" data-batch-prod="${escapeHtml(p.id)}" class="p-1.5 rounded-lg text-slate-500 hover:text-blue-700 hover:bg-blue-50" title="အသုတ်အလိုက် သက်တမ်းကုန်ရက် (Batch)">
                <i data-lucide="layers" class="w-4 h-4"></i>
              </button>
              <button type="button" data-adj-prod="${escapeHtml(p.id)}" class="p-1.5 rounded-lg text-slate-500 hover:text-amber-700 hover:bg-amber-50" title="လက်ကျန်ညှိ / ပျက်စီးမှတ်ရန်">
                <i data-lucide="sliders-horizontal" class="w-4 h-4"></i>
              </button>
              <button type="button" data-edit-prod="${escapeHtml(p.id)}" class="p-1.5 rounded-lg text-slate-500 hover:text-emerald-700 hover:bg-emerald-50" title="ပြင်ဆင်ရန်">
                <i data-lucide="pencil" class="w-4 h-4"></i>
              </button>
              <button type="button" data-del-prod="${escapeHtml(p.id)}" class="p-1.5 rounded-lg text-slate-500 hover:text-red-600 hover:bg-red-50" title="ဖျက်ရန်">
                <i data-lucide="trash-2" class="w-4 h-4"></i>
              </button>
            </td>
          </tr>
        `;
      })
      .join('');
    renderLucideIcons();
  }

  function openProductModal(productId: string | null = null): void {
    if (!requireOwner('ပစ္စည်းအချက်အလက် ပြင်ဆင်ခြင်း')) return;
    const form = $('form-product') as HTMLFormElement;
    form.reset();
    if (productId) {
      const p = state.products.find((x) => x.id === productId);
      if (!p) return;
      $('modal-product-title').textContent = 'ပစ္စည်းအချက်အလက် ပြင်ဆင်ရန်';
      $input('prod-id').value = p.id;
      $input('prod-name').value = p.name;
      $input('prod-category').value = p.category || '';
      $input('prod-icon').value = p.icon || '';
      $input('prod-barcode').value = p.barcode || '';
      $input('prod-cost').value = String(p.cost);
      $input('prod-price').value = String(p.price);
      $input('prod-stock').value = String(p.stock);
      $input('prod-low-stock').value = String(p.lowStock || 5);
      $input('prod-unit-name').value = p.unitName || '';
      $input('prod-wholesale-price').value = p.wholesalePrice ? String(p.wholesalePrice) : '';
      $input('prod-pack-name').value = p.packName || '';
      $input('prod-pack-size').value = p.packSize ? String(p.packSize) : '';
      $input('prod-pack-price').value = p.packPrice ? String(p.packPrice) : '';
      $input('prod-purchase-date').value = p.purchaseDate || '';
      $input('prod-expiry-date').value = p.expiryDate || '';
      updateProdPhotoPreview(p.image || '');
    } else {
      $('modal-product-title').textContent = 'ပစ္စည်းအသစ်ထည့်ရန်';
      $input('prod-id').value = '';
      $input('prod-purchase-date').value = getTodayStr();
      $input('prod-low-stock').value = '5';
      $input('prod-unit-name').value = '';
      $input('prod-wholesale-price').value = '';
      $input('prod-pack-name').value = '';
      $input('prod-pack-size').value = '';
      $input('prod-pack-price').value = '';
      updateProdPhotoPreview('');
    }
    $input('prod-photo-file').value = '';
    $('prod-margin-warning').classList.add('hidden');
    renderProdIconPicker();
    openModal('modal-product');
  }

  function downloadSampleExcel(): void {
    const rows = [
      { name: 'Super 3-in-1 ကော်ဖီ', category: 'ကော်ဖီ/လက်ဖက်ရည်', cost: 4500, price: 5500, stock: 20, purchaseDate: getTodayStr(), expiryDate: addDaysStr(TODAY, 180), barcode: '8852001' },
      { name: 'Coca-Cola 330ml', category: 'အချိုရည်', cost: 900, price: 1200, stock: 36, purchaseDate: getTodayStr(), expiryDate: addDaysStr(TODAY, 150), barcode: '8852002' },
      { name: 'Lux ဆပ်ပြာခဲ', category: 'လူသုံးကုန်', cost: 1100, price: 1500, stock: 15, purchaseDate: getTodayStr(), expiryDate: addDaysStr(TODAY, 365), barcode: '8852003' },
    ];
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Products');
    XLSX.writeFile(wb, 'myanmar-pos-products-template.xlsx');
    showToast('နမူနာ Excel ဖိုင် ဒေါင်းလုဒ်ဆွဲပြီးပါပြီ', 'success');
  }

  // ==================== SALES HISTORY & VOID ====================
  function renderSalesHistory(): void {
    const owner = isOwner();
    const profitHead = document.getElementById('sales-col-profit-head');
    if (profitHead) profitHead.classList.toggle('hidden', !owner);

    const filterDate = $input('sales-filter-date').value;
    const filterPay = $select('sales-filter-pay').value;
    const filterStatus = $select('sales-filter-status').value;

    const filtered = state.sales.filter((s) => {
      if (filterDate && s.date !== filterDate) return false;
      if (filterPay !== 'all' && s.paymentMethod !== filterPay) return false;
      if (filterStatus !== 'all' && s.status !== filterStatus) return false;
      return true;
    });

    $('sales-count-label').textContent = `ဘောင်ချာ ${filtered.length} ခု`;
    const tbody = $('sales-table-body');

    if (filtered.length === 0) {
      tbody.innerHTML = `<tr><td colspan="${owner ? 8 : 7}" class="py-12 text-center"><div class="max-w-xs mx-auto space-y-2.5"><p class="text-sm font-semibold text-slate-700">အရောင်းမှတ်တမ်း မရှိသေးပါ</p><p class="text-xs text-slate-500">ပထမဆုံး အရောင်းဘောင်ချာ ထုတ်ပြီးသည်နှင့် ဤနေရာတွင် အလိုအလျောက် ပေါ်လာပါမည်။</p><button type="button" data-jump-pos="1" class="px-4 py-2 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-semibold shadow-xs">ရောင်းချရန် စာမျက်နှာသို့ သွားမည်</button></div></td></tr>`;
      return;
    }

    tbody.innerHTML = filtered
      .map((s) => {
        const dt = new Date(s.timestamp);
        const timeStr = `${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
        const itemsSummary = s.items.map((i) => `${i.name} ×${i.qty}`).join('၊ ');
        const isVoided = s.status === 'voided';
        return `
          <tr class="${isVoided ? 'bg-red-50/40 text-slate-400' : 'hover:bg-slate-50/80'} transition-colors">
            <td class="py-3 px-4 font-mono text-xs font-semibold ${isVoided ? 'line-through' : 'text-slate-900'}">${escapeHtml(s.invoiceNo)}</td>
            <td class="py-3 px-3 text-xs">${escapeHtml(s.date)} <span class="text-slate-400">${timeStr}</span></td>
            <td class="py-3 px-3 text-xs max-w-[220px] truncate" title="${escapeHtml(itemsSummary)}">${escapeHtml(itemsSummary)}</td>
            <td class="py-3 px-3"><div>${paymentBadgeHtml(s.paymentMethod, s.splitDetails)}</div>${s.paymentRef ? `<p class="text-[10px] text-slate-400 font-mono mt-0.5">Ref: ${escapeHtml(s.paymentRef)}</p>` : ''}</td>
            <td class="py-3 px-3 text-right font-semibold ${isVoided ? 'line-through' : 'text-slate-900'}">${formatKs(s.total)}</td>
            ${owner ? `<td class="py-3 px-3 text-right font-semibold ${isVoided ? 'line-through' : 'text-emerald-700'}">${formatKs(s.profit)}</td>` : ''}
            <td class="py-3 px-3">
              ${isVoided ? '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-red-100 text-red-700">ပယ်ဖျက်ပြီး</span>' : '<span class="px-2 py-0.5 rounded-full text-[11px] font-semibold bg-emerald-100 text-emerald-700">အောင်မြင်</span>'}
            </td>
            <td class="py-3 px-4 text-right whitespace-nowrap">
              <button type="button" data-view-receipt="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg text-xs font-semibold text-slate-700 bg-slate-100 hover:bg-slate-200 mr-1">ဘောင်ချာ</button>
              ${!isVoided ? `<button type="button" data-return-sale="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg text-xs font-semibold text-amber-800 bg-amber-50 hover:bg-amber-100 mr-1">ပြန်အပ်</button>` : ''}
              ${!isVoided && owner ? `<button type="button" data-void-sale="${escapeHtml(s.id)}" class="px-2.5 py-1 rounded-lg text-xs font-semibold text-red-700 bg-red-50 hover:bg-red-100">ပယ်ဖျက်</button>` : ''}
            </td>
          </tr>
        `;
      })
      .join('');
  }

  function voidSale(saleId: string): void {
    const sale = state.sales.find((s) => s.id === saleId);
    if (!sale || sale.status === 'voided') return;
    const executeVoid = (approver: Account) => {
      showConfirm(
        'အရောင်းပယ်ဖျက်မည်လား?',
        `ဘောင်ချာ ${sale.invoiceNo} (${formatKs(sale.total)}) ကို ပယ်ဖျက်ပြီး ရောင်းချခဲ့သော ပစ္စည်းလက်ကျန်များကို အလိုအလျောက် ပြန်ထည့်ပေးပါမည်။`,
        () => {
          const res = applyVoidSale(state, saleId, getTodayStr());
          if (!res.ok) return;
          logAudit(
            'void_sale',
            `ဘောင်ချာ ${sale.invoiceNo} (${formatKs(sale.total)}) ကို Void လုပ်ပြီး (လက်ကျန် +${res.restoredUnits}, အကြွေးပြန်လျှော့ ${formatKs(res.reversedDebt)}, ခွင့်ပြုသူ: @${approver.username})`,
            'danger',
          );
          saveState({ syncNow: true });
          renderAll();
          showToast(`ဘောင်ချာ ${sale.invoiceNo} ကို ပယ်ဖျက်ပြီး လက်ကျန်ပြန်ထည့်ပြီးပါပြီ`, 'info');
        },
      );
    };
    requestOwnerApproval(`ဘောင်ချာ ${sale.invoiceNo} Void/ပယ်ဖျက်ရန် ဆိုင်ရှင်ခွင့်ပြုချက် လိုအပ်ပါသည်`, executeVoid);
  }

  // ==================== EXPENSES & STOCK ADJ ====================
  function renderExpensesModal(): void {
    const list = state.expenses || [];
    const total = list.reduce((a, e) => a + (Number(e.amount) || 0), 0);
    $('expense-total-badge').textContent = `စုစုပေါင်း အသုံးစရိတ်: ${formatKs(total)}`;
    const box = $('expenses-list');
    if (list.length === 0) {
      box.innerHTML = '<p class="text-xs text-slate-400 text-center py-6">အသုံးစရိတ် မှတ်တမ်း မရှိသေးပါ</p>';
      return;
    }
    box.innerHTML = list
      .map(
        (ex) => `
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
        <div class="min-w-0">
          <p class="font-bold text-slate-900 truncate">${escapeHtml(ex.note)}</p>
          <p class="text-[11px] text-slate-500">${escapeHtml(ex.date)} • ${escapeHtml(ex.category)}</p>
        </div>
        <div class="flex items-center gap-2 shrink-0">
          <span class="font-bold text-rose-600">-${formatKs(ex.amount)}</span>
          <button type="button" data-del-exp="${escapeHtml(ex.id)}" class="p-1 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50" title="ဖျက်ရန်"><i data-lucide="trash-2" class="w-3.5 h-3.5"></i></button>
        </div>
      </div>
    `,
      )
      .join('');
    renderLucideIcons();
  }

  function openStockAdjModal(preselectProductId: string | null = null): void {
    const sel = $select('adj-product-select');
    sel.innerHTML = state.products
      .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (လက်ကျန် ${p.stock})</option>`)
      .join('');
    if (preselectProductId) sel.value = preselectProductId;
    renderStockAdjHistory();
    openModal('modal-stock-adj');
  }

  function renderStockAdjHistory(): void {
    const labels: Record<string, { txt: string; cls: string }> = {
      damage: { txt: 'ပျက်စီး', cls: 'text-red-600 bg-red-50' },
      expired: { txt: 'သက်တမ်းကုန်', cls: 'text-red-700 bg-red-100' },
      lost: { txt: 'ပျောက်ဆုံး', cls: 'text-amber-700 bg-amber-50' },
      restock: { txt: 'ထပ်ဖြည့်', cls: 'text-emerald-700 bg-emerald-50' },
    };
    const box = $('stock-adj-history-list');
    const list = state.stockAdjustments || [];
    if (list.length === 0) {
      box.innerHTML = '<p class="text-xs text-slate-400 text-center py-4">လက်ကျန်ညှိနှိုင်းမှတ်တမ်း မရှိသေးပါ</p>';
      return;
    }
    box.innerHTML = list
      .slice(0, 20)
      .map((a) => {
        const lb = labels[a.type] || labels.damage;
        const sign = a.type === 'restock' ? '+' : '-';
        return `
          <div class="p-2.5 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
            <div class="min-w-0">
              <p class="font-bold text-slate-900 truncate">${escapeHtml(a.productName)}</p>
              <p class="text-[11px] text-slate-500">${escapeHtml(a.date)} • ${escapeHtml(a.note || lb.txt)}</p>
            </div>
            <span class="px-2 py-0.5 rounded-lg font-bold text-[11px] shrink-0 ${lb.cls}">${lb.txt} ${sign}${a.qty}</span>
          </div>
        `;
      })
      .join('');
  }

  // ==================== REPORTS ====================
  function renderReports(): void {
    if (!isOwner()) return;
    const dailyBtn = $('btn-report-daily');
    const monthlyBtn = $('btn-report-monthly');
    const yearlyBtn = $('btn-report-yearly');
    const dateInput = $input('report-date-input');
    const monthInput = $input('report-month-input');
    const yearInput = $input('report-year-input');

    dailyBtn.className = `px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-all ${reportMode === 'daily' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'}`;
    monthlyBtn.className = `px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-all ${reportMode === 'monthly' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'}`;
    yearlyBtn.className = `px-3.5 py-1.5 rounded-lg text-sm font-semibold transition-all ${reportMode === 'yearly' ? 'bg-white text-emerald-700 shadow-xs' : 'text-slate-600'}`;
    dateInput.classList.toggle('hidden', reportMode !== 'daily');
    monthInput.classList.toggle('hidden', reportMode !== 'monthly');
    yearInput.classList.toggle('hidden', reportMode !== 'yearly');
    $('yearly-trend-card').classList.toggle('hidden', reportMode !== 'yearly');

    const selectedDate = dateInput.value || getTodayStr();
    const selectedMonth = monthInput.value || getTodayStr().slice(0, 7);
    const selectedYear = String(yearInput.value || getTodayStr().slice(0, 4));

    const periodSales = state.sales.filter((s) => {
      if (reportMode === 'daily') return s.date === selectedDate;
      if (reportMode === 'yearly') return (s.date || '').startsWith(selectedYear);
      return (s.date || '').startsWith(selectedMonth);
    });

    const completed = periodSales.filter((s) => s.status !== 'voided');
    const voidedCount = periodSales.filter((s) => s.status === 'voided').length;

    const totalRevenue = completed.reduce((a, s) => a + s.total, 0);
    const totalCost = completed.reduce((a, s) => a + s.totalCost, 0);
    const totalDiscount = completed.reduce((a, s) => a + (s.discount || 0), 0);
    const totalProfit = completed.reduce((a, s) => a + s.profit, 0);
    const margin = totalRevenue > 0 ? ((totalProfit / totalRevenue) * 100).toFixed(1) : '0.0';
    const totalUnits = completed.reduce((a, s) => a + s.items.reduce((b, i) => b + i.qty, 0), 0);

    $('rep-kpi-revenue').textContent = formatKs(totalRevenue);
    $('rep-kpi-orders').textContent = `ဘောင်ချာ ${completed.length} ခု`;
    $('rep-kpi-cost').textContent = formatKs(totalCost);
    $('rep-kpi-discount').textContent = `လျှော့ငွေ ${formatKs(totalDiscount)}`;
    $('rep-kpi-profit').textContent = formatKs(totalProfit);
    $('rep-kpi-margin').textContent = `အမြတ်ရာခိုင်နှုန်း ${margin}%`;

    const periodExpenses = (state.expenses || []).filter((ex) =>
      reportMode === 'daily'
        ? ex.date === selectedDate
        : reportMode === 'yearly'
          ? (ex.date || '').startsWith(selectedYear)
          : (ex.date || '').startsWith(selectedMonth),
    );
    const totalExpense = periodExpenses.reduce((a, ex) => a + (Number(ex.amount) || 0), 0);
    const netProfit = totalProfit - totalExpense;
    $('rep-net-gross').textContent = formatKs(totalProfit);
    $('rep-net-expense').textContent = formatKs(totalExpense);
    const npEl = $('rep-net-profit');
    npEl.textContent = formatKs(netProfit);
    npEl.className = `text-base sm:text-lg font-bold mt-0.5 ${netProfit < 0 ? 'text-red-600' : 'text-emerald-700'}`;
    $('rep-kpi-units').textContent = `${totalUnits.toLocaleString('en-US')} ခု`;
    $('rep-kpi-voided').textContent = `ပယ်ဖျက်ဘောင်ချာ ${voidedCount} ခု`;

    const payStats: Record<string, { label: string; total: number; count: number; color: string }> = {
      Cash: { label: 'ငွေသား', total: 0, count: 0, color: '#059669' },
      KPay: { label: 'KPay', total: 0, count: 0, color: '#2563eb' },
      WavePay: { label: 'WavePay', total: 0, count: 0, color: '#d97706' },
      Credit: { label: 'အကြွေး', total: 0, count: 0, color: '#e11d48' },
    };
    completed.forEach((s) => {
      if (s.paymentMethod === 'Split' && s.splitDetails) {
        if (s.splitDetails.cash > 0) {
          payStats.Cash.total += s.splitDetails.cash;
          payStats.Cash.count += 1;
        }
        const dk = payStats[s.splitDetails.digitalMethod] ? s.splitDetails.digitalMethod : 'KPay';
        if (s.splitDetails.digitalAmount > 0) {
          payStats[dk].total += s.splitDetails.digitalAmount;
          payStats[dk].count += 1;
        }
      } else {
        const key = payStats[s.paymentMethod] ? s.paymentMethod : 'Cash';
        payStats[key].total += s.total;
        payStats[key].count += 1;
      }
    });

    $('rep-payment-list').innerHTML = Object.values(payStats)
      .map((st) => {
        const pct = totalRevenue > 0 ? Math.round((st.total / totalRevenue) * 100) : 0;
        return `
          <div class="space-y-1">
            <div class="flex justify-between text-xs font-semibold">
              <span class="text-slate-700">${st.label} (${st.count} ခု)</span>
              <span class="text-slate-900">${formatKs(st.total)} <span class="text-slate-400 font-normal">(${pct}%)</span></span>
            </div>
            <div class="w-full h-2 bg-slate-100 rounded-full overflow-hidden">
              <div class="h-full rounded-full transition-all" style="width:${pct}%; background-color:${st.color}"></div>
            </div>
          </div>
        `;
      })
      .join('');

    const prodMap: Record<string, { name: string; qty: number; revenue: number; cost: number; profit: number }> = {};
    completed.forEach((s) => {
      s.items.forEach((it) => {
        if (!prodMap[it.productId]) {
          prodMap[it.productId] = { name: it.name, qty: 0, revenue: 0, cost: 0, profit: 0 };
        }
        const rev = it.lineTotal;
        const cst = it.cost * it.qty;
        prodMap[it.productId].qty += it.qty;
        prodMap[it.productId].revenue += rev;
        prodMap[it.productId].cost += cst;
        prodMap[it.productId].profit += rev - cst;
      });
    });

    const prodRows = Object.values(prodMap).sort((a, b) => b.revenue - a.revenue);
    const prodTbody = $('rep-product-table-body');
    if (prodRows.length === 0) {
      prodTbody.innerHTML = `<tr><td colspan="5" class="py-10 text-center text-slate-400">ရွေးချယ်ထားသော ကာလအတွင်း အရောင်းစာရင်း မရှိသေးပါ</td></tr>`;
    } else {
      prodTbody.innerHTML = prodRows
        .map(
          (r) => `
        <tr class="hover:bg-slate-50">
          <td class="py-3 px-4 font-semibold text-slate-900">${escapeHtml(r.name)}</td>
          <td class="py-3 px-3 text-center font-medium text-slate-700">${r.qty}</td>
          <td class="py-3 px-3 text-right font-semibold text-slate-900">${formatKs(r.revenue)}</td>
          <td class="py-3 px-3 text-right text-slate-500">${formatKs(r.cost)}</td>
          <td class="py-3 px-4 text-right font-bold text-emerald-700">${formatKs(r.profit)}</td>
        </tr>
      `,
        )
        .join('');
    }

    const payCanvas = document.getElementById('chart-payment') as HTMLCanvasElement | null;
    if (payCanvas) {
      const payCtx = payCanvas.getContext('2d');
      if (payCtx) {
        if (paymentChartInstance) paymentChartInstance.destroy();
        paymentChartInstance = new Chart(payCtx, {
          type: 'doughnut',
          data: {
            labels: ['ငွေသား', 'KPay', 'WavePay', 'အကြွေး'],
            datasets: [
              {
                data: [payStats.Cash.total, payStats.KPay.total, payStats.WavePay.total, payStats.Credit.total],
                backgroundColor: ['#059669', '#2563eb', '#d97706', '#e11d48'],
                borderWidth: 0,
              },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            cutout: '64%',
            plugins: { legend: { position: 'bottom', labels: { boxWidth: 12, font: { size: 11 } } } },
          },
        });
      }
    }

    const prodCanvas = document.getElementById('chart-products') as HTMLCanvasElement | null;
    if (prodCanvas) {
      const prodCtx = prodCanvas.getContext('2d');
      if (prodCtx) {
        const topProds = prodRows.slice(0, 6);
        if (productChartInstance) productChartInstance.destroy();
        productChartInstance = new Chart(prodCtx, {
          type: 'bar',
          data: {
            labels: topProds.length
              ? topProds.map((p) => (p.name.length > 16 ? p.name.slice(0, 16) + '…' : p.name))
              : ['ဒေတာမရှိသေးပါ'],
            datasets: [
              { label: 'ရောင်းရငွေ (Ks)', data: topProds.length ? topProds.map((p) => p.revenue) : [0], backgroundColor: '#059669', borderRadius: 6 },
              { label: 'အမြတ် (Ks)', data: topProds.length ? topProds.map((p) => p.profit) : [0], backgroundColor: '#3b82f6', borderRadius: 6 },
            ],
          },
          options: {
            responsive: true,
            maintainAspectRatio: false,
            plugins: { legend: { position: 'top', labels: { boxWidth: 12, font: { size: 11 } } } },
            scales: { y: { beginAtZero: true, grid: { color: '#f1f5f9' } }, x: { grid: { display: false } } },
          },
        });
      }
    }

    if (reportMode === 'yearly') {
      const yCanvas = document.getElementById('chart-yearly') as HTMLCanvasElement | null;
      const yCtx = yCanvas?.getContext('2d');
      if (yCtx) {
        const months = ['ဇန်', 'ဖေ', 'မတ်', 'ဧ', 'မေ', 'ဇွန်', 'ဇူ', 'ဩ', 'စက်', 'အောက်', 'နို', 'ဒီ'];
        const revArr = Array<number>(12).fill(0);
        const expArr = Array<number>(12).fill(0);
        const netArr = Array<number>(12).fill(0);
        completed.forEach((s) => {
          const mIdx = parseInt((s.date || '').slice(5, 7), 10) - 1;
          if (mIdx >= 0 && mIdx < 12) {
            revArr[mIdx] += s.total;
            netArr[mIdx] += s.profit;
          }
        });
        periodExpenses.forEach((ex) => {
          const mIdx = parseInt((ex.date || '').slice(5, 7), 10) - 1;
          if (mIdx >= 0 && mIdx < 12) {
            expArr[mIdx] += Number(ex.amount) || 0;
            netArr[mIdx] -= Number(ex.amount) || 0;
          }
        });
        if (yearlyChartInstance) yearlyChartInstance.destroy();
        yearlyChartInstance = new Chart(yCtx, {
          type: 'bar',
          data: {
            labels: months,
            datasets: [
              { label: 'အရောင်း (Ks)', data: revArr, backgroundColor: '#059669', borderRadius: 4 },
              { label: 'အသုံးစရိတ် (Ks)', data: expArr, backgroundColor: '#e11d48', borderRadius: 4 },
              { label: 'အသားတင်အမြတ် (Ks)', data: netArr, backgroundColor: '#2563eb', borderRadius: 4 },
            ],
          },
          options: { responsive: true, maintainAspectRatio: false, scales: { y: { beginAtZero: true } } },
        });
      }
    }
  }

  // ==================== PURCHASES / BATCHES / RETURNS / REORDER ====================
  function renderPurchasesModal(): void {
    $select('po-product-select').innerHTML = state.products
      .map((p) => `<option value="${escapeHtml(p.id)}">${escapeHtml(p.name)} (ကျန် ${p.stock})</option>`)
      .join('');
    $('supplier-suggestions').innerHTML = Array.from(new Set((state.suppliers || []).map((s) => s.name)))
      .map((n) => `<option value="${escapeHtml(n)}"></option>`)
      .join('');

    const list = $('purchases-list');
    if (!state.purchases || state.purchases.length === 0) {
      list.innerHTML = '<p class="text-xs text-slate-400 text-center py-6">အဝယ်မှတ်တမ်း မရှိသေးပါ</p>';
      return;
    }
    list.innerHTML = state.purchases
      .map(
        (po) => `
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
        <div class="min-w-0">
          <p class="font-bold text-slate-900 truncate">${escapeHtml(po.productName)} ×${po.qty}</p>
          <p class="text-[11px] text-slate-500">${escapeHtml(po.date)} • ${escapeHtml(po.supplierName)} (${escapeHtml(po.supplierPhone || '-')})</p>
        </div>
        <div class="text-right shrink-0">
          <p class="font-bold text-slate-900">${formatKs(po.totalCost)}</p>
          ${po.dueAmount > 0 ? `<p class="text-[10px] font-bold text-rose-600">ပေးရန်ကျန် ${formatKs(po.dueAmount)}</p>` : '<p class="text-[10px] font-semibold text-emerald-700">ပေးချေပြီး</p>'}
        </div>
      </div>
    `,
      )
      .join('');
  }

  function openBatchesModal(prodId: string): void {
    const prod = state.products.find((p) => p.id === prodId);
    if (!prod) return;
    $input('batch-prod-id').value = prod.id;
    $('batch-prod-title').textContent = `${prod.name} (စုစုပေါင်း လက်ကျန် ${prod.stock})`;
    const list = $('batches-list');
    const batches = Array.isArray(prod.batches)
      ? [...prod.batches].sort((a, b) => (a.expiryDate || '').localeCompare(b.expiryDate || ''))
      : [];
    if (batches.length === 0) {
      list.innerHTML =
        '<p class="text-xs text-slate-400 text-center py-6">အသုတ်ခွဲမှတ်တမ်း မရှိသေးပါ — အပေါ်မှ ထည့်သွင်းနိုင်ပါသည်</p>';
    } else {
      list.innerHTML = batches
        .map((b) => {
          const expSt = getExpiryStatus(b.expiryDate);
          const cls =
            expSt === 'expired'
              ? 'border-red-200 bg-red-50'
              : expSt === 'expiring'
                ? 'border-amber-200 bg-amber-50'
                : 'border-slate-200 bg-slate-50';
          return `
            <div class="p-3 rounded-xl border ${cls} flex items-center justify-between gap-2 text-xs">
              <div>
                <p class="font-bold text-slate-900">${escapeHtml(b.code || 'Batch')} • ကုန်ရက်: ${escapeHtml(b.expiryDate)}</p>
                <p class="text-[11px] text-slate-500">လက်ကျန်: <strong>${b.qty}</strong> ခု</p>
              </div>
              <button type="button" data-del-batch="${escapeHtml(b.id)}" class="p-1.5 rounded-lg text-slate-400 hover:text-red-600 hover:bg-red-50"><i data-lucide="trash-2" class="w-4 h-4"></i></button>
            </div>
          `;
        })
        .join('');
    }
    openModal('modal-batches');
    renderLucideIcons();
  }

  let returnApprovedBy: string | null = null;
  function openReturnModal(saleId: string): void {
    const sale = state.sales.find((s) => s.id === saleId);
    if (!sale || sale.status === 'voided') return;
    const showReturn = (approver: Account) => {
      returnApprovedBy = approver.username;
      activeReturnSaleId = saleId;
      $('return-invoice-label').textContent = `${sale.invoiceNo} (${sale.date})`;
      $('return-items-list').innerHTML = sale.items
        .map(
          (it, idx) => `
      <div class="p-3 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 text-xs">
        <div class="min-w-0">
          <p class="font-bold text-slate-900 truncate">${escapeHtml(it.name)}</p>
          <p class="text-[11px] text-slate-500">${formatKs(it.price)} • ဝယ်ထား ${it.qty} ခု</p>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          <label class="text-[10px] text-slate-500">ပြန်အပ်:</label>
          <input type="number" inputmode="numeric" min="0" max="${it.qty}" value="0" data-ret-idx="${idx}" class="return-qty-inp w-14 px-2 py-1.5 bg-white border border-slate-200 rounded-lg text-center font-bold text-xs" />
        </div>
      </div>
    `,
        )
        .join('');
      $('return-refund-total').textContent = '0 Ks';
      openModal('modal-return');
    };
    requestOwnerApproval(`ဘောင်ချာ ${sale.invoiceNo} ပစ္စည်းပြန်အပ်/ငွေပြန်အမ်းရန် ဆိုင်ရှင်ခွင့်ပြုချက် လိုအပ်ပါသည်`, showReturn);
  }

  function renderReorderModal(): void {
    const items = getReorderItems(state.products);
    const box = $('reorder-list-body');
    if (items.length === 0) {
      box.innerHTML =
        '<p class="text-xs text-emerald-700 bg-emerald-50 border border-emerald-200 rounded-xl p-4 text-center font-semibold">✓ လက်ရှိတွင် ပြန်မှာရမည့် လက်ကျန်နည်းပစ္စည်း မရှိပါ</p>';
      return;
    }
    box.innerHTML = items
      .map(
        (it) => `
      <div class="p-3 rounded-xl bg-rose-50/50 border border-rose-200 flex items-center justify-between gap-2 text-xs">
        <div class="min-w-0">
          <p class="font-bold text-slate-900 truncate">${escapeHtml(it.name)}</p>
          <p class="text-[11px] text-slate-500">လက်ကျန် ${it.stock} ခု • ဝယ်ဈေး ${formatKs(it.cost)}</p>
        </div>
        <span class="px-2.5 py-1 rounded-lg bg-rose-600 text-white font-bold text-[11px] shrink-0">မှာရန် ${it.suggestedQty}</span>
      </div>
    `,
      )
      .join('');
  }

  // ==================== CAMERA BARCODE SCANNER ====================
  async function startCameraScanner(): Promise<void> {
    const video = $('scanner-video') as HTMLVideoElement;
    const placeholder = $('scanner-placeholder');
    const guide = $('scanner-guide-line');

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      showToast('ဤဘရောက်ဇာတွင် ကင်မရာအသုံးပြု၍မရပါ — Barcode နံပါတ်တိုက်ရိုက်ရိုက်ထည့်ပါ', 'warning');
      return;
    }
    try {
      scannerStream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: 'environment' } });
      video.srcObject = scannerStream;
      video.classList.remove('hidden');
      placeholder.classList.add('hidden');
      guide.classList.remove('hidden');

      const BD = (window as any).BarcodeDetector;
      if (BD) {
        const detector = new BD({ formats: ['ean_13', 'ean_8', 'code_128', 'code_39', 'upc_a'] });
        const scanLoop = async () => {
          if (!scannerStream) return;
          try {
            const barcodes = await detector.detect(video);
            if (barcodes && barcodes.length > 0) {
              const code = barcodes[0].rawValue;
              if (handleBarcodeLookup(code)) {
                closeModal('modal-barcode');
                return;
              }
            }
          } catch {
            // Continue scanning
          }
          scannerAnimFrame = requestAnimationFrame(() => {
            void scanLoop();
          });
        };
        scannerAnimFrame = requestAnimationFrame(() => {
          void scanLoop();
        });
      } else {
        showToast('ကင်မရာဖွင့်ပြီးပါပြီ (အလိုအလျောက်ဖတ်ရန် Chrome/Android တွင်ပိုအဆင်ပြေပါသည်)', 'info');
      }
    } catch {
      showToast('ကင်မရာခွင့်ပြုချက် မရရှိပါ — အောက်ပါနမူနာ Barcode များဖြင့် စမ်းသပ်နိုင်ပါသည်', 'warning');
    }
  }

  function stopCameraScanner(): void {
    if (scannerAnimFrame !== null) {
      cancelAnimationFrame(scannerAnimFrame);
      scannerAnimFrame = null;
    }
    if (scannerStream) {
      scannerStream.getTracks().forEach((t) => t.stop());
      scannerStream = null;
    }
    const video = document.getElementById('scanner-video') as HTMLVideoElement | null;
    if (video) {
      video.srcObject = null;
      video.classList.add('hidden');
    }
    document.getElementById('scanner-placeholder')?.classList.remove('hidden');
    document.getElementById('scanner-guide-line')?.classList.add('hidden');
  }

  function renderQuickBarcodes(): void {
    $('quick-barcode-chips').innerHTML = state.products
      .slice(0, 6)
      .map(
        (p) => `
      <button type="button" data-quick-code="${escapeHtml(p.barcode)}" class="px-2.5 py-1 rounded-lg bg-slate-100 hover:bg-emerald-100 hover:text-emerald-800 text-[11px] font-medium text-slate-700 transition-colors">
        ${escapeHtml(p.barcode)} (${escapeHtml(p.name.slice(0, 12))})
      </button>
    `,
      )
      .join('');
  }

  // ==================== SUPABASE UI ====================
  function setSbFeedback(msg: string, tone: 'info' | 'error' | 'success' = 'info'): void {
    const el = document.getElementById('sb-feedback-msg');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.textContent = msg;
    el.className =
      'text-[11px] font-medium px-2.5 py-1.5 rounded-lg ' +
      (tone === 'error'
        ? 'bg-rose-50 text-rose-700 border border-rose-200'
        : tone === 'success'
          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
          : 'bg-slate-100 text-slate-700 border border-slate-200');
  }

  function setLoginCloudMsg(msg: string, tone: 'info' | 'error' | 'success' = 'info'): void {
    const el = document.getElementById('login-cloud-msg');
    if (!el) return;
    if (!msg) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.textContent = msg;
    el.className =
      'text-xs font-medium px-3 py-2 rounded-lg ' +
      (tone === 'error'
        ? 'bg-rose-50 text-rose-700 border border-rose-200'
        : tone === 'success'
          ? 'bg-emerald-50 text-emerald-700 border border-emerald-200'
          : 'bg-slate-100 text-slate-700 border border-slate-200');
  }

  function renderSupabaseUI(): void {
    const cfg = getSbConfig();
    const sess = getSbSession();
    const urlEl = document.getElementById('sb-url-input') as HTMLInputElement | null;
    const keyEl = document.getElementById('sb-anon-key-input') as HTMLInputElement | null;
    const autoSyncEl = document.getElementById('sb-autosync-toggle') as HTMLInputElement | null;
    const badge = document.getElementById('sb-status-badge');
    const authWrap = document.getElementById('sb-auth-form-wrap');
    const syncWrap = document.getElementById('sb-sync-wrap');
    if (!urlEl || !keyEl || !badge || !authWrap || !syncWrap) return;

    urlEl.value = cfg.url || SUPABASE_DEFAULT_URL;
    keyEl.value = cfg.anonKey || '';
    if (autoSyncEl) autoSyncEl.checked = cfg.autoSync !== false;

    if (sess && sess.access_token && sess.user) {
      badge.textContent = cfg.autoSync !== false ? 'Real-Time ချိတ်ဆက်ပြီး' : 'ချိတ်ဆက်ပြီး';
      badge.setAttribute('data-status', 'connected');
      badge.className = 'text-[11px] font-semibold px-2 py-0.5 rounded-full border border-emerald-200 bg-emerald-100 text-emerald-700';
      authWrap.classList.add('hidden');
      syncWrap.classList.remove('hidden');
      $('sb-user-email').textContent = sess.user.email || sess.user.id;
      const lastSync = sess.last_backup_at
        ? new Date(sess.last_backup_at).toLocaleString('my-MM')
        : 'မရှိသေး';
      $('sb-last-sync').textContent = `နောက်ဆုံး Backup: ${lastSync}`;
    } else {
      badge.textContent = cfg.anonKey ? 'အကောင့်မဝင်ရသေး' : 'Key လိုအပ်သည်';
      badge.setAttribute('data-status', cfg.anonKey ? 'needs-login' : 'needs-key');
      badge.className =
        'text-[11px] font-semibold px-2 py-0.5 rounded-full border ' +
        (cfg.anonKey
          ? 'border-amber-200 bg-amber-100 text-amber-800'
          : 'border-slate-200 bg-slate-100 text-slate-700');
      authWrap.classList.remove('hidden');
      syncWrap.classList.add('hidden');
    }
    renderLucideIcons();
  }

  async function enterAppWithCloudUser(
    sbUser: { id: string; email?: string },
    shouldAutoRestore: boolean,
  ): Promise<void> {
    if (shouldAutoRestore) {
      try {
        const pulled = await sbPullBackup();
        if (
          pulled.payload &&
          Array.isArray(pulled.payload.products) &&
          Array.isArray(pulled.payload.sales)
        ) {
          const prevAccounts = Array.isArray(state.accounts) ? state.accounts.slice() : [];
          state = hydrateState(pulled.payload);
          state.aiConfig.apiKey = '';
          state.accounts = restoreAccountsPreservingPins(
            state.accounts,
            prevAccounts,
            createDefaultAccounts(),
          );
          if (pulled.updatedAt) {
            pulled.session.last_backup_at = pulled.updatedAt;
            saveSbSession(pulled.session);
          }
        }
      } catch {
        // Proceed with local state if cloud pull fails
      }
    }
    const emailName = sbUser?.email ? sbUser.email.split('@')[0] : 'cloud_owner';
    let acc = state.accounts.find(
      (a) => a.username === sbUser.email || (a.cloudUid && a.cloudUid === sbUser.id),
    );
    if (!acc) {
      acc = {
        id: 'cloud-' + (sbUser.id || Date.now()),
        cloudUid: sbUser.id,
        username: sbUser.email || emailName,
        fullName: emailName + ' (Cloud)',
        role: 'owner',
      };
      state.accounts.push(acc);
    }
    saveLocalOnly();
    currentUser = acc;
    try {
      localStorage.setItem(SESSION_KEY, acc.id);
    } catch {
      // Ignore storage error
    }
    logAudit('login_success', `Cloud အကောင့် @${acc.username} ဝင်ရောက်သည်`, 'info', {
      actor: acc.username,
      actorRole: acc.role,
    });
    applyTheme(state.theme || 'emerald', false);
    updateAuthUI();
    switchTab('pos');
    renderAll();
    void realtimeSync.connect();
    showToast('Cloud အကောင့်ဖြင့် ဝင်ရောက်ပြီး Real-Time Sync ချိတ်ဆက်ပြီးပါပြီ', 'success');
  }

  function renderAll(): void {
    if (!canShowPosShell()) {
      syncShopIdentity();
      clearUnauthenticatedShellDom();
      return;
    }
    updateHeaderAndAlerts();
    if (activeTab === 'pos') {
      renderPosCategories();
      renderPosProducts();
      renderCart();
    } else if (activeTab === 'inventory') {
      renderInventory();
    } else if (activeTab === 'sales') {
      renderSalesHistory();
    } else if (activeTab === 'reports') {
      renderReports();
    }
    renderLucideIcons();
  }

  function copyTextSafe(text: string, onDone: () => void): void {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      navigator.clipboard
        .writeText(text)
        .then(onDone)
        .catch(() => {
          const ta = document.createElement('textarea');
          ta.value = text;
          document.body.appendChild(ta);
          ta.select();
          document.execCommand('copy');
          ta.remove();
          onDone();
        });
    } else {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
      onDone();
    }
  }

  // ==================== EVENT BINDINGS ====================
  const cleanups: Array<() => void> = [];

  function on<K extends keyof HTMLElementEventMap>(
    el: HTMLElement | Document | Window | null,
    type: K | string,
    handler: EventListenerOrEventListenerObject,
  ): void {
    if (!el) return;
    el.addEventListener(type, handler);
    cleanups.push(() => el.removeEventListener(type, handler));
  }

  // Online/offline reconnect sync flush
  on(window, 'online', () => {
    void realtimeSync.flushPendingIfOnline();
    void realtimeSync.connect();
  });
  on(window, 'offline', () => {
    lastSyncStatus = 'offline';
    lastSyncErrorMsg = '';
    updateHeaderSyncBadge('offline', 'Offline မုဒ် — စက်တွင်းဒေတာဖြင့် ရောင်းချနေပါသည်');
    refreshNotifications(false);
  });

  // Navigation Tabs
  document.querySelectorAll<HTMLButtonElement>('.nav-tab, .nav-tab-mobile').forEach((btn) => {
    on(btn, 'click', () => {
      const tab = btn.dataset.tab as 'pos' | 'inventory' | 'sales' | 'reports';
      if (tab) switchTab(tab);
    });
  });

  on($('btn-alerts-shortcut'), 'click', () => {
    openNotificationsModal();
  });

  // Notification Center event bindings
  on(document.getElementById('btn-toggle-notif-settings'), 'click', () => {
    const panel = document.getElementById('notif-settings-panel');
    const btn = document.getElementById('btn-toggle-notif-settings');
    if (!panel) return;
    const nextHidden = !panel.classList.contains('hidden');
    panel.classList.toggle('hidden', nextHidden);
    if (btn) btn.setAttribute('aria-expanded', nextHidden ? 'false' : 'true');
    if (!nextHidden) renderNotificationSettingsUI();
  });

  on(document.getElementById('btn-save-notif-settings'), 'click', () => {
    const owner = isOwner();
    const nextSettings = {
      ...notifStore.settings,
      categories: { ...notifStore.settings.categories },
      thresholds: { ...notifStore.settings.thresholds },
    };
    document
      .querySelectorAll<HTMLInputElement>('#notif-category-toggles input[data-notif-cat]')
      .forEach((inp) => {
        const key = inp.dataset.notifCat as NotificationCategory;
        if (!owner && !['low_stock', 'expiry', 'shift'].includes(key)) return;
        nextSettings.categories[key] = Boolean(inp.checked);
      });
    const readNum = (id: string, fallback: number, min: number, max: number) => {
      const el = document.getElementById(id) as HTMLInputElement | null;
      const v = Number(el?.value);
      return Number.isFinite(v) ? Math.max(min, Math.min(max, v)) : fallback;
    };
    nextSettings.thresholds.lowStockDays = readNum('ntf-thr-low-days', 7, 1, 60);
    nextSettings.thresholds.expiryDays = readNum('ntf-thr-exp-days', 30, 1, 180);
    nextSettings.thresholds.shiftVarianceKs = readNum('ntf-thr-shift-ks', 500, 0, 1_000_000);
    nextSettings.thresholds.maxDailyInfo = readNum('ntf-thr-max-info', 6, 1, 30);
    if (owner) {
      nextSettings.thresholds.debtOverdueDays = readNum('ntf-thr-debt-days', 14, 1, 365);
      nextSettings.thresholds.backupStaleHours = readNum('ntf-thr-backup-hrs', 48, 1, 720);
      nextSettings.thresholds.deadStockDays = readNum('ntf-thr-dead-days', 21, 3, 365);
      nextSettings.thresholds.salesDropPct = readNum('ntf-thr-sales-drop', 30, 5, 95);
      nextSettings.thresholds.marginDropPct = readNum('ntf-thr-margin-drop', 5, 1, 50);
      nextSettings.allowCriticalDuringQuiet = Boolean(
        (document.getElementById('ntf-quiet-bypass') as HTMLInputElement | null)?.checked,
      );
      const mTime = (document.getElementById('ntf-sum-morning') as HTMLInputElement | null)?.value;
      const eTime = (document.getElementById('ntf-sum-evening') as HTMLInputElement | null)?.value;
      if (mTime) nextSettings.morningSummaryTime = mTime;
      if (eTime) nextSettings.eveningSummaryTime = eTime;
    }
    nextSettings.quietHoursEnabled = Boolean(
      (document.getElementById('ntf-quiet-enabled') as HTMLInputElement | null)?.checked,
    );
    const qs = (document.getElementById('ntf-quiet-start') as HTMLInputElement | null)?.value;
    const qe = (document.getElementById('ntf-quiet-end') as HTMLInputElement | null)?.value;
    if (qs) nextSettings.quietStart = qs;
    if (qe) nextSettings.quietEnd = qe;

    notifStore = { ...notifStore, settings: nextSettings };
    saveNotificationStore(STORAGE_KEY, notifStore);
    refreshNotifications(true);
    document.getElementById('notif-settings-panel')?.classList.add('hidden');
    document.getElementById('btn-toggle-notif-settings')?.setAttribute('aria-expanded', 'false');
    showToast('သတိပေးချက် ဆက်တင်များ သိမ်းဆည်းပြီးပါပြီ', 'success');
  });

  document.querySelectorAll<HTMLButtonElement>('[data-notif-filter]').forEach((btn) => {
    on(btn, 'click', () => {
      notifFilter = (btn.dataset.notifFilter || 'all') as 'all' | NotificationPriority;
      renderNotificationsModal();
    });
  });

  on(document.getElementById('btn-notif-refresh'), 'click', () => {
    refreshNotifications(true);
    showToast('သတိပေးချက်များ ပြန်လည်စစ်ဆေးပြီးပါပြီ', 'info');
  });

  on(document.getElementById('btn-notif-mark-all'), 'click', () => {
    notifStore = markAllVisibleRead(notifStore, getActiveRole());
    saveNotificationStore(STORAGE_KEY, notifStore);
    renderNotificationsModal();
  });

  on(document.getElementById('btn-notif-clear-read'), 'click', () => {
    notifStore = clearReadNotifications(notifStore, getActiveRole());
    saveNotificationStore(STORAGE_KEY, notifStore);
    renderNotificationsModal();
  });

  on(document.getElementById('notif-summary-period'), 'change', (e) => {
    (e.target as HTMLSelectElement).dataset.touched = '1';
  });

  on(document.getElementById('btn-gen-daily-summary'), 'click', () => {
    const sel = document.getElementById('notif-summary-period') as HTMLSelectElement | null;
    const period = sel?.value === 'morning' ? 'morning' : 'evening';
    void generateDailySummaryWithAi(period);
  });

  on(document.getElementById('notif-list'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-notif-action]');
    if (!btn) return;
    const action = btn.dataset.notifAction;
    const id = btn.dataset.notifId || '';
    if (!id) return;
    if (action === 'deeplink') {
      handleNotificationDeepLink((btn.dataset.deeplink || 'stock') as NotificationDeepLink, id);
      return;
    }
    if (action === 'toggle-read') {
      const target = notifStore.items.find((x) => x.id === id);
      if (target) {
        notifStore = markNotificationRead(notifStore, id, !target.read);
        saveNotificationStore(STORAGE_KEY, notifStore);
        renderNotificationsModal();
      }
      return;
    }
    if (action === 'snooze-1h') {
      notifStore = snoozeNotification(notifStore, id, 60 * 60_000);
      saveNotificationStore(STORAGE_KEY, notifStore);
      renderNotificationsModal();
      showToast('၁ နာရီ ဆိုင်းငံ့ထားပါပြီ', 'info');
      return;
    }
    if (action === 'snooze-1d') {
      notifStore = snoozeNotification(notifStore, id, 24 * 60 * 60_000);
      saveNotificationStore(STORAGE_KEY, notifStore);
      renderNotificationsModal();
      showToast('မနက်ဖြန်အထိ ဆိုင်းငံ့ထားပါပြီ', 'info');
      return;
    }
    if (action === 'dismiss') {
      notifStore = dismissNotification(notifStore, id);
      saveNotificationStore(STORAGE_KEY, notifStore);
      renderNotificationsModal();
    }
  });

  on(document.getElementById('btn-header-sync-status'), 'click', () => {
    if (isOwner()) {
      openBackupSettingsModal();
    } else {
      showToast('Real-Time Cloud Sync ချိတ်ဆက်ထားပါသည်', 'info');
    }
  });

  document.querySelectorAll<HTMLButtonElement>('[data-close-modal]').forEach((btn) => {
    on(btn, 'click', () => {
      if (btn.dataset.closeModal) closeModal(btn.dataset.closeModal);
    });
  });

  // POS Search & Category
  on($('pos-search'), 'input', (e) => {
    posSearch = (e.target as HTMLInputElement).value;
    renderPosProducts();
  });

  on($('pos-category-pills'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('.pos-cat-btn');
    if (!btn || !btn.dataset.cat) return;
    posCategory = btn.dataset.cat;
    renderPosCategories();
    renderPosProducts();
  });

  on($('pos-product-grid'), 'click', (e) => {
    const card = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-add-prod]');
    if (!card || !card.dataset.addProd) return;
    addToCart(card.dataset.addProd);
  });

  on($('pos-barcode-input'), 'keydown', (e) => {
    const ke = e as KeyboardEvent;
    if (ke.key === 'Enter') {
      ke.preventDefault();
      const inp = ke.target as HTMLInputElement;
      if (handleBarcodeLookup(inp.value)) inp.value = '';
    }
  });

  on($('btn-barcode-modal'), 'click', () => {
    renderQuickBarcodes();
    openModal('modal-barcode');
  });
  on($('btn-start-camera'), 'click', () => {
    void startCameraScanner();
  });
  on($('btn-modal-barcode-add'), 'click', () => {
    const inp = $input('modal-barcode-manual');
    if (handleBarcodeLookup(inp.value)) {
      inp.value = '';
      closeModal('modal-barcode');
    }
  });
  on($('quick-barcode-chips'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-quick-code]');
    if (!btn || !btn.dataset.quickCode) return;
    handleBarcodeLookup(btn.dataset.quickCode);
    closeModal('modal-barcode');
  });

  // Cart Events
  on($('cart-items-list'), 'click', (e) => {
    const target = e.target as HTMLElement;
    const inc = target.closest<HTMLButtonElement>('[data-qty-inc]');
    const dec = target.closest<HTMLButtonElement>('[data-qty-dec]');
    const uBtn = target.closest<HTMLButtonElement>('[data-toggle-unit]');
    if (inc?.dataset.qtyInc) updateCartQty(inc.dataset.qtyInc, 1);
    if (dec?.dataset.qtyDec) updateCartQty(dec.dataset.qtyDec, -1);
    if (uBtn?.dataset.toggleUnit) {
      const ci = cart.find((c) => c.productId === uBtn.dataset.toggleUnit);
      if (!ci) return;
      ci.unitMode = ci.unitMode === 'pack' ? 'base' : 'pack';
      renderCart();
    }
  });

  on($('cart-items-list'), 'change', (e) => {
    const inp = (e.target as HTMLElement).closest<HTMLInputElement>('[data-qty-input]');
    if (inp?.dataset.qtyInput) setCartQty(inp.dataset.qtyInput, inp.value);
  });

  on($('btn-price-retail'), 'click', () => {
    priceMode = 'retail';
    renderCart();
  });
  on($('btn-price-wholesale'), 'click', () => {
    priceMode = 'wholesale';
    renderCart();
  });

  on($('split-cash-input'), 'input', () => {
    const calc = getCartCalculations();
    const sc = Math.max(0, Math.min(calc.total, Number($input('split-cash-input').value) || 0));
    $('split-digital-amount').textContent = formatKs(Math.max(0, calc.total - sc));
  });

  on($('btn-clear-cart'), 'click', () => {
    if (cart.length === 0) return;
    const prevCart = JSON.parse(JSON.stringify(cart)) as CartItem[];
    cart = [];
    $input('cart-discount-value').value = '0';
    $input('cart-received').value = '';
    renderPosProducts();
    renderCart();
    showToast('ဈေးဝယ်ခြင်းတောင်း ရှင်းလင်းပြီးပါပြီ', 'info', 'ပြန်ယူမည်', () => {
      cart = prevCart;
      renderPosProducts();
      renderCart();
      showToast('ခြင်းတောင်းကို ပြန်ယူပြီးပါပြီ', 'success');
    });
  });

  // Shift & Cash Drawer
  on($('btn-open-shift'), 'click', () => {
    renderShiftModal();
    openModal('modal-shift');
  });
  on($('form-open-shift'), 'submit', (e) => {
    e.preventDefault();
    const openingCash = Math.max(0, Number($input('shift-opening-cash').value) || 0);
    state.activeShift = {
      id: 'sh_' + Date.now(),
      openedAt: new Date().toISOString(),
      openingCash,
      cashierName: currentUser ? currentUser.fullName : 'Admin',
      moves: [],
    };
    saveState();
    updateShiftAndCreditBadges();
    renderShiftModal();
    showToast(`အဆိုင်းဖွင့်ပြီးပါပြီ (ဖွင့်ငွေ ${formatKs(openingCash)})`, 'success');
  });
  on($('form-cash-move'), 'submit', (e) => {
    e.preventDefault();
    if (!state.activeShift) return;
    const type = $select('cash-move-type').value === 'out' ? 'out' : 'in';
    const amount = Math.max(1, Number($input('cash-move-amount').value) || 0);
    const note = $input('cash-move-note').value.trim();
    state.activeShift.moves.unshift({ type, amount, note, timestamp: new Date().toISOString() });
    saveState();
    (e.target as HTMLFormElement).reset();
    renderShiftModal();
    showToast(`ငွေ${type === 'in' ? 'သွင်း' : 'ထုတ်'} မှတ်တမ်းတင်ပြီးပါပြီ`, 'success');
  });
  on($('shift-actual-cash'), 'input', renderShiftModal);
  on($('form-close-shift'), 'submit', (e) => {
    e.preventDefault();
    if (!state.activeShift) return;
    const actualCash = Math.max(0, Number($input('shift-actual-cash').value) || 0);
    const st = computeShiftStats(state.activeShift, state.sales);
    state.shifts.unshift({
      ...state.activeShift,
      closedAt: new Date().toISOString(),
      closedDate: getTodayStr(),
      expectedCash: st.expected,
      actualCash,
    });
    state.activeShift = null;
    $input('shift-actual-cash').value = '';
    saveState({ syncNow: true });
    updateShiftAndCreditBadges();
    renderShiftModal();
    showToast('အဆိုင်းပိတ်ပြီး မှတ်တမ်းသိမ်းဆည်းပြီးပါပြီ', 'success');
  });

  // Credit Ledger
  on($('btn-open-credit'), 'click', () => {
    renderCreditModal();
    openModal('modal-credit');
  });
  on($('btn-toggle-new-cust'), 'click', () => {
    $('credit-new-cust-fields').classList.toggle('hidden');
  });
  on($('credit-down-payment'), 'input', () => {
    const calc = getCartCalculations();
    const dp = Math.max(0, Math.min(calc.total, Number($input('credit-down-payment').value) || 0));
    $('credit-remaining-display').textContent = formatKs(Math.max(0, calc.total - dp));
  });
  on($('form-add-customer'), 'submit', (e) => {
    e.preventDefault();
    const name = $input('cust-name').value.trim();
    const phone = $input('cust-phone').value.trim();
    if (!name) return;
    state.customers.unshift({ id: 'c_' + Date.now(), name, phone, balance: 0, history: [] });
    saveState();
    (e.target as HTMLFormElement).reset();
    renderCreditModal();
    renderCreditCustomerSelect();
    showToast(`ဖောက်သည် "${name}" ထည့်သွင်းပြီးပါပြီ`, 'success');
  });
  on($('credit-customers-list'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-repay-cust]');
    if (!btn?.dataset.repayCust) return;
    const cid = btn.dataset.repayCust;
    const cust = state.customers.find((c) => c.id === cid);
    if (!cust) return;
    const inp = document.getElementById(`repay-amt-${cid}`) as HTMLInputElement | null;
    const amt = Math.min(cust.balance, Math.max(0, Number(inp ? inp.value : 0) || 0));
    if (amt <= 0) {
      showToast('ဆပ်မည့်ငွေပမာဏ ရိုက်ထည့်ပါ', 'warning');
      return;
    }
    cust.balance = Math.max(0, cust.balance - amt);
    cust.history = cust.history || [];
    cust.history.unshift({ date: getTodayStr(), type: 'repay', amount: amt, note: 'အကြွေးပြန်ဆပ်ငွေ' });
    saveState({ syncNow: true });
    updateShiftAndCreditBadges();
    renderCreditModal();
    renderCreditCustomerSelect();
    showToast(`${cust.name} ထံမှ ${formatKs(amt)} ပြန်ဆပ်ငွေ မှတ်တမ်းတင်ပြီးပါပြီ`, 'success');
  });

  // Held Bills
  on($('btn-hold-cart'), 'click', holdCurrentCart);
  on($('btn-open-held'), 'click', () => {
    renderHeldBillsList();
    openModal('modal-held');
  });
  on($('held-bills-list'), 'click', (e) => {
    const target = e.target as HTMLElement;
    const resumeBtn = target.closest<HTMLButtonElement>('[data-resume-held]');
    const delBtn = target.closest<HTMLButtonElement>('[data-del-held]');
    if (resumeBtn?.dataset.resumeHeld) {
      const hb = state.heldBills.find((x) => x.id === resumeBtn.dataset.resumeHeld);
      if (!hb) return;
      cart = JSON.parse(JSON.stringify(hb.cart));
      $input('cart-discount-value').value = hb.discountValue || '0';
      $select('cart-discount-type').value = hb.discountType || 'ks';
      state.heldBills = state.heldBills.filter((x) => x.id !== hb.id);
      saveState();
      updateHeldBadge();
      closeModal('modal-held');
      renderPosProducts();
      renderCart();
      showToast(`"${hb.label}" ကို ပြန်ဖွင့်ပြီးပါပြီ`, 'success');
    } else if (delBtn?.dataset.delHeld) {
      state.heldBills = state.heldBills.filter((x) => x.id !== delBtn.dataset.delHeld);
      saveState();
      updateHeldBadge();
      renderHeldBillsList();
      showToast('ဆိုင်းထားသော ဘောင်ချာကို ဖျက်ပြီးပါပြီ', 'info');
    }
  });

  // QR Display & Uploads
  on($('btn-show-qr'), 'click', () => {
    if (paymentMethod === 'WavePay') activeQrTab = 'wavepay';
    else if (paymentMethod === 'KPay') activeQrTab = 'kpay';
    else if (paymentMethod === 'Split') {
      const val = ($select('split-digital-method').value || 'KPay').toLowerCase();
      activeQrTab = val === 'wavepay' ? 'wavepay' : 'kpay';
    } else activeQrTab = 'mmqr';
    renderQrDisplayModal();
    openModal('modal-qr');
  });
  document.querySelectorAll<HTMLButtonElement>('.qr-tab-btn').forEach((btn) => {
    on(btn, 'click', () => {
      const t = btn.dataset.qrTab;
      if (t === 'mmqr' || t === 'kpay' || t === 'wavepay') {
        activeQrTab = t;
        renderQrDisplayModal();
      }
    });
  });
  on($('btn-qr-goto-settings'), 'click', () => {
    closeModal('modal-qr');
    if (!isOwner()) {
      showToast('QR ပုံထည့်သွင်းရန် ဆိုင်ရှင် (Admin) အကောင့်ဖြင့် ဝင်ရောက်ပါ', 'warning');
      return;
    }
    renderQrSettingsPreviews();
    renderAccountsList();
    renderSupabaseUI();
    renderAuditLog();
    openModal('modal-backup');
  });
  (['mmqr', 'kpay', 'wavepay'] as const).forEach((key) => {
    on($(`qr-file-${key}`), 'change', async (e) => {
      if (!requireOwner('QR ပုံ သိမ်းဆည်းခြင်း')) return;
      const file = (e.target as HTMLInputElement).files?.[0];
      if (!file) return;
      try {
        const dataUrl = await compressImageFile(file, 480, 0.85);
        state.qrPayments[key] = dataUrl;
        saveState();
        renderQrSettingsPreviews();
        showToast(`${key.toUpperCase()} QR ပုံ သိမ်းဆည်းပြီးပါပြီ`, 'success');
      } catch {
        showToast('QR ပုံ ဖတ်၍မရပါ', 'error');
      }
    });
  });
  on($('btn-save-qr-phones'), 'click', () => {
    if (!requireOwner('KPay / WavePay နံပါတ်ပြင်ဆင်ခြင်း')) return;
    state.qrPayments.kpayPhone = $input('set-kpay-phone').value.trim();
    state.qrPayments.wavePhone = $input('set-wave-phone').value.trim();
    saveState();
    showToast('KPay / WavePay ဖုန်းနံပါတ်များ သိမ်းဆည်းပြီးပါပြီ', 'success');
  });

  // Discounts, Payment, Cash
  on($('cart-discount-value'), 'input', renderCart);
  on($('cart-discount-type'), 'change', renderCart);
  document.querySelectorAll<HTMLButtonElement>('.pay-method-btn').forEach((btn) => {
    on(btn, 'click', () => {
      const pay = btn.dataset.pay as PaymentMethod;
      if (pay) {
        paymentMethod = pay;
        renderCart();
      }
    });
  });
  on($('cart-received'), 'input', () => updateChangeDisplay(getCartCalculations().total));
  on($('btn-exact-amount'), 'click', () => {
    const total = getCartCalculations().total;
    $input('cart-received').value = total > 0 ? String(total) : '';
    updateChangeDisplay(total);
  });
  document.querySelectorAll<HTMLButtonElement>('.quick-cash-btn').forEach((btn) => {
    on(btn, 'click', () => {
      const add = Number(btn.dataset.quickCash) || 0;
      const curr = Number($input('cart-received').value) || 0;
      $input('cart-received').value = String(curr + add);
      updateChangeDisplay(getCartCalculations().total);
    });
  });
  on($('btn-checkout'), 'click', handleCheckout);

  // Receipt
  on($('btn-size-58'), 'click', () => {
    receiptSize = '58mm';
    renderReceiptContent();
  });
  on($('btn-size-80'), 'click', () => {
    receiptSize = '80mm';
    renderReceiptContent();
  });
  on($('btn-download-receipt-png'), 'click', downloadReceiptAsPng);
  on($('btn-print-receipt'), 'click', () => window.print());

  // Inventory
  on($('inv-search'), 'input', renderInventory);
  on($('inv-filter'), 'change', renderInventory);
  on($('btn-add-product'), 'click', () => {
    if (!requireOwner('ပစ္စည်းအသစ်ထည့်ခြင်း')) return;
    openProductModal(null);
  });

  on($('btn-export-inv-excel'), 'click', () => {
    if (!requireOwner('ကုန်ပစ္စည်းစာရင်း Excel ထုတ်ယူခြင်း')) return;
    const filter = $select('inv-filter').value;
    const rows = state.products
      .filter((p) => {
        if (filter === 'low') return isLowStock(p);
        if (filter === 'expiring') return getExpiryStatus(p.expiryDate) === 'expiring';
        if (filter === 'expired') return getExpiryStatus(p.expiryDate) === 'expired';
        return true;
      })
      .map((p) => ({
        Barcode: p.barcode || '',
        'ပစ္စည်းအမည်': p.name,
        'အမျိုးအစား': p.category || '',
        'ဝယ်ဈေး (Ks)': p.cost,
        'ရောင်းဈေး (Ks)': p.price,
        'လက်ကျန်': p.stock,
        'ပြန်မှာရန်အကြံပြု': isLowStock(p) ? Math.max(10, (p.lowStock || 5) * 3 - p.stock) : 0,
        'ဝယ်ရက်': p.purchaseDate || '',
        'သက်တမ်းကုန်ရက်': p.expiryDate || '',
      }));
    const ws = XLSX.utils.json_to_sheet(rows);
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Inventory');
    XLSX.writeFile(wb, `myanmar-pos-inventory-${filter}-${getTodayStr()}.xlsx`);
    showToast(`ပစ္စည်း ${rows.length} မျိုးကို Excel ဖိုင်ထုတ်ပြီးပါပြီ`, 'success');
  });

  on($('btn-export-report-excel'), 'click', () => {
    if (!requireOwner('အရောင်းအမြတ် Report Excel ထုတ်ယူခြင်း')) return;
    const selDate = $input('report-date-input').value || getTodayStr();
    const selMonth = $input('report-month-input').value || getTodayStr().slice(0, 7);
    const selYear = String($input('report-year-input').value || getTodayStr().slice(0, 4));
    const label = reportMode === 'daily' ? selDate : reportMode === 'yearly' ? selYear : selMonth;
    const periodSales = state.sales.filter(
      (s) =>
        s.status !== 'voided' &&
        (reportMode === 'daily'
          ? s.date === selDate
          : reportMode === 'yearly'
            ? (s.date || '').startsWith(selYear)
            : (s.date || '').startsWith(selMonth)),
    );
    const totalRev = periodSales.reduce((a, s) => a + s.total, 0);
    const totalCost = periodSales.reduce((a, s) => a + s.totalCost, 0);
    const totalProfit = periodSales.reduce((a, s) => a + s.profit, 0);

    const summaryRows = [
      { ခေါင်းစဉ်: 'ကာလ', တန်ဖိုး: label },
      { ခေါင်းစဉ်: 'ဘောင်ချာအရေအတွက်', တန်ဖိုး: periodSales.length },
      { ခေါင်းစဉ်: 'စုစုပေါင်းအရောင်း (Ks)', တန်ဖိုး: totalRev },
      { ခေါင်းစဉ်: 'စုစုပေါင်းအရင်း (Ks)', တန်ဖိုး: totalCost },
      { ခေါင်းစဉ်: 'စုစုပေါင်းအမြတ် (Ks)', တန်ဖိုး: totalProfit },
    ];
    const prodMap: Record<string, Record<string, string | number>> = {};
    periodSales.forEach((s) =>
      s.items.forEach((it) => {
        if (!prodMap[it.productId]) {
          prodMap[it.productId] = {
            ပစ္စည်းအမည်: it.name,
            အရေအတွက်: 0,
            'ရောင်းရငွေ (Ks)': 0,
            'အရင်း (Ks)': 0,
            'အမြတ် (Ks)': 0,
          };
        }
        prodMap[it.productId]['အရေအတွက်'] = Number(prodMap[it.productId]['အရေအတွက်']) + it.qty;
        prodMap[it.productId]['ရောင်းရငွေ (Ks)'] = Number(prodMap[it.productId]['ရောင်းရငွေ (Ks)']) + it.lineTotal;
        prodMap[it.productId]['အရင်း (Ks)'] = Number(prodMap[it.productId]['အရင်း (Ks)']) + it.cost * it.qty;
        prodMap[it.productId]['အမြတ် (Ks)'] =
          Number(prodMap[it.productId]['အမြတ် (Ks)']) + (it.lineTotal - it.cost * it.qty);
      }),
    );
    const invRows = periodSales.map((s) => ({
      ဘောင်ချာ: s.invoiceNo,
      ရက်စွဲ: s.date,
      ဝန်ထမ်း: s.cashierName || '',
      ငွေပေးချေပုံ: paymentLabel(s.paymentMethod),
      ငွေလွှဲအမှတ်: s.paymentRef || '',
      'ကျသင့်ငွေ (Ks)': s.total,
      'အမြတ် (Ks)': s.profit,
    }));

    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(summaryRows), 'Summary');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(Object.values(prodMap)), 'ByProduct');
    XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(invRows), 'Invoices');
    XLSX.writeFile(wb, `myanmar-pos-report-${label}.xlsx`);
    showToast(`စာရင်းချုပ် (${label}) ကို Excel ထုတ်ပြီးပါပြီ`, 'success');
  });

  on($('btn-gen-barcode'), 'click', () => {
    $input('prod-barcode').value = '885' + String(Math.floor(1000 + Math.random() * 9000));
  });
  on($('prod-photo-file'), 'change', async (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    try {
      const dataUrl = await compressImageFile(file, 320, 0.8);
      updateProdPhotoPreview(dataUrl);
      showToast('ပစ္စည်းပုံ ထည့်သွင်းပြီးပါပြီ (သိမ်းဆည်းမည်ကို နှိပ်ပါ)', 'success');
    } catch {
      showToast('ပုံဖိုင် ဖတ်၍မရပါ', 'error');
    }
  });
  on($('btn-clear-prod-photo'), 'click', () => {
    $input('prod-photo-file').value = '';
    updateProdPhotoPreview('');
  });
  on($('prod-icon-picker-grid'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-pick-icon]');
    if (!btn?.dataset.pickIcon) return;
    $input('prod-icon').value = btn.dataset.pickIcon;
    renderProdIconPicker();
    if (!$input('prod-photo-data').value) updateProdPhotoPreview('');
  });
  on($('btn-icon-auto'), 'click', () => {
    $input('prod-icon').value = '';
    renderProdIconPicker();
    if (!$input('prod-photo-data').value) updateProdPhotoPreview('');
  });
  on($('prod-category'), 'input', () => {
    if (!$input('prod-photo-data').value) updateProdPhotoPreview('');
  });

  on($('form-product'), 'submit', (e) => {
    e.preventDefault();
    if (!requireOwner('ပစ္စည်းအချက်အလက် သိမ်းဆည်းခြင်း')) return;
    const id = $input('prod-id').value;
    const prev = id ? state.products.find((p) => p.id === id) : undefined;
    const itemData: Product = {
      id: id || 'p_' + Date.now(),
      name: $input('prod-name').value.trim(),
      category: $input('prod-category').value.trim() || 'အထွေထွေ',
      icon: $input('prod-icon').value || '',
      image: $input('prod-photo-data').value || '',
      barcode: $input('prod-barcode').value.trim(),
      cost: Math.max(0, Number($input('prod-cost').value) || 0),
      price: Math.max(0, Number($input('prod-price').value) || 0),
      stock: Math.max(0, Number($input('prod-stock').value) || 0),
      lowStock: Math.max(1, Number($input('prod-low-stock').value) || 5),
      unitName: $input('prod-unit-name').value.trim(),
      wholesalePrice: Math.max(0, Number($input('prod-wholesale-price').value) || 0),
      packName: $input('prod-pack-name').value.trim(),
      packSize: Math.max(0, Number($input('prod-pack-size').value) || 0),
      packPrice: Math.max(0, Number($input('prod-pack-price').value) || 0),
      purchaseDate: $input('prod-purchase-date').value,
      expiryDate: $input('prod-expiry-date').value,
      batches: prev?.batches,
    };

    if (id && prev) {
      const idx = state.products.findIndex((p) => p.id === id);
      if (idx !== -1) state.products[idx] = itemData;
      if (prev.price !== itemData.price || prev.cost !== itemData.cost) {
        logAudit('price_change', `${itemData.name}: ရောင်း ${prev.price}→${itemData.price}, ဝယ် ${prev.cost}→${itemData.cost}`, 'warning');
      }
      if (prev.stock !== itemData.stock) {
        logAudit('stock_change', `${itemData.name}: လက်ကျန် ${prev.stock}→${itemData.stock}`, 'warning');
      }
      showToast('ပစ္စည်းအချက်အလက် ပြင်ဆင်ပြီးပါပြီ', 'success');
    } else {
      state.products.unshift(itemData);
      logAudit('product_create', `${itemData.name} (ဈေး ${itemData.price}, လက်ကျန် ${itemData.stock})`, 'info');
      showToast('ပစ္စည်းအသစ် ထည့်သွင်းပြီးပါပြီ', 'success');
    }
    saveState();
    closeModal('modal-product');
    renderAll();
  });

  on($('inv-table-body'), 'click', (e) => {
    if (!requireOwner('ကုန်ပစ္စည်း စီမံခန့်ခွဲခြင်း')) return;
    const target = e.target as HTMLElement;
    const batchBtn = target.closest<HTMLButtonElement>('[data-batch-prod]');
    const adjBtn = target.closest<HTMLButtonElement>('[data-adj-prod]');
    const editBtn = target.closest<HTMLButtonElement>('[data-edit-prod]');
    const delBtn = target.closest<HTMLButtonElement>('[data-del-prod]');
    if (batchBtn?.dataset.batchProd) openBatchesModal(batchBtn.dataset.batchProd);
    if (adjBtn?.dataset.adjProd) openStockAdjModal(adjBtn.dataset.adjProd);
    if (editBtn?.dataset.editProd) openProductModal(editBtn.dataset.editProd);
    if (delBtn?.dataset.delProd) {
      const p = state.products.find((x) => x.id === delBtn.dataset.delProd);
      if (!p) return;
      showConfirm('ပစ္စည်းဖျက်မည်လား?', `"${p.name}" ကို ပစ္စည်းစာရင်းမှ အပြီးတိုင်ဖျက်မည်လား?`, () => {
        state.products = state.products.filter((x) => x.id !== p.id);
        cart = cart.filter((c) => c.productId !== p.id);
        logAudit('product_delete', `"${p.name}" ပစ္စည်းဖျက်လိုက်သည်`, 'danger');
        saveState();
        renderAll();
        showToast('ပစ္စည်းကို ဖျက်ပြီးပါပြီ', 'info');
      });
    }
  });

  // Excel Import
  on($('btn-open-excel-import'), 'click', () => {
    if (!requireOwner('Excel တင်သွင်းခြင်း')) return;
    pendingExcelRows = [];
    $input('excel-file-input').value = '';
    $('excel-preview-container').classList.add('hidden');
    openModal('modal-excel');
  });
  on($('btn-download-template'), 'click', downloadSampleExcel);
  on($('excel-file-input'), 'change', (e) => {
    const file = (e.target as HTMLInputElement).files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const wb = XLSX.read(ev.target?.result, { type: 'array' });
        const firstSheet = wb.Sheets[wb.SheetNames[0]];
        const rawRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(firstSheet, { defval: '' });
        pendingExcelRows = rawRows
          .map((r) => normalizeExcelRow(r, getTodayStr()))
          .filter((x): x is Omit<Product, 'id'> => Boolean(x));
        if (pendingExcelRows.length === 0) {
          showToast('ဖိုင်ထဲတွင် မှန်ကန်သော ပစ္စည်းဒေတာ မတွေ့ပါ', 'error');
          return;
        }
        $('excel-preview-count').textContent = `တွေ့ရှိသော ပစ္စည်း ${pendingExcelRows.length} မျိုး`;
        $('excel-preview-body').innerHTML = pendingExcelRows
          .slice(0, 50)
          .map(
            (r) => `
          <tr>
            <td class="p-2 font-medium">${escapeHtml(r.name)}</td>
            <td class="p-2 text-slate-500">${escapeHtml(r.category)}</td>
            <td class="p-2 text-right">${formatKs(r.cost)}</td>
            <td class="p-2 text-right font-semibold">${formatKs(r.price)}</td>
            <td class="p-2 text-center">${r.stock}</td>
            <td class="p-2 text-slate-500">${escapeHtml(r.expiryDate || '-')}</td>
          </tr>
        `,
          )
          .join('');
        $('excel-preview-container').classList.remove('hidden');
      } catch {
        showToast('Excel / CSV ဖိုင် ဖတ်၍မရပါ', 'error');
      }
    };
    reader.readAsArrayBuffer(file);
  });
  on($('btn-confirm-excel-import'), 'click', () => {
    if (pendingExcelRows.length === 0) return;
    let added = 0;
    let updated = 0;
    pendingExcelRows.forEach((row, idx) => {
      const existing = row.barcode
        ? state.products.find((p) => p.barcode && p.barcode === row.barcode)
        : null;
      if (existing) {
        existing.name = row.name;
        existing.category = row.category;
        existing.cost = row.cost;
        existing.price = row.price;
        existing.stock += row.stock;
        if (row.purchaseDate) existing.purchaseDate = row.purchaseDate;
        if (row.expiryDate) existing.expiryDate = row.expiryDate;
        updated++;
      } else {
        state.products.unshift({ id: 'p_imp_' + Date.now() + '_' + idx, ...row });
        added++;
      }
    });
    saveState();
    closeModal('modal-excel');
    renderAll();
    showToast(`အသစ် ${added} မျိုး ထည့်သွင်းပြီး၊ ${updated} မျိုး အပ်ဒိတ်လုပ်ပြီးပါပြီ`, 'success');
  });

  // Sales History
  on($('sales-filter-date'), 'change', renderSalesHistory);
  on($('sales-filter-pay'), 'change', renderSalesHistory);
  on($('sales-filter-status'), 'change', renderSalesHistory);
  on($('btn-sales-clear-filter'), 'click', () => {
    $input('sales-filter-date').value = '';
    $select('sales-filter-pay').value = 'all';
    $select('sales-filter-status').value = 'all';
    renderSalesHistory();
  });
  on($('sales-table-body'), 'click', (e) => {
    const target = e.target as HTMLElement;
    const viewBtn = target.closest<HTMLButtonElement>('[data-view-receipt]');
    const retBtn = target.closest<HTMLButtonElement>('[data-return-sale]');
    const voidBtn = target.closest<HTMLButtonElement>('[data-void-sale]');
    if (viewBtn?.dataset.viewReceipt) openReceiptModal(viewBtn.dataset.viewReceipt);
    if (retBtn?.dataset.returnSale) openReturnModal(retBtn.dataset.returnSale);
    if (voidBtn?.dataset.voidSale) voidSale(voidBtn.dataset.voidSale);
    if (target.closest('[data-jump-pos]')) switchTab('pos');
  });

  // Expenses
  on($('btn-open-expenses'), 'click', () => {
    if (!requireOwner('အသုံးစရိတ်စာရင်း')) return;
    $input('exp-date').value = getTodayStr();
    renderExpensesModal();
    openModal('modal-expenses');
  });
  on($('form-add-expense'), 'submit', (e) => {
    e.preventDefault();
    if (!requireOwner('အသုံးစရိတ် ထည့်သွင်းခြင်း')) return;
    state.expenses.unshift({
      id: 'ex_' + Date.now(),
      date: $input('exp-date').value || getTodayStr(),
      category: $select('exp-category').value,
      amount: Math.max(1, Number($input('exp-amount').value) || 0),
      note: $input('exp-note').value.trim(),
    });
    saveState();
    (e.target as HTMLFormElement).reset();
    $input('exp-date').value = getTodayStr();
    renderExpensesModal();
    renderReports();
    showToast('အသုံးစရိတ် မှတ်တမ်းတင်ပြီးပါပြီ', 'success');
  });
  on($('expenses-list'), 'click', (e) => {
    if (!requireOwner('အသုံးစရိတ် ဖျက်ခြင်း')) return;
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-del-exp]');
    if (!btn?.dataset.delExp) return;
    state.expenses = state.expenses.filter((x) => x.id !== btn.dataset.delExp);
    saveState();
    renderExpensesModal();
    renderReports();
    showToast('အသုံးစရိတ်ကို ဖျက်ပြီးပါပြီ', 'info');
  });

  // Stock Adj
  on($('btn-open-adj-history'), 'click', () => {
    if (!requireOwner('လက်ကျန်ပြင်ဆင်မှု မှတ်တမ်း')) return;
    openStockAdjModal(null);
  });
  on($('form-stock-adj'), 'submit', (e) => {
    e.preventDefault();
    if (!requireOwner('လက်ကျန်ပြင်ဆင်ခြင်း')) return;
    const pid = $select('adj-product-select').value;
    const prod = state.products.find((p) => p.id === pid);
    if (!prod) return;
    const type = $select('adj-type').value as 'damage' | 'expired' | 'lost' | 'restock';
    const qty = Math.max(1, Number($input('adj-qty').value) || 1);
    const note = $input('adj-note').value.trim();
    const prevStock = prod.stock;
    if (type === 'restock') prod.stock += qty;
    else prod.stock = Math.max(0, prod.stock - qty);
    state.stockAdjustments.unshift({
      id: 'adj_' + Date.now(),
      date: getTodayStr(),
      productId: prod.id,
      productName: prod.name,
      type,
      qty,
      note,
    });
    logAudit('stock_change', `${prod.name} (${type}): ${prevStock}→${prod.stock} ${note ? '— ' + note : ''}`, 'warning');
    saveState();
    $input('adj-note').value = '';
    $input('adj-qty').value = '1';
    openStockAdjModal(prod.id);
    renderAll();
    showToast(`"${prod.name}" လက်ကျန် ပြင်ဆင်ပြီးပါပြီ`, 'success');
  });

  // Reports Period
  on($('btn-report-daily'), 'click', () => {
    reportMode = 'daily';
    renderReports();
  });
  on($('btn-report-monthly'), 'click', () => {
    reportMode = 'monthly';
    renderReports();
  });
  on($('btn-report-yearly'), 'click', () => {
    reportMode = 'yearly';
    renderReports();
  });
  on($('report-date-input'), 'change', renderReports);
  on($('report-month-input'), 'change', renderReports);
  on($('report-year-input'), 'input', renderReports);

  // Purchases
  on($('btn-open-purchases'), 'click', () => {
    if (!requireOwner('ကုန်ဝယ်စာရင်း (Purchase Orders)')) return;
    $input('po-date').value = getTodayStr();
    renderPurchasesModal();
    openModal('modal-purchases');
  });
  on($('form-add-purchase'), 'submit', (e) => {
    e.preventDefault();
    if (!requireOwner('ကုန်ဝယ်စာရင်း ထည့်သွင်းခြင်း')) return;
    const pid = $select('po-product-select').value;
    const prod = state.products.find((p) => p.id === pid);
    if (!prod) return;
    const supplierName = $input('po-supplier-name').value.trim();
    const supplierPhone = $input('po-supplier-phone').value.trim();
    const qty = Math.max(1, Number($input('po-qty').value) || 1);
    const unitCost = Math.max(0, Number($input('po-unit-cost').value) || prod.cost);
    const totalCost = qty * unitCost;
    const paid = Math.max(0, Math.min(totalCost, Number($input('po-paid-amount').value) || 0));
    const poDate = $input('po-date').value || getTodayStr();
    const expDate = $input('po-expiry-date').value;

    prod.stock += qty;
    prod.cost = unitCost;
    prod.purchaseDate = poDate;
    if (expDate) {
      if (!Array.isArray(prod.batches)) prod.batches = [];
      prod.batches.push({ id: 'b_' + Date.now(), code: 'PO-' + poDate.slice(5), qty, expiryDate: expDate });
      prod.batches.sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));
      prod.expiryDate = prod.batches[0].expiryDate;
    }
    if (!state.suppliers.some((s) => s.name === supplierName)) {
      state.suppliers.push({ id: 'sup_' + Date.now(), name: supplierName, phone: supplierPhone });
    }
    state.purchases.unshift({
      id: 'po_' + Date.now(),
      date: poDate,
      supplierName,
      supplierPhone,
      productId: prod.id,
      productName: prod.name,
      qty,
      unitCost,
      totalCost,
      paidAmount: paid,
      dueAmount: Math.max(0, totalCost - paid),
    });
    saveState({ syncNow: true });
    (e.target as HTMLFormElement).reset();
    $input('po-date').value = getTodayStr();
    renderPurchasesModal();
    renderAll();
    showToast(`အဝယ်စာရင်းသွင်းပြီး "${prod.name}" လက်ကျန် +${qty} တိုးပြီးပါပြီ`, 'success');
  });

  // Batches
  on($('form-add-batch'), 'submit', (e) => {
    e.preventDefault();
    const pid = $input('batch-prod-id').value;
    const prod = state.products.find((p) => p.id === pid);
    if (!prod) return;
    const code = $input('batch-code').value.trim() || 'Batch';
    const qty = Math.max(1, Number($input('batch-qty').value) || 1);
    const expiryDate = $input('batch-expiry').value;
    if (!Array.isArray(prod.batches)) prod.batches = [];
    prod.batches.push({ id: 'b_' + Date.now(), code, qty, expiryDate });
    prod.batches.sort((a, b) => (a.expiryDate || '9999').localeCompare(b.expiryDate || '9999'));
    prod.stock += qty;
    prod.expiryDate = prod.batches[0].expiryDate;
    saveState();
    (e.target as HTMLFormElement).reset();
    openBatchesModal(pid);
    renderAll();
    showToast(`အသုတ်အသစ် (+${qty}) ထည့်သွင်းပြီးပါပြီ`, 'success');
  });
  on($('batches-list'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-del-batch]');
    if (!btn?.dataset.delBatch) return;
    const pid = $input('batch-prod-id').value;
    const prod = state.products.find((p) => p.id === pid);
    if (!prod || !Array.isArray(prod.batches)) return;
    const target = prod.batches.find((b) => b.id === btn.dataset.delBatch);
    if (target) prod.stock = Math.max(0, prod.stock - target.qty);
    prod.batches = prod.batches.filter((b) => b.id !== btn.dataset.delBatch);
    saveState();
    openBatchesModal(pid);
    renderAll();
    showToast('အသုတ်ကို ဖျက်ပြီးပါပြီ', 'info');
  });

  // Partial Return
  on($('return-items-list'), 'input', () => {
    const sale = state.sales.find((s) => s.id === activeReturnSaleId);
    if (!sale) return;
    let refund = 0;
    document.querySelectorAll<HTMLInputElement>('.return-qty-inp').forEach((inp) => {
      const idx = Number(inp.dataset.retIdx);
      const it = sale.items[idx];
      if (!it) return;
      const q = Math.max(0, Math.min(it.qty, Number(inp.value) || 0));
      refund += q * it.price;
    });
    $('return-refund-total').textContent = formatKs(refund);
  });
  on($('btn-confirm-return'), 'click', () => {
    const sale = state.sales.find((s) => s.id === activeReturnSaleId);
    if (!sale) return;
    if (!returnApprovedBy && !isOwner()) {
      showToast('ဆိုင်ရှင်ခွင့်ပြုချက် လိုအပ်ပါသည်', 'warning');
      return;
    }
    const returnQtyByIndex: Record<number, number> = {};
    document.querySelectorAll<HTMLInputElement>('.return-qty-inp').forEach((inp) => {
      const idx = Number(inp.dataset.retIdx);
      returnQtyByIndex[idx] = Number(inp.value) || 0;
    });
    const res = applyPartialReturn(state, sale.id, returnQtyByIndex, getTodayStr());
    if (!res.ok) {
      showToast('ပြန်အပ်မည့် အရေအတွက် ရိုက်ထည့်ပါ', 'warning');
      return;
    }
    logAudit(
      'refund_sale',
      `ဘောင်ချာ ${sale.invoiceNo} ပြန်အမ်းငွေ ${formatKs(res.refundTotal)} (လက်ကျန် +${res.restoredBaseUnits}, ခွင့်ပြုသူ: @${returnApprovedBy || currentUser?.username || 'owner'})`,
      'danger',
    );
    returnApprovedBy = null;
    saveState({ syncNow: true });
    closeModal('modal-return');
    renderAll();
    showToast(`ပစ္စည်းပြန်အပ်မှု ပြီးစီးပါပြီ (ပြန်အမ်းငွေ ${formatKs(res.refundTotal)})`, 'success');
  });

  // Reorder List
  on($('btn-open-reorder'), 'click', () => {
    if (!requireOwner('ပြန်မှာရန်စာရင်း')) return;
    renderReorderModal();
    openModal('modal-reorder');
  });
  on($('btn-copy-reorder'), 'click', () => {
    const items = getReorderItems(state.products);
    if (items.length === 0) {
      showToast('ပြန်မှာရမည့် ပစ္စည်းမရှိပါ', 'info');
      return;
    }
    const text =
      `ပြန်မှာရမည့် ပစ္စည်းစာရင်း (${getTodayStr()})\n` +
      items
        .map((it, i) => `${i + 1}. ${it.name} — မှာရန် ${it.suggestedQty} ခု (လက်ကျန် ${it.stock})`)
        .join('\n');
    copyTextSafe(text, () =>
      showToast('ပြန်မှာစာရင်းကို ကူးယူပြီးပါပြီ (Viber/Messenger တွင် Paste ချနိုင်သည်)', 'success'),
    );
  });

  // AI Assistant
  on($('btn-open-ai'), 'click', () => {
    const cfg = state.aiConfig;
    $select('ai-provider').value = cfg.provider || 'gemini';
    $input('ai-model').value = cfg.model || (cfg.provider === 'openai' ? 'gpt-4o-mini' : 'gemini-2.5-flash');
    $input('ai-api-key').value = isOwner() ? getDeviceAiKey() : '';
    $input('ai-api-key').type = 'password';
    const cfgBtn = document.getElementById('btn-toggle-ai-config');
    if (cfgBtn) cfgBtn.classList.toggle('hidden', !isOwner());
    if (!isOwner()) $('form-ai-config').classList.add('hidden');
    updateAiStatusUI();
    renderAiMessages();
    openModal('modal-ai');
    renderLucideIcons();
  });
  on($('btn-toggle-ai-config'), 'click', () => {
    if (!requireOwner('AI API Key ဆက်တင်')) return;
    $('form-ai-config').classList.toggle('hidden');
  });
  on($('ai-provider'), 'change', (e) => {
    const val = (e.target as HTMLSelectElement).value;
    const modelInp = $input('ai-model');
    if (val === 'openai' && (!modelInp.value || modelInp.value.startsWith('gemini'))) {
      modelInp.value = 'gpt-4o-mini';
    } else if (val === 'gemini' && (!modelInp.value || modelInp.value.startsWith('gpt'))) {
      modelInp.value = 'gemini-2.5-flash';
    }
  });
  on($('btn-toggle-ai-key'), 'click', () => {
    const inp = $input('ai-api-key');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });
  on($('form-ai-config'), 'submit', (e) => {
    e.preventDefault();
    if (!requireOwner('AI API Key သိမ်းဆည်းခြင်း')) return;
    const nextKey = $input('ai-api-key').value.trim();
    state.aiConfig = {
      provider: $select('ai-provider').value === 'openai' ? 'openai' : 'gemini',
      model: $input('ai-model').value.trim() || 'gemini-2.5-flash',
      apiKey: '',
    };
    setDeviceAiKey(nextKey);
    $input('ai-api-key').type = 'password';
    saveState({ skipSync: true });
    updateAiStatusUI();
    $('form-ai-config').classList.add('hidden');
    showToast(
      nextKey ? 'API Key ကို ဤစက်ထဲတွင်သာ လုံခြုံစွာ သိမ်းဆည်းပြီးပါပြီ' : 'API Key ရှင်းလင်းပြီးပါပြီ',
      'success',
    );
  });
  on($('btn-test-ai-key'), 'click', async () => {
    if (!requireOwner('AI API Key စမ်းသပ်ခြင်း')) return;
    const candidateKey = $input('ai-api-key').value.trim();
    state.aiConfig = {
      provider: $select('ai-provider').value === 'openai' ? 'openai' : 'gemini',
      model: $input('ai-model').value.trim() || 'gemini-2.5-flash',
      apiKey: '',
    };
    if (!candidateKey) {
      showToast('စမ်းသပ်ရန် API Key အရင်ထည့်ပါ', 'warning');
      return;
    }
    setDeviceAiKey(candidateKey);
    showToast('API Key ချိတ်ဆက်မှု စမ်းသပ်နေပါသည်...', 'info');
    try {
      const reply = await callLiveAiApi('မင်္ဂလာပါ ချိတ်ဆက်မှုအောင်မြင်ကြောင်း တိုတိုလေးပြန်ဖြေပေးပါ');
      saveState({ skipSync: true });
      updateAiStatusUI();
      showToast('API Key ချိတ်ဆက်မှု အောင်မြင်ပါသည်!', 'success');
      if (reply) {
        aiMessages.push({ role: 'assistant', text: `✅ API ချိတ်ဆက်မှု အောင်မြင်ပါသည်:\n${reply}` });
        renderAiMessages();
      }
    } catch (err) {
      showToast(`ချိတ်ဆက်မှု မအောင်မြင်ပါ: ${err instanceof Error ? err.message : 'Key စစ်ဆေးပါ'}`, 'error');
    }
  });
  on($('form-ai-chat'), 'submit', (e) => {
    e.preventDefault();
    const inp = $input('ai-chat-input');
    const val = inp.value;
    inp.value = '';
    void sendAiMessage(val);
  });
  document.querySelectorAll<HTMLButtonElement>('[data-ai-quick]').forEach((btn) => {
    on(btn, 'click', () => {
      if (btn.dataset.aiQuick) void sendAiMessage(btn.dataset.aiQuick);
    });
  });
  on($('btn-clear-ai-chat'), 'click', () => {
    aiMessages = [AI_DEFAULT_WELCOME];
    persistAiChat();
    renderAiMessages();
    showToast('AI စကားပြောမှတ်တမ်း ရှင်းလင်းပြီးပါပြီ', 'info');
  });
  on($('ai-chat-messages'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-copy-ai]');
    if (!btn?.dataset.copyAi) return;
    const m = aiMessages[Number(btn.dataset.copyAi)];
    if (!m) return;
    copyTextSafe(m.text.replace(/\*\*/g, ''), () => showToast('AI အဖြေကို ကူးယူပြီးပါပြီ', 'success'));
  });

  // Theme Picker
  on($('btn-open-theme'), 'click', () => {
    renderThemePickers();
    renderIconStylePicker();
    // Keep icon-style chooser collapsed until user explicitly taps it
    const drawer = document.getElementById('icon-style-drawer');
    const toggleBtn = document.getElementById('btn-toggle-icon-style');
    const chev = document.getElementById('icon-style-chevron');
    if (drawer) drawer.classList.add('hidden');
    if (toggleBtn) toggleBtn.setAttribute('aria-expanded', 'false');
    if (chev) chev.classList.remove('rotate-180');
    openModal('modal-theme');
  });
  on(document.getElementById('btn-toggle-icon-style'), 'click', () => {
    const drawer = document.getElementById('icon-style-drawer');
    const toggleBtn = document.getElementById('btn-toggle-icon-style');
    const chev = document.getElementById('icon-style-chevron');
    if (!drawer || !toggleBtn) return;
    const willOpen = drawer.classList.contains('hidden');
    drawer.classList.toggle('hidden', !willOpen);
    toggleBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (chev) chev.classList.toggle('rotate-180', willOpen);
    if (willOpen) renderIconStylePicker();
  });
  function handleIconStylePick(rawStyle?: string): void {
    if (!rawStyle) return;
    const next = resolveIconStyle(rawStyle);
    applyIconStyle(next, true);
    const def = ICON_STYLES.find((x) => x.id === next);
    showToast(`အိုင်ကွန်ပုံစံ "${def ? def.name : 'Classic'}" ပြောင်းပြီးပါပြီ`, 'success');
  }
  on(document.getElementById('icon-style-drawer'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-select-icon-style]');
    handleIconStylePick(btn?.dataset.selectIconStyle);
  });
  on(document.getElementById('btn-toggle-settings-icon-style'), 'click', () => {
    const drawer = document.getElementById('settings-icon-style-drawer');
    const toggleBtn = document.getElementById('btn-toggle-settings-icon-style');
    const chev = document.getElementById('settings-icon-style-chevron');
    if (!drawer || !toggleBtn) return;
    const willOpen = drawer.classList.contains('hidden');
    drawer.classList.toggle('hidden', !willOpen);
    toggleBtn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (chev) chev.classList.toggle('rotate-180', willOpen);
    if (willOpen) renderIconStylePicker();
  });
  on(document.getElementById('settings-icon-style-drawer'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-select-icon-style]');
    handleIconStylePick(btn?.dataset.selectIconStyle);
  });
  // Pre-PIN standalone icon style chooser (accessible on setup & login screens without any Settings access)
  on(document.getElementById('btn-login-open-icon-style'), 'click', () => {
    renderIconStylePicker();
    openModal('modal-icon-style-public');
  });
  on(document.getElementById('public-icon-style-drawer'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-select-icon-style]');
    handleIconStylePick(btn?.dataset.selectIconStyle);
  });
  on(document.getElementById('btn-close-public-icon-style'), 'click', () => {
    closeModal('modal-icon-style-public');
  });
  on(document.getElementById('btn-done-public-icon-style'), 'click', () => {
    closeModal('modal-icon-style-public');
  });
  on($('theme-grid'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-select-theme]');
    if (!btn?.dataset.selectTheme) return;
    applyTheme(btn.dataset.selectTheme);
    const t = THEMES.find((x) => x.id === btn.dataset.selectTheme);
    if (t) showToast(`Theme "${t.name}" ပြောင်းပြီးပါပြီ`, 'success');
  });
  on($('login-theme-swatches'), 'click', (e) => {
    const btn = (e.target as HTMLElement).closest<HTMLButtonElement>('[data-select-theme]');
    if (!btn?.dataset.selectTheme) return;
    applyTheme(btn.dataset.selectTheme);
  });

  // Auth tabs & forms
  const btnTabLogin = $('btn-auth-tab-login');
  const btnTabReg = $('btn-auth-tab-register');
  const btnTabCloud = $('btn-auth-tab-cloud');
  const formLogin = $('form-login');
  const formReg = $('form-register');
  const formCloud = $('form-cloud-login');

  function setAuthTab(active: 'login' | 'register' | 'cloud'): void {
    const needsOwnerSetup = !hasConfiguredOwner(state.accounts);
    if (active === 'register') active = 'login';
    const firstRunForm = document.getElementById('form-first-run-owner');
    if (active === 'login') {
      firstRunForm?.classList.toggle('hidden', !needsOwnerSetup);
      formLogin.classList.toggle('hidden', needsOwnerSetup);
    } else {
      firstRunForm?.classList.add('hidden');
      formLogin.classList.add('hidden');
    }
    formReg.classList.add('hidden');
    formCloud.classList.toggle('hidden', active !== 'cloud');
    btnTabLogin.className =
      active === 'login'
        ? 'py-2 rounded-lg bg-white text-emerald-700 shadow-xs transition-all'
        : 'py-2 rounded-lg text-slate-600 transition-all';
    btnTabCloud.className =
      active === 'cloud'
        ? 'py-2 rounded-lg bg-white text-emerald-700 shadow-xs transition-all flex items-center justify-center gap-1'
        : 'py-2 rounded-lg text-slate-600 transition-all flex items-center justify-center gap-1';
    if (active === 'cloud') {
      const cfg = getSbConfig();
      $input('login-sb-anon-key').value = cfg.anonKey || '';
      if (!cfg.anonKey) $('login-sb-key-box').classList.remove('hidden');
      renderLucideIcons();
    }
  }
  on(btnTabLogin, 'click', () => setAuthTab('login'));
  on(btnTabReg, 'click', () => setAuthTab('login'));
  on(btnTabCloud, 'click', () => setAuthTab('cloud'));

  // Live error clearing on first-run, forced PIN change, and login inputs
  on(document.getElementById('first-owner-fullname'), 'input', () => {
    setFieldError('err-first-fullname', 'first-owner-fullname');
    clearSummaryError('first-owner-error');
  });
  on(document.getElementById('first-owner-username'), 'input', () => {
    setFieldError('err-first-username', 'first-owner-username');
    clearSummaryError('first-owner-error');
  });
  on(document.getElementById('first-owner-pin'), 'input', () => {
    setFieldError('err-first-pin', 'first-owner-pin');
    clearSummaryError('first-owner-error');
  });
  on(document.getElementById('first-owner-pin-confirm'), 'input', () => {
    setFieldError('err-first-pin-confirm', 'first-owner-pin-confirm');
    clearSummaryError('first-owner-error');
  });
  on(document.getElementById('force-pin-new'), 'input', () => {
    setFieldError('err-force-pin', 'force-pin-new');
    clearSummaryError('force-pin-error');
  });
  on(document.getElementById('force-pin-confirm'), 'input', () => {
    setFieldError('err-force-pin-confirm', 'force-pin-confirm');
    clearSummaryError('force-pin-error');
  });
  on(document.getElementById('login-username'), 'input', () => {
    setFieldError('err-login-username', 'login-username');
    clearSummaryError('login-error-msg');
  });
  on(document.getElementById('login-password'), 'input', () => {
    setFieldError('err-login-pin', 'login-password');
    clearSummaryError('login-error-msg');
  });

  // First-Run Owner Setup Handler (custom Burmese inline validation — no native English bubbles)
  on(document.getElementById('form-first-run-owner'), 'submit', async (e) => {
    e.preventDefault();
    const errEl = $('first-owner-error');
    if (hasConfiguredOwner(state.accounts)) {
      errEl.textContent = 'ဆိုင်ရှင်အကောင့် ရှိပြီးသား ဖြစ်ပါသည်။ အကောင့်ဝင်ပါ။';
      errEl.classList.remove('hidden');
      updateAuthUI();
      return;
    }
    const shopName = (document.getElementById('first-owner-shop') as HTMLInputElement | null)?.value.trim();
    const rawFullName = $input('first-owner-fullname').value;
    const rawUsername = $input('first-owner-username').value;
    const rawPin = $input('first-owner-pin').value;
    const rawConfirmPin = $input('first-owner-pin-confirm').value;

    const validation = validateFirstRunSetupForm({
      fullName: rawFullName,
      username: rawUsername,
      pin: rawPin,
      confirmPin: rawConfirmPin,
    });
    setFieldError('err-first-fullname', 'first-owner-fullname', validation.errors.fullName);
    setFieldError('err-first-username', 'first-owner-username', validation.errors.username);
    setFieldError('err-first-pin', 'first-owner-pin', validation.errors.pin);
    setFieldError('err-first-pin-confirm', 'first-owner-pin-confirm', validation.errors.confirmPin);

    if (!validation.ok) {
      errEl.textContent = validation.summaryMessage;
      errEl.classList.remove('hidden');
      const focusMap: Record<string, string> = {
        fullName: 'first-owner-fullname',
        username: 'first-owner-username',
        pin: 'first-owner-pin',
        confirmPin: 'first-owner-pin-confirm',
      };
      const targetId = validation.firstInvalidField ? focusMap[validation.firstInvalidField] : '';
      if (targetId) document.getElementById(targetId)?.focus();
      return;
    }

    const fullName = rawFullName.trim();
    const username = rawUsername.trim().toLowerCase();
    const pin = rawPin.trim();
    clearSummaryError('first-owner-error');
    if (shopName) state.shop.name = shopName;
    const cred = await createPinCredential(pin);
    const ownerAcc: Account = {
      id: 'acc_owner_' + Date.now(),
      username,
      pinHash: cred.pinHash,
      pinSalt: cred.pinSalt,
      fullName,
      role: 'owner',
    };
    state.accounts = [ownerAcc];
    currentUser = ownerAcc;
    saveLocalOnly();
    try {
      localStorage.setItem(SESSION_KEY, ownerAcc.id);
    } catch {
      // Ignore storage error
    }
    logAudit('owner_setup', `ဆိုင်ရှင်အကောင့် @${username} စတင်ဖန်တီးပြီး`, 'info', {
      actor: username,
      actorRole: 'owner',
    });
    (e.target as HTMLFormElement).reset();
    syncShopIdentity();
    updateAuthUI();
    switchTab('pos');
    renderAll();
    showToast(`ဆိုင်ရှင်အကောင့် "${fullName}" ဖန်တီးပြီးပါပြီ!`, 'success');
  });

  // Forced PIN Change Handler (custom Burmese inline validation)
  on(document.getElementById('form-force-pin'), 'submit', async (e) => {
    e.preventDefault();
    if (!currentUser) return;
    const errEl = $('force-pin-error');
    const rawNewPin = $input('force-pin-new').value;
    const rawConfirmPin = $input('force-pin-confirm').value;
    const validation = validateForcePinForm({
      pin: rawNewPin,
      confirmPin: rawConfirmPin,
    });
    setFieldError('err-force-pin', 'force-pin-new', validation.errors.pin);
    setFieldError('err-force-pin-confirm', 'force-pin-confirm', validation.errors.confirmPin);
    if (!validation.ok) {
      errEl.textContent = validation.summaryMessage;
      errEl.classList.remove('hidden');
      const targetId = validation.firstInvalidField === 'confirmPin' ? 'force-pin-confirm' : 'force-pin-new';
      document.getElementById(targetId)?.focus();
      return;
    }
    const newPin = rawNewPin.trim();
    clearSummaryError('force-pin-error');
    const cred = await createPinCredential(newPin);
    currentUser.pinHash = cred.pinHash;
    currentUser.pinSalt = cred.pinSalt;
    delete currentUser.password;
    currentUser.mustChangePin = false;
    currentUser.legacyMigrated = false;
    saveLocalOnly();
    logAudit('pin_change', `@${currentUser.username} သည် PIN အသစ် ပြောင်းလဲပြီး (Forced/Migration)`, 'warning');
    closeModal('modal-force-pin');
    updateAuthUI();
    switchTab('pos');
    renderAll();
    showToast('PIN အသစ် ပြောင်းလဲပြီးပါပြီ — POS စနစ်သို့ ဝင်ရောက်နိုင်ပါပြီ!', 'success');
  });
  on(document.getElementById('btn-force-pin-logout'), 'click', logoutUser);

  // Owner Approval Modal Handler (for cashier void/refund)
  on(document.getElementById('btn-owner-approval-cancel'), 'click', () => {
    ownerApprovalCallback = null;
    closeModal('modal-owner-approval');
  });
  on(document.getElementById('form-owner-approval'), 'submit', async (e) => {
    e.preventDefault();
    const errEl = $('owner-approval-error');
    const lockBefore = loadLockoutState();
    const remSec = getLockoutRemainingSec(lockBefore);
    if (remSec > 0) {
      errEl.textContent = `PIN မှားယွင်းမှုများနေသဖြင့် ${remSec} စက္ကန့် စောင့်ပါ။`;
      errEl.classList.remove('hidden');
      return;
    }
    const u = $input('owner-approval-username').value.trim().toLowerCase();
    const p = $input('owner-approval-pin').value.trim();
    if (!u || !p) {
      errEl.textContent = !u ? 'ဆိုင်ရှင် Username ဖြည့်သွင်းပေးပါ။' : 'ဆိုင်ရှင် PIN ဖြည့်သွင်းပေးပါ။';
      errEl.classList.remove('hidden');
      document.getElementById(!u ? 'owner-approval-username' : 'owner-approval-pin')?.focus();
      return;
    }
    const ownerAcc = state.accounts.find((a) => a.username.toLowerCase() === u && a.role === 'owner');
    const verified = ownerAcc ? await verifyAccountPin(ownerAcc, p) : { ok: false, legacy: false, weak: false };
    if (!ownerAcc || !verified.ok) {
      const { next, justLocked, lockDurationSec } = computeNextLockoutState(lockBefore);
      saveLockoutState(next);
      logAudit(
        'owner_approval_fail',
        `ဆိုင်ရှင်ခွင့်ပြုချက် မအောင်မြင် (@${u || '-'})`,
        justLocked ? 'danger' : 'warning',
      );
      errEl.textContent = justLocked
        ? `PIN မှားယွင်းမှုများသဖြင့် ${lockDurationSec} စက္ကန့် ပိတ်ထားပါသည်။`
        : 'ဆိုင်ရှင် Username သို့မဟုတ် PIN မမှန်ကန်ပါ။';
      errEl.classList.remove('hidden');
      return;
    }
    clearLockoutState();
    errEl.classList.add('hidden');
    const cb = ownerApprovalCallback;
    ownerApprovalCallback = null;
    closeModal('modal-owner-approval');
    logAudit('owner_approval_ok', `ဆိုင်ရှင် @${ownerAcc.username} ခွင့်ပြုချက်ပေးသည်`, 'info');
    if (cb) cb(ownerAcc);
  });

  function bindPinVisibilityToggle(btnId: string, inputId: string, labelName: string): void {
    const btn = document.getElementById(btnId) as HTMLButtonElement | null;
    if (!btn) return;
    on(btn, 'click', () => {
      const inp = document.getElementById(inputId) as HTMLInputElement | null;
      if (!inp) return;
      const show = inp.type === 'password';
      inp.type = show ? 'text' : 'password';
      btn.setAttribute('aria-pressed', show ? 'true' : 'false');
      btn.setAttribute('aria-label', `${labelName} ${show ? 'ဖွက်ရန်' : 'ပြရန်'}`);
      btn.innerHTML = `<i data-lucide="${show ? 'eye-off' : 'eye'}" class="w-4 h-4"></i>`;
      renderLucideIcons();
    });
  }
  bindPinVisibilityToggle('btn-toggle-login-pw', 'login-password', 'PIN');
  bindPinVisibilityToggle('btn-toggle-first-pin', 'first-owner-pin', 'ဆိုင်ရှင် PIN');
  bindPinVisibilityToggle('btn-toggle-first-pin-confirm', 'first-owner-pin-confirm', 'PIN အတည်ပြုချက်');
  bindPinVisibilityToggle('btn-toggle-force-pin', 'force-pin-new', 'PIN အသစ်');
  bindPinVisibilityToggle('btn-toggle-force-pin-confirm', 'force-pin-confirm', 'PIN အသစ် အတည်ပြုချက်');
  on(formLogin, 'submit', async (e) => {
    e.preventDefault();
    const errEl = $('login-error-msg');
    const rawUser = $input('login-username').value;
    const rawPin = $input('login-password').value;
    const validation = validateLoginForm({ username: rawUser, pin: rawPin });
    setFieldError('err-login-username', 'login-username', validation.errors.username);
    setFieldError('err-login-pin', 'login-password', validation.errors.pin);
    if (!validation.ok) {
      errEl.textContent = validation.summaryMessage;
      errEl.classList.remove('hidden');
      const targetId = validation.firstInvalidField === 'pin' ? 'login-password' : 'login-username';
      document.getElementById(targetId)?.focus();
      return;
    }
    const res = await loginWithCredentials(rawUser, rawPin);
    if (!res.ok) {
      if (res.lockedSec && res.lockedSec > 0) {
        errEl.classList.add('hidden');
      } else {
        errEl.textContent = res.error || 'Username သို့မဟုတ် PIN မမှန်ကန်ပါ။';
        errEl.classList.remove('hidden');
      }
    } else {
      clearSummaryError('login-error-msg');
    }
  });
  on(formReg, 'submit', (e) => {
    e.preventDefault();
    const errEl = $('reg-error-msg');
    errEl.textContent = 'လုံခြုံရေးအရ အကောင့်အသစ်များကို ဆိုင်ရှင် (Owner) အကောင့်ဝင်ပြီး ဆက်တင်မှသာ ဖန်တီးနိုင်ပါသည်။';
    errEl.classList.remove('hidden');
  });
  on($('btn-logout'), 'click', () => {
    showConfirm('အကောင့်မှ ထွက်မည်လား?', 'လက်ရှိအကောင့်မှ ထွက်ပြီး Login စာမျက်နှာသို့ ပြန်သွားပါမည်။', logoutUser);
  });

  function resetQuickItemForm(): void {
    const form = document.getElementById('form-quick-item') as HTMLFormElement | null;
    if (form) form.reset();
    const idEl = document.getElementById('set-item-id') as HTMLInputElement | null;
    if (idEl) idEl.value = '';
    const stockEl = document.getElementById('set-item-stock') as HTMLInputElement | null;
    if (stockEl) stockEl.value = '10';
    const titleEl = document.getElementById('set-item-form-title');
    if (titleEl) titleEl.textContent = '+ ပစ္စည်းအသစ်ထည့်ရန်';
    const btnEl = document.getElementById('btn-submit-quick-item');
    if (btnEl) btnEl.textContent = '+ ပစ္စည်းအသစ်ထည့်မည်';
    const cancelEl = document.getElementById('btn-cancel-quick-item');
    if (cancelEl) cancelEl.classList.add('hidden');
    syncCategoryDropdowns();
  }

  function renderSettingsCategories(): void {
    const list = document.getElementById('settings-categories-list');
    const countBadge = document.getElementById('settings-categories-count');
    if (!list) return;
    const cats = getShopCategories();
    if (countBadge) countBadge.textContent = `${cats.length} မျိုး`;
    if (cats.length === 0) {
      list.innerHTML = `<div class="col-span-full text-center py-4 text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">အမျိုးအစား မရှိသေးပါ</div>`;
      return;
    }
    list.innerHTML = cats
      .map((cat) => {
        const count = state.products.filter((p) => (p.category || '').trim() === cat).length;
        return `<div class="cat-row p-2 rounded-xl bg-slate-50 border border-slate-200 flex items-center justify-between gap-2 min-w-0">
          <div class="flex items-center gap-1.5 min-w-0">
            <span class="text-xs font-semibold text-slate-800 truncate">${escapeHtml(cat)}</span>
            <span class="text-[10px] font-semibold px-1.5 py-0.5 rounded-full bg-white border border-slate-200 text-slate-500 shrink-0">${count} ခု</span>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-rename-cat="${escapeHtml(cat)}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:border-emerald-400 hover:text-emerald-700 text-slate-600 text-[10px] font-semibold transition-colors">ပြင်</button>
            <button type="button" data-del-cat="${escapeHtml(cat)}" class="px-2 py-1 rounded-lg bg-white border border-slate-200 hover:border-rose-300 hover:text-rose-600 text-slate-500 text-[10px] font-semibold transition-colors">ဖျက်</button>
          </div>
        </div>`;
      })
      .join('');
    syncCategoryDropdowns();
  }

  function renderSettingsItems(): void {
    const list = document.getElementById('settings-items-list');
    const countBadge = document.getElementById('settings-items-count');
    if (!list) return;
    const searchEl = document.getElementById('settings-item-search') as HTMLInputElement | null;
    const q = (searchEl?.value || '').trim().toLowerCase();
    const editingId = (document.getElementById('set-item-id') as HTMLInputElement | null)?.value || '';
    if (countBadge) countBadge.textContent = `${state.products.length} ခု`;
    const filtered = state.products.filter((p) => {
      if (!q) return true;
      return (
        p.name.toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q) ||
        (p.barcode || '').toLowerCase().includes(q)
      );
    });
    if (filtered.length === 0) {
      list.innerHTML = `<div class="text-center py-5 text-xs text-slate-400 bg-slate-50 rounded-xl border border-dashed border-slate-200">${state.products.length === 0 ? 'ပစ္စည်းစာရင်း အလွတ်ဖြစ်နေပါသည်။ အထက်ပါဖောင်မှ အသစ်ထည့်ပါ။' : 'ရှာဖွေထားသော ပစ္စည်းမတွေ့ပါ'}</div>`;
      return;
    }
    list.innerHTML = filtered
      .map((p) => {
        const isEditing = editingId && editingId === p.id;
        return `<div class="p-2.5 rounded-xl border flex items-center justify-between gap-2 transition-colors ${isEditing ? 'bg-emerald-50 border-emerald-400' : 'bg-white border-slate-200 hover:border-slate-300'}">
          <div class="flex items-center gap-2.5 min-w-0">
            ${renderProductThumbHtml(p, 'w-9 h-9 rounded-xl', 'w-5 h-5')}
            <div class="min-w-0">
              <p class="text-xs font-semibold text-slate-900 truncate">${escapeHtml(p.name)}</p>
              <p class="text-[10px] text-slate-500 truncate">${escapeHtml(p.category || '-')} • ရောင်း ${formatKs(p.price)} • ဝယ် ${formatKs(p.cost)} • ကျန် ${p.stock}${p.barcode ? ` • ${escapeHtml(p.barcode)}` : ''}</p>
            </div>
          </div>
          <div class="flex items-center gap-1 shrink-0">
            <button type="button" data-quick-edit-prod="${escapeHtml(p.id)}" class="px-2 py-1 rounded-lg bg-slate-100 hover:bg-emerald-50 hover:text-emerald-700 text-slate-700 text-[10px] font-semibold transition-colors">ပြင်ဆင်</button>
            <button type="button" data-quick-del-prod="${escapeHtml(p.id)}" class="px-2 py-1 rounded-lg bg-rose-50 hover:bg-rose-100 text-rose-700 text-[10px] font-semibold transition-colors">ဖျက်</button>
          </div>
        </div>`;
      })
      .join('');
    renderLucideIcons();
  }

  function refreshAllCatalogViews(): void {
    state.categories = getShopCategories();
    syncCategoryDropdowns();
    renderSettingsCategories();
    renderSettingsItems();
    renderPosCategories();
    renderPosProducts();
    renderCart();
    renderInventory();
    if (activeTab === 'reports') renderReports();
    updateHeaderAndAlerts();
  }

  function openBackupSettingsModal(): void {
    if (!isOwner()) {
      showToast('Backup နှင့် အကောင့်ဆက်တင်ကို ဆိုင်ရှင် (Admin) သာ ဝင်ရောက်နိုင်ပါသည်', 'warning');
      return;
    }
    $input('set-shop-name').value = state.shop.name || '';
    $input('set-shop-phone').value = state.shop.phone || '';
    $input('set-shop-address').value = state.shop.address || '';
    const footerEl = document.getElementById('set-receipt-footer') as HTMLInputElement | null;
    if (footerEl) footerEl.value = state.shop.receiptFooter ?? DEFAULT_RECEIPT_FOOTER;
    resetQuickItemForm();
    renderSettingsCategories();
    renderSettingsItems();
    renderQrSettingsPreviews();
    renderAccountsList();
    renderSupabaseUI();
    renderAuditLog();
    // Keep Settings Icon Style chooser collapsed until user explicitly taps it
    renderIconStylePicker();
    const sDrawer = document.getElementById('settings-icon-style-drawer');
    const sToggle = document.getElementById('btn-toggle-settings-icon-style');
    const sChev = document.getElementById('settings-icon-style-chevron');
    if (sDrawer) sDrawer.classList.add('hidden');
    if (sToggle) sToggle.setAttribute('aria-expanded', 'false');
    if (sChev) sChev.classList.remove('rotate-180');
    // Keep Supabase URL/Key Advanced panel collapsed by default on every open
    const sbAdv = document.getElementById('sb-advanced-panel');
    const sbAdvBtn = document.getElementById('btn-sb-advanced-toggle');
    const sbAdvChev = document.getElementById('sb-advanced-chevron');
    if (sbAdv) sbAdv.classList.add('hidden');
    if (sbAdvBtn) sbAdvBtn.setAttribute('aria-expanded', 'false');
    if (sbAdvChev) sbAdvChev.classList.remove('rotate-180');
    openModal('modal-backup');
  }

  // Backup & Settings
  on($('btn-open-backup'), 'click', openBackupSettingsModal);
  on(document.getElementById('audit-filter-level'), 'change', renderAuditLog);
  on(document.getElementById('btn-refresh-audit'), 'click', renderAuditLog);

  on($('form-add-account'), 'submit', async (e) => {
    e.preventDefault();
    if (!requireOwner('အကောင့်အသစ် ဖန်တီးခြင်း')) return;
    const fullName = $input('acc-new-fullname').value.trim();
    const username = $input('acc-new-username').value.trim().toLowerCase();
    const password = $input('acc-new-password').value.trim();
    const role = $select('acc-new-role').value === 'owner' ? 'owner' : 'cashier';
    if (state.accounts.some((a) => a.username.toLowerCase() === username)) {
      showToast('ဤ Username ရှိပြီးသား ဖြစ်နေပါသည်', 'error');
      return;
    }
    const strength = validatePinStrength(password);
    if (!strength.ok) {
      showToast(strength.reason || 'PIN မခိုင်မာပါ', 'error');
      return;
    }
    const cred = await createPinCredential(password);
    state.accounts.push({
      id: 'acc_' + Date.now(),
      username,
      pinHash: cred.pinHash,
      pinSalt: cred.pinSalt,
      fullName,
      role,
    });
    logAudit('account_create', `${fullName} (@${username}, role: ${role}) ဖန်တီးသည်`, 'info');
    saveState();
    (e.target as HTMLFormElement).reset();
    renderAccountsList();
    showToast(`အကောင့် "${fullName}" ထည့်သွင်းပြီးပါပြီ`, 'success');
  });

  on($('settings-accounts-list'), 'change', (e) => {
    if (!requireOwner('ရာထူးပြောင်းလဲခြင်း')) {
      renderAccountsList();
      return;
    }
    const sel = (e.target as HTMLElement).closest<HTMLSelectElement>('[data-role-acc]');
    if (!sel?.dataset.roleAcc) return;
    const acc = state.accounts.find((a) => a.id === sel.dataset.roleAcc);
    if (!acc) return;
    const nextRole: 'owner' | 'cashier' = sel.value === 'owner' ? 'owner' : 'cashier';
    if (acc.role === nextRole) return;
    if (acc.role === 'owner' && nextRole === 'cashier' && state.accounts.filter((a) => a.role === 'owner').length <= 1) {
      showToast('ဆိုင်ရှင်အကောင့် အနည်းဆုံး ၁ ခု ကျန်ရှိရပါမည်', 'warning');
      sel.value = 'owner';
      return;
    }
    const prevRole = acc.role;
    acc.role = nextRole;
    logAudit('role_change', `@${acc.username}: ${prevRole} → ${nextRole}`, 'danger');
    saveState();
    renderAccountsList();
    showToast(`"${acc.fullName}" ၏ ရာထူးကို ${nextRole === 'owner' ? 'Owner' : 'Cashier'} ပြောင်းပြီးပါပြီ`, 'success');
  });

  on($('settings-accounts-list'), 'click', (e) => {
    if (!requireOwner('အကောင့်စီမံခန့်ခွဲခြင်း')) return;
    const target = e.target as HTMLElement;
    const editBtn = target.closest<HTMLButtonElement>('[data-edit-pin-acc]');
    if (editBtn?.dataset.editPinAcc) {
      const acc = state.accounts.find((a) => a.id === editBtn.dataset.editPinAcc);
      if (!acc) return;
      const row = editBtn.closest<HTMLElement>('.acc-row');
      if (!row || row.querySelector('.inline-pin-form')) return;
      const formWrap = document.createElement('div');
      formWrap.className = 'inline-pin-form mt-2 pt-2 border-t border-slate-200 flex items-center gap-1.5 w-full';
      formWrap.innerHTML = `<input type="password" inputmode="numeric" maxlength="12" autocomplete="new-password" placeholder="PIN အသစ် (ဂဏန်း ၆-၁၂ လုံး)" class="flex-1 min-w-0 px-2.5 py-1 bg-white border border-slate-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500" />
        <button type="button" class="btn-save-new-pin px-2.5 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-semibold">သိမ်း</button>
        <button type="button" class="btn-cancel-new-pin px-2 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 text-[11px] font-semibold">ပိတ်</button>`;
      row.classList.add('flex-wrap');
      row.appendChild(formWrap);
      const inp = formWrap.querySelector('input') as HTMLInputElement;
      inp.focus();
      formWrap.querySelector('.btn-cancel-new-pin')?.addEventListener('click', () => formWrap.remove());
      formWrap.querySelector('.btn-save-new-pin')?.addEventListener('click', async () => {
        const newPin = inp.value.trim();
        const strength = validatePinStrength(newPin);
        if (!strength.ok) {
          showToast(strength.reason || 'PIN မခိုင်မာပါ', 'error');
          return;
        }
        const cred = await createPinCredential(newPin);
        acc.pinHash = cred.pinHash;
        acc.pinSalt = cred.pinSalt;
        delete acc.password;
        acc.mustChangePin = false;
        acc.legacyMigrated = false;
        logAudit('pin_change', `@${acc.username} ၏ PIN ကို ပြောင်းလဲသည်`, 'warning');
        saveState({ skipSync: true });
        renderAccountsList();
        showToast(`"${acc.fullName}" အကောင့်၏ PIN ပြောင်းပြီးပါပြီ`, 'success');
      });
      return;
    }
    const delBtn = target.closest<HTMLButtonElement>('[data-del-acc]');
    if (!delBtn?.dataset.delAcc) return;
    const acc = state.accounts.find((a) => a.id === delBtn.dataset.delAcc);
    if (!acc) return;
    if (acc.role === 'owner' && state.accounts.filter((a) => a.role === 'owner').length <= 1) {
      showToast('ဆိုင်ရှင်အကောင့် အနည်းဆုံး ၁ ခု ကျန်ရှိရပါမည်', 'warning');
      return;
    }
    showConfirm('အကောင့်ဖျက်မည်လား?', `"${acc.fullName}" (@${acc.username}) အကောင့်ကို ဖျက်မည်လား?`, () => {
      state.accounts = state.accounts.filter((a) => a.id !== acc.id);
      logAudit('account_delete', `${acc.fullName} (@${acc.username}) ဖျက်လိုက်သည်`, 'danger');
      saveState();
      renderAccountsList();
      showToast('အကောင့်ဖျက်ပြီးပါပြီ', 'info');
    });
  });

  on($('form-shop-settings'), 'submit', (e) => {
    e.preventDefault();
    if (!isOwner()) {
      showToast('ဆိုင်ရှင် (Admin) သာ ပြင်ဆင်နိုင်ပါသည်', 'warning');
      return;
    }
    state.shop.name = $input('set-shop-name').value.trim() || 'မြန်မာ POS';
    state.shop.phone = $input('set-shop-phone').value.trim();
    state.shop.address = $input('set-shop-address').value.trim();
    const footerEl = document.getElementById('set-receipt-footer') as HTMLInputElement | null;
    state.shop.receiptFooter = footerEl?.value.trim() || DEFAULT_RECEIPT_FOOTER;
    saveState();
    updateHeaderAndAlerts();
    if (currentReceiptSaleId && !document.getElementById('modal-receipt')?.classList.contains('hidden')) {
      renderReceiptContent();
    }
    showToast('ဆိုင်အချက်အလက်နှင့် ဘောင်ချာဆက်တင် သိမ်းဆည်းပြီးပါပြီ', 'success');
  });

  // Category Manager (Owner Only)
  on(document.getElementById('form-add-category'), 'submit', (e) => {
    e.preventDefault();
    if (!isOwner()) {
      showToast('ဆိုင်ရှင် (Admin) သာ အမျိုးအစား စီမံနိုင်ပါသည်', 'warning');
      return;
    }
    const nameInput = $input('cat-new-name');
    const name = nameInput.value.trim();
    if (!name) return;
    const existing = getShopCategories();
    if (existing.some((c) => c.toLowerCase() === name.toLowerCase())) {
      showToast('ဤအမျိုးအစား ရှိပြီးသား ဖြစ်နေပါသည်', 'warning');
      return;
    }
    state.categories = [...existing, name];
    saveState();
    nameInput.value = '';
    refreshAllCatalogViews();
    showToast(`"${name}" အမျိုးအစား ထည့်သွင်းပြီးပါပြီ`, 'success');
  });

  on(document.getElementById('settings-categories-list'), 'click', (e) => {
    if (!isOwner()) return;
    const target = e.target as HTMLElement;
    const renameBtn = target.closest<HTMLButtonElement>('[data-rename-cat]');
    if (renameBtn?.dataset.renameCat) {
      const oldCat = renameBtn.dataset.renameCat;
      const row = renameBtn.closest<HTMLElement>('.cat-row');
      if (!row || row.querySelector('.inline-cat-form')) return;
      const wrap = document.createElement('div');
      wrap.className = 'inline-cat-form mt-2 pt-2 border-t border-slate-200 flex items-center gap-1.5 w-full';
      wrap.innerHTML = `<input type="text" maxlength="60" value="${escapeHtml(oldCat)}" class="flex-1 min-w-0 px-2 py-1 bg-white border border-slate-300 rounded-lg text-xs focus:outline-none focus:ring-2 focus:ring-emerald-500" />
        <button type="button" class="btn-save-cat px-2 py-1 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white text-[10px] font-semibold">သိမ်း</button>
        <button type="button" class="btn-cancel-cat px-2 py-1 rounded-lg bg-slate-200 hover:bg-slate-300 text-slate-700 text-[10px] font-semibold">ပိတ်</button>`;
      row.classList.add('flex-wrap');
      row.appendChild(wrap);
      const inp = wrap.querySelector('input') as HTMLInputElement;
      inp.focus();
      inp.select();
      wrap.querySelector('.btn-cancel-cat')?.addEventListener('click', () => wrap.remove());
      wrap.querySelector('.btn-save-cat')?.addEventListener('click', () => {
        const nextName = inp.value.trim();
        if (!nextName) {
          showToast('အမျိုးအစားအမည် ရိုက်ထည့်ပါ', 'error');
          return;
        }
        const res = renameCategory(getShopCategories(), state.products, oldCat, nextName);
        if (!res.changed) {
          wrap.remove();
          return;
        }
        state.categories = res.categories;
        state.products = res.products;
        if (posCategory === oldCat) posCategory = nextName;
        saveState();
        refreshAllCatalogViews();
        showToast(`"${oldCat}" ကို "${nextName}" သို့ ပြောင်းလဲပြီးပါပြီ`, 'success');
      });
      return;
    }

    const delBtn = target.closest<HTMLButtonElement>('[data-del-cat]');
    if (!delBtn?.dataset.delCat) return;
    const targetCat = delBtn.dataset.delCat;
    const count = state.products.filter((p) => (p.category || '').trim() === targetCat).length;
    const msg =
      count > 0
        ? `"${targetCat}" အမျိုးအစားကို ဖျက်ပါက ၎င်းအောက်ရှိ ပစ္စည်း ${count} ခုကို "အထွေထွေ" သို့ ပြောင်းပေးပါမည်။ ဆက်လုပ်မည်လား?`
        : `"${targetCat}" အမျိုးအစားကို ဖျက်မည်လား?`;
    showConfirm('အမျိုးအစားဖျက်မည်လား?', msg, () => {
      const res = deleteCategory(getShopCategories(), state.products, targetCat, 'အထွေထွေ');
      state.categories = res.categories;
      state.products = res.products;
      if (posCategory === targetCat) posCategory = 'အားလုံး';
      saveState();
      refreshAllCatalogViews();
      showToast(`"${targetCat}" အမျိုးအစား ဖျက်ပြီးပါပြီ`, 'info');
    });
  });

  // Quick Items / Product Manager inside modal-backup (Owner Only)
  on(document.getElementById('settings-item-search'), 'input', renderSettingsItems);
  on(document.getElementById('btn-cancel-quick-item'), 'click', () => {
    resetQuickItemForm();
    renderSettingsItems();
  });

  on(document.getElementById('form-quick-item'), 'submit', (e) => {
    e.preventDefault();
    if (!isOwner()) {
      showToast('ဆိုင်ရှင် (Admin) သာ ပစ္စည်းစီမံနိုင်ပါသည်', 'warning');
      return;
    }
    const id = $input('set-item-id').value.trim();
    const name = $input('set-item-name').value.trim();
    const category = ($select('set-item-category').value || 'အထွေထွေ').trim();
    const price = Math.max(0, Number($input('set-item-price').value) || 0);
    const cost = Math.max(0, Number($input('set-item-cost').value) || 0);
    const stock = Math.max(0, Number($input('set-item-stock').value) || 0);
    const barcode = $input('set-item-barcode').value.trim();

    if (!name) {
      showToast('ပစ္စည်းအမည် ရိုက်ထည့်ပါ', 'error');
      return;
    }

    if (id) {
      const existing = state.products.find((p) => p.id === id);
      if (!existing) return;
      const oldPrice = existing.price;
      const oldCost = existing.cost;
      const oldStock = existing.stock;
      existing.name = name;
      existing.category = category;
      existing.price = price;
      existing.cost = cost;
      existing.stock = stock;
      existing.barcode = barcode;
      if (oldPrice !== price || oldCost !== cost) {
        logAudit('price_change', `${name}: ရောင်း ${oldPrice}→${price}, ဝယ် ${oldCost}→${cost}`, 'warning');
      }
      if (oldStock !== stock) {
        logAudit('stock_change', `${name}: လက်ကျန် ${oldStock}→${stock}`, 'warning');
      }
      saveState();
      resetQuickItemForm();
      refreshAllCatalogViews();
      showToast(`"${name}" ပြင်ဆင်ပြီးပါပြီ`, 'success');
    } else {
      const newProd: Product = {
        id: 'p_' + Date.now() + '_' + Math.floor(Math.random() * 1000),
        name,
        category,
        price,
        cost,
        stock,
        lowStock: 5,
        purchaseDate: getTodayStr(),
        barcode,
      };
      state.products.unshift(newProd);
      logAudit('product_create', `${name} (ဈေး ${price}, လက်ကျန် ${stock})`, 'info');
      saveState();
      resetQuickItemForm();
      refreshAllCatalogViews();
      showToast(`"${name}" ပစ္စည်းအသစ် ထည့်သွင်းပြီးပါပြီ`, 'success');
    }
  });

  on(document.getElementById('settings-items-list'), 'click', (e) => {
    if (!isOwner()) return;
    const target = e.target as HTMLElement;
    const editBtn = target.closest<HTMLButtonElement>('[data-quick-edit-prod]');
    if (editBtn?.dataset.quickEditProd) {
      const p = state.products.find((x) => x.id === editBtn.dataset.quickEditProd);
      if (!p) return;
      syncCategoryDropdowns();
      const sel = $select('set-item-category');
      if (p.category && !Array.from(sel.options).some((o) => o.value === p.category)) {
        const opt = document.createElement('option');
        opt.value = p.category;
        opt.textContent = p.category;
        sel.appendChild(opt);
      }
      $input('set-item-id').value = p.id;
      $input('set-item-name').value = p.name;
      sel.value = p.category || sel.options[0]?.value || 'အထွေထွေ';
      $input('set-item-price').value = String(p.price);
      $input('set-item-cost').value = String(p.cost);
      $input('set-item-stock').value = String(p.stock);
      $input('set-item-barcode').value = p.barcode || '';
      const titleEl = document.getElementById('set-item-form-title');
      if (titleEl) titleEl.textContent = `ပြင်ဆင်နေသည်: ${p.name}`;
      const btnEl = document.getElementById('btn-submit-quick-item');
      if (btnEl) btnEl.textContent = 'ပြင်ဆင်မှု သိမ်းမည်';
      document.getElementById('btn-cancel-quick-item')?.classList.remove('hidden');
      renderSettingsItems();
      $input('set-item-name').focus();
      document.getElementById('form-quick-item')?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      return;
    }

    const delBtn = target.closest<HTMLButtonElement>('[data-quick-del-prod]');
    if (!delBtn?.dataset.quickDelProd) return;
    const p = state.products.find((x) => x.id === delBtn.dataset.quickDelProd);
    if (!p) return;
    showConfirm('ပစ္စည်းဖျက်မည်လား?', `"${p.name}" ကို ပစ္စည်းစာရင်းမှ အပြီးတိုင်ဖျက်မည်လား?`, () => {
      state.products = state.products.filter((x) => x.id !== p.id);
      cart = cart.filter((c) => c.productId !== p.id);
      if ($input('set-item-id').value === p.id) resetQuickItemForm();
      saveState();
      refreshAllCatalogViews();
      showToast(`"${p.name}" ဖျက်ပြီးပါပြီ`, 'info');
    });
  });

  // Reset Demo Data Safety Button (Owner Only)
  on(document.getElementById('btn-reset-demo-items'), 'click', () => {
    if (!isOwner()) {
      showToast('ဆိုင်ရှင် (Admin) သာ ရှင်းထုတ်နိုင်ပါသည်', 'warning');
      return;
    }
    if (state.products.length === 0) {
      showToast('ပစ္စည်းစာရင်းသည် အလွတ်ဖြစ်နေပြီးသား ဖြစ်ပါသည်', 'info');
      return;
    }
    showConfirm(
      'နမူနာပစ္စည်းများ အားလုံးရှင်းမည်လား?',
      `လက်ရှိပစ္စည်း ${state.products.length} ခုအားလုံးကို ဖျက်ပြီး အလွတ်မှ ပြန်စပါမည်။ အရောင်းမှတ်တမ်းနှင့် အကောင့်များ မပျက်ပါ။`,
      () => {
        state.products = [];
        cart = [];
        resetQuickItemForm();
        saveState();
        refreshAllCatalogViews();
        showToast('ပစ္စည်းစာရင်းအားလုံး ရှင်းထုတ်ပြီးပါပြီ', 'success');
      },
    );
  });

  on($('btn-export-backup'), 'click', () => {
    if (!requireOwner('Backup ထုတ်ယူခြင်း')) return;
    // Security policy: PINs, hashes, salts, and AI API keys are ALWAYS stripped from exports
    const payload = sanitizeBackupPayload(state, true);
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `myanmar-pos-backup-${getTodayStr()}.json`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
    notifStore = { ...notifStore, lastBackupExportAt: new Date().toISOString() };
    saveNotificationStore(STORAGE_KEY, notifStore);
    logAudit('backup_export', `Backup JSON ထုတ်ယူသည် (ပစ္စည်း ${state.products.length}, အရောင်း ${state.sales.length})`, 'info');
    showToast('လုံခြုံသော Backup ဖိုင် (.json) ထုတ်ပြီးပါပြီ (PIN နှင့် Key မပါ)', 'success');
  });

  on($('backup-file-input'), 'change', (e) => {
    if (!requireOwner('Backup ပြန်သွင်းခြင်း')) return;
    const input = e.target as HTMLInputElement;
    const file = input.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const parsed = JSON.parse(String(ev.target?.result || '')) as Partial<PosState>;
        if (!parsed || !Array.isArray(parsed.products) || !Array.isArray(parsed.sales)) {
          showToast('Backup ဖိုင်ပုံစံ မမှန်ကန်ပါ', 'error');
          return;
        }
        const incomingShop = parsed.shop?.name || 'အမည်မသိဆိုင်';
        showConfirm(
          'Backup ဒေတာဖြင့် အစားထိုးမည်လား?',
          `"${incomingShop}" Backup ဖိုင် (ပစ္စည်း ${parsed.products.length} ခု၊ အရောင်း ${parsed.sales.length} ခု) ဖြင့် လက်ရှိဒေတာများကို အစားထိုးပါမည်။ (လက်ရှိစက်ပေါ်ရှိ PIN နှင့် AI Key များကို ဆက်လက်ထိန်းသိမ်းထားပါမည်)`,
          () => {
            const prevAccounts = Array.isArray(state.accounts) ? state.accounts.slice() : [];
            state = hydrateState(parsed);
            state.aiConfig.apiKey = '';
            state.accounts = restoreAccountsPreservingPins(
              state.accounts,
              prevAccounts,
              createDefaultAccounts(),
            );
            cart = [];
            logAudit('backup_import', `Backup "${incomingShop}" ပြန်သွင်းသည် (ပစ္စည်း ${state.products.length}, အရောင်း ${state.sales.length})`, 'warning');
            saveState({ syncNow: true });
            applyTheme(state.theme, false);
            closeModal('modal-backup');
            renderAll();
            showToast('Backup ဒေတာများ ပြန်သွင်းပြီးပါပြီ', 'success');
          },
        );
      } catch {
        showToast('JSON ဖိုင် ဖတ်၍မရပါ', 'error');
      }
    };
    reader.readAsText(file);
    input.value = '';
  });

  // Supabase Backup & Real-Time Events (Owner Only)
  on(document.getElementById('btn-sb-advanced-toggle'), 'click', () => {
    const panel = document.getElementById('sb-advanced-panel');
    const btn = document.getElementById('btn-sb-advanced-toggle');
    const chev = document.getElementById('sb-advanced-chevron');
    if (!panel || !btn) return;
    const willOpen = panel.classList.contains('hidden');
    panel.classList.toggle('hidden', !willOpen);
    btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (chev) chev.classList.toggle('rotate-180', willOpen);
  });
  on($('btn-sb-toggle-key'), 'click', () => {
    if (!requireOwner('Supabase Key ကြည့်ရှုခြင်း')) return;
    const inp = $input('sb-anon-key-input');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });
  on($('btn-sb-save-cfg'), 'click', () => {
    if (!requireOwner('Supabase ဆက်တင်သိမ်းဆည်းခြင်း')) return;
    const url = $input('sb-url-input').value.trim().replace(/\/+$/, '');
    const anonKey = $input('sb-anon-key-input').value.trim();
    if (!url.startsWith('https://')) {
      setSbFeedback('URL သည် https:// ဖြင့် စရပါမည်', 'error');
      return;
    }
    if (isForbiddenSupabaseKey(anonKey)) {
      setSbFeedback('service_role / secret key ကို လုံးဝ မထည့်ပါနှင့်။ Anon / Publishable key သာ သုံးပါ။', 'error');
      return;
    }
    saveSbConfig({ url, anonKey });
    renderSupabaseUI();
    void realtimeSync.connect();
    setSbFeedback(
      anonKey
        ? 'Supabase ချိတ်ဆက်မှု အချက်အလက် သိမ်းဆည်းပြီးပါပြီ'
        : 'URL သိမ်းပြီးပါပြီ (Anon Public Key ဆက်ထည့်ပါ)',
      anonKey ? 'success' : 'info',
    );
  });
  on(document.getElementById('sb-autosync-toggle'), 'change', (e) => {
    if (!requireOwner('Auto-Sync ပြောင်းလဲခြင်း')) {
      renderSupabaseUI();
      return;
    }
    const enabled = (e.target as HTMLInputElement).checked;
    saveSbConfig({ autoSync: enabled });
    if (enabled) {
      void realtimeSync.connect();
      showToast('Real-Time Auto-Sync ဖွင့်ပြီးပါပြီ', 'success');
    } else {
      realtimeSync.disconnect();
      showToast('Real-Time Auto-Sync ပိတ်ပြီးပါပြီ (Manual Backup သာသုံးမည်)', 'info');
    }
    renderSupabaseUI();
  });
  on($('btn-sb-copy-sql'), 'click', () => {
    if (!requireOwner('SQL Setup ကူးယူခြင်း')) return;
    copyTextSafe(SB_SETUP_SQL, () => {
      setSbFeedback('SQL Setup ကုဒ်ကို ကူးယူပြီးပါပြီ (Supabase SQL Editor တွင် Run ပါ)', 'success');
      showToast('SQL Setup ကုဒ် ကူးယူပြီးပါပြီ', 'success');
    });
  });
  on($('btn-sb-signin'), 'click', async () => {
    if (!requireOwner('Cloud အကောင့်ဝင်ခြင်း')) return;
    const email = $input('sb-email-input').value.trim();
    const password = $input('sb-pass-input').value;
    if (!email || !password) {
      setSbFeedback('အီးမေးလ်နှင့် လျှို့ဝှက်နံပါတ် ထည့်ပါ', 'error');
      return;
    }
    try {
      setSbFeedback('Cloud အကောင့် ဝင်ရောက်နေပါသည်...', 'info');
      const data = await sbAuthRequest('/auth/v1/token?grant_type=password', { email, password });
      saveSbSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
        user: data.user,
        last_backup_at: null,
      });
      renderSupabaseUI();
      void realtimeSync.connect();
      setSbFeedback('Cloud အကောင့် ဝင်ရောက်ပြီး Real-Time Sync ချိတ်ဆက်ပြီးပါပြီ', 'success');
      showToast('Supabase Cloud အကောင့် ဝင်ပြီးပါပြီ', 'success');
    } catch (err) {
      setSbFeedback(`ဝင်၍မရပါ: ${err instanceof Error ? err.message : 'Error'}`, 'error');
    }
  });
  on($('btn-sb-signup'), 'click', async () => {
    if (!requireOwner('Cloud အကောင့်ဖွင့်ခြင်း')) return;
    const email = $input('sb-email-input').value.trim();
    const password = $input('sb-pass-input').value;
    if (!email || password.length < 6) {
      setSbFeedback('အီးမေးလ်နှင့် အနည်းဆုံး ၆ လုံးပါ လျှို့ဝှက်နံပါတ် ထည့်ပါ', 'error');
      return;
    }
    try {
      setSbFeedback('Cloud အကောင့်အသစ် ဖွင့်နေပါသည်...', 'info');
      const data = await sbAuthRequest('/auth/v1/signup', { email, password });
      if (data.access_token && data.user) {
        saveSbSession({
          access_token: data.access_token,
          refresh_token: data.refresh_token,
          expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
          user: data.user,
          last_backup_at: null,
        });
        renderSupabaseUI();
        void realtimeSync.connect();
        setSbFeedback('အကောင့်အသစ် ဖွင့်ပြီး ချိတ်ဆက်ပြီးပါပြီ', 'success');
      } else {
        setSbFeedback('အကောင့်ဖွင့်ပြီးပါပြီ! အီးမေးလ်ထဲမှ အတည်ပြုလင့်ခ်ကို နှိပ်ပြီးနောက် ပြန်ဝင်ပါ', 'success');
      }
    } catch (err) {
      setSbFeedback(`အကောင့်ဖွင့်၍မရပါ: ${err instanceof Error ? err.message : 'Error'}`, 'error');
    }
  });
  on($('btn-sb-signout'), 'click', async () => {
    if (!requireOwner('Cloud အကောင့်ထွက်ခြင်း')) return;
    try {
      const cfg = getSbConfig();
      const sess = getSbSession();
      if (cfg.url && cfg.anonKey && sess && sess.access_token) {
        await fetch(`${cfg.url}/auth/v1/logout`, {
          method: 'POST',
          headers: { apikey: cfg.anonKey, Authorization: `Bearer ${sess.access_token}` },
        }).catch(() => {});
      }
    } catch {
      // Ignore logout network failure
    }
    realtimeSync.disconnect();
    saveSbSession(null);
    renderSupabaseUI();
    setSbFeedback('Cloud အကောင့်မှ ထွက်ပြီးပါပြီ', 'info');
  });
  on($('btn-sb-upload'), 'click', async () => {
    if (!requireOwner('Cloud Backup တင်ခြင်း')) return;
    try {
      setSbFeedback('Cloud ပေါ်သို့ Backup တင်နေပါသည်...', 'info');
      await sbPushBackup(state, deviceId);
      renderSupabaseUI();
      logAudit('backup_export', 'Supabase Cloud Backup တင်သည်', 'info');
      setSbFeedback('Online Backup အောင်မြင်စွာ တင်ပြီးပါပြီ!', 'success');
      showToast('Cloud Backup တင်ပြီးပါပြီ', 'success');
    } catch (err) {
      setSbFeedback(`Backup တင်၍မရပါ: ${err instanceof Error ? err.message : 'Error'}`, 'error');
    }
  });
  on($('btn-sb-download'), 'click', async () => {
    if (!requireOwner('Cloud Backup ပြန်ယူခြင်း')) return;
    try {
      setSbFeedback('Cloud မှ Backup ပြန်ယူနေပါသည်...', 'info');
      const pulled = await sbPullBackup();
      if (!pulled.payload) {
        setSbFeedback('ဤအကောင့်တွင် သိမ်းထားသော Cloud Backup မရှိသေးပါ', 'info');
        return;
      }
      if (!Array.isArray(pulled.payload.products) || !Array.isArray(pulled.payload.sales)) {
        throw new Error('Cloud Backup ဒေတာပုံစံ မမှန်ကန်ပါ');
      }
      const prevAccounts = Array.isArray(state.accounts) ? state.accounts.slice() : [];
      state = hydrateState(pulled.payload);
      state.aiConfig.apiKey = '';
      state.accounts = restoreAccountsPreservingPins(
        state.accounts,
        prevAccounts,
        createDefaultAccounts(),
      );
      cart = [];
      saveLocalOnly();
      pulled.session.last_backup_at = pulled.updatedAt || new Date().toISOString();
      saveSbSession(pulled.session);
      logAudit('backup_import', 'Supabase Cloud Backup ပြန်ယူသည်', 'warning');
      applyTheme(state.theme, false);
      renderSupabaseUI();
      renderAll();
      setSbFeedback('Cloud Backup ဒေတာများ အောင်မြင်စွာ ပြန်သွင်းပြီးပါပြီ!', 'success');
      showToast('Cloud မှ ဒေတာပြန်ယူပြီးပါပြီ', 'success');
    } catch (err) {
      setSbFeedback(`ပြန်ယူ၍မရပါ: ${err instanceof Error ? err.message : 'Error'}`, 'error');
    }
  });

  // Cloud Login screen
  on($('btn-login-sb-cfg-toggle'), 'click', () => {
    const box = $('login-sb-key-box');
    const btn = $('btn-login-sb-cfg-toggle');
    const chev = document.getElementById('login-sb-chevron');
    const willOpen = box.classList.contains('hidden');
    box.classList.toggle('hidden', !willOpen);
    btn.setAttribute('aria-expanded', willOpen ? 'true' : 'false');
    if (chev) chev.classList.toggle('rotate-180', willOpen);
    const cfg = getSbConfig();
    const urlInp = document.getElementById('login-sb-url-input') as HTMLInputElement | null;
    if (urlInp) urlInp.value = cfg.url || SUPABASE_DEFAULT_URL;
    $input('login-sb-anon-key').value = cfg.anonKey || '';
  });
  on($('btn-login-sb-save-key'), 'click', () => {
    const urlInp = document.getElementById('login-sb-url-input') as HTMLInputElement | null;
    const url = (urlInp?.value || '').trim().replace(/\/+$/, '') || getSbConfig().url || SUPABASE_DEFAULT_URL;
    const anonKey = $input('login-sb-anon-key').value.trim();
    if (!url.startsWith('https://')) {
      setLoginCloudMsg('Supabase URL သည် https:// ဖြင့် စရပါမည်', 'error');
      return;
    }
    if (isForbiddenSupabaseKey(anonKey)) {
      setLoginCloudMsg('service_role / secret key ကို လုံးဝ မထည့်ပါနှင့်။ Anon / Publishable key သာ သုံးပါ။', 'error');
      return;
    }
    saveSbConfig({ url, anonKey });
    renderSupabaseUI();
    setLoginCloudMsg(
      anonKey ? 'Anon Public Key သိမ်းပြီးပါပြီ — အခု အကောင့်ဝင်နိုင်ပါပြီ' : 'Anon Public Key ထည့်ပေးပါ',
      anonKey ? 'success' : 'error',
    );
  });
  on($('btn-toggle-cloud-pw'), 'click', () => {
    const inp = $input('login-cloud-password');
    inp.type = inp.type === 'password' ? 'text' : 'password';
  });
  on($('btn-login-cloud-signin'), 'click', async () => {
    const email = $input('login-cloud-email').value.trim();
    const password = $input('login-cloud-password').value;
    const autoRestore = $input('chk-cloud-auto-restore').checked;
    if (!email || !password) {
      setLoginCloudMsg('အီးမေးလ်နှင့် လျှို့ဝှက်နံပါတ် ထည့်ပါ', 'error');
      return;
    }
    if (!getSbConfig().anonKey) {
      $('login-sb-key-box').classList.remove('hidden');
      setLoginCloudMsg('Supabase Anon Public Key အရင်ထည့်ပြီး သိမ်းပါ', 'error');
      return;
    }
    try {
      setLoginCloudMsg('Cloud အကောင့် စစ်ဆေးနေပါသည်...', 'info');
      const data = await sbAuthRequest('/auth/v1/token?grant_type=password', { email, password });
      saveSbSession({
        access_token: data.access_token,
        refresh_token: data.refresh_token,
        expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
        user: data.user,
        last_backup_at: null,
      });
      setLoginCloudMsg('အောင်မြင်ပါသည်! ဆိုင်စာရင်း ဖွင့်နေပါသည်...', 'success');
      await enterAppWithCloudUser(data.user, autoRestore);
    } catch (err) {
      setLoginCloudMsg(`ဝင်၍မရပါ: ${err instanceof Error ? err.message : 'Error'}`, 'error');
    }
  });
  on($('btn-login-cloud-signup'), 'click', async () => {
    const email = $input('login-cloud-email').value.trim();
    const password = $input('login-cloud-password').value;
    if (!email || password.length < 6) {
      setLoginCloudMsg('အီးမေးလ်နှင့် အနည်းဆုံး ၆ လုံးပါ လျှို့ဝှက်နံပါတ် ထည့်ပါ', 'error');
      return;
    }
    if (!getSbConfig().anonKey) {
      $('login-sb-key-box').classList.remove('hidden');
      setLoginCloudMsg('Supabase Anon Public Key အရင်ထည့်ပြီး သိမ်းပါ', 'error');
      return;
    }
    try {
      setLoginCloudMsg('Cloud အကောင့်အသစ် ဖွင့်နေပါသည်...', 'info');
      const data = await sbAuthRequest('/auth/v1/signup', { email, password });
      if (data.access_token && data.user) {
        saveSbSession({
          access_token: data.access_token,
          refresh_token: data.refresh_token,
          expires_at: data.expires_at || Math.floor(Date.now() / 1000) + (data.expires_in || 3600),
          user: data.user,
          last_backup_at: null,
        });
        await enterAppWithCloudUser(data.user, false);
      } else {
        setLoginCloudMsg(
          'အကောင့်ဖွင့်ပြီးပါပြီ! အီးမေးလ်ထဲက အတည်ပြုလင့်ခ်ကို နှိပ်ပြီးနောက် ပြန်ဝင်ပါ',
          'success',
        );
      }
    } catch (err) {
      setLoginCloudMsg(`အကောင့်ဖွင့်၍မရပါ: ${err instanceof Error ? err.message : 'Error'}`, 'error');
    }
  });
  on($('btn-login-cloud-reset'), 'click', async () => {
    const email = $input('login-cloud-email').value.trim();
    if (!email) {
      setLoginCloudMsg('စကားဝှက်ပြန်ယူရန် အီးမေးလ် အရင်ထည့်ပါ', 'error');
      return;
    }
    if (!getSbConfig().anonKey) {
      $('login-sb-key-box').classList.remove('hidden');
      setLoginCloudMsg('Supabase Anon Public Key အရင်ထည့်ပြီး သိမ်းပါ', 'error');
      return;
    }
    try {
      await sbAuthRequest('/auth/v1/recover', { email });
      setLoginCloudMsg('စကားဝှက်ပြင်ဆင်ရန် လင့်ခ်ကို အီးမေးလ်ထဲ ပို့ပေးလိုက်ပါပြီ', 'success');
    } catch (err) {
      setLoginCloudMsg(`ပို့၍မရပါ: ${err instanceof Error ? err.message : 'Error'}`, 'error');
    }
  });

  // Confirm Dialog
  on($('btn-confirm-cancel'), 'click', () => {
    confirmCallback = null;
    closeModal('modal-confirm');
  });
  on($('btn-confirm-ok'), 'click', () => {
    const cb = confirmCallback;
    confirmCallback = null;
    closeModal('modal-confirm');
    if (typeof cb === 'function') cb();
  });

  // Mobile sticky cart scroll
  on($('btn-mobile-goto-cart'), 'click', () => {
    document.getElementById('pos-cart-panel')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  });

  // Onboarding dismiss
  on($('btn-dismiss-onboarding'), 'click', () => {
    state.onboardingDismissed = true;
    saveState();
    $('onboarding-banner').classList.add('hidden');
  });

  // Live cost vs price margin warning
  const checkMarginWarn = () => {
    const c = Number($input('prod-cost').value) || 0;
    const p = Number($input('prod-price').value) || 0;
    $('prod-margin-warning').classList.toggle('hidden', !(p > 0 && c > 0 && p < c));
  };
  on($('prod-cost'), 'input', checkMarginWarn);
  on($('prod-price'), 'input', checkMarginWarn);

  // Keyboard shortcuts
  on(document, 'keydown', (e) => {
    const ke = e as KeyboardEvent;
    if (ke.key === 'Escape') {
      [
        'modal-confirm', 'modal-product', 'modal-excel', 'modal-receipt',
        'modal-barcode', 'modal-backup', 'modal-theme', 'modal-ai',
        'modal-held', 'modal-qr', 'modal-shift', 'modal-credit',
        'modal-expenses', 'modal-stock-adj', 'modal-purchases',
        'modal-batches', 'modal-return', 'modal-reorder', 'modal-notifications',
        'modal-icon-style-public',
      ].forEach(closeModal);
    } else if (
      ke.key === '/' &&
      activeTab === 'pos' &&
      currentUser &&
      !['INPUT', 'TEXTAREA', 'SELECT'].includes((document.activeElement?.tagName || '').toUpperCase())
    ) {
      ke.preventDefault();
      $input('pos-search').focus();
    }
  });

  // ==================== INIT ====================
  $input('report-date-input').value = TODAY;
  $input('report-month-input').value = TODAY.slice(0, 7);
  $input('report-year-input').value = TODAY.slice(0, 4);

  if (!state.onboardingDismissed) {
    $('onboarding-banner').classList.remove('hidden');
  }
  try {
    const savedUid = localStorage.getItem(SESSION_KEY);
    if (savedUid) {
      const foundAcc = state.accounts.find((a) => a.id === savedUid);
      if (foundAcc) currentUser = foundAcc;
    }
  } catch {
    // Ignore storage error
  }

  applyIconStyle(iconStyle, false);
  applyTheme(state.theme || 'emerald', false);
  updateAuthUI();
  if (canShowPosShell()) {
    switchTab('pos');
  }
  renderSupabaseUI();
  if (getSbSession()) {
    void realtimeSync.connect();
  }

  return () => {
    disposed = true;
    if (lockoutTimerId !== null) {
      window.clearInterval(lockoutTimerId);
      lockoutTimerId = null;
    }
    stopCameraScanner();
    realtimeSync.disconnect();
    if (paymentChartInstance) paymentChartInstance.destroy();
    if (productChartInstance) productChartInstance.destroy();
    if (yearlyChartInstance) yearlyChartInstance.destroy();
    cleanups.forEach((fn) => fn());
  };
}
