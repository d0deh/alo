import tseslint from 'typescript-eslint';

export default tseslint.config(
  {ignores: ['.lab/', 'dist/', '.wrangler/', 'node_modules/']},
  ...tseslint.configs.recommended,
);
