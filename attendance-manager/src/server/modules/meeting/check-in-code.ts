import { randomInt } from 'node:crypto';

export const CHECK_IN_CODE_ALPHABET = '0123456789abcdefghijklmnopqrstuvwxyz';
export const CHECK_IN_CODE_LENGTH = 4;
export const CHECK_IN_CODE_TTL_MS = 30_000;

const checkInCodePattern = new RegExp(
  `^[${CHECK_IN_CODE_ALPHABET}]{${CHECK_IN_CODE_LENGTH}}$`,
);

export function normalizeCheckInCode(input: unknown): string | null {
  if (typeof input !== 'string') return null;
  const code = input.trim().toLowerCase();
  return checkInCodePattern.test(code) ? code : null;
}

export function generateCheckInCode(): string {
  let code = '';
  for (let i = 0; i < CHECK_IN_CODE_LENGTH; i++) {
    code += CHECK_IN_CODE_ALPHABET[randomInt(CHECK_IN_CODE_ALPHABET.length)];
  }
  return code;
}
