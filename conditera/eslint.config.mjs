import nextConfig from 'eslint-config-next';

const eslintConfig = [
  ...nextConfig,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
    },
  },
  {
    ignores: ['node_modules/**', '.next/**', 'out/**', 'runtime/**', 'scripts/**', 'services/**'],
  },
];

export default eslintConfig;
