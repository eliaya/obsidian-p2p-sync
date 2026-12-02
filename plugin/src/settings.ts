// Shared settings (data.json, synced to every device), the setup code, and the settings tab.
import { type App, Modal, PluginSettingTab, Setting, type Plugin } from 'obsidian';
import qrcode from 'qrcode-generator';
import { fromBase64Url } from './crypto';
import { NOTIFY_SECONDS_MAX, NOTIFY_SECONDS_MIN, type NotifyMode, type NotifyPrefs, notify } from './notify';
import { IGNORE_FILE, isPortablePath } from './scan';
import { type Status, type StatusStore, groupFingerprint, statusFragment } from './status';

type T = (key: string, vars?: Record<string, string | number>) => string;

/** A folder (or, with folder '', the whole vault) synced with other people through its own key and room. */
export interface Share {
	name: string;
	relayUrl: string;
	key: string;
	/** Vault path of the shared folder without outer slashes; '' for the whole vault except dot-folders. */
	folder: string;
}

export interface Settings {
	relayUrl: string;
	vaultKey: string;
	retentionDays: number;
	shares: Share[];
}

export const DEFAULT_SETTINGS: Settings = { relayUrl: '', vaultKey: '', retentionDays: 90, shares: [] };
export const RETENTION_MIN = 1;
export const RETENTION_MAX = 3650;
/** obsidian://<action>?relay=…&key=… */
export const SETUP_ACTION = 'peer-vault-sync';
/** obsidian://<action>?relay=…&key=…&name=…; its own action so an invite can never become this vault's key. */
export const SHARE_ACTION = 'peer-vault-sync-share';

/** data.json arrives from other devices too: take only well-typed fields. */
export function normalizeSettings(raw: unknown): Settings {
	const r = (raw && typeof raw === 'object' ? raw : {}) as Partial<Record<keyof Settings, unknown>>;
	const days = Number(r.retentionDays);
	const vaultKey = typeof r.vaultKey === 'string' && isVaultKey(r.vaultKey) ? r.vaultKey : DEFAULT_SETTINGS.vaultKey;
	return {
		relayUrl: typeof r.relayUrl === 'string' ? r.relayUrl : DEFAULT_SETTINGS.relayUrl,
		vaultKey,
		retentionDays: Number.isInteger(days) && days >= RETENTION_MIN && days <= RETENTION_MAX ? days : DEFAULT_SETTINGS.retentionDays,
		shares: normalizeShares(r.shares, vaultKey),
	};
}

/** A shared folder's vault path without outer slashes ('' for the whole vault), or null: unsafe or a dot-folder. */
export function normalizeFolder(s: string): string | null {
	const f = s.trim().replace(/^\/+|\/+$/g, '');
	if (!f) return '';
	return f.startsWith('.') || !isPortablePath(f) ? null : f;
}

/** `path` lies inside `folder`; case-insensitive like `foldersOverlap`. */
export const inFolder = (path: string, folder: string) => !folder || path.toLowerCase().startsWith(`${folder.toLowerCase()}/`);

/** What the vault's own room leaves to the shares: their folders, or with a whole-vault share all but the config folder. */
export function vaultSkip(shares: Share[], configDir: string): ((path: string) => boolean) | undefined {
	if (!shares.length) return undefined;
	if (shares.some((s) => !s.folder)) return (p) => !p.startsWith(`${configDir}/`);
	return (p) => shares.some((s) => inFolder(p, s.folder));
}

/** A share never carries dot-folders (the config folder, with every key, is one) or paths unsafe on another OS. */
export const shareSkip = (p: string) => (p.startsWith('.') && p !== IGNORE_FILE) || !isPortablePath(p.replace(/\/$/, ''));

/** One folder holds the other, or they are the same; case-insensitive, as macOS and Windows disks are. */
export function foldersOverlap(a: string, b: string): boolean {
	const x = a.toLowerCase();
	const y = b.toLowerCase();
	return !x || !y || x === y || x.startsWith(`${y}/`) || y.startsWith(`${x}/`);
}

export type ShareError = 'share.error.key' | 'share.error.overlap';

/** Why `share` cannot sit next to `others`: two sessions must never share a key (their database) or a folder. */
export function shareConflict(share: Share, others: Share[], vaultKey: string): ShareError | null {
	if (share.key === vaultKey || others.some((o) => o.key === share.key)) return 'share.error.key';
	if (others.some((o) => foldersOverlap(o.folder, share.folder))) return 'share.error.overlap';
	return null;
}

