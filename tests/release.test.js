import { it, expect } from 'vitest';
import { DB, seedDatabase } from '../workers/api/src/db.js';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const env = { MENVILO_DISABLE_DEMO: '1', MENVILO_SEED_PLATFORM_EMAIL: 'release@test.local', MENVILO_SEED_PLATFORM_PASSWORD: 'SyntheticReleaseTest123!' };

it('does not seed demo restaurants when explicitly disabled', () => {
  const db = new DB(':memory:');
  try {
    seedDatabase(db, { env });
    expect(db.get('SELECT COUNT(*) AS n FROM restaurants WHERE is_demo = 1').n).toBe(0);
  } finally { db.close(); }
});

it('restores a closed SQLite database snapshot with seeded configuration intact', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'menvilo-recovery-'));
  let db;
  try {
    const original = path.join(dir, 'original.sqlite');
    const restored = path.join(dir, 'restored.sqlite');
    db = new DB(original);
    seedDatabase(db, { env });
    const expected = db.get('SELECT COUNT(*) AS n FROM plans').n;
    expect(expected).toBeGreaterThan(0);
    db.raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
    db.close(); db = null;
    fs.copyFileSync(original, restored);
    db = new DB(restored);
    expect(db.get('PRAGMA integrity_check').integrity_check).toBe('ok');
    expect(db.get('SELECT COUNT(*) AS n FROM plans').n).toBe(expected);
  } finally { if (db) db.close(); fs.rmSync(dir, { recursive: true, force: true }); }
});
