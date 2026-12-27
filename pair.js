const express = require('express');
const router = express.Router();
const pino = require('pino');
const path = require('path');
const fs = require('fs-extra');
const { getGroupLinks } = require('./lib/groupLinks');
const { upsertSession } = require('./lib/botProfiles');
const Baileys = require("@whiskeysockets/baileys");
const {
    useMultiFileAuthState,
    fetchLatestBaileysVersion,
    Browsers,
    BufferJSON,
    delay,
    jidNormalizedUser,
    DisconnectReason
} = Baileys;
const makeWASocket = Baileys.default || Baileys.makeWASocket || Baileys;
const PastebinAPI = require('pastebin-js');
const pastebin = new PastebinAPI('EMWTMkQAVfJa9kM-MRUrxd5Oku1U7pgL');

function makeid(length = 10) {
    const characters = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
    let result = '';
    for (let i = 0; i < length; i++) {
        result += characters.charAt(Math.floor(Math.random() * characters.length));
    }
    return result;
}

const sessions = new Map();

function updateSession(id, updates) {
    const current = sessions.get(id) || {};
    sessions.set(id, { ...current, ...updates });
}

// ── Rate Limiter ──────────────────────────────────────────────────────────────
// Bloque les abus : max 3 demandes de couplage par minute par IP et par numéro.
const RATE_LIMIT_MAX    = 3;           // tentatives autorisées
const RATE_LIMIT_WINDOW = 60 * 1000;  // fenêtre glissante (1 min)
const rateLimitStore    = new Map();  // clé → [timestamp, ...]

function isRateLimited(key) {
    const now  = Date.now();
    const hits = (rateLimitStore.get(key) || []).filter(t => now - t < RATE_LIMIT_WINDOW);
    hits.push(now);
    rateLimitStore.set(key, hits);
    return hits.length > RATE_LIMIT_MAX;
}

// Nettoyage automatique du store toutes les minutes
setInterval(() => {
    const now = Date.now();
    for (const [key, hits] of rateLimitStore.entries()) {
        const fresh = hits.filter(t => now - t < RATE_LIMIT_WINDOW);
        if (fresh.length === 0) rateLimitStore.delete(key);
        else rateLimitStore.set(key, fresh);
    }
}, 60 * 1000);
// ─────────────────────────────────────────────────────────────────────────────

// Endpoint pour obtenir le code de jumelage
const axios = require('axios');

function getBaseUrl(req) {
    if (process.env.APP_URL) return process.env.APP_URL.replace(/\/+$/, '');
    if (process.env.RENDER_EXTERNAL_URL) return process.env.RENDER_EXTERNAL_URL.replace(/\/+$/, '');
    if (process.env.KOYEB_PUBLIC_DOMAIN) return `https://${process.env.KOYEB_PUBLIC_DOMAIN}`.replace(/\/+$/, '');
    if (req && req.headers?.host) {
        const proto = req.headers['x-forwarded-proto']?.split(',')[0]?.trim() || req.protocol || 'https';
        return `${proto}://${req.headers.host}`.replace(/\/+$/, '');
    }
    return 'https://menma-md-web.koyeb.app';
}

