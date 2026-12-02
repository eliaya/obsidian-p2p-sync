import { expect, test, vi } from 'vitest';
vi.mock('obsidian', () => ({ Modal: class {}, Notice: class {}, PluginSettingTab: class {}, Setting: class {} }));
import { generateVaultKey } from './crypto';
import {
	SHARE_ACTION,
	decodeSetupCode,
	decodeShareCode,
	encodeSetupCode,
	encodeShareCode,
	normalizeRelayUrl,
	normalizeSettings,
	parseInvite,
	parseSetup,
	shareSkip,
	vaultSkip,
} from './settings';

const key = generateVaultKey();

test('setup code round trip', () => {
	const s = { relayUrl: 'https://relay.example.com/base', vaultKey: key };
	const code = encodeSetupCode(s);
	expect(code.startsWith('obsidian://peer-vault-sync?')).toBe(true);
	expect(decodeSetupCode(code)).toEqual(s);
	expect(decodeSetupCode(`  ${encodeSetupCode({ relayUrl: 'http://localhost:8787', vaultKey: key })}\n`)).toEqual({ relayUrl: 'http://localhost:8787', vaultKey: key });
});

test('setup code rejects bad input', () => {
	expect(decodeSetupCode('not a url')).toBe('setup.error.format');
	expect(decodeSetupCode(`https://x/?relay=https://r&key=${key}`)).toBe('setup.error.format');
	expect(decodeSetupCode(`obsidian://open?relay=https://r&key=${key}`)).toBe('setup.error.format');
	expect(decodeSetupCode(`obsidian://peer-vault-sync?key=${key}`)).toBe('setup.error.missing');
	expect(decodeSetupCode('obsidian://peer-vault-sync?relay=https%3A%2F%2Fr')).toBe('setup.error.missing');
	expect(decodeSetupCode(encodeSetupCode({ relayUrl: 'http://relay.example.com', vaultKey: key }))).toBe('setup.error.relay');
	expect(decodeSetupCode(encodeSetupCode({ relayUrl: 'https://r', vaultKey: 'short' }))).toBe('setup.error.key');
	expect(decodeSetupCode(encodeSetupCode({ relayUrl: 'https://r', vaultKey: key.slice(0, 42) + '!' }))).toBe('setup.error.key');
	expect(parseSetup('javascript:alert(1)', key)).toBe('setup.error.relay');
});

test('relay URL: https, or http for localhost only', () => {
	expect(normalizeRelayUrl('https://r.example.com/')).toBe('https://r.example.com');
	expect(normalizeRelayUrl('http://localhost:8787')).toBe('http://localhost:8787');
	expect(normalizeRelayUrl('http://127.0.0.1:8787/')).toBe('http://127.0.0.1:8787');
	expect(normalizeRelayUrl('http://[::1]:8787')).toBe('http://[::1]:8787');
	expect(normalizeRelayUrl('http://example.com')).toBeNull();
	expect(normalizeRelayUrl('http://localhost.evil.com')).toBeNull();
	expect(normalizeRelayUrl('https://u:p@r.example.com')).toBeNull();
	expect(normalizeRelayUrl('https://r.example.com/?x=1')).toBeNull();
	expect(normalizeRelayUrl('ws://r.example.com')).toBeNull();
	expect(normalizeRelayUrl('')).toBeNull();
});

test('normalizeSettings keeps only well-typed values', () => {
	expect(normalizeSettings(null)).toEqual({ relayUrl: '', vaultKey: '', retentionDays: 90, shares: [] });
	// An older data.json has no shares.
	expect(normalizeSettings({ relayUrl: 'https://r', vaultKey: key, retentionDays: 30 })).toEqual({ relayUrl: 'https://r', vaultKey: key, retentionDays: 30, shares: [] });
	expect(normalizeSettings({ relayUrl: 5, vaultKey: 'x', retentionDays: 0, shares: 'x' })).toEqual({ relayUrl: '', vaultKey: '', retentionDays: 90, shares: [] });
	expect(normalizeSettings({ retentionDays: 1.5 }).retentionDays).toBe(90);
});

const share = (folder: string, k = generateVaultKey()) => ({ name: folder, relayUrl: 'https://r', key: k, folder });
const shares = (list: unknown[]) => normalizeSettings({ vaultKey: key, shares: list }).shares.map((s) => s.folder);

test('shares: bad entries are dropped one by one', () => {
	expect(shares([share('A'), { ...share('B'), key: 'short' }, { ...share('C'), relayUrl: 'http://evil' }, null, share('D')])).toEqual(['A', 'D']);
	expect(normalizeSettings({ shares: [{ ...share('/Team/Notes/'), name: ' ' }] }).shares[0]).toMatchObject({ folder: 'Team/Notes', name: 'Team/Notes' });
	for (const bad of ['.obsidian', '.trash/x', 'a/../b', 'a//b', 'a/./b', 'C:/x', 'a\\b', 'a\0b']) expect(shares([share(bad)])).toEqual([]);
});

test('shares: one key each, never the vault key, and no overlapping folders', () => {
	const k = generateVaultKey();
	expect(shares([share('A', k), share('B', k)])).toEqual(['A']);
	expect(shares([share('A', key)])).toEqual([]);
	expect(shares([share('A'), share('A/B')])).toEqual(['A']);
	expect(shares([share('A'), share('a')])).toEqual(['A']); // case-insensitive disks
	expect(shares([share('A'), share('AB')])).toEqual(['A', 'AB']);
	expect(shares([share(''), share('A')])).toEqual(['']);
	expect(shares([share('A'), share('')])).toEqual(['A']);
});

test('invite code round trip, and never read as a setup code', () => {
	const i = { relayUrl: 'https://relay.example.com', key, name: 'Team notes' };
	const code = encodeShareCode(i);
	expect(code.startsWith(`obsidian://${SHARE_ACTION}?`)).toBe(true);
	expect(decodeShareCode(code)).toEqual(i);
	expect(decodeSetupCode(code)).toBe('setup.error.format');
	expect(decodeShareCode(encodeSetupCode({ relayUrl: i.relayUrl, vaultKey: key }))).toBe('setup.error.format');
	expect(decodeShareCode(encodeShareCode({ ...i, relayUrl: 'http://example.com' }))).toBe('setup.error.relay');
	expect(parseInvite('https://r', key, undefined)).toEqual({ relayUrl: 'https://r', key, name: '' });
});

test('the vault room leaves share folders to the shares; a share never carries dot-folders', () => {
	expect(vaultSkip([], '.obsidian')).toBeUndefined();
	const skip = vaultSkip([share('Team'), share('Work/Shared')], '.obsidian')!;
	expect([skip('Team/a.md'), skip('team/a.md'), skip('Team/'), skip('Work/Shared/x.png'), skip('Work/b.md'), skip('Teams/a.md'), skip('.obsidian/app.json')]).toEqual([
		true,
		true,
		true,
		true,
		false,
		false,
		false,
	]);
	const whole = vaultSkip([share('')], '.obsidian')!;
	expect([whole('a.md'), whole('.syncignore'), whole('.obsidian/app.json'), whole('.obsidian/')]).toEqual([true, true, false, false]);
	expect([shareSkip('a.md'), shareSkip('.syncignore'), shareSkip('.obsidian/x'), shareSkip('.obsidian/'), shareSkip('a/.hidden/x'), shareSkip('a:b.md'), shareSkip('a\\b')]).toEqual([
		false,
		false,
		true,
		true,
		false,
		true,
		true,
	]);
});