/** Drops bad entries one by one and keeps the rest. */
function normalizeShares(raw: unknown, vaultKey: string): Share[] {
	const out: Share[] = [];
	for (const x of Array.isArray(raw) ? raw : []) {
		const r = (x && typeof x === 'object' ? x : {}) as Partial<Record<keyof Share, unknown>>;
		if (typeof r.key !== 'string' || !isVaultKey(r.key) || typeof r.relayUrl !== 'string' || typeof r.folder !== 'string') continue;
		const relayUrl = normalizeRelayUrl(r.relayUrl);
		const folder = normalizeFolder(r.folder);
		if (!relayUrl || folder === null) continue;
		const share = { name: typeof r.name === 'string' && r.name.trim() ? r.name.trim() : folder, relayUrl, key: r.key, folder };
		if (!shareConflict(share, out, vaultKey)) out.push(share);
	}
	return out;
}

/** 32 bytes, base64url without padding. */
export function isVaultKey(s: string): boolean {
	if (!/^[A-Za-z0-9_-]{43}$/.test(s)) return false;
	try {
		return fromBase64Url(s).length === 32;
	} catch {
		return false;
	}
}

const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** The relay's base URL without a trailing slash, or null: https only, plain http for localhost. */
export function normalizeRelayUrl(s: string): string | null {
	let u: URL;
	try {
		u = new URL(s.trim());
	} catch {
		return null;
	}
	const ok = u.protocol === 'https:' || (u.protocol === 'http:' && LOCAL_HOSTS.includes(u.hostname));
	if (!ok || u.username || u.password || u.search || u.hash) return null;
	return `${u.origin}${u.pathname.replace(/\/+$/, '')}`;
}

export interface Setup {
	relayUrl: string;
	vaultKey: string;
}

export type SetupError = 'setup.error.format' | 'setup.error.missing' | 'setup.error.relay' | 'setup.error.key';

export function encodeSetupCode(s: Setup): string {
	return `obsidian://${SETUP_ACTION}?${new URLSearchParams({ relay: s.relayUrl, key: s.vaultKey })}`;
}

/** Validates the fields of a setup link (from a pasted code or from the obsidian:// handler). */
export function parseSetup(relay: string | undefined, key: string | undefined): Setup | SetupError {
	if (!relay || !key) return 'setup.error.missing';
	const relayUrl = normalizeRelayUrl(relay);
	if (!relayUrl) return 'setup.error.relay';
	if (!isVaultKey(key)) return 'setup.error.key';
	return { relayUrl, vaultKey: key };
}

export interface Invite {
	relayUrl: string;
	key: string;
	name: string;
}

export function encodeShareCode(i: Invite): string {
	return `obsidian://${SHARE_ACTION}?${new URLSearchParams({ relay: i.relayUrl, key: i.key, name: i.name })}`;
}

/** Validates the fields of an invite link (from a pasted code or from the obsidian:// handler). */
export function parseInvite(relay: string | undefined, key: string | undefined, name: string | undefined): Invite | SetupError {
	const r = parseSetup(relay, key);
	return typeof r === 'string' ? r : { relayUrl: r.relayUrl, key: r.vaultKey, name: name?.trim() ?? '' };
}

export function decodeShareCode(code: string): Invite | SetupError {
	let u: URL;
	try {
		u = new URL(code.trim());
	} catch {
		return 'setup.error.format';
	}
	if (u.protocol !== 'obsidian:' || u.hostname !== SHARE_ACTION) return 'setup.error.format';
	const q = u.searchParams;
	return parseInvite(q.get('relay') ?? undefined, q.get('key') ?? undefined, q.get('name') ?? undefined);
}

export function decodeSetupCode(code: string): Setup | SetupError {
	let u: URL;
	try {
		u = new URL(code.trim());
	} catch {
		return 'setup.error.format';
	}
	if (u.protocol !== 'obsidian:' || u.hostname !== SETUP_ACTION) return 'setup.error.format';
	return parseSetup(u.searchParams.get('relay') ?? undefined, u.searchParams.get('key') ?? undefined);
}

// ---------- modals ----------

export interface ConfirmOptions {
	title: string;
	body: string[];
	confirm: string;
	cancel: string;
	/** Style the confirm button as dangerous. */
	danger?: boolean;
}

