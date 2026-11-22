/**
 * Tailwind is built into the site at build time (it used to be the Play CDN script, which ran third-party code live
 * on every page, see BUG-044). Same v3 engine and defaults the CDN used; class names are read from these files.
 * @type {import('tailwindcss').Config}
 */
export default {
  content: ['./index.html', './src/**/*.{ts,tsx}'],
  theme: { extend: {} },
  plugins: [],
};
