export interface ProductBatch {
  id: string;
  code: string;
  qty: number;
  expiryDate: string;
}

export interface Product {
  id: string;
  name: string;
  category: string;
  icon?: string;
  image?: string;
  cost: number;
  price: number;
  stock: number;
  lowStock: number;
  unitName?: string;
  wholesalePrice?: number;
  packName?: string;
  packSize?: number;
  packPrice?: number;
  purchaseDate?: string;
  expiryDate?: string;
  barcode?: string;
  batches?: ProductBatch[];
}

export interface CartItem {
  productId: string;
  qty: number;
  unitMode?: 'base' | 'pack';
}

export interface DetailedCartItem {
  productId: string;
  name: string;
  category: string;
  icon: string;
  image: string;
  price: number;
  cost: number;
  qty: number;
  unitMode: 'base' | 'pack';
  baseUnitsUsed: number;
  hasPack: boolean;
  packLabel: string;
  lineTotal: number;
}

export interface SplitDetails {
  cash: number;
  digitalMethod: string;
  digitalAmount: number;
}

export type PaymentMethod = 'Cash' | 'KPay' | 'WavePay' | 'Split' | 'Credit';

export interface Sale {
  id: string;
  invoiceNo: string;
  date: string;
  timestamp: string;
  items: DetailedCartItem[];
  subtotal: number;
  discount: number;
  total: number;
  totalCost: number;
  profit: number;
  paymentMethod: PaymentMethod;
  paymentRef?: string;
  splitDetails?: SplitDetails | null;
  creditCustomerId?: string | null;
  creditCustomerName?: string;
  creditDownPayment?: number;
  received: number;
  change: number;
  cashierName?: string;
  status: 'completed' | 'voided';
}

export interface Account {
  id: string;
  username: string;
  password?: string;
  pinHash?: string;
  pinSalt?: string;
  mustChangePin?: boolean;
  legacyMigrated?: boolean;
  fullName: string;
  role: 'owner' | 'cashier';
  cloudUid?: string;
}

export interface ShopInfo {
  name: string;
  phone: string;
  address: string;
  receiptFooter?: string;
}

export interface AiConfig {
  provider: 'gemini' | 'openai';
  model: string;
  apiKey: string;
}

export interface AiChatMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface QrPayments {
  mmqr: string;
  kpay: string;
  wavepay: string;
  kpayPhone: string;
  wavePhone: string;
}

export interface HeldBill {
  id: string;
  label: string;
  timestamp: string;
  cart: CartItem[];
  discountValue: string;
  discountType: 'ks' | 'pct';
  total: number;
  units: number;
}

export interface Expense {
  id: string;
  date: string;
  category: string;
  amount: number;
  note: string;
}

export interface StockAdjustment {
  id: string;
  date: string;
  productId: string;
  productName: string;
  type: 'damage' | 'expired' | 'lost' | 'restock';
  qty: number;
  note: string;
}

export interface PurchaseOrder {
  id: string;
  date: string;
  supplierName: string;
  supplierPhone: string;
  productId: string;
  productName: string;
  qty: number;
  unitCost: number;
  totalCost: number;
  paidAmount: number;
  dueAmount: number;
}

export interface Supplier {
  id: string;
  name: string;
  phone: string;
}

export interface CashMove {
  type: 'in' | 'out';
  amount: number;
  note: string;
  timestamp: string;
}

export interface ShiftRecord {
  id: string;
  openedAt: string;
  openingCash: number;
  cashierName: string;
  moves: CashMove[];
  closedAt?: string;
  closedDate?: string;
  expectedCash?: number;
  actualCash?: number;
}

export interface CustomerHistoryEntry {
  date: string;
  type: 'debt' | 'repay';
  amount: number;
  note: string;
}

export interface Customer {
  id: string;
  name: string;
  phone: string;
  balance: number;
  history: CustomerHistoryEntry[];
}

export interface PosState {
  shop: ShopInfo;
  theme: string;
  aiConfig: AiConfig;
  aiChatHistory?: AiChatMessage[];
  accounts: Account[];
  qrPayments: QrPayments;
  heldBills: HeldBill[];
  expenses: Expense[];
  stockAdjustments: StockAdjustment[];
  purchases: PurchaseOrder[];
  suppliers: Supplier[];
  activeShift: ShiftRecord | null;
  shifts: ShiftRecord[];
  customers: Customer[];
  categories?: string[];
  products: Product[];
  sales: Sale[];
  savedCart?: CartItem[];
  onboardingDismissed?: boolean;
  _syncMeta?: {
    deviceId?: string;
    updatedAt?: string;
  };
}

export interface ThemeDef {
  id: string;
  name: string;
  sub: string;
  accent: string;
  bg: string;
  dark: boolean;
}

export interface SupabaseConfig {
  url: string;
  anonKey: string;
  autoSync?: boolean;
}

export interface SupabaseSession {
  access_token: string;
  refresh_token: string;
  expires_at: number;
  user: {
    id: string;
    email?: string;
  };
  last_backup_at: string | null;
}

export type CloudSyncStatus =
  | 'disconnected'
  | 'offline'
  | 'synced'
  | 'syncing'
  | 'pending'
  | 'error';
