import nextConfig from 'eslint-config-next';

const eslintConfig = [
  ...nextConfig,
  {
    rules: {
      '@typescript-eslint/no-explicit-any': 'error',
      // client-only инициализация из sessionStorage/cookie (тема, корзина, контекст желания)
      // безопасна: выполняется после hydration и не может быть вычислена во время SSR.
      'react-hooks/set-state-in-effect': 'warn',
      // DOM-сайд-эффекты (documentElement.dataset для темы) — не мутация React-состояния;
      // правило компилятора адресует мутации пропсов/стейта.
      'react-hooks/immutability': 'warn',
    },
  },
  {
    ignores: ['node_modules/**', '.next/**', 'out/**', 'runtime/**', 'scripts/**', 'services/**'],
  },
];

export default eslintConfig;
