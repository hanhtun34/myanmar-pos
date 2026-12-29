import { addDaysStr, getTodayStr } from './posCore';
import type { Account, PosState, Product, ThemeDef } from './posTypes';

export const THEMES: ThemeDef[] = [
  { id: 'emerald', name: 'မြစိမ်းရောင်', sub: 'Emerald Light', accent: '#059669', bg: '#f8fafc', dark: false },
  { id: 'royal-blue', name: 'နီလာပြာ', sub: 'Royal Blue', accent: '#2563eb', bg: '#f1f5f9', dark: false },
  { id: 'warm-amber', name: 'ရွှေဝါရောင်', sub: 'Warm Amber', accent: '#d97706', bg: '#fdfbf7', dark: false },
  { id: 'rose-ruby', name: 'ပတ္တမြားနီ', sub: 'Rose Ruby', accent: '#e11d48', bg: '#fdf8f9', dark: false },
  { id: 'violet-indigo', name: 'ခရမ်းပြာ', sub: 'Violet Indigo', accent: '#7c3aed', bg: '#f8f7ff', dark: false },
  { id: 'teal-ocean', name: 'စိမ်းပြာ', sub: 'Teal Ocean', accent: '#0d9488', bg: '#f3faf9', dark: false },
  { id: 'dark-midnight', name: 'ညအမှောင်', sub: 'Midnight Dark', accent: '#10b981', bg: '#0f172a', dark: true },
  { id: 'dark-gold', name: 'အနက်ရွှေ', sub: 'Obsidian Gold', accent: '#f59e0b', bg: '#111111', dark: true },
];

export const DEFAULT_RECEIPT_FOOTER = 'ဝယ်ယူအားပေးမှုအတွက် ကျေးဇူးတင်ပါသည်။';

export const DEFAULT_CATEGORIES: string[] = [
  'ကော်ဖီ/လက်ဖက်ရည်',
  'အချိုရည်',
  'ခေါက်ဆွဲခြောက်',
  'မုန့်နှင့် စားသောက်ကုန်',
  'လူသုံးကုန်',
];

