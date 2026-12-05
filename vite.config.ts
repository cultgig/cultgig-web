import { writeFile } from 'node:fs/promises';
import { resolve } from 'node:path';
import { defineConfig, loadEnv } from 'vite';
import react from '@vitejs/plugin-react';
import posthog from '@posthog/rollup-plugin';
import { visualizer } from 'rollup-plugin-visualizer';
import { fileURLToPath, URL } from 'node:url';

const productionClerkFrontendApi = 'clerk.cultgig.com';

function frontendApiHost(publishableKey: string | undefined): string | undefined {
	if (!publishableKey) return undefined;
	const match = publishableKey.match(/^pk_(?:test|live)_([A-Za-z0-9+/_-]+={0,2})\$?$/);
	if (!match) throw new Error('VITE_CLERK_PUBLISHABLE_KEY is not a valid Clerk publishable key.');
	const host = Buffer.from(match[1], 'base64').toString('utf8').replace(/\$$/, '').toLowerCase();
	if (!/^(?:[a-z0-9-]+\.)*[a-z0-9-]+$/.test(host)) {
		throw new Error('Could not determine the Clerk Frontend API host from VITE_CLERK_PUBLISHABLE_KEY.');
	}
	return host;
}

function apiOrigin(apiBaseUrl: string | undefined): string | undefined {
	if (!apiBaseUrl) return undefined;
	let url: URL;
	try {
		url = new URL(apiBaseUrl);
	} catch {
		throw new Error('VITE_API_BASE_URL must be an absolute URL so it can be added to the CSP.');
	}
	if (url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
		throw new Error('VITE_API_BASE_URL must use HTTPS except for localhost development.');
	}
	return url.origin;
}

function contentSecurityPolicy(env: Record<string, string>): string {
	const clerkHosts = new Set([productionClerkFrontendApi]);
	const activeClerkHost = frontendApiHost(env.VITE_CLERK_PUBLISHABLE_KEY);
	if (activeClerkHost) clerkHosts.add(activeClerkHost);
	const clerkSources = [...clerkHosts].map((host) => `https://${host}`).join(' ');
	const apiSource = apiOrigin(env.VITE_API_BASE_URL);
	const apiSources = apiSource ? ` ${apiSource}` : '';

	return [
		"default-src 'self'",
		`script-src 'self' https://checkout.razorpay.com ${clerkSources} https://challenges.cloudflare.com https://*.protect.clerk.com https://*.posthog.com`,
		`connect-src 'self'${apiSources} ${clerkSources} https://*.protect.clerk.com:* https://api.cloudinary.com https://res.cloudinary.com https://*.posthog.com https://api.razorpay.com https://lumberjack.razorpay.com`,
		"img-src 'self' data: blob: https://res.cloudinary.com https://img.clerk.com https://i.ytimg.com",
		"media-src 'self' blob: https://res.cloudinary.com",
		'frame-src https://api.razorpay.com https://checkout.razorpay.com https://challenges.cloudflare.com https://*.protect.clerk.com',
		"style-src 'self' 'unsafe-inline'",
		"font-src 'self' data:",
		"worker-src 'self' blob: data:",
		"object-src 'none'",
		"base-uri 'self'",
		"form-action 'self'",
		"frame-ancestors 'none'",
	].join('; ');
}

function cloudflareHeadersPlugin(env: Record<string, string>) {
	const csp = contentSecurityPolicy(env);
	let outDir = 'dist';
	return {
		name: 'cultgig-cloudflare-headers',
		configResolved(config: { root: string; build: { outDir: string } }) {
			outDir = resolve(config.root, config.build.outDir);
		},
		async closeBundle() {
			const headersPath = resolve(outDir, '_headers');
			const headers = [
				'/*',
				`  Content-Security-Policy: ${csp}`,
				'  X-Content-Type-Options: nosniff',
				'  Referrer-Policy: strict-origin-when-cross-origin',
				'  Permissions-Policy: camera=(), microphone=(), geolocation=()',
				'  Strict-Transport-Security: max-age=31536000',
				'',
				'/assets/*',
				'  Cache-Control: public, max-age=31536000, immutable',
				'',
				'/index.html',
				'  Cache-Control: no-cache',
				'',
			].join('\n');
			await writeFile(headersPath, headers);
		},
	};
}

/** Preload the two fonts the first screen always needs: body text and headings. */
function preloadFontsPlugin() {
	const critical = [/poppins-latin-400-normal.*\.woff2$/, /bricolage-grotesque-latin-600.*\.woff2$/];
	return {
		name: 'cultgig-preload-fonts',
		transformIndexHtml: {
			order: 'post' as const,
			handler(_html: string, context: { bundle?: Record<string, unknown> }) {
				return Object.keys(context.bundle ?? {})
					.filter((file) => critical.some((pattern) => pattern.test(file)))
					.map((file) => ({
						tag: 'link',
						attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${file}`, crossorigin: '' },
						injectTo: 'head' as const,
					}));
			},
		},
	};
}

export default defineConfig(({ mode }) => {
	const env = loadEnv(mode, process.cwd(), '');
	const plugins = [react(), preloadFontsPlugin(), cloudflareHeadersPlugin(env)];
	const csp = contentSecurityPolicy(env);

	// `npm run build:report` writes a treemap of what is in each chunk.
	if (mode === 'report') {
		plugins.push(visualizer({ filename: 'reports/bundle.html', gzipSize: true, template: 'treemap' }));
		plugins.push(visualizer({ filename: 'reports/bundle.json', gzipSize: true, template: 'raw-data' }));
	}

	if (env.POSTHOG_API_KEY && env.POSTHOG_PROJECT_ID) {
		plugins.push(posthog({
			personalApiKey: env.POSTHOG_API_KEY,
			projectId: env.POSTHOG_PROJECT_ID,
			host: env.POSTHOG_HOST || 'https://us.i.posthog.com',
			sourcemaps: {
				enabled: true,
				releaseName: 'cultgig-web',
				deleteAfterUpload: true,
			},
		}));
	}

	return {
		plugins,
		server: {
			host: '0.0.0.0',
			port: 3000,
			allowedHosts: true,
		},
		build: {
			sourcemap: 'hidden',
			rolldownOptions: {
				output: {
					// The libraries every screen needs travel together: fewer requests, and they stay
					// cached when only our own code changes.
					codeSplitting: {
						groups: [
							{ name: 'react', test: /node_modules[\\/](react|react-dom|scheduler)[\\/]/ },
							{ name: 'icons', test: /node_modules[\\/]@phosphor-icons[\\/]/, minShareCount: 2 },
						],
					},
				},
			},
		},
		preview: {
			headers: {
				'Content-Security-Policy': csp,
				'X-Content-Type-Options': 'nosniff',
				'Referrer-Policy': 'strict-origin-when-cross-origin',
				'Permissions-Policy': 'camera=(), microphone=(), geolocation=()',
				'Strict-Transport-Security': 'max-age=31536000',
			},
		},
		resolve: {
			alias: {
				'@': fileURLToPath(new URL('./src', import.meta.url)),
			},
		},
	};
});
