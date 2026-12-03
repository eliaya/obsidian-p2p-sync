import { hex, unb64 } from './db';

const MAX_SKEW_MS = 5 * 60 * 1000;

// Returns the peerId when the request carries a valid signature, otherwise null (caller answers 401).
export async function verifyPeer(request: Request): Promise<string | null> {
	const url = new URL(request.url);
	const { peer, ts, sig } = Object.fromEntries(url.searchParams);
	if (!peer || !ts || !sig) return null;
	const t = Number(ts);
	if (!Number.isFinite(t) || Math.abs(Date.now() - t) > MAX_SKEW_MS) return null;
	try {
		const raw = unb64(peer);
		const key = await crypto.subtle.importKey('raw', raw, { name: 'ECDSA', namedCurve: 'P-256' }, false, ['verify']);
		const ok = await crypto.subtle.verify(
			{ name: 'ECDSA', hash: 'SHA-256' },
			key,
			unb64(sig),
			new TextEncoder().encode(`${request.method}\n${url.pathname}\n${ts}`),
		);
		if (!ok) return null;
		return hex(await crypto.subtle.digest('SHA-256', raw)).slice(0, 32);
	} catch {
		return null;
	}
}

// ---- admin: Cloudflare Access (one-time PIN) guards /api/admin/*; its token is checked again here ----

export type Access = { issuer: string; aud: string };

// Both are set after deploy, once the Access application exists; without them every admin call is refused.
export function accessConfig(env: Env): Access | null {
	const team = env.ACCESS_TEAM_DOMAIN?.trim().replace(/\/+$/, '');
	const aud = env.ACCESS_AUD?.trim();
	if (!team || !aud) return null;
	// A team name or host means https; an explicit http:// origin is only for the local end-to-end run (plugin/e2e).
	return { issuer: /^https?:\/\//.test(team) ? team : `https://${team.includes('.') ? team : `${team}.cloudflareaccess.com`}`, aud };
}

type Jwk = JsonWebKey & { kid?: string };
let certs: { url: string; keys: Jwk[] } | null = null; // per isolate; refetched for an unknown kid (keys rotate)

async function loadCerts(url: string): Promise<Jwk[]> {
	const res = await fetch(url);
	const keys = res.ok ? ((await res.json()) as { keys?: unknown }).keys : null;
	if (!Array.isArray(keys)) throw new Error(`access certs: ${res.status}`);
	return (certs = { url, keys }).keys;
}

async function signingKey(url: string, kid: string): Promise<Jwk | undefined> {
	const keys = certs?.url === url ? certs.keys : await loadCerts(url);
	return keys.find((k) => k.kid === kid) ?? (await loadCerts(url)).find((k) => k.kid === kid);
}

// Returns the signed-in email ('' for a service token) when the Cf-Access-Jwt-Assertion header is valid, otherwise null.
export async function verifyAccess(req: Request, access: Access): Promise<string | null> {
	const parts = req.headers.get('Cf-Access-Jwt-Assertion')?.split('.');
	if (parts?.length !== 3) return null;
	// The reason goes to the Worker log (wrangler tail), never the token; an AUD shows only its last 6 characters.
	const refuse = (why: string) => (console.warn(`access token refused: ${why}`), null);
	try {
		const json = (s: string) => JSON.parse(new TextDecoder().decode(unb64(s)));
		const head = json(parts[0]);
		const claims = json(parts[1]);
		// Fixed algorithm, checked before any key is used: never alg=none or HS256.
		if (head.alg !== 'RS256' || typeof head.kid !== 'string') return refuse(`alg ${head.alg}`);
		const jwk = await signingKey(`${access.issuer}/cdn-cgi/access/certs`, head.kid);
		if (!jwk) return refuse(`no key ${head.kid} at ${access.issuer}`);
		const key = await crypto.subtle.importKey('jwk', jwk, { name: 'RSASSA-PKCS1-v1_5', hash: 'SHA-256' }, false, ['verify']);
		if (!(await crypto.subtle.verify('RSASSA-PKCS1-v1_5', key, unb64(parts[2]), new TextEncoder().encode(`${parts[0]}.${parts[1]}`)))) return refuse('signature');
		const now = Date.now() / 1000;
		const aud: unknown[] = Array.isArray(claims.aud) ? claims.aud : [claims.aud];
		const tail = (a: unknown) => `…${String(a).slice(-6)}`;
		if (claims.iss !== access.issuer) return refuse(`iss ${claims.iss} != ${access.issuer}`);
		if (!aud.includes(access.aud)) return refuse(`aud ${aud.map(tail).join(',')} != ${tail(access.aud)}`);
		if (!(claims.exp > now) || (claims.nbf !== undefined && !(claims.nbf <= now))) return refuse(`expired or not yet valid (exp ${claims.exp}, nbf ${claims.nbf})`);
		return typeof claims.email === 'string' ? claims.email : '';
	} catch (e) {
		return refuse(`malformed token or certs unavailable: ${e instanceof Error ? e.message : e}`);
	}
}
