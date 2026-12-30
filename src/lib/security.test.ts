import test from 'node:test';
import assert from 'node:assert/strict';
import {
  AUDIT_MAX_ENTRIES,
  appendAuditEntry,
  computeNextLockoutState,
  constantTimeEqual,
  createEmptyLockoutState,
  createPinCredential,
  getLockoutRemainingSec,
  hasConfiguredOwner,
  isUuidLike,
  validatePinStrength,
  verifyAccountPin,
} from './security';
import { createDefaultAccounts } from './posData';
import { isForbiddenSupabaseKey } from './supabaseSync';
import type { Account } from './posTypes';

test('fresh install creates zero hardcoded default accounts', () => {
  assert.deepEqual(createDefaultAccounts(), []);
  assert.equal(hasConfiguredOwner([]), false);
});

test('validatePinStrength enforces 6+ digits and rejects weak/repeated/sequential PINs', () => {
  assert.equal(validatePinStrength('48291').ok, false);
  assert.equal(validatePinStrength('abcdef').ok, false);
  assert.equal(validatePinStrength('777777').ok, false);
  assert.equal(validatePinStrength('121212').ok, false);
  assert.equal(validatePinStrength('123123').ok, false);
  assert.equal(validatePinStrength('112233').ok, false);
  assert.equal(validatePinStrength('123456').ok, false);
  assert.equal(validatePinStrength('654321').ok, false);
  assert.equal(validatePinStrength('987654').ok, false);
  assert.equal(validatePinStrength('012345').ok, false);
  assert.equal(validatePinStrength('123321').ok, false);
  assert.equal(validatePinStrength('808080').ok, false);

  assert.equal(validatePinStrength('482916').ok, true);
  assert.equal(validatePinStrength('73915482').ok, true);
});

test('salted SHA-256 PIN hashing produces distinct salts and verifies correctly', async () => {
  const c1 = await createPinCredential('482916');
  const c2 = await createPinCredential('482916');
  assert.notEqual(c1.pinSalt, c2.pinSalt);
  assert.notEqual(c1.pinHash, c2.pinHash);
  assert.equal(c1.pinHash.length, 64);

  const owner: Account = {
    id: 'acc_1',
    username: 'owner1',
    fullName: 'Owner',
    role: 'owner',
    pinHash: c1.pinHash,
    pinSalt: c1.pinSalt,
  };
  assert.equal(hasConfiguredOwner([owner]), true);

  const okRes = await verifyAccountPin(owner, '482916');
  assert.deepEqual(okRes, { ok: true, legacy: false, weak: false });

  const badRes = await verifyAccountPin(owner, '482917');
  assert.equal(badRes.ok, false);
});

test('verifyAccountPin flags legacy plaintext credential for forced migration', async () => {
  const legacyAcc: Account = {
    id: 'acc_legacy',
    username: 'oldowner',
    password: 'legacy-test-value-not-strong',
    fullName: 'Legacy Owner',
    role: 'owner',
  };
  const res = await verifyAccountPin(legacyAcc, 'legacy-test-value-not-strong');
  assert.equal(res.ok, true);
  assert.equal(res.legacy, true);
  assert.equal(res.weak, true);
  assert.equal(constantTimeEqual('abc', 'abc'), true);
  assert.equal(constantTimeEqual('abc', 'abd'), false);
});

test('wrong-PIN lockout triggers after 5 failures and escalates delay', () => {
  let state = createEmptyLockoutState();
  const t0 = 1_000_000;
  for (let i = 1; i <= 4; i += 1) {
    const step = computeNextLockoutState(state, t0 + i * 100);
    assert.equal(step.justLocked, false);
    state = step.next;
  }
  const fifth = computeNextLockoutState(state, t0 + 500);
  assert.equal(fifth.justLocked, true);
  assert.equal(fifth.lockDurationSec, 30);
  assert.equal(getLockoutRemainingSec(fifth.next, t0 + 500), 30);
  assert.equal(getLockoutRemainingSec(fifth.next, t0 + 30_500), 0);

  // Subsequent lockout doubles to 60s
  let after = fifth.next;
  for (let i = 1; i <= 5; i += 1) {
    const step = computeNextLockoutState(after, t0 + 60_000 + i * 100);
    after = step.next;
    if (i === 5) assert.equal(step.lockDurationSec, 60);
  }
});

test('appendAuditEntry prepends newest entry and enforces cap', () => {
  let list = appendAuditEntry([], {
    actor: 'owner',
    actorRole: 'owner',
    action: 'login_success',
    detail: 'Initial',
    level: 'info',
  });
  for (let i = 0; i < AUDIT_MAX_ENTRIES + 20; i += 1) {
    list = appendAuditEntry(list, {
      actor: 'owner',
      actorRole: 'owner',
      action: 'price_change',
      detail: `edit-${i}`,
      level: 'warning',
    });
  }
  assert.equal(list.length, AUDIT_MAX_ENTRIES);
  assert.equal(list[0].detail, `edit-${AUDIT_MAX_ENTRIES + 19}`);
});

test('isUuidLike validates Supabase user IDs strictly', () => {
  assert.equal(isUuidLike('550e8400-e29b-41d4-a716-446655440000'), true);
  assert.equal(isUuidLike('not-a-uuid'), false);
  assert.equal(isUuidLike(''), false);
});

test('isForbiddenSupabaseKey blocks service_role and secret keys while allowing publishable/anon keys', () => {
  const b64url = (obj: object) =>
    Buffer.from(JSON.stringify(obj), 'utf8').toString('base64url');
  const anonJwt = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ role: 'anon' })}.sig`;
  const serviceJwt = `${b64url({ alg: 'HS256', typ: 'JWT' })}.${b64url({ role: 'service_role' })}.sig`;

  assert.equal(isForbiddenSupabaseKey(''), false);
  assert.equal(isForbiddenSupabaseKey('sb_publishable_examplePublicKey123'), false);
  assert.equal(isForbiddenSupabaseKey(anonJwt), false);
  assert.equal(isForbiddenSupabaseKey('sb_secret_exampleSecretKey123'), true);
  assert.equal(isForbiddenSupabaseKey('my_service_role_token'), true);
  assert.equal(isForbiddenSupabaseKey(serviceJwt), true);
});
