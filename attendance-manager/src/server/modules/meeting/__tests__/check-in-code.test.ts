import { generateCheckInCode, normalizeCheckInCode } from '../check-in-code';

describe('normalizeCheckInCode', () => {
  it('lowercases and trims a valid code', () => {
    expect(normalizeCheckInCode('  AB1C ')).toBe('ab1c');
  });

  it.each([undefined, null, 123, '', 'abc', 'abc12', 'ab-1', 'a b1'])(
    'rejects %p',
    (input) => {
      expect(normalizeCheckInCode(input)).toBeNull();
    },
  );
});

describe('generateCheckInCode', () => {
  const codes = Array.from({ length: 500 }, () => generateCheckInCode());

  it('produces 4 lowercase alphanumeric characters', () => {
    for (const code of codes) {
      expect(code).toMatch(/^[0-9a-z]{4}$/);
    }
  });

  it('produces different codes', () => {
    expect(new Set(codes).size).toBeGreaterThan(1);
  });
});
