/** @type {import('postcss-load-config').Config} */
module.exports = {
  plugins: {
    "@tailwindcss/postcss": {},  // новый плагин для Tailwind v4
    // autoprefixer сейчас не обязателен — Tailwind v4 уже добавляет префиксы сам
  },
};
