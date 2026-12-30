import { createClient, type RealtimeChannel, type SupabaseClient } from '@supabase/supabase-js';
import { shouldSkipRemoteSync, sanitizeBackupPayload } from './posCore';
import { isUuidLike } from './security';
import type { CloudSyncStatus, PosState, SupabaseConfig, SupabaseSession } from './posTypes';

export const SUPABASE_DEFAULT_URL = 'https://byhocfzwlbhzmkusnflx.supabase.co';
export const SUPABASE_DEFAULT_ANON_KEY = 'sb_publishable_TTe0Edac7tcvgn77Kns6Vw_ix7AVHXY';
export const SB_CFG_KEY = 'myanmar_pos_supabase_cfg_v1';
export const SB_SESSION_KEY = 'myanmar_pos_supabase_session_v1';
const SB_DEVICE_ID_KEY = 'myanmar_pos_device_id_v1';
const SB_PENDING_KEY = 'myanmar_pos_pending_sync_v1';

export const SB_SETUP_SQL = `create table if not exists public.pos_backups (
  user_id uuid primary key references auth.users(id) on delete cascade,
  shop_name text,
  payload jsonb not null,
  updated_at timestamptz not null default now()
);

alter table public.pos_backups enable row level security;

create policy "Users manage own POS backup"
on public.pos_backups
for all
using (auth.uid() = user_id)
with check (auth.uid() = user_id);

-- Multi-device Real-Time Sync အတွက်
alter publication supabase_realtime add table public.pos_backups;`;

