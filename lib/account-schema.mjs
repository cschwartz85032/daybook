import {contactAddress} from './contact.mjs';

export function installAccountSchema(db) {
  db.exec(`CREATE TABLE IF NOT EXISTS account_profiles (
    user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE,
    name TEXT NOT NULL DEFAULT '', address TEXT NOT NULL DEFAULT '{}',
    color_hash INTEGER, version INTEGER NOT NULL DEFAULT 0);
    CREATE TABLE IF NOT EXISTS account_contacts (
      user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE, kind TEXT NOT NULL CHECK(kind IN ('email','sms')),
      address TEXT NOT NULL UNIQUE COLLATE NOCASE, verified_at INTEGER NOT NULL, PRIMARY KEY(user_id,kind));
    CREATE TABLE IF NOT EXISTS account_avatars (
      user_id TEXT PRIMARY KEY REFERENCES users(id) ON DELETE CASCADE, revision TEXT NOT NULL, png BLOB NOT NULL);
    CREATE TABLE IF NOT EXISTS account_file_cleanup (filename TEXT PRIMARY KEY);`);
  const has=(table,name)=>db.prepare('PRAGMA table_info('+table+')').all().some(c=>c.name===name);
  if (!has('signup_challenges','account_id')) {
    db.exec(`ALTER TABLE signup_challenges ADD COLUMN account_id TEXT REFERENCES users(id) ON DELETE CASCADE;
      ALTER TABLE signup_challenges ADD COLUMN session_hash TEXT REFERENCES sessions(token_hash) ON DELETE CASCADE;
      ALTER TABLE signup_sms_consents ADD COLUMN purpose TEXT NOT NULL DEFAULT 'signup';`);
    const save=db.prepare('INSERT INTO account_contacts VALUES(?,?,?,?)');
    for (const row of db.prepare('SELECT u.id,u.username,s.verified_at FROM users u JOIN signup_accounts s ON s.user_id=u.id').all()) {
      const contact=contactAddress(row.username);
      if (contact && contact.address===row.username.toLowerCase()) save.run(row.id,contact.kind,contact.address,row.verified_at);
    }
  }
  if (!has('board_members','delivery_kind')) {
    db.exec('ALTER TABLE board_members ADD COLUMN delivery_kind TEXT');
    const update=db.prepare('UPDATE board_members SET delivery_kind=? WHERE id=?');
    for (const row of db.prepare('SELECT m.id,u.username FROM board_members m JOIN users u ON m.user_id=u.id').all()) {
      const c=contactAddress(row.username);
      if (c && c.address===row.username.toLowerCase()) update.run(c.kind,row.id);
    }
  }
  for(const op of ['INSERT','UPDATE']) {
    db.exec(`CREATE TRIGGER IF NOT EXISTS unique_username_contact_${op} BEFORE ${op} ON users
      WHEN EXISTS(SELECT 1 FROM account_contacts WHERE address=NEW.username AND user_id<>NEW.id)
      BEGIN SELECT RAISE(ABORT,'Sign-in name already exists'); END;
      CREATE TRIGGER IF NOT EXISTS unique_contact_username_${op} BEFORE ${op} ON account_contacts
      WHEN EXISTS(SELECT 1 FROM users WHERE username=NEW.address AND id<>NEW.user_id)
      BEGIN SELECT RAISE(ABORT,'Sign-in name already exists'); END;`);
  }
  db.exec('PRAGMA user_version=23');
}
