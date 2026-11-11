import js from "@eslint/js";
import tseslint from "typescript-eslint";
import react from "eslint-plugin-react";
import reactHooks from "eslint-plugin-react-hooks";
import globals from "globals";

export default tseslint.config(
  {
    ignores: [
      "**/node_modules/**",
      "**/dist/**",
      "out/**",
      "tracks/**",
      "coverage/**",
      "playwright-report/**",
      "test-results/**",
    ],
  },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    languageOptions: { globals: { ...globals.node, ...globals.browser } },
    rules: {
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^_", varsIgnorePattern: "^_" },
      ],
    },
  },
  {
    files: ["apps/web/src/**/*.tsx"],
    plugins: { react, "react-hooks": reactHooks },
    settings: { react: { version: "19" } },
    rules: {
      ...reactHooks.configs.recommended.rules,
      "react-hooks/set-state-in-effect": "off",
      "react-hooks/refs": "off",
      "react-hooks/immutability": "off",
      // I01-R2: no hard-coded UI strings in JSX; use t().
      "react/jsx-no-literals": [
        "error",
        {
          noStrings: false,
          allowedStrings: [
            "·",
            "—",
            "–",
            "/",
            ":",
            "%",
            "×",
            "+",
            "−",
            "▶",
            "❚❚",
            "■",
            "●",
            "▲",
            "▼",
            "÷",
            "⟲",
            "◀",
            "◀◀",
            "▶▶",
            "✕",
            "…",
            "(",
            ")",
            "♩",
            "=",
          ],
          ignoreProps: true,
        },
      ],
    },
  },
  {
    files: ["apps/web/public/**/*.js"],
    languageOptions: {
      globals: {
        ...globals.worker,
        AudioWorkletProcessor: "readonly",
        registerProcessor: "readonly",
        currentFrame: "readonly",
        sampleRate: "readonly",
      },
    },
  },
);
