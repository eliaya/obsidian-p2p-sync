// Shared folders end to end over the real engine and scanner: different local folder names, a whole-vault member, unsafe paths.
import { expect, test, vi } from 'vitest';
vi.mock('obsidian', () => ({ Modal: class {}, Notice: class {}, PluginSettingTab: class {}, Setting: class {} }));
import { sha256Hex } from './crypto';
import { type ScanAdapter, VaultScanner, rooted } from './scan';
import { shareSkip } from './settings';
import { SyncEngine } from './sync';
import { MemStore, dec, enc, pair, tick } from './sync.testkit';

let clock = 1;

class Disk {
	files = new Map<string, Uint8Array>();
	mtimes = new Map<string, number>();
	dirs = new Set<string>();
	put(p: string, s: string) {
		this.files.set(p, enc(s));
		this.mtimes.set(p, ++clock);
	}
	adapter: ScanAdapter = {
		list: async (dir) => {
			const d = dir === '/' ? '' : `${dir}/`;
			const files: string[] = [];
			const folders = new Set<string>();
			for (const p of this.files.keys()) {
				if (!p.startsWith(d)) continue;
				const rest = p.slice(d.length);
				if (rest.includes('/')) folders.add(d + rest.split('/')[0]);
				else files.push(p);
			}
			return { files, folders: [...folders] };
		},
		stat: async (p) => {
			const f = this.files.get(p);
			return f ? { type: 'file', ctime: 1, mtime: this.mtimes.get(p) ?? 1, size: f.length } : null;
		},
		exists: async (p) => this.files.has(p) || this.dirs.has(p) || [...this.files.keys()].some((f) => f.startsWith(`${p}/`)),
		readBinary: async (p) => this.files.get(p)!.slice().buffer,
		writeBinary: async (p, d, o) => {
			this.files.set(p, new Uint8Array(d));
			this.mtimes.set(p, o?.mtime ?? ++clock);
		},
		remove: async (p) => void this.files.delete(p),
		mkdir: async (p) => void this.dirs.add(p),
		rmdir: async (p) => void this.dirs.delete(p),
	};
	text(p: string) {
		return dec(this.files.get(p));
	}
}

/** One member's device: its disk, and a share room rooted at `folder`. */
function member(id: string, folder: string, disk = new Disk()) {
	if (folder) disk.dirs.add(folder);
	const store = new MemStore();
	let eng!: SyncEngine;
	const scanner = new VaultScanner(rooted(disk.adapter, folder), { recordLocal: (...a) => eng.recordLocal(...a) }, store, shareSkip);
	eng = new SyncEngine(store, scanner, id);
	return { id, disk, store, eng, scanner };
}

async function sync(x: { eng: SyncEngine }, y: { eng: SyncEngine }) {
	const ch = pair();
	await Promise.all([x.eng.connect(ch.a), y.eng.connect(ch.b)]);
	await tick();
}

test('one folder shared under different local names, plus a whole-vault member', async () => {
	const alice = member('alice', 'Shared');
	alice.disk.put('Shared/plan.md', 'v1');
	alice.disk.put('Shared/.obsidian/app.json', '{}');
	alice.disk.put('private.md', 'mine');
	alice.disk.put('.obsidian/plugins/peer-vault-sync/data.json', '{"vaultKey":"secret"}');
	const bob = member('bob', 'Team/Notes');
	const carol = member('carol', '');
	carol.disk.put('.obsidian/app.json', '{"carol":1}');

	await alice.scanner.scanAll();
	await bob.scanner.scanAll();
	await carol.scanner.scanAll();
	expect(await alice.store.paths()).toEqual(['plan.md']);

	await sync(alice, bob);
	expect(bob.disk.text('Team/Notes/plan.md')).toBe('v1');

	bob.disk.put('Team/Notes/plan.md', 'v2');
	bob.disk.put('Team/Notes/sub/new.md', 'n');
	await bob.scanner.scanAll();
	await sync(bob, carol);
	await sync(carol, alice);
	expect(carol.disk.text('plan.md')).toBe('v2');
	expect(carol.disk.text('sub/new.md')).toBe('n');
	expect(alice.disk.text('Shared/plan.md')).toBe('v2');
	expect(alice.disk.text('Shared/sub/new.md')).toBe('n');

	// Nothing outside the shared folder, and no dot-folder, ever left a device.
	expect([...bob.disk.files.keys()].sort()).toEqual(['Team/Notes/plan.md', 'Team/Notes/sub/new.md']);
	expect(carol.disk.text('.obsidian/app.json')).toBe('{"carol":1}');
	expect(carol.disk.files.has('private.md')).toBe(false);
});

test('a member cannot write outside the shared folder or into a dot-folder', async () => {
	const alice = member('alice', 'Shared');
	alice.disk.put('.obsidian/plugins/x/main.js', 'original');
	const evil = enc('evil');
	const hash = await sha256Hex(evil);
	const rev = (seq: number, path: string) => ({ id: `mallory:${seq}`, path, blobHash: hash, size: evil.length, mtime: 5, deviceId: 'mallory', seq, parents: [], deleted: false });
	await alice.eng.importBundle({
		revs: [rev(1, '../.obsidian/plugins/x/main.js'), rev(2, '.obsidian/plugins/x/main.js'), rev(3, '/etc/x'), rev(4, 'C:/x'), rev(5, 'ok.md')],
		blobs: [{ hash, data: evil }],
	});
	expect([...alice.disk.files.keys()].sort()).toEqual(['.obsidian/plugins/x/main.js', 'Shared/ok.md']);
	expect(alice.disk.text('.obsidian/plugins/x/main.js')).toBe('original');
});
