// apps/webui/frontend/tailwind.config.js
/** @type {import('tailwindcss').Config} */
module.exports = {
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      colors: {
        "glass-border": "rgba(255,255,255,0.10)",
        "glass-bg": "rgba(15,23,42,0.85)",
      },
    },
  },
  plugins: [],
};