/** Resolves true only when the user presses the confirm button. */
export function confirmDialog(app: App, o: ConfirmOptions): Promise<boolean> {
	return new Promise((resolve) => {
		let result = false;
		const m = new Modal(app);
		m.setTitle(o.title);
		m.modalEl.addClass('pvs-modal');
		for (const p of o.body) m.contentEl.createEl('p', { text: p });
		new Setting(m.contentEl)
			.addButton((b) => b.setButtonText(o.cancel).onClick(() => m.close()))
			.addButton((b) => {
				b.setButtonText(o.confirm).onClick(() => {
					result = true;
					m.close();
				});
				if (o.danger) b.setWarning();
				else b.setCta();
			});
		m.onClose = () => resolve(result);
		m.open();
	});
}

async function copy(t: T, text: string): Promise<void> {
	try {
		await navigator.clipboard.writeText(text);
		notify(t('notice.copied'));
	} catch {
		notify(t('notice.copyFailed'));
	}
}

/** The QR code as SVG elements (no markup strings). Fixed black on white: scanners need the contrast. */
export function renderQr(parent: HTMLElement, text: string): void {
	const qr = qrcode(0, 'M');
	qr.addData(text);
	qr.make();
	const n = qr.getModuleCount();
	const q = 4; // quiet zone
	let d = '';
	for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) d += `M${c + q} ${r + q}h1v1h-1z`;
	const svg = parent.createSvg('svg', { cls: 'pvs-qr', attr: { viewBox: `0 0 ${n + 2 * q} ${n + 2 * q}`, role: 'img' } });
	svg.createSvg('rect', { attr: { width: n + 2 * q, height: n + 2 * q, fill: '#fff' } });
	svg.createSvg('path', { attr: { d, fill: '#000' } });
}

/** A setup code for this user's own devices, or an invite to a share for other people. */
class SetupCodeModal extends Modal {
	constructor(
		app: App,
		private t: T,
		private code: string,
		private relayUrl: string,
		private kind: 'setup' | 'invite' = 'setup',
	) {
		super(app);
	}

	private k(x: string): string {
		return this.t(this.kind === 'setup' ? `setup.show.${x}` : `share.invite.${x}`);
	}

	onOpen(): void {
		const { t } = this;
		this.setTitle(this.k('title'));
		this.modalEl.addClass('pvs-modal');
		const el = this.contentEl;
		el.createEl('p', { cls: 'pvs-warning', text: t(this.kind === 'setup' ? 'setup.warning' : 'share.invite.warning') });
		el.createEl('p', { text: t('setup.show.relay', { relay: this.relayUrl }) });
		new Setting(el).addButton((b) =>
			b
				.setButtonText(this.k('reveal'))
				.setWarning()
				.onClick(() => {
					b.buttonEl.closest('.setting-item')?.remove();
					this.reveal();
				}),
		);
	}

	private reveal(): void {
		const { t } = this;
		const el = this.contentEl;
		el.createEl('p', { text: this.k('scan') });
		renderQr(el.createDiv({ cls: 'pvs-qr-wrap' }), this.code);
		el.createEl('code', { cls: 'pvs-code', text: this.code });
		new Setting(el).addButton((b) => b.setButtonText(this.k('copy')).setCta().onClick(() => copy(t, this.code)));
	}

	onClose(): void {
		this.contentEl.empty();
	}
}

/** Asks where an invited share goes in this vault. Resolves the typed folder ('' for the whole vault), or null when cancelled. */
export function promptShareFolder(app: App, t: T, invite: Invite): Promise<string | null> {
	return new Promise((resolve) => {
		let result: string | null = null;
		let folder = invite.name;
		const m = new Modal(app);
		m.setTitle(t('share.join.title'));
		m.modalEl.addClass('pvs-modal');
		const body = [t('setup.confirm.relay', { relay: invite.relayUrl }), t('share.join.body'), t('share.join.merge')];
		if (invite.name) body.unshift(t('share.join.name', { name: invite.name }));
		for (const p of body) m.contentEl.createEl('p', { text: p });
		new Setting(m.contentEl)
			.setName(t('share.folder.name'))
			.setDesc(t('share.folder.desc'))
			.addText((x) => x.setValue(folder).onChange((v) => (folder = v)));
		new Setting(m.contentEl)
			.addButton((b) => b.setButtonText(t('common.cancel')).onClick(() => m.close()))
			.addButton((b) =>
				b
					.setButtonText(t('share.join.button'))
					.setCta()
					.onClick(() => {
						result = folder;
						m.close();
					}),
			);
		m.onClose = () => resolve(result);
		m.open();
	});
}