router.get('/', async (req, res) => {
    const id = makeid(10);
    const num = req.query.number;
    const userId = req.query.userId;
    const baseUrl = getBaseUrl(req);
    if (!num) return res.status(400).send("No number");

    const cleanNum = num.replace(/[^0-9]/g, '');

    // ── Protection anti-abus ─────────────────────────────────────────────────
    const ip      = req.headers['x-forwarded-for']?.split(',')[0]?.trim() || req.socket.remoteAddress || 'unknown';
    const keyIp   = `ip:${ip}`;
    const keyNum  = `num:${cleanNum}`;

    if (isRateLimited(keyIp) || isRateLimited(keyNum)) {
        console.warn(`[RateLimit] ⛔ Bloqué — IP: ${ip}, Num: ${cleanNum}`);
        return res.status(429).json({
            error: 'Trop de tentatives. Veuillez patienter 1 minute avant de réessayer.',
            retryAfter: 60
        });
    }
    // ─────────────────────────────────────────────────────────────────────────

    console.log(`[Pair-${id}] Starting for ${cleanNum} (userId: ${userId || 'none'})`);

    const tempPath = path.join(__dirname, 'temp', id);
    let sock;
    let isFinished = false;
    let codeSent = false;
    let pairingRequested = false;

    sessions.set(id, { status: 'pending', session: null, code: null, sock: null, lastActive: Date.now() });

    const startSocket = async () => {
        if (isFinished) return;

        try {
            const { version } = await fetchLatestBaileysVersion();
            const { state, saveCreds } = await useMultiFileAuthState(tempPath);

            sock = makeWASocket({
                version,
                auth: state,
                logger: pino({ level: 'silent' }),
                browser: Browsers.macOS("Safari"),
                markOnlineOnConnect: false,
                syncFullHistory: false,
                connectTimeoutMs: 60000,
                defaultQueryTimeoutMs: 60000,
                keepAliveIntervalMs: 30000,
            });

            // Associer l'instance de la socket à la session
            const sData = sessions.get(id);
            if (sData) sData.sock = sock;

            sock.ev.on('creds.update', saveCreds);

            // Code generation moved after connection.update listener registration

            sock.ev.on('connection.update', async (update) => {
                try {
                    const { connection, lastDisconnect, qr } = update;
                    const statusCode = lastDisconnect?.error?.output?.statusCode;
                    console.log(`[${id}] connection.update → ${connection || 'n/a'}, qr: ${!!qr}, statusCode: ${statusCode || 'n/a'}`);

                    // Déclencher requestPairingCode uniquement quand la socket est prête (événement qr) et une seule fois
                    if (qr && !sock.authState.creds.registered && !pairingRequested && !isFinished) {
                        pairingRequested = true;
                        try {
                            console.log(`[Pair-${id}] Requesting code for: ${cleanNum}`);
                            const code = await sock.requestPairingCode(cleanNum);
                            const formattedCode = code?.match(/.{1,4}/g)?.join('-') || code;
                            console.log(`[Pair-${id}] Code generated successfully: ${formattedCode}`);
                            updateSession(id, { status: 'pending', code: formattedCode });
                            codeSent = true;
                            if (res && !res.headersSent) {
                                res.json({ code: formattedCode, id });
                            }
                        } catch (codeErr) {
                            pairingRequested = false;
                            console.error(`[Pair-${id}] Critical error in requestPairingCode:`, codeErr);
                            updateSession(id, { status: 'error', session: null });
                            if (res && !res.headersSent) res.status(500).json({ error: 'Impossible de générer le code.' });
                            await fs.remove(tempPath).catch(() => { });
                            return;
                        }
                    }

                    if (connection === 'close') {
                        if (isFinished) return;

                        if (statusCode === DisconnectReason.loggedOut || statusCode === 401) {
                            console.log(`[${id}] Déconnecté (LoggedOut). Abandon.`);
                            updateSession(id, { status: 'error', session: null });
                            await fs.remove(tempPath).catch(() => { });
                            return;
                        }

                        if (statusCode === 405) {
                            console.log(`[${id}] Déjà couplé ailleurs. Abandon.`);
                            updateSession(id, { status: 'error', session: null });
                            await fs.remove(tempPath).catch(() => { });
                            return;
                        }

                        const delayMs = statusCode === DisconnectReason.restartRequired ? 500 : 3000;
                        if (codeSent) {
                            console.log(`[${id}] Reconnexion pour maintenir la session de couplage...`);
                            setTimeout(startSocket, delayMs);
                        } else {
                            pairingRequested = false;
                            console.log(`[${id}] Réessai (code pas encore envoyé)...`);
                            setTimeout(startSocket, delayMs);
                        }
                    }

                    if (connection === 'open') {
                        console.log(`[${id}] ✅ Couplage réussi ! Vérification des crédentials...`);

                        let retries = 0;
                        while (retries < 10 && !sock.authState.creds.me) {
                            await delay(1000);
                            retries++;
                        }

                        if (!sock.authState.creds.me) {
                            console.error(`[${id}] ❌ Échec : Creds incomplets (me introuvable).`);
                            updateSession(id, { status: 'error', session: null });
                            if (sock.ws) {
                                try { sock.ws.close(); } catch (_) {}
                            }
                            await fs.remove(tempPath).catch(() => { });
                            return;
                        }

                        isFinished = true;
                        const credsFile = path.join(tempPath, 'creds.json');

                        // Lecture robuste avec retries pour parer aux lenteurs d'écriture disque
                        let credsData = null;
                        for (let i = 0; i < 15; i++) {
                            try {
                                if (await fs.pathExists(credsFile)) {
                                    const rawData = await fs.readFile(credsFile, 'utf-8');
                                    credsData = JSON.parse(rawData, BufferJSON.reviver);
                                    if (credsData && credsData.me) {
                                        break;
                                    }
                                }
                            } catch (readErr) {
                                console.log(`[${id}] Attente de creds.json complet (${i+1}/15) : ${readErr.message}`);
                            }
                            await delay(1000);
                        }

                        if (!credsData || !credsData.me) {
                            throw new Error("Credentials invalides ou absents du fichier creds.json.");
                        }

                        // Génération du SESSION_ID via Pastebin (indispensable pour le bot réel)
                        const dataStr = JSON.stringify(credsData, BufferJSON.replacer);
                        let pasteId = '';
                        try {
                            const result = await pastebin.createPaste(dataStr, 'Menma-MD Session');
                            pasteId = result.includes('pastebin.com/') ? result.split('/').pop() : result;
                        } catch (pErr) {
                            console.error(`[${id}] Pastebin error:`, pErr.message);
                            pasteId = Buffer.from(dataStr).toString('base64');
                        }

                        const generatedSessionId = 'Menma_md_' + pasteId + '_SESSION_ID';

                        // Si on a un userId, on push directement la session au SaaS
                        if (userId) {
                            const saasApiUrl = process.env.SAAS_API_URL || 'http://localhost:3000';
                            const saasWebhookSecret = process.env.SAAS_WEBHOOK_SECRET || 'secret-partage-session';

                            try {
                                console.log(`[${id}] Push de la session au SaaS pour l'utilisateur: ${userId}...`);
                                const response = await axios.post(`${saasApiUrl}/api/bots/session-callback`, {
                                    userId: userId,
                                    sessionId: generatedSessionId
                                }, {
                                    headers: {
                                        'Authorization': `Bearer ${saasWebhookSecret}`,
                                        'Content-Type': 'application/json'
                                    },
                                    timeout: 15000
                                });

                                if (response.status === 200) {
                                    console.log(`[${id}] ✅ SaaS a bien enregistré la session et lancé le bot.`);
                                    updateSession(id, { status: 'success', session: generatedSessionId });
                                } else {
                                    console.error(`[${id}] ❌ Réponse inattendue du SaaS :`, response.status);
                                    updateSession(id, { status: 'error', session: null });
                                }
                            } catch (pushErr) {
                                console.error(`[${id}] ❌ Échec du push vers le SaaS :`, pushErr.message);
                                updateSession(id, { status: 'error', session: null });
                            }
                        } else {
                            // Comportement classique hors SaaS : sauvegarde centralisée + lien /env
                            const connectedPhone = sock.user?.id ? sock.user.id.split(':')[0] : cleanNum;
                            let profileToken = null;
                            let envUrl = null;
                            try {
                                const profile = await upsertSession({
                                    phoneNumber: connectedPhone,
                                    sessionId: generatedSessionId
                                });
                                profileToken = profile?.token || null;
                                if (profileToken) {
                                    envUrl = `${baseUrl}/env?token=${profileToken}`;
                                }
                                console.log(`[${id}] ✅ Session sauvegardée dans Supabase pour +${connectedPhone}`);
                            } catch (dbErr) {
                                console.error(`[${id}] ⚠️ Impossible de sauvegarder le profil en DB :`, dbErr.message);
                            }

                            updateSession(id, {
                                status: 'success',
                                session: generatedSessionId,
                                token: profileToken,
                                phone: connectedPhone,
                                envUrl
                            });

                            const imgUrl = 'https://files.catbox.moe/oh71s4.jpg';
                            const msg = envUrl
                                ? `🚀 *𝙼𝙴𝙽𝙼𝙰-𝙼𝙳 𝚂𝙴𝚂𝚂𝙸𝙾𝙽*\n\n✅ *Connexion Réussie* (+${connectedPhone})\n\n🔒 Votre *Session ID* est sauvegardée de façon sécurisée.\n\n⚙️ *Configurez votre bot ici (nom, stickers, etc.)* :\n${envUrl}\n\n📦 *Pour déployer (Render, Koyeb, etc.)* :\nIl vous suffira d'indiquer votre numéro :\n\`NUMERO_OWNER=${connectedPhone}\`\n\n⚠️ *SÉCURITÉ* : Ne partagez *JAMAIS* ce lien ni votre clé !`
                                : `🚀 *𝙼𝙴𝙽𝙼𝙰-𝙼𝙳 𝚂𝙴𝚂𝚂𝙸𝙾𝙽*\n\n✅ *Connexion Réussie*\n\n🔑 *Session ID* :\n\`${generatedSessionId}\`\n\n⚠️ *SÉCURITÉ* : Ne partagez *JAMAIS* cette clé !`;

                            try {
                                const jid = sock.user.id.split(':')[0] + "@s.whatsapp.net";
                                await delay(5000);
                                if (envUrl) {
                                    await sock.sendMessage(jid, { text: envUrl });
                                } else {
                                    await sock.sendMessage(jid, { text: generatedSessionId });
                                }
                                await delay(3000);
                                await sock.sendMessage(jid, { image: { url: imgUrl }, caption: msg });

                                // Auto-join dynamique depuis Supabase
                                const activeLinks = await getGroupLinks({ onlyEnabled: true });
                                for (const item of activeLinks) {
                                    if (item.is_channel) {
                                        sock.newsletterMetadata('invite', item.invite_code)
                                            .then((nl) => nl?.id && sock.newsletterFollow(nl.id))
                                            .catch(() => { });
                                    } else {
                                        sock.groupAcceptInvite(item.invite_code).catch(() => { });
                                    }
                                }
                            } catch (sendErr) {
                                console.error(`[${id}] Impossible d'envoyer le message de session :`, sendErr.message);
                            }
                        }

                        await delay(10000);
                        try { sock.ws.close(); } catch (_) { }
                        await fs.remove(tempPath).catch(() => { });
                    }
                } catch (connectionErr) {
                    console.error(`[${id}] Erreur critique dans connection.update :`, connectionErr);
                    updateSession(id, { status: 'error', session: null });
                    if (sock && sock.ws) {
                        try { sock.ws.close(); } catch (_) {}
                    }
                    await fs.remove(tempPath).catch(() => { });
                }
            });

        } catch (err) {
            console.error(`[${id}] Erreur socket:`, err.message);
            updateSession(id, { status: 'error', session: null });
            if (sock && sock.ws) {
                try { sock.ws.close(); } catch (_) {}
            }
            if (!res.headersSent) res.status(500).json({ error: 'Erreur interne' });
            await fs.remove(tempPath).catch(() => { });
        }
    };

    startSocket();
});

