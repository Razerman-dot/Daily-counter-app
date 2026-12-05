/**
 * The browser-side rules must agree with the API's rules, otherwise users see
 * "looks fine" here and then an error from the server (or the other way round).
 */
import { describe, expect, test } from 'vitest';
import { passwordProblem, passwordStrength, PASSWORD_RULES } from '../PasswordFields.jsx';
import { MAX_TYPED_COUNT, parseTypedCount, typedCountProblem } from '../EnterCountDialog.jsx';

describe('password rules', () => {
  test.each([
    ['', 'at least 8'],
    ['abc12', 'at least 8'],
    ['abcdefgh', 'letter and one number'],
    ['12345678', 'letter and one number'],
    ['a'.repeat(127) + '1' + 'x', 'at most 128'],
  ])('%j is rejected', (pw, msg) => {
    expect(passwordProblem(pw)).toContain(msg);
  });

  test.each(['password123', 'Abc12345', 'my long passphrase 7', 'a'.repeat(127) + '1'])('%j is accepted', (pw) => {
    expect(passwordProblem(pw)).toBe('');
  });

  test('checklist rules match', () => {
    const ok = (pw) => Object.fromEntries(PASSWORD_RULES.map((r) => [r.id, r.test(pw)]));
    expect(ok('abc')).toEqual({ length: false, letter: true, number: false });
    expect(ok('abcdefg1')).toEqual({ length: true, letter: true, number: true });
  });

  test('strength grows with length and variety, and is "weak" until valid', () => {
    expect(passwordStrength('')).toBe(0);
    expect(passwordStrength('abcdefgh')).toBe(1);
    expect(passwordStrength('abcdefg1')).toBe(2);
    expect(passwordStrength('abcdefghijk1')).toBe(3);
    expect(passwordStrength('Abcdefghijk1!')).toBe(4);
  });
});

describe('typed counts', () => {
  test('parsing accepts commas/spaces, rejects everything else', () => {
    expect(parseTypedCount('1,250')).toBe(1250);
    expect(parseTypedCount(' 42 ')).toBe(42);
    expect(parseTypedCount('1 000')).toBe(1000);
    for (const bad of ['', '-5', '2.5', '1e3', 'abc', '12a']) expect(parseTypedCount(bad)).toBeNaN();
  });

  test('add mode', () => {
    expect(typedCountProblem('add', '', 0)).toBe('Enter a number');
    expect(typedCountProblem('add', '0', 0)).toMatch(/bigger than 0/);
    expect(typedCountProblem('add', '-3', 0)).toMatch(/whole numbers/);
    expect(typedCountProblem('add', '25', 10)).toBe('');
    expect(typedCountProblem('add', String(MAX_TYPED_COUNT), 1)).toMatch(/at most/);
  });

  test('set mode allows 0 and caps at the max', () => {
    expect(typedCountProblem('set', '0', 99)).toBe('');
    expect(typedCountProblem('set', String(MAX_TYPED_COUNT), 0)).toBe('');
    expect(typedCountProblem('set', String(MAX_TYPED_COUNT + 1), 0)).toMatch(/too big/);
  });
});
