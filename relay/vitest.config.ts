import path from 'node:path';
import { cloudflareTest, readD1Migrations } from '@cloudflare/vitest-plugin';
import { defineConfig } from 'vitest/config';

const migrations = await readD1Migrations(path.resolve('migrations'));

export default defineConfig({
	// web/ is a separate package with its own tests.
	test: { include: ['test/**/*.test.ts'] },
	plugins: [
		cloudflareTest({
			wrangler: { configPath: './wrangler.jsonc' },
			miniflare: {
				bindings: {
					TEST_MIGRATIONS: migrations,
					// 32 bytes of 0x01, base64
					DB_ENC_KEY: 'AQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQEBAQE=',
					// test/admin.test.ts signs its own Access tokens for this team and audience.
					ACCESS_TEAM_DOMAIN: 'test.cloudflareaccess.com',
					ACCESS_AUD: 'test-aud',
				},
			},
		}),
	],
});
