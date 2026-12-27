const crypto = require('crypto');
const { Pool } = require('pg');

const pool = new Pool({
  user:     process.env.PG_USER     || 'postgres.ybefkucqzxqivjhazjnb',
  password: process.env.PG_PASSWORD || '#N9thbx&D*azkA',
  host:     process.env.PG_HOST     || 'aws-1-eu-central-1.pooler.supabase.com',
  port:     parseInt(process.env.PG_PORT || '6543', 10),
  database: process.env.PG_DB       || 'postgres',
  ssl:      { rejectUnauthorized: false },
});

let tableReady = false;

function normalizePhone(raw) {
  if (!raw) return '';
  return String(raw).replace(/[^0-9]/g, '');
}

function generateToken() {
  return crypto.randomBytes(16).toString('hex');
}

async function ensureBotProfilesTable(client) {
  if (tableReady) return;
  await client.query(`
    CREATE TABLE IF NOT EXISTS bot_profiles (
      id                 SERIAL PRIMARY KEY,
      phone_number       VARCHAR(30) UNIQUE NOT NULL,
      token              VARCHAR(64) UNIQUE NOT NULL,
      session_id         TEXT,
      owner_name         VARCHAR(120) DEFAULT 'Dr Djibi',
      bot_name           VARCHAR(120) DEFAULT '𝙼𝙴𝙽𝙼𝙰-𝙼𝙳',
      prefix             VARCHAR(16)  DEFAULT '.',
      mode               VARCHAR(16)  DEFAULT 'private',
      timezone           VARCHAR(64)  DEFAULT 'Africa/Conakry',
      auto_read_status   VARCHAR(8)   DEFAULT 'non',
      auto_like_status   VARCHAR(8)   DEFAULT 'oui',
      like_status_emojis TEXT         DEFAULT '💚,❤️,✨,🔥,🙌',
      sticker_packname   VARCHAR(120) DEFAULT 'Menma-MD',
      sticker_author     VARCHAR(120) DEFAULT 'Dr-Djibi',
      database_url       TEXT         DEFAULT '',
      created_at         TIMESTAMP    DEFAULT CURRENT_TIMESTAMP,
      updated_at         TIMESTAMP    DEFAULT CURRENT_TIMESTAMP
    );
  `);
  tableReady = true;
}

async function upsertSession({ phoneNumber, sessionId }) {
  const cleanPhone = normalizePhone(phoneNumber);
  if (!cleanPhone) {
    throw new Error('Numéro de téléphone invalide.');
  }

  const client = await pool.connect();
  try {
    await ensureBotProfilesTable(client);
    const token = generateToken();

    const res = await client.query(
      `INSERT INTO bot_profiles (phone_number, token, session_id, updated_at)
       VALUES ($1, $2, $3, CURRENT_TIMESTAMP)
       ON CONFLICT (phone_number)
       DO UPDATE SET
         session_id = EXCLUDED.session_id,
         updated_at = CURRENT_TIMESTAMP
       RETURNING *;`,
      [cleanPhone, token, sessionId || null]
    );
    return res.rows[0];
  } finally {
    client.release();
  }
}

async function getProfileByToken(token) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return null;

  const client = await pool.connect();
  try {
    await ensureBotProfilesTable(client);
    const res = await client.query(
      'SELECT * FROM bot_profiles WHERE token = $1 LIMIT 1;',
      [cleanToken]
    );
    return res.rows[0] || null;
  } finally {
    client.release();
  }
}

async function getProfileByPhone(phoneNumber) {
  const cleanPhone = normalizePhone(phoneNumber);
  if (!cleanPhone) return null;

  const client = await pool.connect();
  try {
    await ensureBotProfilesTable(client);
    const res = await client.query(
      'SELECT * FROM bot_profiles WHERE phone_number = $1 LIMIT 1;',
      [cleanPhone]
    );
    return res.rows[0] || null;
  } finally {
    client.release();
  }
}

