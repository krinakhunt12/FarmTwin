import type { Config } from 'tailwindcss';

export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  darkMode: 'class',
  theme: {
    extend: {
      colors: {
        forest: '#183D2B',
        'forest-deep': '#112B1E',
        olive: '#738A52',
        lime: '#C7F36B',
        sand: '#F5F2E9',
        'sand-dark': '#EAE5D7',
        surface: '#FFFFFF',
        ink: '#17251D',
        muted: '#647067',
        line: '#E1E6DC',
        water: '#4C9ED9',
        amber: '#E6A23C',
        danger: '#D9534F',
        darkbg: '#101A14',
        darksurface: '#16241C',
        darkline: '#26382E',
      },
      fontFamily: {
        heading: ['"Space Grotesk"', '"Noto Sans Gujarati"', '"Noto Sans Devanagari"', 'system-ui', 'sans-serif'],
        sans: ['Inter', '"Noto Sans Gujarati"', '"Noto Sans Devanagari"', 'system-ui', 'sans-serif'],
        mono: ['"IBM Plex Mono"', 'ui-monospace', 'SFMono-Regular', 'monospace'],
      },
      borderRadius: {
        sm: '4px',
        DEFAULT: '6px',
        md: '8px',
        lg: '10px',
      },
    },
  },
  plugins: [],
} satisfies Config;
