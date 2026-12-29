import type { Account } from './posTypes';

export const LOCKOUT_STORAGE_KEY = 'myanmar_pos_auth_lockout_v1';
export const AUDIT_LOG_STORAGE_KEY = 'myanmar_pos_audit_log_v1';
export const AI_KEY_DEVICE_STORAGE_KEY = 'myanmar_pos_ai_api_key_device_v1';

export const LOCKOUT_THRESHOLD = 5;
export const BASE_LOCKOUT_MS = 30_000;
export const MAX_LOCKOUT_MS = 15 * 60_000;
export const AUDIT_MAX_ENTRIES = 250;
export const MIN_PIN_LENGTH = 6;
export const MAX_PIN_LENGTH = 12;

export interface PinValidationResult {
  ok: boolean;
  reason?: string;
}

export interface AuthLockoutState {
  failedCount: number;
  lockoutLevel: number;
  lockedUntilMs: number;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  actor: string;
  actorRole: 'owner' | 'cashier' | 'system';
  action: string;
  detail: string;
  level: 'info' | 'warning' | 'danger';
}

export function isSequentialDigits(pin: string): boolean {
  if (pin.length < 4) return false;
  let asc = true;
  let desc = true;
  for (let i = 1; i < pin.length; i += 1) {
    const prev = pin.charCodeAt(i - 1) - 48;
    const curr = pin.charCodeAt(i) - 48;
    if ((curr - prev + 10) % 10 !== 1) asc = false;
    if ((prev - curr + 10) % 10 !== 1) desc = false;
  }
  return asc || desc;
}

export function isRepeatedPattern(pin: string): boolean {
  if (/^(\d)\1+$/.test(pin)) return true;
  const len = pin.length;
  for (let chunk = 2; chunk <= Math.floor(len / 2); chunk += 1) {
    if (len % chunk === 0) {
      const part = pin.slice(0, chunk);
      if (part.repeat(len / chunk) === pin) return true;
    }
  }
  // Paired repeated digits like 112233 or 001122
  if (len % 2 === 0 && /^(\d\d)(\d\d)+$/.test(pin)) {
    let allPairsSame = true;
    for (let i = 0; i < len; i += 2) {
      if (pin[i] !== pin[i + 1]) {
        allPairsSame = false;
        break;
      }
    }
    if (allPairsSame) return true;
  }
  return false;
}

export function validatePinStrength(rawPin: string): PinValidationResult {
  const pin = String(rawPin ?? '').trim();
  if (!/^\d+$/.test(pin)) {
    return { ok: false, reason: 'PIN သည် ဂဏန်းများသာ ဖြစ်ရပါမည်' };
  }
  if (pin.length < MIN_PIN_LENGTH) {
    return { ok: false, reason: `PIN သည် အနည်းဆုံး ဂဏန်း ${MIN_PIN_LENGTH} လုံး ရှိရပါမည်` };
  }
  if (pin.length > MAX_PIN_LENGTH) {
    return { ok: false, reason: `PIN သည် အများဆုံး ဂဏန်း ${MAX_PIN_LENGTH} လုံးသာ ဖြစ်ရပါမည်` };
  }
  if (isRepeatedPattern(pin)) {
    return { ok: false, reason: 'ထပ်တူကျသော/ရိုးရှင်းလွန်းသော PIN ကို အသုံးမပြုနိုင်ပါ' };
  }
  if (isSequentialDigits(pin)) {
    return { ok: false, reason: 'အစဉ်လိုက် ဂဏန်း PIN ကို အသုံးမပြုနိုင်ပါ' };
  }
  // Reject simple palindrome mirrored half like 123321 or 456654
  const half = Math.floor(pin.length / 2);
  if (pin.length % 2 === 0) {
    const left = pin.slice(0, half);
    const rightRev = pin.slice(half).split('').reverse().join('');
    if (left === rightRev && isSequentialDigits(left + String((Number(left[left.length - 1]) + 1) % 10))) {
      return { ok: false, reason: 'မှန်းဆရလွယ်သော PIN ကို အသုံးမပြုနိုင်ပါ' };
    }
  }
  // Require at least 3 distinct digits for stronger entropy
  if (new Set(pin.split('')).size < 3) {
    return { ok: false, reason: 'မတူညီသော ဂဏန်း အနည်းဆုံး ၃ မျိုး ပါဝင်ရပါမည်' };
  }
  return { ok: true };
}

