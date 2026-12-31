import jsdoc from "eslint-plugin-jsdoc";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist", "src-tauri", "**/.wrangler"] },
  tseslint.configs.recommended,
  {
    files: ["src/**/*.{ts,tsx}", "server/**/*.ts", "scripts/**/*.mjs"],
    ignores: ["**/*.test.*"],
    plugins: { jsdoc },
    rules: {
      // Project rule: every function has a Doxygen-style header.
      "jsdoc/require-jsdoc": [
        "error",
        {
          require: { FunctionDeclaration: true, MethodDefinition: true, ClassDeclaration: true },
          contexts: ["VariableDeclarator > ArrowFunctionExpression", "TSInterfaceDeclaration"],
        },
      ],
      "jsdoc/require-description": "error",
      "jsdoc/require-param": ["error", { checkDestructured: false }],
      "jsdoc/require-param-description": "error",
      "jsdoc/check-param-names": ["error", { checkDestructured: false }],
      "jsdoc/require-returns": "error",
    },
  },
);
