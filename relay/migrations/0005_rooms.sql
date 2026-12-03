-- What a room is, as its devices report it (a vault or a share, and the share's name); named_by 'admin' keeps a name the admin gave.
CREATE TABLE rooms (
	room_hash TEXT PRIMARY KEY,
	kind TEXT CHECK (kind IN ('vault', 'share')),
	name_enc TEXT,
	named_by TEXT CHECK (named_by IN ('device', 'admin'))
);