function bytesToHex(bytes: Uint8Array): string {
  return Array.from(bytes)
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export function generateSalt(byteLength = 16): string {
  const bytes = new Uint8Array(byteLength);
  globalThis.crypto.getRandomValues(bytes);
  return bytesToHex(bytes);
}

export async function hashPin(pin: string, salt: string): Promise<string> {
  const cleanPin = String(pin ?? '').trim();
  const cleanSalt = String(salt ?? '').trim();
  const enc = new TextEncoder();
  const data = enc.encode(`myanmar-pos-pin-v1:${cleanSalt}:${cleanPin}`);
  const digest = await globalThis.crypto.subtle.digest('SHA-256', data);
  return bytesToHex(new Uint8Array(digest));
}

export function constantTimeEqual(a: string, b: string): boolean {
  const sa = String(a ?? '');
  const sb = String(b ?? '');
  const maxLen = Math.max(sa.length, sb.length);
  let diff = sa.length ^ sb.length;
  for (let i = 0; i < maxLen; i += 1) {
    const ca = i < sa.length ? sa.charCodeAt(i) : 0;
    const cb = i < sb.length ? sb.charCodeAt(i) : 0;
    diff |= ca ^ cb;
  }
  return diff === 0;
}

export function hasHashedPin(account: Pick<Account, 'pinHash' | 'pinSalt'> | null | undefined): boolean {
  return Boolean(account && account.pinHash && account.pinSalt);
}

export function hasLegacyPlaintextPin(account: Pick<Account, 'password' | 'pinHash' | 'pinSalt'> | null | undefined): boolean {
  return Boolean(account && !hasHashedPin(account) && account.password && account.password.length > 0);
}

export function hasAnyCredential(account: Account | null | undefined): boolean {
  return hasHashedPin(account) || hasLegacyPlaintextPin(account);
}

export function hasConfiguredOwner(accounts: Account[] | undefined): boolean {
  if (!Array.isArray(accounts)) return false;
  return accounts.some((a) => a.role === 'owner' && hasAnyCredential(a));
}

export async function verifyAccountPin(
  account: Account,
  inputPin: string,
): Promise<{ ok: boolean; legacy: boolean; weak: boolean }> {
  const candidate = String(inputPin ?? '').trim();
  if (!candidate) return { ok: false, legacy: false, weak: false };
  const weak = !validatePinStrength(candidate).ok;

  if (hasHashedPin(account)) {
    const computed = await hashPin(candidate, account.pinSalt!);
    const ok = constantTimeEqual(computed, account.pinHash!);
    return { ok, legacy: false, weak: ok && weak };
  }

  if (hasLegacyPlaintextPin(account)) {
    const ok = constantTimeEqual(candidate, String(account.password));
    return { ok, legacy: true, weak: ok && weak };
  }

  return { ok: false, legacy: false, weak: false };
}

export async function createPinCredential(pin: string): Promise<{ pinHash: string; pinSalt: string }> {
  const pinSalt = generateSalt(16);
  const pinHash = await hashPin(pin, pinSalt);
  return { pinHash, pinSalt };
}

export function createEmptyLockoutState(): AuthLockoutState {
  return { failedCount: 0, lockoutLevel: 0, lockedUntilMs: 0 };
}

export function getLockoutRemainingSec(state: AuthLockoutState, nowMs: number = Date.now()): number {
  if (!state.lockedUntilMs || state.lockedUntilMs <= nowMs) return 0;
  return Math.ceil((state.lockedUntilMs - nowMs) / 1000);
}

export function computeNextLockoutState(
  prev: AuthLockoutState,
  nowMs: number = Date.now(),
): { next: AuthLockoutState; justLocked: boolean; lockDurationSec: number } {
  const baseCount = prev.lockedUntilMs && prev.lockedUntilMs <= nowMs ? 0 : prev.failedCount;
  const nextCount = baseCount + 1;
  if (nextCount >= LOCKOUT_THRESHOLD) {
    const level = Math.min(prev.lockoutLevel || 0, 6);
    const lockMs = Math.min(BASE_LOCKOUT_MS * Math.pow(2, level), MAX_LOCKOUT_MS);
    return {
      next: {
        failedCount: 0,
        lockoutLevel: level + 1,
        lockedUntilMs: nowMs + lockMs,
      },
      justLocked: true,
      lockDurationSec: Math.ceil(lockMs / 1000),
    };
  }
  return {
    next: {
      failedCount: nextCount,
      lockoutLevel: prev.lockoutLevel || 0,
      lockedUntilMs: 0,
    },
    justLocked: false,
    lockDurationSec: 0,
  };
}

export function loadLockoutState(): AuthLockoutState {
  try {
    const raw = localStorage.getItem(LOCKOUT_STORAGE_KEY);
    if (!raw) return createEmptyLockoutState();
    const parsed = JSON.parse(raw) as Partial<AuthLockoutState>;
    return {
      failedCount: Math.max(0, Number(parsed.failedCount) || 0),
      lockoutLevel: Math.max(0, Number(parsed.lockoutLevel) || 0),
      lockedUntilMs: Math.max(0, Number(parsed.lockedUntilMs) || 0),
    };
  } catch {
    return createEmptyLockoutState();
  }
}

export function saveLockoutState(state: AuthLockoutState): void {
  try {
    localStorage.setItem(LOCKOUT_STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Ignore storage write errors
  }
}

export function clearLockoutState(): void {
  try {
    localStorage.removeItem(LOCKOUT_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function appendAuditEntry(
  existing: AuditLogEntry[],
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string },
  maxEntries: number = AUDIT_MAX_ENTRIES,
): AuditLogEntry[] {
  const item: AuditLogEntry = {
    id: entry.id || `aud_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 6)}`,
    timestamp: entry.timestamp || new Date().toISOString(),
    actor: String(entry.actor || 'system').slice(0, 64),
    actorRole: entry.actorRole || 'system',
    action: String(entry.action || 'event').slice(0, 64),
    detail: String(entry.detail || '').slice(0, 240),
    level: entry.level || 'info',
  };
  const next = [item, ...(Array.isArray(existing) ? existing : [])];
  return next.slice(0, Math.max(1, maxEntries));
}

export function loadLocalAuditLog(): AuditLogEntry[] {
  try {
    const raw = localStorage.getItem(AUDIT_LOG_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as AuditLogEntry[]).slice(0, AUDIT_MAX_ENTRIES) : [];
  } catch {
    return [];
  }
}

export function saveLocalAuditLog(entries: AuditLogEntry[]): void {
  try {
    localStorage.setItem(AUDIT_LOG_STORAGE_KEY, JSON.stringify(entries.slice(0, AUDIT_MAX_ENTRIES)));
  } catch {
    // Ignore storage write errors
  }
}

export function recordLocalAudit(
  entry: Omit<AuditLogEntry, 'id' | 'timestamp'> & { id?: string; timestamp?: string },
): AuditLogEntry[] {
  const next = appendAuditEntry(loadLocalAuditLog(), entry, AUDIT_MAX_ENTRIES);
  saveLocalAuditLog(next);
  return next;
}

export function getDeviceAiKey(): string {
  try {
    return (localStorage.getItem(AI_KEY_DEVICE_STORAGE_KEY) || '').trim();
  } catch {
    return '';
  }
}

export function setDeviceAiKey(rawKey: string): void {
  try {
    const clean = String(rawKey ?? '').trim();
    if (clean) localStorage.setItem(AI_KEY_DEVICE_STORAGE_KEY, clean);
    else localStorage.removeItem(AI_KEY_DEVICE_STORAGE_KEY);
  } catch {
    // Ignore storage errors
  }
}

export function isUuidLike(value: string | undefined | null): boolean {
  if (!value) return false;
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(String(value).trim());
}
