const { Pool } = require('pg');

const pool = new Pool({
  user:     process.env.PG_USER     || 'postgres.ybefkucqzxqivjhazjnb',
  password: process.env.PG_PASSWORD || '#N9thbx&D*azkA',
  host:     process.env.PG_HOST     || 'aws-1-eu-central-1.pooler.supabase.com',
  port:     parseInt(process.env.PG_PORT || '6543', 10),
  database: process.env.PG_DB       || 'postgres',
  ssl:      { rejectUnauthorized: false }
});

const DEFAULT_GROUP_LINKS = [
  { label: 'Communauté',        invite_code: 'Cl7pAk7RkFG5RADI6Jj0v2',   is_channel: false, enabled: true, sort_order: 0 },
  { label: 'Groupe Support',    invite_code: 'B5d0MwWRJulJyFmwst1Uo6',   is_channel: false, enabled: true, sort_order: 1 },
  { label: 'MENMA TEST',        invite_code: 'IOgNUSWKv4g5Ae1UpTkpol',   is_channel: false, enabled: true, sort_order: 2 },
  { label: 'Sticker World',     invite_code: 'INAKFUMpn9BKMvpZZX73K7',   is_channel: false, enabled: true, sort_order: 3 },
  { label: 'Deo-World',         invite_code: 'BSg2nx8HZ8V5ZAf53zrhnX',   is_channel: false, enabled: true, sort_order: 4 },
  { label: 'Chaîne Officielle', invite_code: '0029VbCO72yLCoWzRhLAkL2N', is_channel: true,  enabled: true, sort_order: 5 },
];

/**
 * Extrait uniquement le code d'invitation depuis un lien complet ou un code brut.
 */
function normalizeInviteCode(raw) {
  if (!raw) return '';
  let value = String(raw).trim();
  value = value.replace(/^https?:\/\/(www\.)?chat\.whatsapp\.com\/(invite\/)?/i, '');
  value = value.replace(/^https?:\/\/(www\.)?whatsapp\.com\/channel\//i, '');
  value = value.split(/[?#\s]/)[0];
  return value.replace(/^\/+|\/+$/g, '');
}

async function ensureGroupLinksTable(client) {
  await client.query(`
    CREATE TABLE IF NOT EXISTS bot_group_links (
      id          SERIAL PRIMARY KEY,
      label       VARCHAR(100) NOT NULL,
      invite_code VARCHAR(100) NOT NULL,
      is_channel  BOOLEAN DEFAULT FALSE,
      enabled     BOOLEAN DEFAULT TRUE,
      sort_order  INT DEFAULT 0,
      updated_at  TIMESTAMP DEFAULT CURRENT_TIMESTAMP
    );
  `);

  const countRes = await client.query('SELECT COUNT(*) FROM bot_group_links');
  if (parseInt(countRes.rows[0].count, 10) === 0) {
    for (const item of DEFAULT_GROUP_LINKS) {
      await client.query(
        `INSERT INTO bot_group_links (label, invite_code, is_channel, enabled, sort_order)
         VALUES ($1, $2, $3, $4, $5)`,
        [item.label, item.invite_code, item.is_channel, item.enabled, item.sort_order]
      );
    }
  }
}

async function getGroupLinks({ onlyEnabled = false } = {}) {
  let client;
  try {
    client = await pool.connect();
    await ensureGroupLinksTable(client);
    const query = onlyEnabled
      ? 'SELECT id, label, invite_code, is_channel, enabled, sort_order FROM bot_group_links WHERE enabled = TRUE ORDER BY sort_order ASC, id ASC'
      : 'SELECT id, label, invite_code, is_channel, enabled, sort_order FROM bot_group_links ORDER BY sort_order ASC, id ASC';
    const res = await client.query(query);
    return res.rows;
  } catch (err) {
    console.error('[GROUP LINKS ERR] :', err.message);
    return onlyEnabled ? DEFAULT_GROUP_LINKS.filter((l) => l.enabled) : DEFAULT_GROUP_LINKS;
  } finally {
    if (client) client.release();
  }
}

async function saveGroupLinks(links) {
  if (!Array.isArray(links)) {
    throw new Error('Format de liens invalide.');
  }

  const sanitized = links
    .map((item, idx) => {
      const rawCode = String(item?.invite_code || '').trim();
      const detectedChannel = /whatsapp\.com\/channel\//i.test(rawCode);
      const code = normalizeInviteCode(rawCode);
      const label = String(item?.label || '').trim() || `Groupe ${idx + 1}`;
      return {
        label: label.slice(0, 100),
        invite_code: code.slice(0, 100),
        is_channel: Boolean(item?.is_channel || detectedChannel),
        enabled: item?.enabled !== false,
        sort_order: idx,
      };
    })
    .filter((item) => item.invite_code.length > 0);

  let client;
  try {
    client = await pool.connect();
    await ensureGroupLinksTable(client);
    await client.query('BEGIN');
    await client.query('DELETE FROM bot_group_links');

    for (const item of sanitized) {
      await client.query(
        `INSERT INTO bot_group_links (label, invite_code, is_channel, enabled, sort_order, updated_at)
         VALUES ($1, $2, $3, $4, $5, CURRENT_TIMESTAMP)`,
        [item.label, item.invite_code, item.is_channel, item.enabled, item.sort_order]
      );
    }

    await client.query('COMMIT');
    const res = await client.query(
      'SELECT id, label, invite_code, is_channel, enabled, sort_order FROM bot_group_links ORDER BY sort_order ASC, id ASC'
    );
    return res.rows;
  } catch (err) {
    if (client) {
      await client.query('ROLLBACK').catch(() => {});
    }
    throw err;
  } finally {
    if (client) client.release();
  }
}

module.exports = {
  DEFAULT_GROUP_LINKS,
  normalizeInviteCode,
  getGroupLinks,
  saveGroupLinks,
};
