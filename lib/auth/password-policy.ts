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

export function generateStrongPassword(length = 16): string {
  const upper = "ABCDEFGHJKLMNPQRSTUVWXYZ";
  const lower = "abcdefghijkmnopqrstuvwxyz";
  const digits = "23456789";
  const symbols = "!@#$%&*-_?";
  const all = upper + lower + digits + symbols;
  const pick = (chars: string, byte: number) => chars[byte % chars.length];
  const bytes = new Uint8Array(length);
  globalThis.crypto.getRandomValues(bytes);
  const result = [
    pick(upper, bytes[0]),
    pick(lower, bytes[1]),
    pick(digits, bytes[2]),
    pick(symbols, bytes[3]),
  ];
  for (let i = 4; i < length; i += 1) result.push(pick(all, bytes[i]));
  const shuffleBytes = new Uint8Array(result.length);
  globalThis.crypto.getRandomValues(shuffleBytes);
  for (let i = result.length - 1; i > 0; i -= 1) {
    const j = shuffleBytes[i] % (i + 1);
    [result[i], result[j]] = [result[j], result[i]];
  }
  return result.join("");
}