// ---------- settings tab ----------

/** A share and the status of its room on this device. */
export interface ShareRoom {
	share: Share;
	status: StatusStore;
}

export interface SettingsHost extends Plugin {
	settings: Settings;
	status: StatusStore;
	shareRooms: ShareRoom[];
	t: T;
	/** Asks, then shares a folder; returns an error key, or null. */
	createShare(folder: string): Promise<string | null>;
	/** Asks for the folder, then joins. */
	joinShare(invite: Invite): Promise<void>;
	leaveShare(share: Share): Promise<void>;
	/** Asks, then replaces the share's key; returns the new share, or null. */
	rekeyShare(share: Share): Promise<Share | null>;
	saveSettings(): Promise<void>;
	/** Restarts sync after relay or key changed; debounced. */
	requestRestart(): void;
	testRelay(url: string): Promise<boolean>;
	/** Asks, then applies a setup from a code or a link. */
	confirmJoin(setup: Setup): Promise<void>;
	createVault(): Promise<void>;
	localeChoice(): string;
	setLocaleChoice(code: string): void;
	languages(): { code: string; name: string }[];
	refreshLanguages(): Promise<number | null>;
	obsidianLanguageName(): string;
	/** Rescans and syncs if sync is running; otherwise does nothing. */
	rescan(): void;
	/** This device only, like the language. */
	notifyPrefs(): NotifyPrefs;
	setNotifyPrefs(p: NotifyPrefs): void;
}

export class SyncSettingTab extends PluginSettingTab {
	private offs: (() => void)[] = [];

	constructor(
		app: App,
		private host: SettingsHost,
	) {
		super(app, host);
	}

	hide(): void {
		for (const off of this.offs.splice(0)) off();
		super.hide();
	}

	private invite(share: Share): void {
		const code = encodeShareCode({ relayUrl: share.relayUrl, key: share.key, name: share.name });
		new SetupCodeModal(this.app, this.host.t, code, share.relayUrl, 'invite').open();
	}

	/** One row per share, then creating and joining one. */
	private displayShares(el: HTMLElement): void {
		const { host } = this;
		const { t, settings } = host;
		new Setting(el).setName(t('settings.shares.heading')).setHeading();
		new Setting(el).setDesc(t('settings.shares.desc'));
		for (const { share, status } of host.shareRooms) {
			const row = new Setting(el)
				.setName(share.folder || t('settings.shares.wholeVault'))
				.addButton((b) => b.setButtonText(t('settings.shares.invite')).onClick(() => this.invite(share)))
				.addExtraButton((b) =>
					b
						.setIcon('copy')
						.setTooltip(t('settings.shares.copyFingerprint'))
						.onClick(() => status.s.peerId && copy(t, status.s.peerId)),
				)
				.addExtraButton((b) =>
					b
						.setIcon('key-round')
						.setTooltip(t('settings.shares.rekey'))
						.onClick(async () => {
							const next = await host.rekeyShare(share);
							this.display();
							if (next) this.invite(next);
						}),
				)
				.addExtraButton((b) =>
					b
						.setIcon('log-out')
						.setTooltip(t('settings.shares.leave'))
						.onClick(() => host.leaveShare(share).then(() => this.display())),
				);
			const render = () => {
				const f = statusFragment(t, status.s);
				if (share.name !== share.folder) f.prepend(createDiv({ text: share.name }));
				row.setDesc(f);
			};
			render();
			this.offs.push(status.subscribe(render));
		}

		const relay = normalizeRelayUrl(settings.relayUrl);
		let folder = '';
		new Setting(el)
			.setName(t('settings.shares.create.name'))
			.setDesc(t(relay ? 'settings.shares.create.desc' : 'settings.pair.share.needRelay'))
			.addText((x) => x.setPlaceholder(t('settings.shares.create.placeholder')).onChange((v) => (folder = v)))
			.addButton((b) =>
				b
					.setButtonText(t('settings.shares.create.button'))
					.setDisabled(!relay)
					.onClick(async () => {
						const err = await host.createShare(folder);
						if (err) return void notify(t(err));
						this.display();
					}),
			);

		let code = '';
		new Setting(el)
			.setName(t('settings.shares.join.name'))
			.setDesc(t('settings.shares.join.desc'))
			.addText((x) => x.setPlaceholder(`obsidian://${SHARE_ACTION}?…`).onChange((v) => (code = v)))
			.addButton((b) =>
				b.setButtonText(t('settings.shares.join.button')).onClick(async () => {
					const r = decodeShareCode(code);
					if (typeof r === 'string') return void notify(t(r));
					await host.joinShare(r);
					this.display();
				}),
			);
	}

