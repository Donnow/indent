import { readdirSync } from "node:fs";
import ts from "typescript-eslint";
import js from "@eslint/js";
import globals from "globals";

const features = readdirSync(
  new URL("./frontend/src/features/", import.meta.url),
  {
    withFileTypes: true,
  },
)
  .filter((entry) => entry.isDirectory())
  .map((entry) => entry.name);
const backendForbidden = ["frontend", "solid-js", "vite"];
const frontendForbidden = ["backend", "node", "hono", "wrangler"];
function boundary(folder, forbidden) {
  return {
    files: [folder + "/**/*.{js,ts,tsx}"],
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "(?:^|/)(?:" + forbidden.join("|") + ")(?:/|:|$)",
              message: "请检查模块依赖方向，见 docs/engineering.md",
            },
          ],
        },
      ],
      "no-restricted-syntax": ["error", "ImportExpression"],
    },
  };
}
export default [
  {
    ignores: ["**/dist/**", "**/dist-edge/**", "node_modules/**", "vendor/**"],
  },
  js.configs.recommended,
  ...ts.configs.recommended,
  {
    files: ["**/*.js"],
    ...ts.configs.disableTypeChecked,
    rules: {
      "@typescript-eslint/no-unused-vars": "off",
      "@typescript-eslint/no-unused-expressions": "off",
      "@typescript-eslint/no-require-imports": "off",
    },
  },
  {
    files: ["**/*.{ts,tsx}"],
    rules: {
      "@typescript-eslint/no-unused-expressions": "off",
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["shared/{domain,protocol}/**/*.{js,ts}"],
    languageOptions: { globals: { crypto: "readonly" } },
    rules: {
      "no-restricted-imports": [
        "error",
        {
          patterns: [
            {
              regex: "^(?![.]/[^/]+[.](js|ts)$)",

              message: "共享模块只允许导入本目录中的模块",
            },
          ],
        },
      ],
      "no-restricted-syntax": ["error", "ImportExpression"],
    },
  },
  boundary("backend/src", backendForbidden),
  boundary("backend/src/{sync,http}", [
    ...backendForbidden,
    "node",
    "worker[.]ts",
    "hono",
    "storage/repository[.]ts",
  ]),
  boundary("frontend/src", frontendForbidden),
  boundary("frontend/src/{ui,rendering,document,infrastructure}", [
    ...frontendForbidden,
    "features",
    "shell",
  ]),
  ...features.map((name) =>
    boundary("frontend/src/features/" + name, [
      ...frontendForbidden,
      "shell",
      ...features
        .filter((other) => other !== name)
        .map((other) => other.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")),
    ]),
  ),
  {
    files: ["frontend/src/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.browser,
      },
    },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-irregular-whitespace": [
        "error",
        { skipStrings: true, skipTemplates: true },
      ],
      "no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["backend/src/**/*.js", "scripts/**/*.{js,mjs}"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.node,
      },
    },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-irregular-whitespace": [
        "error",
        { skipStrings: true, skipTemplates: true },
      ],
      "no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["tests/**/*.js", "*/tests/**/*.js"],
    languageOptions: {
      ecmaVersion: "latest",
      sourceType: "module",
      globals: {
        ...globals.node,
        ...globals.browser,
      },
    },
    rules: {
      "no-empty": ["error", { allowEmptyCatch: true }],
      "no-irregular-whitespace": [
        "error",
        { skipStrings: true, skipTemplates: true },
      ],
      "no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", caughtErrorsIgnorePattern: "^_" },
      ],
    },
  },
];
