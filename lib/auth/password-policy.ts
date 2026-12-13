export type PasswordValidation = { ok: true } | { ok: false; message: string };

export type PasswordStrength = {
  level: "empty" | "weak" | "medium" | "strong";
  segments: 0 | 1 | 2 | 3;
};

export function getPasswordStrength(password: string): PasswordStrength {
  if (!password) return { level: "empty", segments: 0 };

  const metCriteria = [
    password.length >= 10,
    /[A-Z]/.test(password),
    /[a-z]/.test(password),
    /[0-9]/.test(password),
  ].filter(Boolean).length;

  if (metCriteria === 4) return { level: "strong", segments: 3 };
  if (metCriteria === 3) return { level: "medium", segments: 2 };
  return { level: "weak", segments: 1 };
}

export function validatePassword(password: string): PasswordValidation {
  if (password.length < 10) return { ok: false, message: "Password must be at least 10 characters." };
  if (!/[A-Z]/.test(password)) return { ok: false, message: "Password must include an uppercase letter." };
  if (!/[a-z]/.test(password)) return { ok: false, message: "Password must include a lowercase letter." };
  if (!/[0-9]/.test(password)) return { ok: false, message: "Password must include a number." };
  return { ok: true };
}
