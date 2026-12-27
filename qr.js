const express = require('express');
const router = express.Router();
const pino = require('pino');
const QRCode = require('qrcode');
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
    jidNormalizedUser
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
    const id = req.query.id || makeid();
    const baseUrl = getBaseUrl(req);
    console.log(`[QR-${id}] Starting...`);
    const tempPath = path.join(__dirname, 'temp', id);
    let sock;
    let qrSent = false;
    let isFinished = false;

    sessions.set(id, { status: 'pending', session: null, sock: null, lastActive: Date.now() });

    const connectionHandler = async () => {
        if (isFinished) return;
        try {
            const { version } = await fetchLatestBaileysVersion();
            const { state, saveCreds } = await useMultiFileAuthState(tempPath);

            sock = makeWASocket({
                version,
                auth: state,
                printQRInTerminal: false,
                logger: pino({ level: 'silent' }),
                browser: Browsers.macOS("Safari"),
                markOnlineOnConnect: false,
                syncFullHistory: false,
            });

            // Associer l'instance de la socket à la session
            const sData = sessions.get(id);
            if (sData) sData.sock = sock;

            sock.ev.on('creds.update', saveCreds);

            sock.ev.on('connection.update', async (update) => {
                try {
                    const { connection, lastDisconnect, qr } = update;
                    console.log(`[${id}] Update: ${connection || 'pending'}, QR: ${!!qr}`);

                    if (qr && !qrSent) {
                        qrSent = true;
                        if (res && !res.headersSent) {
                            res.setHeader('Content-Type', 'image/png');
                            res.send(await QRCode.toBuffer(qr));
                        }
                    }

                    if (connection === 'close') {
                        const reason = lastDisconnect?.error?.output?.statusCode;
                        console.error(`[${id}] Closed. Reason: ${reason}`);

                        if (isFinished) return;

                        if (reason !== 401) {
                            console.log(`[${id}] Reconnecting...`);
                            setTimeout(connectionHandler, 2000);
                        } else {
                            sessions.set(id, { status: 'error', session: null });
                            await fs.remove(tempPath).catch(() => { });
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
                            sessions.set(id, { status: 'error', session: null });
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
                                    if (rawData.trim().length > 0) {
                                        const parsed = JSON.parse(rawData, BufferJSON.reviver);
                                        if (parsed && parsed.me) {
                                            credsData = parsed;
                                            break;
                                        }
                                    }
                                }
                            } catch (readErr) {
                                console.log(`[${id}] Attente de creds.json complet (${i+1}/15) : ${readErr.message}`);
                            }
                            await delay(1000);
                        }

                        if (!credsData) {
                            throw new Error("Credentials invalides ou absents du fichier creds.json.");
                        }

                        const data = JSON.stringify(credsData, BufferJSON.replacer);

                        // Upload to Pastebin
                        let pasteId = "";
                        try {
                            pasteId = await pastebin.createPaste(data, "Menma-MD Session");
                            if (pasteId.includes("pastebin.com/")) {
                                pasteId = pasteId.split("/").pop();
                            }
                        } catch (pErr) {
                            console.error(`[${id}] Pastebin error:`, pErr.message);
                            pasteId = Buffer.from(data).toString('base64');
                        }

                        const b64data = "Menma_md_" + pasteId + "_SESSION_ID";
                        const connectedPhone = sock.user?.id ? sock.user.id.split(':')[0] : '';
                        let profileToken = null;
                        let envUrl = null;

                        if (connectedPhone) {
                            try {
                                const profile = await upsertSession({
                                    phoneNumber: connectedPhone,
                                    sessionId: b64data
                                });
                                profileToken = profile?.token || null;
                                if (profileToken) {
                                    envUrl = `${baseUrl}/env?token=${profileToken}`;
                                }
                                console.log(`[${id}] ✅ Session QR sauvegardée dans Supabase pour +${connectedPhone}`);
                            } catch (dbErr) {
                                console.error(`[${id}] ⚠️ Impossible de sauvegarder le profil QR en DB :`, dbErr.message);
                            }
                        }

                        sessions.set(id, {
                            status: 'success',
                            session: b64data,
                            token: profileToken,
                            phone: connectedPhone || null,
                            envUrl
                        });

                        const imgUrl = "https://files.catbox.moe/oh71s4.jpg";
                        const msg = envUrl
                            ? `🚀 *𝙼𝙴𝙽𝙼𝙰-𝙼𝙳 𝚂𝙴𝚂𝚂𝙸𝙾𝙽*\n\n✅ *Connexion Réussie* (+${connectedPhone})\n\n🔒 Votre *Session ID* est sauvegardée de façon sécurisée.\n\n⚙️ *Configurez votre bot ici (nom, stickers, etc.)* :\n${envUrl}\n\n📦 *Pour déployer (Render, Koyeb, etc.)* :\nIl vous suffira d'indiquer votre numéro :\n\`NUMERO_OWNER=${connectedPhone}\`\n\n⚠️ *SÉCURITÉ* : Ne partagez *JAMAIS* ce lien ni votre clé !`
                            : `🚀 *𝙼𝙴𝙽𝙼𝙰-𝙼𝙳 𝚂𝙴𝚂𝚂𝙸𝙾𝙽*\n\n✅ *Connexion Réussie*\n\n🔑 *Session ID* :\n\`${b64data}\`\n\n⚠️ *SÉCURITÉ* : Ne partagez *JAMAIS* cette clé !`;

                        try {
                            const jid = sock.user.id.split(':')[0] + "@s.whatsapp.net";
                            await delay(5000);
                            if (envUrl) {
                                await sock.sendMessage(jid, { text: envUrl });
                            } else {
                                await sock.sendMessage(jid, { text: b64data });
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
                            console.error(`[${id}] Impossible d'envoyer le message.`);
                        }

                        await delay(10000);
                        if (sock.ws) {
                            try { sock.ws.close(); } catch (_) {}
                        }
                        await fs.remove(tempPath).catch(() => { });
                    }
                } catch (connectionErr) {
                    console.error(`[${id}] Erreur critique dans connection.update :`, connectionErr);
                    sessions.set(id, { status: 'error', session: null });
                    if (sock && sock.ws) {
                        try { sock.ws.close(); } catch (_) {}
                    }
                    await fs.remove(tempPath).catch(() => { });
                }
            });

        } catch (err) {
            console.error(`[${id}] Error:`, err);
            if (sock && sock.ws) {
                try { sock.ws.close(); } catch (_) {}
            }
            if (res && !res.headersSent) res.status(500).send("Error");
        }
    };

    connectionHandler();
});

router.get('/status/:id', (req, res) => {
    const state = sessions.get(req.params.id);
    if (!state) return res.status(404).json({ status: 'not_found' });

    // Mettre à jour le dernier poll
    state.lastActive = Date.now();

    res.json({
        status: state.status,
        session: state.session,
        token: state.token || null,
        phone: state.phone || null,
        envUrl: state.envUrl || null
    });
});

// Garbage collector pour nettoyer les sockets inactifs
setInterval(async () => {
    const now = Date.now();
    for (const [id, state] of sessions.entries()) {
        // Si la session est en attente (pending) et n'a pas été interrogée depuis plus de 25 secondes
        if (state.status === 'pending' && state.lastActive && (now - state.lastActive > 25000)) {
            console.log(`[GC-QR] Nettoyage de la session inactive : ${id}`);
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
            console.log(`[GC-QR] Nettoyage session terminée/échouée : ${id}`);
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
