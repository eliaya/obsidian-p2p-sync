// Set after deploy (`wrangler secret put`), once the Access application exists, so they are not in secrets.required.
interface Env {
	ACCESS_TEAM_DOMAIN?: string;
	ACCESS_AUD?: string;
}