export function createDefaultProducts(): Product[] {
  const TODAY = getTodayStr();
  return [
    { id: 'p1', name: 'Sunday 3-in-1 ကော်ဖီ (၁ ထုပ်)', category: 'ကော်ဖီ/လက်ဖက်ရည်', cost: 4200, price: 5000, stock: 24, lowStock: 5, purchaseDate: addDaysStr(TODAY, -20), expiryDate: addDaysStr(TODAY, 180), barcode: '8851001' },
    { id: 'p2', name: 'Premier 3-in-1 ကော်ဖီ (၁ ထုပ်)', category: 'ကော်ဖီ/လက်ဖက်ရည်', cost: 5200, price: 6200, stock: 16, lowStock: 5, purchaseDate: addDaysStr(TODAY, -15), expiryDate: addDaysStr(TODAY, 210), barcode: '8851002' },
    { id: 'p3', name: 'Alpine သောက်ရေသန့် (1L)', category: 'အချိုရည်', cost: 550, price: 800, stock: 45, lowStock: 10, purchaseDate: addDaysStr(TODAY, -5), expiryDate: addDaysStr(TODAY, 300), barcode: '8851003' },
    { id: 'p4', name: 'Shark အားဖြည့်အချိုရည် (250ml)', category: 'အချိုရည်', cost: 1100, price: 1500, stock: 30, lowStock: 6, purchaseDate: addDaysStr(TODAY, -12), expiryDate: addDaysStr(TODAY, 150), barcode: '8851004' },
    { id: 'p5', name: 'Max+ လိမ္မော်အချိုရည် (350ml)', category: 'အချိုရည်', cost: 750, price: 1000, stock: 4, lowStock: 5, purchaseDate: addDaysStr(TODAY, -18), expiryDate: addDaysStr(TODAY, 90), barcode: '8851005' },
    { id: 'p6', name: 'Royal-D ဓာတ်ဆားအချိုရည်', category: 'အချိုရည်', cost: 900, price: 1200, stock: 18, lowStock: 5, purchaseDate: addDaysStr(TODAY, -10), expiryDate: addDaysStr(TODAY, 140), barcode: '8851006' },
    { id: 'p7', name: 'YumYum ကြက်သားခေါက်ဆွဲခြောက်', category: 'ခေါက်ဆွဲခြောက်', cost: 550, price: 750, stock: 38, lowStock: 8, purchaseDate: addDaysStr(TODAY, -25), expiryDate: addDaysStr(TODAY, 120), barcode: '8851007' },
    { id: 'p8', name: 'Mama တုန်ယမ်းခေါက်ဆွဲခြောက်', category: 'ခေါက်ဆွဲခြောက်', cost: 650, price: 900, stock: 3, lowStock: 5, purchaseDate: addDaysStr(TODAY, -30), expiryDate: addDaysStr(TODAY, 100), barcode: '8851008' },
    { id: 'p9', name: 'Meiji နို့ချို (200ml)', category: 'မုန့်နှင့် စားသောက်ကုန်', cost: 1300, price: 1700, stock: 12, lowStock: 5, purchaseDate: addDaysStr(TODAY, -7), expiryDate: addDaysStr(TODAY, 12), barcode: '8851009' },
    { id: 'p10', name: 'Good Morning ပေါင်မုန့်ထုပ်', category: 'မုန့်နှင့် စားသောက်ကုန်', cost: 1600, price: 2200, stock: 6, lowStock: 5, purchaseDate: addDaysStr(TODAY, -4), expiryDate: addDaysStr(TODAY, -2), barcode: '8851010' },
    { id: 'p11', name: 'Oreo ချောကလက်ဘီစကစ်', category: 'မုန့်နှင့် စားသောက်ကုန်', cost: 1400, price: 1900, stock: 19, lowStock: 5, purchaseDate: addDaysStr(TODAY, -14), expiryDate: addDaysStr(TODAY, 22), barcode: '8851011' },
    { id: 'p12', name: 'Lifebuoy ကိုယ်တိုက်ဆပ်ပြာ', category: 'လူသုံးကုန်', cost: 1200, price: 1600, stock: 22, lowStock: 5, purchaseDate: addDaysStr(TODAY, -40), expiryDate: addDaysStr(TODAY, 400), barcode: '8851012' },
    { id: 'p13', name: 'Colgate သွားတိုက်ဆေး (75g)', category: 'လူသုံးကုန်', cost: 2100, price: 2800, stock: 14, lowStock: 5, purchaseDate: addDaysStr(TODAY, -35), expiryDate: addDaysStr(TODAY, 360), barcode: '8851013' },
    { id: 'p14', name: 'Sunsilk ခေါင်းလျှော်ရည် (160ml)', category: 'လူသုံးကုန်', cost: 3400, price: 4300, stock: 9, lowStock: 4, purchaseDate: addDaysStr(TODAY, -22), expiryDate: addDaysStr(TODAY, 320), barcode: '8851014' },
  ];
}

export function createDefaultAccounts(): Account[] {
  return [];
}

export function createDefaultState(): PosState {
  return {
    shop: {
      name: 'ရွှေမိသားစု မီနီမတ်',
      phone: '09-790001234',
      address: 'ရန်ကုန်မြို့',
      receiptFooter: DEFAULT_RECEIPT_FOOTER,
    },
    theme: 'emerald',
    aiConfig: {
      provider: 'gemini',
      model: 'gemini-2.5-flash',
      apiKey: '',
    },
    accounts: createDefaultAccounts(),
    qrPayments: {
      mmqr: '',
      kpay: '',
      wavepay: '',
      kpayPhone: '',
      wavePhone: '',
    },
    heldBills: [],
    expenses: [],
    stockAdjustments: [],
    purchases: [],
    suppliers: [],
    activeShift: null,
    shifts: [],
    customers: [
      { id: 'c_1', name: 'ဦးမောင်မောင်', phone: '09-450011223', balance: 0, history: [] },
      { id: 'c_2', name: 'ဒေါ်စုစု', phone: '09-780022334', balance: 0, history: [] },
    ],
    categories: DEFAULT_CATEGORIES.slice(),
    products: createDefaultProducts(),
    sales: [],
  };
}

export interface PremiumIconDef {
  label: string;
  grad: string;
  shadow: string;
  svg: string;
}

