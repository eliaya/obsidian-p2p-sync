import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';
import { IdbStore } from './store';
import { BASE, dec, del, expectSame, node, put, snapshot, sync } from './sync.testkit';

let dbs = 0;
const idbNode = async (id: string) => node(id, await IdbStore.open(`sync-idb-${dbs++}`));
/** Hashes the second node of a sync() asked the first for. */
const wanted = (s: Awaited<ReturnType<typeof sync>>) => s.sent[1]!.flatMap((m) => (m.t === 'want' ? m.hashes : []));

describe('SyncEngine on IdbStore', () => {
	test('add, modify, delete converge', async () => {
		const a = await idbNode('A');
		const b = await idbNode('B');
		await put(a, 'n.md', 'one');
		await put(b, 'img.bin', new Uint8Array([1, 2]));
		await sync(a, b);
		await expectSame(a, b);
		await put(b, 'n.md', 'two');
		await del(a, 'img.bin');
		await sync(a, b);
		await expectSame(a, b);
		expect(snapshot(a)).toEqual({ 'n.md': [...new TextEncoder().encode('two')] });
	});

	test('three-way merge of the same .md', async () => {
		const a = await idbNode('A');
		const b = await idbNode('B');
		await put(a, 'n.md', BASE);
		await sync(a, b);
		await put(a, 'n.md', BASE.replace('apples', 'green apples'));
		await put(b, 'n.md', BASE.replace('plums', 'ripe plums'));
		await sync(a, b);
		await expectSame(a, b);
		expect(dec(a.vault.files.get('n.md'))).toBe(BASE.replace('apples', 'green apples').replace('plums', 'ripe plums'));
		expect(a.conflicts[0]?.kind).toBe('merge');
	});

	test('cut mid-sync, then reconnect converges', async () => {
		const a = await idbNode('A');
		const b = await idbNode('B');
		for (const p of ['1.md', '2.md', '3.md', '4.md']) await put(a, p, `content of ${p}`);
		const first = await sync(a, b, 8);
		expect(first.res.every((r) => r.status === 'rejected')).toBe(true);
		const got = first.sent[0]!.flatMap((m) => (m.t === 'blob' ? [m.hash] : []));
		expect(got.length).toBeGreaterThan(0);
		expect(got.length).toBeLessThan(4);
		const second = await sync(a, b);
		expect(second.res.every((r) => r.status === 'fulfilled')).toBe(true);
		const again = second.sent[0]!.flatMap((m) => (m.t === 'blob' ? [m.hash] : []));
		expect(again.filter((h) => got.includes(h))).toEqual([]);
		await expectSame(a, b);
	});

	test('prune on A, then sync with B and a fresh C: no revision lost, latest content applied', async () => {
		const a = await idbNode('A');
		const b = await idbNode('B');
		await put(a, 'f.md', 'v1', 1000);
		await put(a, 'f.md', 'v2', 2000);
		await put(a, 'f.md', 'v3', 3000);
		await sync(a, b);
		await a.eng.prune(3000);
		const old = (await a.store.history('f.md')).filter((r) => r.mtime < 3000);
		expect(old).toHaveLength(2);
		for (const r of old) expect(await a.store.hasBlob(r.blobHash!)).toBe(false);
		await put(a, 'f.md', 'v4', 4000);

		const c = await idbNode('C');
		const ab = await sync(a, b);
		const ac = await sync(a, c);
		expect([...ab.res, ...ac.res].every((r) => r.status === 'fulfilled')).toBe(true);
		await expectSame(a, b, c);
		expect(dec(c.vault.files.get('f.md'))).toBe('v4');
		expect(await c.store.vector()).toEqual({ A: 4 });
		expect((await c.store.history('f.md')).map((r) => r.id).sort()).toEqual(['A:1', 'A:2', 'A:3', 'A:4']);

		// C asks only for the head's content; the superseded versions stay in `missing` unrequested until prune expires them.
		const v4 = (await a.store.heads('f.md'))[0]!.blobHash!;
		expect(wanted(ac)).toEqual([v4]);
		for (const r of await c.store.history('f.md')) expect(await c.store.hasBlob(r.blobHash!)).toBe(r.id === 'A:4');
		const superseded = (await a.store.history('f.md')).filter((r) => r.id !== 'A:4').map((r) => r.blobHash!);
		const missing = (await c.store.getMeta<Record<string, number>>('sync:missing')) ?? {};
		expect(Object.keys(missing).sort()).toEqual(superseded.sort());
		const again = await sync(a, c);
		expect(again.res.every((r) => r.status === 'fulfilled')).toBe(true);
		expect(wanted(again)).toEqual([]);
		expect(Object.keys((await c.store.getMeta<Record<string, number>>('sync:missing'))!)).toHaveLength(3);
		// Once the whole room has expired that history, nothing is left to remember.
		await b.eng.prune(4000);
		await c.eng.prune(4000);
		expect(await c.store.getMeta('sync:missing')).toEqual({});
		const wants = [...wanted(await sync(a, c)), ...wanted(await sync(b, c))];
		expect(wants).toEqual([]);
		await expectSame(a, b, c);
		expect(dec(c.vault.files.get('f.md'))).toBe('v4');
	});
	test('content pruned on A but still on B is not fetched by C: it is superseded', async () => {
		const a = await idbNode('A');
		const b = await idbNode('B');
		const c = await idbNode('C');
		await put(a, 'f.md', 'v1', 1000);
		await sync(a, b); // v1 is still the head, so B holds it
		await put(a, 'f.md', 'v2', 2000);
		await sync(a, b);
		await a.eng.prune(2000);
		const v1 = (await a.store.history('f.md')).find((r) => r.id === 'A:1')!;
		expect(await a.store.hasBlob(v1.blobHash!)).toBe(false);
		expect(await b.store.hasBlob(v1.blobHash!)).toBe(true);
		await sync(a, c);
		expect(Object.keys((await c.store.getMeta<Record<string, number>>('sync:missing'))!)).toEqual([v1.blobHash]);
		expect(wanted(await sync(b, c))).toEqual([]);
		expect(await c.store.hasBlob(v1.blobHash!)).toBe(false);
		expect(Object.keys((await c.store.getMeta<Record<string, number>>('sync:missing'))!)).toEqual([v1.blobHash]);
		expect((await c.store.history('f.md')).map((r) => r.id).sort()).toEqual(['A:1', 'A:2']);
		expect(dec(c.vault.files.get('f.md'))).toBe('v2');
		await expectSame(a, b, c);
	});
});
