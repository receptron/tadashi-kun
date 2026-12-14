import js from "@eslint/js";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["lib/**", "node_modules/**"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["**/*.ts"],
    languageOptions: { globals: globals.node },
    rules: {
      indent: "off",
      quotes: ["error", "double", { avoidEscape: true }],
      semi: ["error", "always"],
      "linebreak-style": ["error", "unix"],
      "@typescript-eslint/no-unused-vars": [
        "error",
        { argsIgnorePattern: "^__", varsIgnorePattern: "^__" },
      ],
      "@typescript-eslint/no-explicit-any": "error",
    },
  },
);