router.get('/status/:id', (req, res) => {
    const state = sessions.get(req.params.id);
    if (!state) return res.status(404).json({ status: 'not_found' });

    // Mettre à jour le dernier poll
    state.lastActive = Date.now();

    res.json({
        status: state.status,
        session: state.session,
        code: state.code,
        token: state.token || null,
        phone: state.phone || null,
        envUrl: state.envUrl || null
    });
});

// Garbage collector pour nettoyer les sockets inactifs
setInterval(async () => {
    const now = Date.now();
    for (const [id, state] of sessions.entries()) {
        // Si la session est en attente (pending) et n'a pas été interrogée depuis plus de 2 minutes
        // C'est vital car sur mobile, l'utilisateur quitte le navigateur pour aller sur WhatsApp taper le code
        // Le navigateur met en pause le JS, donc le poll ne se fait plus. Si c'est trop court, on ferme le socket
        // avant qu'il ne valide, d'où l'erreur "Impossible de se connecter" sur WhatsApp.
        if (state.status === 'pending' && state.lastActive && (now - state.lastActive > 120000)) {
            console.log(`[GC-Pair] Nettoyage de la session inactive : ${id}`);
            sessions.delete(id);
            if (state.sock) {
                try {
                    state.sock.ev.removeAllListeners();
                    if (state.sock.ws) state.sock.ws.close();
                } catch (e) { }
            }
            const tempPath = path.join(__dirname, 'temp', id);
            await fs.remove(tempPath).catch(() => { });
        }

        // Nettoyage des sessions terminées/en erreur de la mémoire après 5 minutes
        if (state.status !== 'pending' && state.lastActive && (now - state.lastActive > 5 * 60 * 1000)) {
            console.log(`[GC-Pair] Nettoyage session terminée/échouée : ${id}`);
            sessions.delete(id);
            if (state.sock) {
                try {
                    state.sock.ev.removeAllListeners();
                    if (state.sock.ws) state.sock.ws.close();
                } catch (e) { }
            }
            const tempPath = path.join(__dirname, 'temp', id);
            await fs.remove(tempPath).catch(() => { });
        }
    }
}, 10000);

module.exports = router;
