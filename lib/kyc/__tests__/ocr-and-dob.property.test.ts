import { describe, expect, it } from "vitest";
import { computeAgeYears, extractKycBirthSummary, isValidTwoDigitCalendarPrefix } from "@/lib/kyc/dob";
import { extractKycFields, isValidIcDatePrefix } from "../runtime/ocr-fields.cjs";
import { forAll, intBetween, pick, randomIsoDate } from "@/tests/helpers/property";

describe("KYC OCR and birth-date property invariants", () => {
  it("property: across 300 random YYMMDD prefixes, profile DOBs, and today dates, birth summary never yields future birthDate, negative age, or false profile matches", async () => {
    await forAll(0x6b796301, 300, (rng) => {
      const yy = String(intBetween(rng, 0, 99)).padStart(2, "0");
      const mm = String(intBetween(rng, 0, 13)).padStart(2, "0");
      const dd = String(intBetween(rng, 0, 32)).padStart(2, "0");
      const yymmdd = `${yy}${mm}${dd}`;

      const icSuffix = `${String(intBetween(rng, 1, 16)).padStart(2, "0")}${String(intBetween(rng, 1000, 9999)).padStart(4, "0")}`;
      const docNumber = `${yymmdd}${icSuffix}`;
      const today = randomIsoDate(rng, 2020, 2030);
      const profileDob = rng() < 0.7 ? randomIsoDate(rng, 1930, 2020) : null;

      expect(isValidTwoDigitCalendarPrefix(yymmdd)).toBe(isValidIcDatePrefix(yymmdd));

      const summary = extractKycBirthSummary({
        documentType: "national_id",
        documentNumber: docNumber,
        profileDateOfBirth: profileDob,
        today,
      });

      if (!isValidTwoDigitCalendarPrefix(yymmdd)) {
        expect(summary.birthDate).toBeNull();
        expect(summary.age).toBeNull();
        expect(summary.matchesProfile).toBeNull();
        return;
      }

      if (summary.birthDate !== null) {
        if (!profileDob || profileDob.slice(2).replace(/-/g, "") !== yymmdd) {
          expect(summary.birthDate <= today).toBe(true);
        }
        if (summary.age !== null) {
          expect(summary.age).toBeGreaterThanOrEqual(0);
          expect(summary.age).toBe(computeAgeYears(summary.birthDate, today));
        }
        if (profileDob) {
          expect(summary.matchesProfile).toBe(summary.birthDate === profileDob);
        } else {
          expect(summary.matchesProfile).toBeNull();
        }
      }
    });
  });

  it("property: across 200 synthetic MyKad OCR layouts, demographic words are never extracted as names and conflicting IDs always fail closed", async () => {
    const firstNames = ["TAN", "NURUL", "AHMAD", "SITI", "KAVITHA", "MUHAMMAD", "CHONG"];
    const lastNames = ["ZHENG YANG", "AIN BINTI ALI", "FAIZ BIN OMAR", "MEI LING", "A/P SUBRAMANIAM"];
    const demographicNoise = ["WARGANEGARA", "LELAKI", "PEREMPUAN", "MALAYSIA", "ISLAM", "MYKAD", "NO 12 JALAN AMPANG"];

    await forAll(0x6b796302, 200, (rng) => {
      const validBirthIso = randomIsoDate(rng, 1945, 2006);
      const icPrefix = validBirthIso.slice(2).replace(/-/g, "");
      const icNumber = `${icPrefix}-${String(intBetween(rng, 1, 14)).padStart(2, "0")}-${String(intBetween(rng, 1000, 9999)).padStart(4, "0")}`;
      const expectedIc = icNumber.replace(/-/g, "");

      const line1Name = `${pick(rng, firstNames)} ${pick(rng, lastNames)}`;
      const line2Name = rng() < 0.4 ? pick(rng, ["BIN HASSAN", "WEI MING"]) : null;
      const noise = pick(rng, demographicNoise);

      // 1. Labelled demographic keyword must never become holderName (Counterexample C check).
      const demographicLabelled = extractKycFields({
        front: [
          { text: "KAD PENGENALAN MALAYSIA", confidence: 95 },
          { text: icNumber, confidence: 94 },
          { text: `NAME: ${noise}`, confidence: 92 },
        ],
        back: [],
      }, "national_id");
      expect(demographicLabelled.holderName).not.toBe(noise);

      // 2. Conflicting second IC must fail closed (unreadable: true, documentNumber: null).
      const otherIc = `900101-14-${String(intBetween(rng, 1000, 8999)).padStart(4, "0")}`;
      if (otherIc.replace(/-/g, "") !== expectedIc) {
        const conflict = extractKycFields({
          front: [{ text: icNumber, confidence: 95 }],
          back: [{ text: otherIc, confidence: 95 }],
        }, "national_id");
        expect(conflict.documentNumber).toBeNull();
        expect(conflict.unreadable).toBe(true);
      }

      // 3. Valid MyKad frontLayout below IC with card context + following address/demographic stop-line extracts full multi-line name.
      const layoutLines = [
        { text: "KAD PENGENALAN MALAYSIA", confidence: 96, bbox: { x0: 80, y0: 40, x1: 600, y1: 75 } },
        { text: icNumber, confidence: 95, bbox: { x0: 80, y0: 140, x1: 420, y1: 170 } },
        { text: line1Name, confidence: 92, bbox: { x0: 80, y0: 210, x1: 480, y1: 240 } },
        ...(line2Name ? [{ text: line2Name, confidence: 91, bbox: { x0: 80, y0: 250, x1: 380, y1: 280 } }] : []),
        { text: "12 JALAN TUN RAZAK", confidence: 90, bbox: { x0: 80, y0: 292, x1: 460, y1: 322 } },
        { text: "WARGANEGARA", confidence: 95, bbox: { x0: 80, y0: 360, x1: 300, y1: 390 } },
      ];

      const extracted = extractKycFields({
        front: layoutLines.map(({ text, confidence }) => ({ text, confidence })),
        back: [],
        frontLayout: { schemaVersion: 1, width: 1000, height: 630, lines: layoutLines },
      }, "national_id");

      expect(extracted.documentNumber).toBe(expectedIc);
      expect(extracted.unreadable).toBe(false);
      expect(extracted.holderName).toBe(line2Name ? `${line1Name} ${line2Name}` : line1Name);
    });
  });
});
