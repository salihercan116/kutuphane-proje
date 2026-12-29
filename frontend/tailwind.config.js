import defaultTheme from 'tailwindcss/defaultTheme';
import plugin from 'tailwindcss/plugin';
import { KUCUK_EKRAN, MENU_EKRANI, OLCEK, OLCEK_KUCUK } from './olcek.config.js';

/** @type {import('tailwindcss').Config} */

// Bütün renkler src/index.css içindeki CSS değişkenlerinden gelir (açık / koyu tema).
// "rgb(var(--x) / <alpha-value>)" biçimi bg-danger/40 gibi saydamlık kullanımını destekler.
const v = (name) => `rgb(var(--c-${name}) / <alpha-value>)`;

// ---- Arayüz ölçeği (oranlar olcek.config.js dosyasındadır) ----
const oranli = (deger, oran) => (/^0(px)?$/.test(deger) ? deger : `calc(${deger} * var(--${oran}))`);
const hepsi = (tema, oran) => Object.fromEntries(Object.entries(tema).map(([k, d]) => [k, /^[\d.]+(rem|px)$/.test(d) && k !== 'px' ? oranli(d, oran) : d]));
const { spacing } = defaultTheme;
// Alan genişliği olarak kullanılan büyük değerler (w-24 ve üstü) yazıya yakın büyür; küçükler simge kutusu ve noktadır
const genisler = Object.fromEntries(Object.entries(spacing).filter(([k]) => Number(k) >= 20));
// text-14 = 14px × yazı oranı
const YAZI = [11, 11.5, 12, 12.5, 13, 13.5, 14, 14.5, 15, 16, 17, 18, 20, 22, 24, 26, 34];
const SIMGE = [12, 13, 14, 15, 16, 17, 18, 20, 22, 24, 36];
const degiskenler = (o) => ({ '--yazi': String(o.yazi), '--bosluk': String(o.bosluk), '--genislik': String(o.genislik) });

const olcek = plugin(({ addBase }) => {
  addBase({
    ':root': degiskenler(OLCEK_KUCUK),
    [`@media (min-width: ${KUCUK_EKRAN}px)`]: { ':root': degiskenler(OLCEK) },
    // Kâğıda basılan belgeler özgün boyutunda kalır
    '.print-sheet': degiskenler({ yazi: 1, bosluk: 1, genislik: 1 }),
    // lucide simgeleri: <Icon size={16} /> değeri yazıyla aynı oranda büyür
    ...Object.fromEntries(SIMGE.map((n) => [`svg[class~="lucide"][width="${n}"]`, { width: `calc(${n}px * var(--yazi))`, height: `calc(${n}px * var(--yazi))`, flexShrink: '0' }])),
  });
});

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: {
    // Kırılma noktaları içerik genişliğine göredir: içerik büyüdükçe çok sütunlu düzene daha geniş ekranda geçilir
    screens: Object.fromEntries(
      Object.entries({ sm: 590, md: 750, lg: 1000, xl: 1240, '2xl': 1530 }).map(([k, px]) => [k, `${Math.round(px * OLCEK.genislik)}px`]).concat([['menu', `${MENU_EKRANI}px`]]).sort((a, b) => parseInt(a[1]) - parseInt(b[1])),
    ),
    spacing: hepsi(spacing, 'bosluk'),
    fontSize: Object.fromEntries(YAZI.map((n) => [String(n), oranli(`${n}px`, 'yazi')])),
    maxWidth: ({ theme }) => ({ ...theme('spacing'), ...hepsi(defaultTheme.maxWidth({ theme: () => ({}), breakpoints: () => ({}) }), 'genislik') }),
    extend: {
      width: { ...hepsi(genisler, 'genislik'), menu: oranli('225px', 'genislik') },
      padding: { menu: oranli('225px', 'genislik') },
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
  plugins: [olcek],
};
