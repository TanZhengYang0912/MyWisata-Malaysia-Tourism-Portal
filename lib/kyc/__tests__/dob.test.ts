import { describe, expect, it } from 'vitest';
import { computeAgeYears, extractKycBirthSummary, isValidTwoDigitCalendarPrefix } from '../dob';

describe('KYC DOB and age derivation', () => {
  it('validates 6-digit YYMMDD calendar prefixes and rejects non-date 12-digit noise', () => {
    expect(isValidTwoDigitCalendarPrefix('380512')).toBe(true);
    expect(isValidTwoDigitCalendarPrefix('991301')).toBe(false);
    expect(isValidTwoDigitCalendarPrefix('900230')).toBe(false);
    expect(isValidTwoDigitCalendarPrefix('000229')).toBe(true);
  });

  it('keeps 1938 alive with accurate age and preserves older centuries when profile DOB matches YYMMDD', () => {
    expect(computeAgeYears('1938-05-12', '2026-12-10')).toBe(88);
    expect(computeAgeYears('1938-12-20', '2026-12-10')).toBe(87);

    expect(extractKycBirthSummary({
      documentType: 'national_id',
      documentNumber: '380512-10-1234',
      today: '2026-12-10',
    })).toEqual({ birthDate: '1938-05-12', age: 88, matchesProfile: null });

    expect(extractKycBirthSummary({
      documentType: 'national_id',
      documentNumber: '200101-10-1234',
      profileDateOfBirth: '1920-01-01',
      today: '2026-12-10',
    })).toEqual({ birthDate: '1920-01-01', age: 106, matchesProfile: true });
  });

  it('flags mismatch when OCR digits differ from saved profile DOB', () => {
    expect(extractKycBirthSummary({
      documentType: 'national_id',
      documentNumber: '880512-10-1234',
      profileDateOfBirth: '1938-05-12',
      today: '2026-12-10',
    })).toEqual({ birthDate: '1988-05-12', age: 38, matchesProfile: false });
  });
});