	display(): void {
		const { host } = this;
		const { t, settings } = host;
		const el = this.containerEl;
		el.empty();
		for (const off of this.offs.splice(0)) off();

		// Relay
		new Setting(el).setName(t('settings.relay.heading')).setHeading();
		const relayError = createDiv({ cls: 'pvs-error' });
		const showRelayError = (v: string) => relayError.setText(v && !normalizeRelayUrl(v) ? t('settings.relay.invalid') : '');
		new Setting(el)
			.setName(t('settings.relay.name'))
			.setDesc(t('settings.relay.desc'))
			.addText((x) =>
				x
					.setPlaceholder('https://relay.example.com')
					.setValue(settings.relayUrl)
					.onChange(async (v) => {
						showRelayError(v);
						settings.relayUrl = v.trim();
						await host.saveSettings();
						host.requestRestart();
					}),
			)
			.addButton((b) =>
				b.setButtonText(t('settings.relay.test')).onClick(async () => {
					const ok = await host.testRelay(settings.relayUrl);
					notify(t(ok ? 'settings.relay.test.ok' : 'settings.relay.test.fail'));
				}),
			);
		el.appendChild(relayError);
		showRelayError(settings.relayUrl);

		// Pairing
		new Setting(el).setName(t('settings.pair.heading')).setHeading();
		const hasKey = !!settings.vaultKey;
		new Setting(el).setName(t('settings.pair.key')).setDesc(t(hasKey ? 'settings.pair.key.set' : 'settings.pair.key.unset'));

		if (!hasKey)
			new Setting(el)
				.setName(t('settings.pair.first.name'))
				.setDesc(t('settings.pair.first.desc'))
				.addButton((b) => b.setButtonText(t('settings.pair.first.button')).setCta().onClick(() => host.createVault().then(() => this.display())));

		let code = '';
		new Setting(el)
			.setName(t('settings.pair.join.name'))
			.setDesc(t(hasKey ? 'settings.pair.join.descReplace' : 'settings.pair.join.desc'))
			.addText((x) => x.setPlaceholder(`obsidian://${SETUP_ACTION}?…`).onChange((v) => (code = v)))
			.addButton((b) =>
				b.setButtonText(t('settings.pair.join.button')).onClick(async () => {
					const r = decodeSetupCode(code);
					if (typeof r === 'string') return void notify(t(r));
					await host.confirmJoin(r);
					this.display();
				}),
			);

		if (hasKey) {
			const relay = normalizeRelayUrl(settings.relayUrl);
			new Setting(el)
				.setName(t('settings.pair.share.name'))
				.setDesc(t(relay ? 'settings.pair.share.desc' : 'settings.pair.share.needRelay'))
				.addButton((b) =>
					b
						.setButtonText(t('settings.pair.share.button'))
						.setDisabled(!relay)
						.onClick(() => relay && new SetupCodeModal(this.app, t, encodeSetupCode({ relayUrl: relay, vaultKey: settings.vaultKey }), relay).open()),
				);
			new Setting(el)
				.setName(t('settings.pair.rekey.name'))
				.setDesc(t('settings.pair.rekey.desc'))
				.addButton((b) => b.setButtonText(t('settings.pair.rekey.button')).setWarning().onClick(() => host.createVault().then(() => this.display())));
		}

		// This device
		new Setting(el).setName(t('settings.device.heading')).setHeading();
		const fp = new Setting(el).setName(t('settings.device.fingerprint'));
		const statusSetting = new Setting(el).setName(t('settings.status.name'));
		const renderStatus = (s: Status) => {
			fp.setDesc(s.peerId ? groupFingerprint(s.peerId) : t('settings.device.fingerprint.none'));
			fp.controlEl.empty();
			if (s.peerId) {
				const id = s.peerId;
				fp.addButton((b) => b.setButtonText(t('settings.device.copy')).onClick(() => copy(t, id)));
			}
			statusSetting.setDesc(statusFragment(t, s));
		};
		renderStatus(host.status.s);
		this.offs.push(host.status.subscribe(() => renderStatus(host.status.s)));

		this.displayShares(el);

		// History
		new Setting(el).setName(t('settings.history.heading')).setHeading();
		const daysError = createDiv({ cls: 'pvs-error' });
		new Setting(el)
			.setName(t('settings.history.days'))
			.setDesc(t('settings.history.days.desc'))
			.addText((x) => {
				x.inputEl.type = 'number';
				x.inputEl.min = String(RETENTION_MIN);
				x.inputEl.max = String(RETENTION_MAX);
				x.setValue(String(settings.retentionDays)).onChange(async (v) => {
					const n = Number(v);
					const ok = Number.isInteger(n) && n >= RETENTION_MIN && n <= RETENTION_MAX;
					daysError.setText(ok ? '' : t('settings.history.days.invalid', { min: RETENTION_MIN, max: RETENTION_MAX }));
					if (!ok) return;
					settings.retentionDays = n;
					await host.saveSettings();
				});
			});
		el.appendChild(daysError);

		// Ignore rules
		new Setting(el).setName(t('settings.ignore.heading')).setHeading();
		new Setting(el).setName(t('settings.ignore.name')).setDesc(t('settings.ignore.desc'));
		const adapter = this.app.vault.adapter;
		const rules = el.createEl('textarea', { cls: 'pvs-ignore', attr: { rows: 8, spellcheck: 'false', placeholder: '.DS_Store\n.trash/\n*.tmp' } });
		rules.disabled = true;
		void (async () => {
			try {
				if (await adapter.exists(IGNORE_FILE)) rules.value = await adapter.read(IGNORE_FILE);
				rules.disabled = false;
			} catch (e) {
				notify(t('settings.ignore.failed', { message: String(e) }));
			}
		})();
		new Setting(el).addButton((b) =>
			b.setButtonText(t('settings.ignore.save')).onClick(async () => {
				if (rules.disabled) return;
				try {
					await adapter.write(IGNORE_FILE, rules.value);
					notify(t('settings.ignore.saved'));
					host.rescan();
				} catch (e) {
					notify(t('settings.ignore.failed', { message: String(e) }));
				}
			}),
		);

		// Notices
		new Setting(el).setName(t('settings.notify.heading')).setHeading();
		const notifyPrefs = host.notifyPrefs();
		new Setting(el)
			.setName(t('settings.notify.name'))
			.setDesc(t('settings.notify.desc'))
			.addDropdown((d) => {
				for (const m of ['show', 'autohide', 'off'] as const) d.addOption(m, t(`settings.notify.${m}`));
				d.setValue(notifyPrefs.mode).onChange((v) => {
					host.setNotifyPrefs({ ...notifyPrefs, mode: v as NotifyMode });
					this.display();
				});
			});
		if (notifyPrefs.mode === 'autohide') {
			const secondsError = createDiv({ cls: 'pvs-error' });
			new Setting(el).setName(t('settings.notify.seconds')).addText((x) => {
				x.inputEl.type = 'number';
				x.inputEl.min = String(NOTIFY_SECONDS_MIN);
				x.inputEl.max = String(NOTIFY_SECONDS_MAX);
				x.setValue(String(notifyPrefs.seconds)).onChange((v) => {
					const n = Number(v);
					const ok = Number.isInteger(n) && n >= NOTIFY_SECONDS_MIN && n <= NOTIFY_SECONDS_MAX;
					secondsError.setText(ok ? '' : t('settings.notify.seconds.invalid', { min: NOTIFY_SECONDS_MIN, max: NOTIFY_SECONDS_MAX }));
					if (ok) host.setNotifyPrefs({ ...notifyPrefs, seconds: n });
				});
			});
			el.appendChild(secondsError);
		}

		// Language
		new Setting(el).setName(t('settings.language.heading')).setHeading();
		new Setting(el)
			.setName(t('settings.language.name'))
			.setDesc(t('settings.language.desc'))
			.addDropdown((d) => {
				d.addOption('', t('settings.language.auto', { name: host.obsidianLanguageName() }));
				for (const l of host.languages()) d.addOption(l.code, l.name);
				d.setValue(host.localeChoice()).onChange((v) => {
					host.setLocaleChoice(v);
					this.display();
				});
			})
			.addButton((b) =>
				b.setButtonText(t('settings.language.refresh')).onClick(async () => {
					const n = await host.refreshLanguages();
					notify(n === null ? t('settings.language.refresh.fail') : t('settings.language.refresh.ok', { count: n }));
					this.display();
				}),
			);
	}
}
