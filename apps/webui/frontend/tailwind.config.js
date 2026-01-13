import type { Config } from "tailwindcss";

const config: Config = {
  content: [
    "./pages/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // Ваши существующие кастомные spacing
      spacing: {
        '18': '4.5rem',   // 72px
        '22': '5.5rem',   // 88px
        '26': '6.5rem',   // 104px
        '30': '7.5rem',   // 120px
      },
      // Добавить недостающие fontSize
      fontSize: {
        '11px': '0.6875rem',
      },
      // Добавить недостающие borderRadius
      borderRadius: {
        '18px': '1.125rem',
        '24px': '1.5rem',
        '28px': '1.75rem',
      },
      // Ваши существующие backdrop
      backdropBlur: {
        xs: "2px",
      },
      backdropSaturate: {
        150: "1.5",
      },
      // Ваши существующие шрифты
      fontFamily: {
        sans: [
          "-apple-system",
          "BlinkMacSystemFont",
          "SF Pro Display",
          "Segoe UI",
          "Roboto",
          "Helvetica Neue",
          "Arial",
          "sans-serif",
        ],
      },
      // Ваши существующие colors
      colors: {
        glass: {
          light: 'rgba(255, 255, 255, 0.05)',
          DEFAULT: 'rgba(255, 255, 255, 0.08)',
          strong: 'rgba(255, 255, 255, 0.12)',
        }
      }
    },
  },
  plugins: [],
};

export default config;