export function getOrCreateDeviceId(): string {
  try {
    const existing = localStorage.getItem(SB_DEVICE_ID_KEY);
    if (existing) return existing;
    const generated = `dev_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
    localStorage.setItem(SB_DEVICE_ID_KEY, generated);
    return generated;
  } catch {
    return `dev_${Date.now().toString(36)}`;
  }
}

export function getSbConfig(): SupabaseConfig {
  try {
    const raw = localStorage.getItem(SB_CFG_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SupabaseConfig>;
      return {
        url: (parsed.url || SUPABASE_DEFAULT_URL).replace(/\/+$/, ''),
        anonKey: (parsed.anonKey || SUPABASE_DEFAULT_ANON_KEY).trim(),
        autoSync: parsed.autoSync !== false,
      };
    }
  } catch {
    // Ignore storage read errors
  }
  return {
    url: SUPABASE_DEFAULT_URL,
    anonKey: SUPABASE_DEFAULT_ANON_KEY,
    autoSync: true,
  };
}

export function isForbiddenSupabaseKey(key: string): boolean {
  const k = String(key || '').trim();
  if (!k) return false;
  if (/^sb_secret_/i.test(k)) return true;
  if (/service_role/i.test(k)) return true;
  const parts = k.split('.');
  if (parts.length === 3) {
    try {
      const b64 = parts[1].replace(/-/g, '+').replace(/_/g, '/');
      const padded = b64 + '='.repeat((4 - (b64.length % 4)) % 4);
      const decoded =
        typeof atob === 'function'
          ? atob(padded)
          : Buffer.from(padded, 'base64').toString('utf8');
      const payload = JSON.parse(decoded) as { role?: string };
      if (String(payload?.role || '').toLowerCase() === 'service_role') {
        return true;
      }
    } catch {
      // Non-JWT or malformed token falls through to normal validation
    }
  }
  return false;
}

export function saveSbConfig(cfg: Partial<SupabaseConfig>): void {
  const nextAnonKey = (cfg.anonKey ?? getSbConfig().anonKey ?? '').trim();
  if (isForbiddenSupabaseKey(nextAnonKey)) {
    throw new Error('service_role / secret key ကို Client ဘက်တွင် လုံးဝ အသုံးမပြုနိုင်ပါ။');
  }
  try {
    const prev = getSbConfig();
    localStorage.setItem(
      SB_CFG_KEY,
      JSON.stringify({
        url: (cfg.url ?? prev.url ?? SUPABASE_DEFAULT_URL).replace(/\/+$/, ''),
        anonKey: nextAnonKey,
        autoSync: cfg.autoSync !== undefined ? cfg.autoSync : prev.autoSync !== false,
      }),
    );
  } catch {
    // Ignore storage write errors
  }
}

export function getSbSession(): SupabaseSession | null {
  try {
    const raw = localStorage.getItem(SB_SESSION_KEY);
    return raw ? (JSON.parse(raw) as SupabaseSession) : null;
  } catch {
    return null;
  }
}

export function saveSbSession(sess: SupabaseSession | null): void {
  try {
    if (sess) localStorage.setItem(SB_SESSION_KEY, JSON.stringify(sess));
    else localStorage.removeItem(SB_SESSION_KEY);
  } catch {
    // Ignore storage write errors
  }
}

export function hasPendingSync(): boolean {
  try {
    return localStorage.getItem(SB_PENDING_KEY) === '1';
  } catch {
    return false;
  }
}

export function setPendingSync(flag: boolean): void {
  try {
    if (flag) localStorage.setItem(SB_PENDING_KEY, '1');
    else localStorage.removeItem(SB_PENDING_KEY);
  } catch {
    // Ignore storage write errors
  }
}

export async function sbAuthRequest(
  endpoint: string,
  bodyObj: Record<string, unknown>,
): Promise<Record<string, any>> {
  const cfg = getSbConfig();
  if (!cfg.url || !cfg.anonKey) {
    throw new Error('Supabase URL နှင့် Anon Public Key အရင်ထည့်ပြီး သိမ်းပါ');
  }
  const res = await fetch(`${cfg.url}${endpoint}`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(bodyObj),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    throw new Error(data.error_description || data.msg || data.message || `HTTP ${res.status}`);
  }
  return data;
}

export async function sbEnsureValidToken(): Promise<SupabaseSession> {
  let sess = getSbSession();
  if (!sess || !sess.access_token) throw new Error('Cloud အကောင့် အရင်ဝင်ပါ');
  const nowSec = Math.floor(Date.now() / 1000);
  if (sess.expires_at && nowSec > sess.expires_at - 60 && sess.refresh_token) {
    const refreshed = await sbAuthRequest('/auth/v1/token?grant_type=refresh_token', {
      refresh_token: sess.refresh_token,
    });
    sess = {
      access_token: refreshed.access_token,
      refresh_token: refreshed.refresh_token || sess.refresh_token,
      expires_at: refreshed.expires_at || nowSec + (refreshed.expires_in || 3600),
      user: refreshed.user || sess.user,
      last_backup_at: sess.last_backup_at || null,
    };
    saveSbSession(sess);
  }
  return sess;
}

export async function sbPushBackup(
  state: PosState,
  deviceId: string,
): Promise<{ updatedAt: string; session: SupabaseSession }> {
  const cfg = getSbConfig();
  const sess = await sbEnsureValidToken();
  if (!isUuidLike(sess.user?.id)) {
    throw new Error('အကောင့် User ID မမှန်ကန်ပါ — Cloud အကောင့် ပြန်ဝင်ပါ');
  }
  const nowIso = new Date().toISOString();
  const payload = sanitizeBackupPayload(state, true, {
    deviceId,
    updatedAt: nowIso,
  });

  const res = await fetch(`${cfg.url}/rest/v1/pos_backups?on_conflict=user_id`, {
    method: 'POST',
    headers: {
      apikey: cfg.anonKey,
      Authorization: `Bearer ${sess.access_token}`,
      'Content-Type': 'application/json',
      Prefer: 'resolution=merge-duplicates,return=representation',
    },
    body: JSON.stringify({
      user_id: sess.user.id,
      shop_name: (state.shop && state.shop.name) || 'POS Shop',
      payload,
      updated_at: nowIso,
    }),
  });
  const data = (await res.json().catch(() => ({}))) as Record<string, any>;
  if (!res.ok) {
    throw new Error(data.message || data.hint || `HTTP ${res.status}`);
  }
  sess.last_backup_at = nowIso;
  saveSbSession(sess);
  setPendingSync(false);
  return { updatedAt: nowIso, session: sess };
}

export async function sbPullBackup(): Promise<{
  payload: PosState | null;
  updatedAt: string | null;
  session: SupabaseSession;
}> {
  const cfg = getSbConfig();
  const sess = await sbEnsureValidToken();
  if (!isUuidLike(sess.user?.id)) {
    throw new Error('အကောင့် User ID မမှန်ကန်ပါ — Cloud အကောင့် ပြန်ဝင်ပါ');
  }
  const res = await fetch(
    `${cfg.url}/rest/v1/pos_backups?user_id=eq.${encodeURIComponent(sess.user.id)}&select=user_id,payload,updated_at,shop_name`,
    {
      method: 'GET',
      headers: {
        apikey: cfg.anonKey,
        Authorization: `Bearer ${sess.access_token}`,
      },
    },
  );
  const rows = (await res.json().catch(() => [])) as Array<Record<string, any>>;
  if (!res.ok) {
    const errObj = rows as unknown as Record<string, any>;
    throw new Error(errObj?.message || `HTTP ${res.status}`);
  }
  if (!Array.isArray(rows) || rows.length === 0 || !rows[0]?.payload) {
    return { payload: null, updatedAt: null, session: sess };
  }
  if (rows[0].user_id && String(rows[0].user_id) !== String(sess.user.id)) {
    throw new Error('လုံခြုံရေးစစ်ဆေးမှု မအောင်မြင်ပါ — user_id မကိုက်ညီပါ');
  }
  return {
    payload: rows[0].payload as PosState,
    updatedAt: (rows[0].updated_at as string) || null,
    session: sess,
  };
}

export interface RealtimeSyncController {
  connect: () => Promise<void>;
  disconnect: () => void;
  schedulePush: (immediate?: boolean) => void;
  flushPendingIfOnline: () => Promise<void>;
  getStatus: () => CloudSyncStatus;
}

export function createRealtimeSyncController(options: {
  getState: () => PosState;
  onRemoteState: (payload: PosState, updatedAt: string) => void;
  onStatusChange: (status: CloudSyncStatus, message?: string) => void;
}): RealtimeSyncController {
  const deviceId = getOrCreateDeviceId();
  let client: SupabaseClient | null = null;
  let channel: RealtimeChannel | null = null;
  let debounceTimer: number | null = null;
  let pushInFlight = false;
  let pushQueued = false;
  let lastAppliedUpdatedAt: string | null = getSbSession()?.last_backup_at || null;
  let status: CloudSyncStatus = 'disconnected';
  let active = false;

  const setStatus = (next: CloudSyncStatus, message?: string) => {
    status = next;
    options.onStatusChange(next, message);
  };

  const performPush = async () => {
    const cfg = getSbConfig();
    const sess = getSbSession();
    if (!sess || !sess.access_token || cfg.autoSync === false) {
      setStatus(sess ? 'synced' : 'disconnected');
      return;
    }
    if (!navigator.onLine) {
      setPendingSync(true);
      setStatus('offline', 'အင်တာနက်ပြတ်နေသည် — ပြန်ချိတ်ပါက အလိုအလျောက် Sync လုပ်မည်');
      return;
    }
    if (pushInFlight) {
      pushQueued = true;
      return;
    }

    pushInFlight = true;
    setStatus('syncing', 'Cloud Auto-Sync လုပ်နေပါသည်...');
    try {
      const { updatedAt } = await sbPushBackup(options.getState(), deviceId);
      lastAppliedUpdatedAt = updatedAt;
      setStatus('synced', `Auto-Sync ပြီး (${new Date(updatedAt).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' })})`);
    } catch (err) {
      setPendingSync(true);
      setStatus('pending', err instanceof Error ? err.message : 'Sync မအောင်မြင်ပါ');
    } finally {
      pushInFlight = false;
      if (pushQueued) {
        pushQueued = false;
        void performPush();
      }
    }
  };

  const schedulePush = (immediate = false) => {
    const cfg = getSbConfig();
    const sess = getSbSession();
    if (!sess || !sess.access_token || cfg.autoSync === false) return;
    setPendingSync(true);
    if (!navigator.onLine) {
      setStatus('offline', 'အင်တာနက်ပြတ်နေသည် — ပြန်ချိတ်ပါက အလိုအလျောက် Sync လုပ်မည်');
      return;
    }
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (immediate) {
      void performPush();
    } else {
      setStatus('pending', 'ပြောင်းလဲမှုများ Cloud သို့ ပို့ရန် စောင့်နေသည်...');
      debounceTimer = window.setTimeout(() => {
        debounceTimer = null;
        void performPush();
      }, 1200);
    }
  };

  const flushPendingIfOnline = async () => {
    if (navigator.onLine && hasPendingSync()) {
      await performPush();
    }
  };

  const disconnect = () => {
    active = false;
    if (debounceTimer !== null) {
      window.clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    if (channel && client) {
      void client.removeChannel(channel);
    }
    channel = null;
    client = null;
    setStatus(navigator.onLine ? 'disconnected' : 'offline');
  };

  const connect = async () => {
    disconnect();
    const cfg = getSbConfig();
    if (!cfg.url || !cfg.anonKey) {
      setStatus('disconnected');
      return;
    }
    const existingSess = getSbSession();
    if (!existingSess || !existingSess.access_token || !existingSess.user?.id) {
      setStatus(navigator.onLine ? 'disconnected' : 'offline');
      return;
    }
    if (!navigator.onLine) {
      setStatus('offline');
      return;
    }
    if (cfg.autoSync === false) {
      setStatus('synced', 'Manual Backup မုဒ်');
      return;
    }

    active = true;
    try {
      const sess = await sbEnsureValidToken();
      if (!active) return;

      lastAppliedUpdatedAt = sess.last_backup_at || lastAppliedUpdatedAt;
      client = createClient(cfg.url, cfg.anonKey, {
        auth: {
          persistSession: false,
          autoRefreshToken: false,
          detectSessionInUrl: false,
        },
        realtime: {
          params: { eventsPerSecond: 4 },
        },
      });
      client.realtime.setAuth(sess.access_token);

      const userId = sess.user.id;
      if (!isUuidLike(userId)) {
        setStatus('error', 'Cloud User ID မမှန်ကန်ပါ');
        return;
      }
      channel = client
        .channel(`pos_backups:${userId}`)
        .on(
          'postgres_changes',
          {
            event: '*',
            schema: 'public',
            table: 'pos_backups',
            filter: `user_id=eq.${userId}`,
          },
          (eventPayload) => {
            const nextRow = eventPayload.new as
              | { user_id?: string; payload?: PosState; updated_at?: string }
              | undefined;
            if (!nextRow || !nextRow.payload) return;
            if (nextRow.user_id && String(nextRow.user_id) !== String(userId)) return;
            const remoteMeta = nextRow.payload._syncMeta;
            const skip = shouldSkipRemoteSync({
              localDeviceId: deviceId,
              remoteDeviceId: remoteMeta?.deviceId,
              lastAppliedUpdatedAt,
              remoteUpdatedAt: nextRow.updated_at || remoteMeta?.updatedAt || null,
              hasPendingLocalChanges: pushInFlight || hasPendingSync(),
            });
            if (skip) return;
            if (
              !Array.isArray(nextRow.payload.products) ||
              !Array.isArray(nextRow.payload.sales)
            ) {
              return;
            }
            const nextUpdatedAt = nextRow.updated_at || new Date().toISOString();
            lastAppliedUpdatedAt = nextUpdatedAt;
            const currentSess = getSbSession();
            if (currentSess) {
              currentSess.last_backup_at = nextUpdatedAt;
              saveSbSession(currentSess);
            }
            options.onRemoteState(nextRow.payload, nextUpdatedAt);
            setStatus('synced', 'အခြားစက်မှ Real-Time Update ရရှိပြီး');
          },
        )
        .subscribe((subStatus) => {
          if (!active) return;
          if (subStatus === 'SUBSCRIBED') {
            setStatus(hasPendingSync() ? 'pending' : 'synced', 'Real-Time ချိတ်ဆက်ပြီး');
            if (hasPendingSync()) {
              void flushPendingIfOnline();
            }
          } else if (subStatus === 'CHANNEL_ERROR' || subStatus === 'TIMED_OUT') {
            setStatus('error', 'Real-Time ချိတ်ဆက်မှု ပြတ်တောက်နေသည်');
          }
        });
    } catch (err) {
      setStatus('error', err instanceof Error ? err.message : 'Auto-Sync ချိတ်၍မရပါ');
    }
  };

  return {
    connect,
    disconnect,
    schedulePush,
    flushPendingIfOnline,
    getStatus: () => status,
  };
}
