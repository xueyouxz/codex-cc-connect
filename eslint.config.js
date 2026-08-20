export default [
  {
    ignores: [
      "node_modules/**",
      "execution/**",
      "local-private/**",
      "deploy/**",
      "containers/**",
    ],
  },
  {
    files: ["**/*.js", "**/*.mjs"],
    rules: {
      "no-constant-condition": "error",
      "no-debugger": "error",
      "no-duplicate-case": "error",
      "no-unreachable": "error",
      "no-unused-vars": ["warn", { args: "none" }],
    },
  },
];
