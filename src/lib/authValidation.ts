import { validatePinStrength } from './security';

export interface FirstRunFieldErrors {
  fullName?: string;
  username?: string;
  pin?: string;
  confirmPin?: string;
}

export interface FirstRunValidationResult {
  ok: boolean;
  errors: FirstRunFieldErrors;
  firstInvalidField: keyof FirstRunFieldErrors | null;
  summaryMessage: string;
}

export function validateFirstRunSetupForm(input: {
  fullName: string;
  username: string;
  pin: string;
  confirmPin: string;
}): FirstRunValidationResult {
  const fullName = String(input.fullName ?? '').trim();
  const username = String(input.username ?? '').trim();
  const pin = String(input.pin ?? '').trim();
  const confirmPin = String(input.confirmPin ?? '').trim();

  const errors: FirstRunFieldErrors = {};

  if (!fullName) {
    errors.fullName = 'ဆိုင်ရှင်အမည် ဖြည့်သွင်းပေးပါ။';
  }

  if (!username) {
    errors.username = 'Username ဖြည့်သွင်းပေးပါ။';
  } else if (/\s/.test(username)) {
    errors.username = 'Username တွင် Space မပါရပါ။';
  }

  if (!pin) {
    errors.pin = 'ဆိုင်ရှင် PIN ဖြည့်သွင်းပေးပါ။';
  } else {
    const strength = validatePinStrength(pin);
    if (!strength.ok) {
      errors.pin = strength.reason || 'PIN မခိုင်မာပါ။';
    }
  }

  if (!confirmPin) {
    errors.confirmPin = 'PIN အတည်ပြုချက် ပြန်လည်ဖြည့်သွင်းပေးပါ။';
  } else if (pin && pin !== confirmPin) {
    errors.confirmPin = 'PIN နှစ်ခု မတူညီပါ။ ပြန်လည်စစ်ဆေးပါ။';
  }

  const order: Array<keyof FirstRunFieldErrors> = ['fullName', 'username', 'pin', 'confirmPin'];
  const firstInvalidField = order.find((k) => Boolean(errors[k])) || null;
  const summaryMessage = firstInvalidField ? String(errors[firstInvalidField]) : '';

  return {
    ok: firstInvalidField === null,
    errors,
    firstInvalidField,
    summaryMessage,
  };
}

export interface ForcePinFieldErrors {
  pin?: string;
  confirmPin?: string;
}

export interface ForcePinValidationResult {
  ok: boolean;
  errors: ForcePinFieldErrors;
  firstInvalidField: keyof ForcePinFieldErrors | null;
  summaryMessage: string;
}

export function validateForcePinForm(input: {
  pin: string;
  confirmPin: string;
}): ForcePinValidationResult {
  const pin = String(input.pin ?? '').trim();
  const confirmPin = String(input.confirmPin ?? '').trim();
  const errors: ForcePinFieldErrors = {};

  if (!pin) {
    errors.pin = 'PIN အသစ် ဖြည့်သွင်းပေးပါ။';
  } else {
    const strength = validatePinStrength(pin);
    if (!strength.ok) {
      errors.pin = strength.reason || 'PIN မခိုင်မာပါ။';
    }
  }

  if (!confirmPin) {
    errors.confirmPin = 'PIN အသစ် ပြန်လည်အတည်ပြုပေးပါ။';
  } else if (pin && pin !== confirmPin) {
    errors.confirmPin = 'PIN အသစ် နှစ်ခု မတူညီပါ။ ပြန်လည်စစ်ဆေးပါ။';
  }

  const order: Array<keyof ForcePinFieldErrors> = ['pin', 'confirmPin'];
  const firstInvalidField = order.find((k) => Boolean(errors[k])) || null;
  return {
    ok: firstInvalidField === null,
    errors,
    firstInvalidField,
    summaryMessage: firstInvalidField ? String(errors[firstInvalidField]) : '',
  };
}

export interface LoginFieldErrors {
  username?: string;
  pin?: string;
}

export interface LoginValidationResult {
  ok: boolean;
  errors: LoginFieldErrors;
  firstInvalidField: keyof LoginFieldErrors | null;
  summaryMessage: string;
}

export function validateLoginForm(input: {
  username: string;
  pin: string;
}): LoginValidationResult {
  const username = String(input.username ?? '').trim();
  const pin = String(input.pin ?? '').trim();
  const errors: LoginFieldErrors = {};

  if (!username) {
    errors.username = 'Username ဖြည့်သွင်းပေးပါ။';
  }
  if (!pin) {
    errors.pin = 'PIN ဖြည့်သွင်းပေးပါ။';
  }

  const order: Array<keyof LoginFieldErrors> = ['username', 'pin'];
  const firstInvalidField = order.find((k) => Boolean(errors[k])) || null;
  return {
    ok: firstInvalidField === null,
    errors,
    firstInvalidField,
    summaryMessage: firstInvalidField ? String(errors[firstInvalidField]) : '',
  };
}

export function shouldRenderPosShell(params: {
  hasAuthenticatedUser: boolean;
  mustChangePin?: boolean;
}): boolean {
  return Boolean(params.hasAuthenticatedUser && !params.mustChangePin);
}
