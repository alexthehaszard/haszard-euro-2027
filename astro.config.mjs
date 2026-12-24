// @ts-check

import mdx from '@astrojs/mdx';
import sitemap from '@astrojs/sitemap';
import { defineConfig, fontProviders } from 'astro/config';

// https://astro.build/config
export default defineConfig({
	site: 'https://example.com',
	integrations: [mdx(), sitemap()],
	fonts: [
		{
			provider: fontProviders.google(),
			name: 'Schibsted Grotesk',
			cssVariable: '--font-body',
			fallbacks: ['sans-serif'],
			weights: ['400', '700'],
		},
		{
			provider: fontProviders.google(),
			name: 'Uncial Antiqua',
			cssVariable: '--font-heading',
			fallbacks: ['serif'],
			weights: ['400'],
		},
	],
});
