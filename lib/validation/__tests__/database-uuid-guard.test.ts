import { readdirSync, readFileSync } from "node:fs";
import { join, relative, resolve } from "node:path";
import { describe, expect, it } from "vitest";
import { z } from "zod";
import {
  DATABASE_UUID_PATTERN,
  DATABASE_UUID_REGEX,
  databaseUuidSchema,
  isDatabaseUuid,
} from "@/lib/validation/uuid";
import { identitySchema } from "@/lib/validation/profile-schemas";
import {
  recommendationResubmissionSchema,
  recommendationSubmissionSchema,
} from "@/lib/recommendations/submission";
import { findQuery } from "@/lib/admin-ai/queries";
import { sanitizeAuditPayload } from "@/app/api/admin/access-control/_audit-sanitizer";

const SCAN_ROOTS = ["app", "lib", "components", "backend", "hooks", "vendor"];

// Detects Zod v4 strict UUID validators across single/multi-line chains, custom messages,
// aliased imports (z/zod), and strict versioned helpers (uuidv4/v6/v7/guid).
const STRICT_ZOD_UUID_PATTERNS = [
  /\b(?:z|zod)\s*\.\s*(?:uuid|uuidv4|uuidv6|uuidv7|guid)\s*\(/g,
  /\.\s*uuid\s*\(/g,
];

// Detects hand-written strict RFC 4122 UUID regexes that enforce version/variant nibbles
// and therefore reject valid PostgreSQL seeded UUIDs.
const STRICT_RFC4122_REGEX = /\[1-[58]\]\[0-9a-f(?:A-F)?\]\{3\}-\[89ab(?:AB)?\]/gi;

/** Strips JS/TS comments while preserving line count and avoiding strings/template literals. */
function stripCommentsPreservingLines(source: string): string {
  let out = "";
  let i = 0;
  let state: "code" | "single" | "double" | "template" | "line_comment" | "block_comment" = "code";

  while (i < source.length) {
    const ch = source[i];
    const next = source[i + 1];

    if (state === "code") {
      if (ch === "/" && next === "/") {
        state = "line_comment";
        i += 2;
        continue;
      }
      if (ch === "/" && next === "*") {
        state = "block_comment";
        i += 2;
        continue;
      }
      if (ch === "'") state = "single";
      else if (ch === '"') state = "double";
      else if (ch === "`") state = "template";
      out += ch;
      i += 1;
      continue;
    }

    if (state === "line_comment") {
      if (ch === "\n") {
        state = "code";
        out += "\n";
      }
      i += 1;
      continue;
    }

    if (state === "block_comment") {
      if (ch === "*" && next === "/") {
        state = "code";
        i += 2;
        continue;
      }
      if (ch === "\n") out += "\n";
      i += 1;
      continue;
    }

    // String or template literal
    out += ch;
    if (ch === "\\" && i + 1 < source.length) {
      out += next;
      i += 2;
      continue;
    }
    if (
      (state === "single" && ch === "'") ||
      (state === "double" && ch === '"') ||
      (state === "template" && ch === "`")
    ) {
      state = "code";
    }
    i += 1;
  }

  return out;
}

function lineNumberAt(text: string, index: number): number {
  let line = 1;
  for (let i = 0; i < index; i += 1) {
    if (text.charCodeAt(i) === 10) line += 1;
  }
  return line;
}

function collectProductionFiles(dir: string, out: string[] = []): string[] {
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    if (entry.name === "__tests__" || entry.name === "node_modules" || entry.name === ".next") continue;
    const full = join(dir, entry.name);
    if (entry.isDirectory()) {
      collectProductionFiles(full, out);
    } else if (
      (entry.name.endsWith(".ts") || entry.name.endsWith(".tsx")) &&
      !entry.name.endsWith(".test.ts") &&
      !entry.name.endsWith(".test.tsx")
    ) {
      out.push(full);
    }
  }
  return out;
}

describe("databaseUuidSchema project-wide guard", () => {
  it("accepts PostgreSQL seeded and mixed-case UUIDs and rejects malformed/whitespace inputs", () => {
    const validIds = [
      "01d05f15-24e8-5cb5-e62b-51c10a7c0412",
      "01D05F15-24E8-5CB5-E62B-51C10A7C0412",
      "22222222-0000-0000-0000-000000000001",
      "6b731139-9502-aea1-195a-69577476936b",
      "550e8400-e29b-41d4-a716-446655440000",
    ];
    for (const id of validIds) {
      expect(databaseUuidSchema.safeParse(id).success, id).toBe(true);
      expect(isDatabaseUuid(id), id).toBe(true);
      expect(DATABASE_UUID_REGEX.test(id), id).toBe(true);
    }

    const invalidInputs: unknown[] = [
      "",
      "   ",
      "not-a-uuid",
      "01d05f15-24e8-5cb5-e62b-51c10a7c041g",
      " 01d05f15-24e8-5cb5-e62b-51c10a7c0412",
      "01d05f15-24e8-5cb5-e62b-51c10a7c0412 ",
      "01d05f15-24e8-5cb5-e62b-51c10a7c0412\n",
      "01d05f1524e85cb5e62b51c10a7c0412",
      "------------------------------------",
      null,
      undefined,
      123,
      {},
    ];
    for (const value of invalidInputs) {
      expect(databaseUuidSchema.safeParse(value).success, String(value)).toBe(false);
      expect(isDatabaseUuid(value), String(value)).toBe(false);
    }
  });

  it("converts cleanly via z.toJSONSchema without regex flag errors", () => {
    const jsonSchema = z.toJSONSchema(databaseUuidSchema);
    expect(jsonSchema).toMatchObject({
      type: "string",
      pattern: `^${DATABASE_UUID_PATTERN}$`,
    });
  });

  it("preserves trim + optional semantics in admin-ai customer query schema", () => {
    const query = findQuery("orders_count_for_customer");
    expect(query).toBeDefined();
    expect(query!.paramsSchema.safeParse({}).success).toBe(true);
    const padded = query!.paramsSchema.safeParse({ userId: "  01d05f15-24e8-5cb5-e62b-51c10a7c0412  " });
    expect(padded.success).toBe(true);
    if (padded.success) {
      expect((padded.data as { userId?: string }).userId).toBe("01d05f15-24e8-5cb5-e62b-51c10a7c0412");
    }
    expect(query!.paramsSchema.safeParse({ userId: "" }).success).toBe(false);
    expect(query!.paramsSchema.safeParse({ userId: "   " }).success).toBe(false);
  });

  it("retains seeded non-RFC4122 UUIDs in access-control audit logs", () => {
    const seededRoleId = "22222222-0000-0000-0000-000000000001";
    const seededUserId = "01d05f15-24e8-5cb5-e62b-51c10a7c0412";
    const seededAssignmentId = "6b731139-9502-aea1-195a-69577476936b";

    const sanitized = sanitizeAuditPayload(
      {
        roleId: seededRoleId,
        userId: seededUserId,
        assignmentId: seededAssignmentId,
      },
      { action: "staff.role.assigned", entityType: "staff_role_assignment" },
    );

    expect(sanitized).toEqual({
      roleId: seededRoleId,
      userId: seededUserId,
      assignmentId: seededAssignmentId,
    });

    const rejected = sanitizeAuditPayload(
      { roleId: "not-a-uuid", userId: "bad" },
      { action: "staff.role.assigned", entityType: "staff_role_assignment" },
    );
    expect(rejected).toEqual({});
  });

  it("accepts seeded UUIDs in profile and recommendation schemas and blocks case-variant duplicate image IDs", () => {
    expect(
      identitySchema.safeParse({
        fullName: "Aiman Hakim",
        city: "George Town",
        country: "Malaysia",
        cityId: "22222222-0000-0000-0000-000000000001",
        countryCode: "MY",
      }).success,
    ).toBe(true);

    const baseRecommendation = {
      vendorName: "Ghee Hiang Heritage",
      description: "Historic sesame oil and pastry maker operating in George Town since 1856.",
      whyRecommend: "Authentic traditional pastries and friendly service that travellers consistently love.",
      categoryId: "22222222-0000-0000-0000-000000000001",
      location: {
        name: "Ghee Hiang",
        formattedAddress: "216 Jalan Macalister, George Town, Penang",
        latitude: 5.417,
        longitude: 100.321,
      },
      contact: { phone: "+6042272222" },
      imageAttested: true as const,
    };

    expect(
      recommendationSubmissionSchema.safeParse({
        ...baseRecommendation,
        stagedImageIds: ["01d05f15-24e8-5cb5-e62b-51c10a7c0412"],
      }).success,
    ).toBe(true);

    // Case-differing duplicates must be rejected
    expect(
      recommendationSubmissionSchema.safeParse({
        ...baseRecommendation,
        stagedImageIds: [
          "01d05f15-24e8-5cb5-e62b-51c10a7c0412",
          "01D05F15-24E8-5CB5-E62B-51C10A7C0412",
        ],
      }).success,
    ).toBe(false);

    expect(
      recommendationResubmissionSchema.safeParse({
        ...baseRecommendation,
        expectedVersion: "v1",
        retainedImageIds: ["01d05f15-24e8-5cb5-e62b-51c10a7c0412"],
        stagedImageIds: ["01D05F15-24E8-5CB5-E62B-51C10A7C0412"],
      }).success,
    ).toBe(false);
  });

  it("forbids strict Zod v4 UUID calls and strict RFC 4122 regexes in production source files", () => {
    const root = process.cwd();
    const offenders: string[] = [];

    for (const folder of SCAN_ROOTS) {
      const base = resolve(root, folder);
      for (const file of collectProductionFiles(base)) {
        const raw = readFileSync(file, "utf8");
        const stripped = stripCommentsPreservingLines(raw);

        for (const pattern of STRICT_ZOD_UUID_PATTERNS) {
          pattern.lastIndex = 0;
          let match: RegExpExecArray | null;
          while ((match = pattern.exec(stripped)) !== null) {
            offenders.push(`${relative(root, file)}:${lineNumberAt(stripped, match.index)} (strict Zod UUID)`);
          }
        }

        STRICT_RFC4122_REGEX.lastIndex = 0;
        let regexMatch: RegExpExecArray | null;
        while ((regexMatch = STRICT_RFC4122_REGEX.exec(stripped)) !== null) {
          offenders.push(`${relative(root, file)}:${lineNumberAt(stripped, regexMatch.index)} (strict RFC 4122 regex)`);
        }
      }
    }

    expect(offenders).toEqual([]);
  });
});
