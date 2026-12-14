import { defineConfig, globalIgnores } from "eslint/config";
import nextVitals from "eslint-config-next/core-web-vitals";
import nextTs from "eslint-config-next/typescript";

const eslintConfig = defineConfig([
  // Next's default source glob omits CJS; the isolated OCR runtime requires it.
  ...nextVitals.map((config) => config.name === "next"
    ? { ...config, files: [...config.files, "lib/kyc/runtime/*.cjs"] }
    : config),
  ...nextTs,
  // Override default ignores of eslint-config-next.
  globalIgnores([
    // Default ignores of eslint-config-next:
    ".next/**",
    "out/**",
    "output/**",
    "build/**",
    ".worktrees/**",
    "public/maplibre/**",
    "vendor/braces/**",
    "next-env.d.ts",
    "Docs/**",
    ".ai-context/**",
  ]),
  {
    rules: {
      "@typescript-eslint/no-explicit-any": "error",
      "@typescript-eslint/no-unused-vars": ["warn", {
        argsIgnorePattern: "^_",
        varsIgnorePattern: "^_",
        caughtErrorsIgnorePattern: "^_",
        ignoreRestSiblings: true,
      }],
      "react-hooks/incompatible-library": "warn",
      "react-hooks/set-state-in-effect": "warn",
      "react/no-unescaped-entities": "warn",
      "react-hooks/exhaustive-deps": "warn",
      "react-hooks/refs": "warn",
    }
  }
]);

export default eslintConfig;
