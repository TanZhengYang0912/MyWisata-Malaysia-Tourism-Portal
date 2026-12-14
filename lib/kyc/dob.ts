import { getMalaysiaDateInputValue } from '@/lib/datetime/date-input';

export function isValidTwoDigitCalendarPrefix(yymmdd: string): boolean {
  if (!/^\d{6}$/.test(yymmdd)) return false;
  const yy = Number(yymmdd.slice(0, 2));
  const mm = Number(yymmdd.slice(2, 4));
  const dd = Number(yymmdd.slice(4, 6));
  if (mm < 1 || mm > 12 || dd < 1) return false;
  const maxDay = Math.max(
    new Date(Date.UTC(1900 + yy, mm, 0)).getUTCDate(),
    new Date(Date.UTC(2000 + yy, mm, 0)).getUTCDate(),
  );
  return dd <= maxDay;
}

export function computeAgeYears(birthDateIso: string, todayIso = getMalaysiaDateInputValue()): number | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(birthDateIso) || birthDateIso > todayIso) return null;
  const [by, bm, bd] = birthDateIso.split('-').map(Number);
  const [ty, tm, td] = todayIso.split('-').map(Number);
  const parsed = new Date(`${birthDateIso}T00:00:00.000Z`);
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== birthDateIso) return null;
  let age = ty - by;
  if (tm < bm || (tm === bm && td < bd)) age -= 1;
  return age >= 0 ? age : null;
}

export function extractKycBirthSummary(input: {
  documentType: 'national_id' | 'passport' | 'driving_license';
  documentNumber?: string | null;
  passportBirthDate?: string | null;
  profileDateOfBirth?: string | null;
  today?: string;
}): { birthDate: string | null; age: number | null; matchesProfile: boolean | null } {
  const today = input.today ?? getMalaysiaDateInputValue();
  const compact = input.documentNumber?.replace(/[^0-9]/g, '') ?? '';
  const yymmdd = (input.documentType === 'national_id' || input.documentType === 'driving_license') && compact.length === 12
    ? compact.slice(0, 6)
    : input.passportBirthDate && /^\d{6}$/.test(input.passportBirthDate)
      ? input.passportBirthDate
      : null;

  if (!yymmdd || !isValidTwoDigitCalendarPrefix(yymmdd)) {
    return { birthDate: null, age: null, matchesProfile: null };
  }

  const profileDob = input.profileDateOfBirth && /^\d{4}-\d{2}-\d{2}$/.test(input.profileDateOfBirth)
    ? input.profileDateOfBirth
    : null;
  const mmdd = `${yymmdd.slice(2, 4)}-${yymmdd.slice(4, 6)}`;
  let birthDate: string | null = null;

  if (profileDob && profileDob.slice(2).replace(/-/g, '') === yymmdd) {
    birthDate = profileDob;
  } else {
    const yy = Number(yymmdd.slice(0, 2));
    const currentCentury = Math.floor(Number(today.slice(0, 4)) / 100) * 100;
    let yyyy = currentCentury + yy;
    if (`${yyyy}-${mmdd}` > today) yyyy -= 100;
    const candidate = `${yyyy}-${mmdd}`;
    const parsed = new Date(`${candidate}T00:00:00.000Z`);
    if (Number.isFinite(parsed.getTime()) && parsed.toISOString().slice(0, 10) === candidate) {
      birthDate = candidate;
    }
  }

  if (!birthDate) return { birthDate: null, age: null, matchesProfile: null };
  const matchesProfile = profileDob ? profileDob === birthDate : null;
  return { birthDate, age: computeAgeYears(birthDate, today), matchesProfile };
}

type ProfileDobQuery = {
  select?: (columns: string) => ProfileDobQuery;
  eq?: (column: string, value: string) => ProfileDobQuery;
  maybeSingle?: () => PromiseLike<{ data?: unknown; error?: unknown }>;
};

type ProfileDobReader = {
  from?: (table: string) => unknown;
};

export async function resolvePostOcrBirthPreview(input: {
  service: ProfileDobReader;
  userId: string;
  documentType: 'national_id' | 'passport' | 'driving_license';
  documentNumber?: string | null;
  passportBirthDate?: string | null;
}): Promise<{ dobMatchesProfile?: boolean; extractedAge?: number }> {
  let profileDateOfBirth: string | null = null;
  try {
    const table = input.service.from?.('profile_personal_details') as ProfileDobQuery | undefined;
    const query = table?.select?.('date_of_birth')?.eq?.('user_id', input.userId);
    if (query?.maybeSingle) {
      const { data, error } = await query.maybeSingle();
      if (!error && data && typeof data === 'object' && 'date_of_birth' in data && typeof data.date_of_birth === 'string') {
        profileDateOfBirth = data.date_of_birth;
      }
    }
  } catch {
    profileDateOfBirth = null;
  }
  const summary = extractKycBirthSummary({
    documentType: input.documentType,
    documentNumber: input.documentNumber,
    passportBirthDate: input.passportBirthDate,
    profileDateOfBirth,
  });
  return {
    ...(summary.matchesProfile !== null ? { dobMatchesProfile: summary.matchesProfile } : {}),
    ...(summary.age !== null ? { extractedAge: summary.age } : {}),
  };
}
