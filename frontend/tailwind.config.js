/** @type {import('tailwindcss').Config} */

// Bütün renkler src/index.css içindeki CSS değişkenlerinden gelir (açık / koyu tema).
// "rgb(var(--x) / <alpha-value>)" biçimi bg-danger/40 gibi saydamlık kullanımını destekler.
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    extend: {
      colors: {
        page: v('page'),
        sidebar: v('sidebar'),
        card: v('card'),
        subtle: v('subtle'),
        field: v('field'),
        thead: v('thead'),
        rowhover: v('rowhover'),
        ink: v('ink'),
        muted: v('muted'),
        line: v('line'),
        primary: v('primary'),
        'primary-hover': v('primary-hover'),
        'on-primary': v('on-primary'),
        success: v('success'),
        'success-soft': v('success-soft'),
        danger: v('danger'),
        'danger-strong': v('danger-strong'),
        'danger-soft': v('danger-soft'),
        'on-danger': v('on-danger'),
        warn: v('warn'),
        'warn-soft': v('warn-soft'),
        info: v('info'),
        'info-soft': v('info-soft'),
        orange: v('orange'),
        'orange-soft': v('orange-soft'),
        overlay: v('overlay'),
      },
      fontFamily: {
        sans: ['"Segoe UI"', 'Tahoma', '"Helvetica Neue"', 'Arial', '"Noto Sans"', 'sans-serif'],
      },
      borderRadius: {
        DEFAULT: '4px',
        md: '5px',
      },
      boxShadow: {
        soft: '0 1px 2px rgb(0 0 0 / var(--shadow-alpha-soft))',
        pop: '0 8px 24px rgb(0 0 0 / var(--shadow-alpha-pop))',
      },
    },
  },
  plugins: [],
};
