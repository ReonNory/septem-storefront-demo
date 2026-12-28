// @ts-check
import { defineConfig } from 'astro/config';
import fs from 'node:fs';

import react from '@astrojs/react';
import sitemap from '@astrojs/sitemap';
import tailwindcss from "@tailwindcss/vite";

import icon from 'astro-icon';

// Hidden/archived products and private/admin routes are excluded from sitemap
/** @type {Array<{id: number, hidden?: boolean}>} */
const catalog = JSON.parse(fs.readFileSync(new URL('./src/data/products.json', import.meta.url), 'utf8'));
const hiddenPaths = new Set(
  catalog
    .filter((p) => p.hidden)
    .map((p) => `/products/${p.id}/`),
);

const privatePrefixes = [
  '/login',
  '/register',
  '/reset-password',
  '/account',
  '/favorites',
  '/cart',
  '/checkout',
  '/orders',
  '/staff',
];

export default defineConfig({
  site: 'https://septem.example',
  integrations: [
    react(),
    icon(),
    sitemap({
      filter: (page) => {
        const pathname = new URL(page).pathname;
        if (hiddenPaths.has(pathname)) return false;
        return !privatePrefixes.some((prefix) => pathname.startsWith(prefix));
      },
    }),
  ],
  vite: {
    plugins: [tailwindcss()],
  },
});