async function updateProfileByToken(token, updates = {}) {
  const cleanToken = String(token || '').trim();
  if (!cleanToken) return null;

  const allowedMode = updates.mode === 'public' ? 'public' : 'private';
  const allowedRead = updates.auto_read_status === 'oui' ? 'oui' : 'non';
  const allowedLike = updates.auto_like_status === 'non' ? 'non' : 'oui';

  const ownerName = String(updates.owner_name ?? '').trim().slice(0, 120) || 'Dr Djibi';
  const botName = String(updates.bot_name ?? '').trim().slice(0, 120) || '𝙼𝙴𝙽𝙼𝙰-𝙼𝙳';
  const prefix = String(updates.prefix ?? '').trim().slice(0, 16) || '.';
  const timezone = String(updates.timezone ?? '').trim().slice(0, 64) || 'Africa/Conakry';
  const likeEmojis = String(updates.like_status_emojis ?? '').trim().slice(0, 200) || '💚,❤️,✨,🔥,🙌';
  const stickerPackname = String(updates.sticker_packname ?? '').trim().slice(0, 120) || 'Menma-MD';
  const stickerAuthor = String(updates.sticker_author ?? '').trim().slice(0, 120) || 'Dr-Djibi';
  const databaseUrl = String(updates.database_url ?? '').trim();

  const client = await pool.connect();
  try {
    await ensureBotProfilesTable(client);
    const res = await client.query(
      `UPDATE bot_profiles
       SET owner_name = $2,
           bot_name = $3,
           prefix = $4,
           mode = $5,
           timezone = $6,
           auto_read_status = $7,
           auto_like_status = $8,
           like_status_emojis = $9,
           sticker_packname = $10,
           sticker_author = $11,
           database_url = $12,
           updated_at = CURRENT_TIMESTAMP
       WHERE token = $1
       RETURNING *;`,
      [
        cleanToken,
        ownerName,
        botName,
        prefix,
        allowedMode,
        timezone,
        allowedRead,
        allowedLike,
        likeEmojis,
        stickerPackname,
        stickerAuthor,
        databaseUrl,
      ]
    );
    return res.rows[0] || null;
  } finally {
    client.release();
  }
}

function toPublicProfile(row) {
  if (!row) return null;
  return {
    phone_number: row.phone_number,
    token: row.token,
    has_session: Boolean(row.session_id),
    owner_name: row.owner_name || 'Dr Djibi',
    bot_name: row.bot_name || '𝙼𝙴𝙽𝙼𝙰-𝙼𝙳',
    prefix: row.prefix || '.',
    mode: row.mode || 'private',
    timezone: row.timezone || 'Africa/Conakry',
    auto_read_status: row.auto_read_status || 'non',
    auto_like_status: row.auto_like_status || 'oui',
    like_status_emojis: row.like_status_emojis || '💚,❤️,✨,🔥,🙌',
    sticker_packname: row.sticker_packname || 'Menma-MD',
    sticker_author: row.sticker_author || 'Dr-Djibi',
    database_url: row.database_url || '',
    updated_at: row.updated_at,
  };
}

function toBotConfigPayload(row) {
  if (!row) return null;
  return {
    phone_number: row.phone_number,
    session_id: row.session_id || '',
    config: {
      OWNER: row.phone_number,
      NOM_OWNER: row.owner_name || 'Dr Djibi',
      NOM_BOT: row.bot_name || '𝙼𝙴𝙽𝙼𝙰-𝙼𝙳',
      PREFIX: row.prefix || '.',
      MODE: row.mode || 'private',
      ZONE_DE_TEMPS: row.timezone || 'Africa/Conakry',
      STATUS: row.auto_read_status || 'non',
      AUTO_LIKE_STATUS: row.auto_like_status || 'oui',
      LIKE_STATUS_EMOJIS: row.like_status_emojis || '💚,❤️,✨,🔥,🙌',
      STICKER_PACKNAME: row.sticker_packname || 'Menma-MD',
      STICKER_AUTHOR: row.sticker_author || 'Dr-Djibi',
      DATABASE_URL: row.database_url || '',
    },
    updated_at: row.updated_at,
  };
}

module.exports = {
  normalizePhone,
  upsertSession,
  getProfileByToken,
  getProfileByPhone,
  updateProfileByToken,
  toPublicProfile,
  toBotConfigPayload,
};
