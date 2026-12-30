import test from 'node:test';
import assert from 'node:assert/strict';
import {
  shouldRenderPosShell,
  validateFirstRunSetupForm,
  validateForcePinForm,
  validateLoginForm,
} from './authValidation';

function assertNoEnglishNativeBubble(msg?: string) {
  if (!msg) return;
  assert.doesNotMatch(msg, /please fill out|please lengthen|must match|invalid input/i);
}

test('first-run owner setup reports Burmese inline errors for empty fields and focuses first invalid', () => {
  const res = validateFirstRunSetupForm({ fullName: '', username: '', pin: '', confirmPin: '' });
  assert.equal(res.ok, false);
  assert.equal(res.firstInvalidField, 'fullName');
  assert.ok(res.errors.fullName);
  assert.ok(res.errors.username);
  assert.ok(res.errors.pin);
  assert.ok(res.errors.confirmPin);
  Object.values(res.errors).forEach(assertNoEnglishNativeBubble);
});

test('first-run owner setup rejects too-short, non-numeric, weak/repeated, sequential, and mismatched PINs in Burmese', () => {
  const shortRes = validateFirstRunSetupForm({
    fullName: 'ဒေါ်စမ်းသပ်',
    username: 'test_owner',
    pin: '123',
    confirmPin: '123',
  });
  assert.equal(shortRes.ok, false);
  assert.equal(shortRes.firstInvalidField, 'pin');
  assert.match(shortRes.errors.pin || '', /၆|6/);
  assertNoEnglishNativeBubble(shortRes.errors.pin);

  const nonNum = validateFirstRunSetupForm({
    fullName: 'ဒေါ်စမ်းသပ်',
    username: 'test_owner',
    pin: 'abcdef',
    confirmPin: 'abcdef',
  });
  assert.equal(nonNum.ok, false);
  assert.equal(nonNum.firstInvalidField, 'pin');
  assert.match(nonNum.errors.pin || '', /ဂဏန်း/);

  const weakRep = validateFirstRunSetupForm({
    fullName: 'ဒေါ်စမ်းသပ်',
    username: 'test_owner',
    pin: '111111',
    confirmPin: '111111',
  });
  assert.equal(weakRep.ok, false);
  assert.equal(weakRep.firstInvalidField, 'pin');
  assertNoEnglishNativeBubble(weakRep.errors.pin);

  const weakSeq = validateFirstRunSetupForm({
    fullName: 'ဒေါ်စမ်းသပ်',
    username: 'test_owner',
    pin: '123456',
    confirmPin: '123456',
  });
  assert.equal(weakSeq.ok, false);
  assert.equal(weakSeq.firstInvalidField, 'pin');
  assertNoEnglishNativeBubble(weakSeq.errors.pin);

  const mismatch = validateFirstRunSetupForm({
    fullName: 'ဒေါ်စမ်းသပ်',
    username: 'test_owner',
    pin: '739204',
    confirmPin: '739205',
  });
  assert.equal(mismatch.ok, false);
  assert.equal(mismatch.firstInvalidField, 'confirmPin');
  assert.match(mismatch.errors.confirmPin || '', /မတူညီပါ/);
  assertNoEnglishNativeBubble(mismatch.errors.confirmPin);

  const spaceUser = validateFirstRunSetupForm({
    fullName: 'ဒေါ်စမ်းသပ်',
    username: 'bad user',
    pin: '739204',
    confirmPin: '739204',
  });
  assert.equal(spaceUser.ok, false);
  assert.equal(spaceUser.firstInvalidField, 'username');
  assert.match(spaceUser.errors.username || '', /Space/);

  const ok = validateFirstRunSetupForm({
    fullName: 'ဒေါ်စမ်းသပ်',
    username: 'test_owner',
    pin: '739204',
    confirmPin: '739204',
  });
  assert.equal(ok.ok, true);
  assert.equal(ok.firstInvalidField, null);
  assert.deepEqual(ok.errors, {});
});

test('forced PIN change and login forms report Burmese inline errors without native English bubbles', () => {
  const fEmpty = validateForcePinForm({ pin: '', confirmPin: '' });
  assert.equal(fEmpty.ok, false);
  assert.equal(fEmpty.firstInvalidField, 'pin');
  Object.values(fEmpty.errors).forEach(assertNoEnglishNativeBubble);

  const fMismatch = validateForcePinForm({ pin: '842915', confirmPin: '842916' });
  assert.equal(fMismatch.ok, false);
  assert.equal(fMismatch.firstInvalidField, 'confirmPin');
  assert.match(fMismatch.errors.confirmPin || '', /မတူညီပါ/);

  const fOk = validateForcePinForm({ pin: '842915', confirmPin: '842915' });
  assert.equal(fOk.ok, true);

  const lEmpty = validateLoginForm({ username: '', pin: '' });
  assert.equal(lEmpty.ok, false);
  assert.equal(lEmpty.firstInvalidField, 'username');
  Object.values(lEmpty.errors).forEach(assertNoEnglishNativeBubble);

  const lOk = validateLoginForm({ username: 'owner', pin: '842915' });
  assert.equal(lOk.ok, true);
});

test('shouldRenderPosShell strictly blocks POS shell during first-run setup, login, and forced PIN change', () => {
  assert.equal(shouldRenderPosShell({ hasAuthenticatedUser: false }), false);
  assert.equal(shouldRenderPosShell({ hasAuthenticatedUser: false, mustChangePin: false }), false);
  assert.equal(shouldRenderPosShell({ hasAuthenticatedUser: true, mustChangePin: true }), false);
  assert.equal(shouldRenderPosShell({ hasAuthenticatedUser: true, mustChangePin: false }), true);
});