export const PREMIUM_ICONS: Record<string, PremiumIconDef> = {
  coffee: {
    label: 'ကော်ဖီ',
    grad: 'linear-gradient(135deg, #fef3c7 0%, #f59e0b 100%)',
    shadow: 'rgba(217, 119, 6, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M4 9.5C4 8.67 4.67 8 5.5 8H16.5C17.33 8 18 8.67 18 9.5V14C18 17.31 15.31 20 12 20H10C6.69 20 4 17.31 4 14V9.5Z" fill="#78350F"/><path d="M5.5 8H16.5C17.33 8 18 8.67 18 9.5V11H4V9.5C4 8.67 4.67 8 5.5 8Z" fill="#B45309"/><path d="M18 10H19.5C20.88 10 22 11.12 22 12.5C22 13.88 20.88 15 19.5 15H18" stroke="#78350F" stroke-width="2" stroke-linecap="round"/><path d="M8 5.5C8 4.4 9 4.4 9 3.2M11.5 5.5C11.5 4.4 12.5 4.4 12.5 3.2M15 5.5C15 4.4 16 4.4 16 3.2" stroke="#FFFFFF" stroke-width="1.7" stroke-linecap="round"/><ellipse cx="11" cy="21" rx="7" ry="1.2" fill="#78350F" fill-opacity="0.25"/></svg>`,
  },
  'cup-soda': {
    label: 'အချိုရည်',
    grad: 'linear-gradient(135deg, #e0f2fe 0%, #0284c7 100%)',
    shadow: 'rgba(2, 132, 199, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M14 3L12.5 8" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/><path d="M14 3H17" stroke="#FFFFFF" stroke-width="2" stroke-linecap="round"/><rect x="6" y="7" width="12" height="2.4" rx="1.2" fill="#FFFFFF"/><path d="M7.2 9.4H16.8L15.6 20C15.5 20.8 14.8 21.4 14 21.4H10C9.2 21.4 8.5 20.8 8.4 20L7.2 9.4Z" fill="#0369A1"/><path d="M7.9 13.5H16.1L15.6 18.2C15.5 18.9 14.9 19.5 14.1 19.5H9.9C9.1 19.5 8.5 18.9 8.4 18.2L7.9 13.5Z" fill="#38BDF8"/><circle cx="10.5" cy="15.5" r="1" fill="#FFFFFF" fill-opacity="0.85"/><circle cx="13.5" cy="17.2" r="0.8" fill="#FFFFFF" fill-opacity="0.75"/></svg>`,
  },
  droplets: {
    label: 'ရေသန့်',
    grad: 'linear-gradient(135deg, #cffafe 0%, #06b6d4 100%)',
    shadow: 'rgba(6, 182, 212, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M12 2.8C12 2.8 5.5 10.2 5.5 14.8C5.5 18.4 8.4 21.2 12 21.2C15.6 21.2 18.5 18.4 18.5 14.8C18.5 10.2 12 2.8 12 2.8Z" fill="#0E7490"/><path d="M12 4.5C12 4.5 7 10.6 7 14.6C7 17.4 9.2 19.6 12 19.6C14.8 19.6 17 17.4 17 14.6C17 10.6 12 4.5 12 4.5Z" fill="#22D3EE"/><path d="M9.5 14.8C9.5 16.4 10.6 17.5 12 17.5" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round"/></svg>`,
  },
  utensils: {
    label: 'ခေါက်ဆွဲ',
    grad: 'linear-gradient(135deg, #ffedd5 0%, #ea580c 100%)',
    shadow: 'rgba(234, 88, 12, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M13 5L20 3.5M13.5 7.5L20.5 6.8" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round"/><path d="M4 11.5H20C20 16.2 16.4 19.5 12 19.5C7.6 19.5 4 16.2 4 11.5Z" fill="#9A3412"/><path d="M5.5 11.5H18.5C18.5 13.2 15.6 14 12 14C8.4 14 5.5 13.2 5.5 11.5Z" fill="#FDBA74"/><path d="M8.5 19.5H15.5L16.2 21H7.8L8.5 19.5Z" fill="#7C2D12"/><path d="M8 9C8 8 9 7.8 9 6.8M11.5 9C11.5 8 12.5 7.8 12.5 6.8" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  },
  cookie: {
    label: 'မုန့်',
    grad: 'linear-gradient(135deg, #ffe4e6 0%, #f43f5e 100%)',
    shadow: 'rgba(244, 63, 94, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><circle cx="12" cy="12" r="8.5" fill="#FDE68A" stroke="#B45309" stroke-width="1.4"/><circle cx="9.2" cy="9.5" r="1.3" fill="#78350F"/><circle cx="14.8" cy="9" r="1.1" fill="#78350F"/><circle cx="12" cy="13" r="1.4" fill="#78350F"/><circle cx="8.8" cy="14.8" r="1.1" fill="#78350F"/><circle cx="15.3" cy="14.6" r="1.2" fill="#78350F"/><path d="M7.5 6.8C9 5.5 11 5 13 5.2" stroke="#FFFFFF" stroke-width="1.4" stroke-linecap="round" stroke-opacity="0.8"/></svg>`,
  },
  milk: {
    label: 'နို့',
    grad: 'linear-gradient(135deg, #e0e7ff 0%, #4f46e5 100%)',
    shadow: 'rgba(79, 70, 229, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M8.5 4H15.5L17.5 8.5V19.5C17.5 20.3 16.8 21 16 21H8C7.2 21 6.5 20.3 6.5 19.5V8.5L8.5 4Z" fill="#FFFFFF"/><path d="M8.5 4H15.5V6H8.5V4Z" fill="#C7D2FE"/><path d="M6.5 11.5H17.5V18.5C17.5 19.8 16.5 21 15.2 21H8.8C7.5 21 6.5 19.8 6.5 18.5V11.5Z" fill="#6366F1"/><circle cx="12" cy="15.8" r="2.2" fill="#FFFFFF" fill-opacity="0.9"/></svg>`,
  },
  'shopping-bag': {
    label: 'လူသုံးကုန်',
    grad: 'linear-gradient(135deg, #ede9fe 0%, #7c3aed 100%)',
    shadow: 'rgba(124, 58, 237, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><rect x="7" y="9" width="10" height="12" rx="3" fill="#FFFFFF"/><rect x="9.5" y="6" width="5" height="3" rx="1" fill="#DDD6FE"/><path d="M12 6V4H15.5" stroke="#FFFFFF" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><rect x="9" y="12.5" width="6" height="5" rx="1.2" fill="#8B5CF6"/><circle cx="18.5" cy="7.5" r="1.4" fill="#FDE047"/></svg>`,
  },
  pill: {
    label: 'ဆေးဝါး',
    grad: 'linear-gradient(135deg, #d1fae5 0%, #059669 100%)',
    shadow: 'rgba(5, 150, 105, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><rect x="4.5" y="9.5" width="15" height="6.5" rx="3.25" transform="rotate(-40 12 12)" fill="#FFFFFF"/><path d="M12 12L17 7.8C18.4 9.2 18.3 11.5 16.8 12.8L12 12Z" fill="#EF4444"/><circle cx="8.5" cy="15.2" r="3.2" fill="#10B981"/><path d="M7.2 15.2H9.8M8.5 13.9V16.5" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  },
  apple: {
    label: 'သစ်သီး',
    grad: 'linear-gradient(135deg, #ecfccb 0%, #65a30d 100%)',
    shadow: 'rgba(101, 163, 13, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M12 7.5C9 6.5 5.5 8.8 5.8 13.5C6.1 17.8 9 20.8 11.3 20.5C11.8 20.4 12.2 20.4 12.7 20.5C15 20.8 17.9 17.8 18.2 13.5C18.5 8.8 15 6.5 12 7.5Z" fill="#DC2626"/><path d="M12 7.5C12 5.2 13.2 4 14.5 3.5" stroke="#78350F" stroke-width="1.8" stroke-linecap="round"/><path d="M12.2 5.2C14.2 4.5 15.8 5.2 16 6.8C14.2 7.2 12.8 6.5 12.2 5.2Z" fill="#4ADE80"/><path d="M8.5 11.5C8.5 10.2 9.4 9.5 10.2 9.5" stroke="#FFFFFF" stroke-width="1.6" stroke-linecap="round" stroke-opacity="0.75"/></svg>`,
  },
  shirt: {
    label: 'အဝတ်',
    grad: 'linear-gradient(135deg, #fae8ff 0%, #c026d3 100%)',
    shadow: 'rgba(192, 38, 211, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M8.5 4.5L5 6.5L3.5 10.5L6.5 11.8V19.5H17.5V11.8L20.5 10.5L19 6.5L15.5 4.5C14.5 6 13.3 6.5 12 6.5C10.7 6.5 9.5 6 8.5 4.5Z" fill="#FFFFFF"/><path d="M9.5 4.8C10.3 5.8 11.1 6.3 12 6.3C12.9 6.3 13.7 5.8 14.5 4.8" stroke="#A21CAF" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  },
  smartphone: {
    label: 'ဖုန်း/အီလက်',
    grad: 'linear-gradient(135deg, #dbeafe 0%, #2563eb 100%)',
    shadow: 'rgba(37, 99, 235, 0.28)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><rect x="6.5" y="3" width="11" height="18" rx="2.5" fill="#1E293B"/><rect x="8" y="5.2" width="8" height="12.5" rx="1.2" fill="#60A5FA"/><circle cx="12" cy="19.3" r="0.9" fill="#94A3B8"/><path d="M9.5 8L13.5 8" stroke="#FFFFFF" stroke-width="1.5" stroke-linecap="round" stroke-opacity="0.8"/></svg>`,
  },
  package: {
    label: 'အထွေထွေ',
    grad: 'linear-gradient(135deg, #e2e8f0 0%, #475569 100%)',
    shadow: 'rgba(71, 85, 105, 0.26)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M12 3L20 7.2V16.8L12 21L4 16.8V7.2L12 3Z" fill="#F8FAFC"/><path d="M12 3L20 7.2L12 11.5L4 7.2L12 3Z" fill="#CBD5E1"/><path d="M12 11.5V21L20 16.8V7.2L12 11.5Z" fill="#64748B"/><path d="M8 5.1L16 9.4" stroke="#F59E0B" stroke-width="2" stroke-linecap="round"/></svg>`,
  },
  'layout-grid': {
    label: 'အားလုံး',
    grad: 'linear-gradient(135deg, #d1fae5 0%, #059669 100%)',
    shadow: 'rgba(5, 150, 105, 0.25)',
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><rect x="4" y="4" width="7" height="7" rx="2" fill="currentColor"/><rect x="13" y="4" width="7" height="7" rx="2" fill="currentColor" fill-opacity="0.65"/><rect x="4" y="13" width="7" height="7" rx="2" fill="currentColor" fill-opacity="0.65"/><rect x="13" y="13" width="7" height="7" rx="2" fill="currentColor"/></svg>`,
  },
};

export type IconStyle = 'premium' | 'material' | 'lively' | 'neon' | 'silver' | 'classic';

export interface IconStyleOptionDef {
  id: Exclude<IconStyle, 'classic'>;
  name: string;
  labelMm: string;
  descMm: string;
}

export const ICON_STYLES: IconStyleOptionDef[] = [
  {
    id: 'premium',
    name: 'Premium Cyan Glass',
    labelMm: 'ပုံသေ (Premium)',
    descMm: 'Cyan/Silver အနက်ရောင်ပြာ ဖန်သားဒီဇိုင်း',
  },
  {
    id: 'material',
    name: 'Clean Google Material',
    labelMm: 'ရှင်းလင်းငြိမ်သက်',
    descMm: 'ရိုးရှင်းပြားချပ်ပြီး လှုပ်ရှားမှုမပါ',
  },
  {
    id: 'lively',
    name: 'Lively Animated',
    labelMm: 'တက်ကြွလှုပ်ရှား',
    descMm: 'နှိပ်/ရွေးချယ်ချိန် လှုပ်ရှားမှုပါ',
  },
  {
    id: 'neon',
    name: 'Neon Night',
    labelMm: 'နီယွန်အလင်းနား',
    descMm: 'Cyan/Blue အနားသတ် အနက်ရောင်နက်',
  },
  {
    id: 'silver',
    name: 'Soft Silver Minimal',
    labelMm: 'ငွေဖြူအေးချမ်း',
    descMm: 'Silver-White အမြင်ရှင်း တစ်ရောင်စီ',
  },
];

export const ICON_STYLE_STORAGE_KEY = 'myanmar_pos_icon_style_v1';

export function resolveIconStyle(raw?: string | null): IconStyle {
  switch (raw) {
    case 'material':
    case 'lively':
    case 'neon':
    case 'silver':
    case 'classic':
    case 'premium':
      return raw;
    default:
      return 'premium';
  }
}

const NAVY_GRAD = 'linear-gradient(145deg, #16335c 0%, #0f213d 55%, #091529 100%)';
const NAVY_GRAD_ALT = 'linear-gradient(145deg, #132c52 0%, #0c1d38 58%, #071223 100%)';
const NAVY_SHADOW = 'rgba(2, 12, 27, 0.44)';

export const COOL_ICONS: Record<string, PremiumIconDef> = {
  coffee: {
    label: 'ကော်ဖီ',
    grad: NAVY_GRAD,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M5 9.5C5 8.67 5.67 8 6.5 8H16.5C17.33 8 18 8.67 18 9.5V13.8C18 16.95 15.45 19.5 12.3 19.5H10.7C7.55 19.5 5 16.95 5 13.8V9.5Z" fill="#22D3EE" fill-opacity="0.18" stroke="#67E8F9" stroke-width="1.7"/><path d="M18 10H19.4C20.56 10 21.5 10.94 21.5 12.1C21.5 13.26 20.56 14.2 19.4 14.2H18" stroke="#E2E8F0" stroke-width="1.7" stroke-linecap="round"/><path d="M8.5 5.6C8.5 4.6 9.3 4.4 9.3 3.4M12 5.6C12 4.6 12.8 4.4 12.8 3.4M15.5 5.6C15.5 4.6 16.3 4.4 16.3 3.4" stroke="#E2E8F0" stroke-width="1.5" stroke-linecap="round"/><path d="M7.5 11.5H15.5" stroke="#67E8F9" stroke-width="1.3" stroke-linecap="round" stroke-opacity="0.7"/></svg>`,
  },
  'cup-soda': {
    label: 'အချိုရည်',
    grad: NAVY_GRAD_ALT,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M13.8 3.2L12.3 7.5" stroke="#E2E8F0" stroke-width="1.8" stroke-linecap="round"/><path d="M13.8 3.2H16.8" stroke="#E2E8F0" stroke-width="1.8" stroke-linecap="round"/><rect x="6" y="7.2" width="12" height="2.4" rx="1.2" fill="#E2E8F0" fill-opacity="0.9"/><path d="M7.3 9.6H16.7L15.6 19.6C15.5 20.4 14.8 21 14 21H10C9.2 21 8.5 20.4 8.4 19.6L7.3 9.6Z" fill="#38BDF8" fill-opacity="0.2" stroke="#67E8F9" stroke-width="1.65" stroke-linejoin="round"/><path d="M8.1 14H15.9L15.4 18.8C15.3 19.2 14.9 19.6 14.4 19.6H9.6C9.1 19.6 8.7 19.2 8.6 18.8L8.1 14Z" fill="#22D3EE" fill-opacity="0.55"/><circle cx="10.4" cy="16.2" r="0.9" fill="#F1F5F9"/><circle cx="13.7" cy="17.3" r="0.75" fill="#F1F5F9" fill-opacity="0.85"/></svg>`,
  },
  droplets: {
    label: 'ရေသန့်',
    grad: NAVY_GRAD,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M12 3.2C12 3.2 5.8 10.2 5.8 14.8C5.8 18.2 8.6 21 12 21C15.4 21 18.2 18.2 18.2 14.8C18.2 10.2 12 3.2 12 3.2Z" fill="#22D3EE" fill-opacity="0.24" stroke="#67E8F9" stroke-width="1.75" stroke-linejoin="round"/><path d="M9.4 14.8C9.4 16.5 10.5 17.8 12.1 17.8" stroke="#F1F5F9" stroke-width="1.8" stroke-linecap="round"/><circle cx="14.5" cy="13.2" r="1" fill="#E2E8F0" fill-opacity="0.85"/></svg>`,
  },
  utensils: {
    label: 'ခေါက်ဆွဲ',
    grad: NAVY_GRAD_ALT,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M13 5.4L19.8 3.6M13.6 7.8L20.4 6.6" stroke="#E2E8F0" stroke-width="1.65" stroke-linecap="round"/><path d="M4.2 11.4H19.8C19.8 15.8 16.4 19 12 19C7.6 19 4.2 15.8 4.2 11.4Z" fill="#22D3EE" fill-opacity="0.22" stroke="#67E8F9" stroke-width="1.7" stroke-linejoin="round"/><path d="M8.5 19H15.5L16.1 20.8H7.9L8.5 19Z" fill="#E2E8F0" fill-opacity="0.85"/><path d="M7.2 11.4C8.4 9.6 10.1 10.2 11.2 11.4M11.6 11.4C12.8 9.6 14.5 10.2 15.6 11.4" stroke="#F1F5F9" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  },
  cookie: {
    label: 'မုန့်',
    grad: NAVY_GRAD,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><circle cx="12" cy="12" r="8.2" fill="#38BDF8" fill-opacity="0.18" stroke="#E2E8F0" stroke-width="1.7"/><circle cx="9.2" cy="9.4" r="1.25" fill="#67E8F9"/><circle cx="14.7" cy="9.2" r="1.05" fill="#67E8F9"/><circle cx="12" cy="12.9" r="1.3" fill="#E2E8F0"/><circle cx="8.9" cy="14.9" r="1.05" fill="#67E8F9"/><circle cx="15.1" cy="14.8" r="1.15" fill="#E2E8F0"/></svg>`,
  },
  milk: {
    label: 'နို့',
    grad: NAVY_GRAD_ALT,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M8.6 3.8H15.4L17.3 8.2V19.2C17.3 20 16.6 20.7 15.8 20.7H8.2C7.4 20.7 6.7 20 6.7 19.2V8.2L8.6 3.8Z" fill="#E2E8F0" fill-opacity="0.16" stroke="#E2E8F0" stroke-width="1.7" stroke-linejoin="round"/><path d="M6.7 11.5H17.3V19C17.3 19.9 16.5 20.7 15.6 20.7H8.4C7.5 20.7 6.7 19.9 6.7 19V11.5Z" fill="#22D3EE" fill-opacity="0.32" stroke="#67E8F9" stroke-width="1.5"/><circle cx="12" cy="16" r="2" fill="#F1F5F9" fill-opacity="0.9"/></svg>`,
  },
  'shopping-bag': {
    label: 'လူသုံးကုန်',
    grad: NAVY_GRAD,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><rect x="6.5" y="8.8" width="11" height="11.4" rx="2.6" fill="#22D3EE" fill-opacity="0.2" stroke="#67E8F9" stroke-width="1.7"/><path d="M9.2 8.8V7.2C9.2 5.65 10.45 4.4 12 4.4C13.55 4.4 14.8 5.65 14.8 7.2V8.8" stroke="#E2E8F0" stroke-width="1.7" stroke-linecap="round"/><path d="M9.6 13.2H14.4" stroke="#F1F5F9" stroke-width="1.6" stroke-linecap="round"/><circle cx="12" cy="16.2" r="1" fill="#67E8F9"/></svg>`,
  },
  pill: {
    label: 'ဆေးဝါး',
    grad: NAVY_GRAD_ALT,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><rect x="4.6" y="8.8" width="14.8" height="6.4" rx="3.2" transform="rotate(-40 12 12)" fill="#22D3EE" fill-opacity="0.2" stroke="#67E8F9" stroke-width="1.7"/><path d="M12 12L16.8 8C18.1 9.2 18.1 11.4 16.7 12.7L12 12Z" fill="#E2E8F0" fill-opacity="0.72"/><path d="M8.5 14.2V16.8M7.2 15.5H9.8" stroke="#F1F5F9" stroke-width="1.6" stroke-linecap="round"/></svg>`,
  },
  apple: {
    label: 'သစ်သီး',
    grad: NAVY_GRAD,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M12 7.6C9 6.7 5.8 8.9 6.1 13.5C6.4 17.6 9.1 20.5 11.3 20.2C11.8 20.1 12.2 20.1 12.7 20.2C14.9 20.5 17.6 17.6 17.9 13.5C18.2 8.9 15 6.7 12 7.6Z" fill="#22D3EE" fill-opacity="0.2" stroke="#67E8F9" stroke-width="1.7"/><path d="M12 7.6C12 5.4 13.1 4.2 14.4 3.7" stroke="#E2E8F0" stroke-width="1.7" stroke-linecap="round"/><path d="M12.3 5.4C14.1 4.8 15.6 5.4 15.8 6.8C14.1 7.2 12.8 6.6 12.3 5.4Z" fill="#67E8F9" fill-opacity="0.8"/><path d="M8.7 11.6C8.7 10.4 9.5 9.8 10.3 9.8" stroke="#F1F5F9" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  },
  shirt: {
    label: 'အဝတ်',
    grad: NAVY_GRAD_ALT,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M8.6 4.6L5.2 6.6L3.8 10.4L6.7 11.7V19.4H17.3V11.7L20.2 10.4L18.8 6.6L15.4 4.6C14.5 6 13.3 6.5 12 6.5C10.7 6.5 9.5 6 8.6 4.6Z" fill="#38BDF8" fill-opacity="0.2" stroke="#E2E8F0" stroke-width="1.65" stroke-linejoin="round"/><path d="M9.6 4.9C10.3 5.8 11.1 6.3 12 6.3C12.9 6.3 13.7 5.8 14.4 4.9" stroke="#67E8F9" stroke-width="1.5" stroke-linecap="round"/></svg>`,
  },
  smartphone: {
    label: 'ဖုန်း/အီလက်',
    grad: NAVY_GRAD,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><rect x="6.5" y="3.2" width="11" height="17.6" rx="2.4" fill="#22D3EE" fill-opacity="0.16" stroke="#E2E8F0" stroke-width="1.7"/><rect x="8.2" y="5.4" width="7.6" height="11.8" rx="1.1" fill="#38BDF8" fill-opacity="0.28" stroke="#67E8F9" stroke-width="1.2"/><circle cx="12" cy="18.9" r="0.9" fill="#67E8F9"/><path d="M9.8 8.2H13.4" stroke="#F1F5F9" stroke-width="1.4" stroke-linecap="round"/></svg>`,
  },
  package: {
    label: 'အထွေထွေ',
    grad: NAVY_GRAD_ALT,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><path d="M12 3.2L19.6 7.3V16.7L12 20.8L4.4 16.7V7.3L12 3.2Z" fill="#22D3EE" fill-opacity="0.18" stroke="#67E8F9" stroke-width="1.65" stroke-linejoin="round"/><path d="M4.4 7.3L12 11.4L19.6 7.3M12 11.4V20.8" stroke="#E2E8F0" stroke-width="1.55" stroke-linejoin="round"/><path d="M8.3 5.2L15.7 9.3" stroke="#67E8F9" stroke-width="1.75" stroke-linecap="round"/></svg>`,
  },
  'layout-grid': {
    label: 'အားလုံး',
    grad: NAVY_GRAD,
    shadow: NAVY_SHADOW,
    svg: `<svg viewBox="0 0 24 24" fill="none" class="w-full h-full"><rect x="4" y="4" width="7" height="7" rx="2" fill="#67E8F9"/><rect x="13" y="4" width="7" height="7" rx="2" fill="#E2E8F0" fill-opacity="0.72"/><rect x="4" y="13" width="7" height="7" rx="2" fill="#E2E8F0" fill-opacity="0.72"/><rect x="13" y="13" width="7" height="7" rx="2" fill="#22D3EE"/></svg>`,
  },
};

export function getIconLibrary(style: IconStyle = 'premium'): Record<string, PremiumIconDef> {
  return style === 'classic' ? PREMIUM_ICONS : COOL_ICONS;
}

export function getCategoryVisual(
  category?: string,
  customIcon = '',
  itemName = '',
  style: IconStyle = 'premium',
): PremiumIconDef & { key: string } {
  const cat = String(category || '').toLowerCase();
  const name = String(itemName || '').toLowerCase();
  const lib = getIconLibrary(style);

  if (customIcon && lib[customIcon]) return { key: customIcon, ...lib[customIcon] };
  if (cat === 'အားလုံး') return { key: 'layout-grid', ...lib['layout-grid'] };
  if (name.includes('ရေသန့်') || name.includes('water')) return { key: 'droplets', ...lib.droplets };
  if (name.includes('နို့') || name.includes('milk')) return { key: 'milk', ...lib.milk };
  if (cat.includes('ကော်ဖီ') || cat.includes('လက်ဖက်') || cat.includes('coffee') || cat.includes('tea')) {
    return { key: 'coffee', ...lib.coffee };
  }
  if (cat.includes('အချိုရည်') || cat.includes('drink') || cat.includes('beverage')) {
    return { key: 'cup-soda', ...lib['cup-soda'] };
  }
  if (cat.includes('ခေါက်ဆွဲ') || cat.includes('noodle') || cat.includes('အစား')) {
    return { key: 'utensils', ...lib.utensils };
  }
  if (cat.includes('မုန့်') || cat.includes('စားသောက်') || cat.includes('snack') || cat.includes('bread')) {
    return { key: 'cookie', ...lib.cookie };
  }
  if (cat.includes('လူသုံးကုန်') || cat.includes('personal') || cat.includes('soap')) {
    return { key: 'shopping-bag', ...lib['shopping-bag'] };
  }
  if (cat.includes('ဆေး') || cat.includes('med')) return { key: 'pill', ...lib.pill };
  if (cat.includes('သစ်သီး') || cat.includes('ဟင်းသီး') || cat.includes('fruit')) {
    return { key: 'apple', ...lib.apple };
  }
  if (cat.includes('အဝတ်') || cat.includes('cloth')) return { key: 'shirt', ...lib.shirt };
  if (cat.includes('ဖုန်း') || cat.includes('elec')) return { key: 'smartphone', ...lib.smartphone };
  return { key: 'package', ...lib.package };
}
