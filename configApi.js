const express = require('express');
const router = express.Router();
const {
  normalizePhone,
  getProfileByToken,
  getProfileByPhone,
  updateProfileByToken,
  toPublicProfile,
  toBotConfigPayload,
} = require('./lib/botProfiles');

// Vérification optionnelle du secret d'API partagé pour les requêtes bot
function checkBotSecret(req) {
  const secret = process.env.BOT_API_SECRET;
  if (!secret) return true; // optionnel tant que non défini
  const auth = req.headers.authorization || '';
  const bearer = auth.startsWith('Bearer ') ? auth.slice(7).trim() : '';
  const headerSecret = req.headers['x-bot-secret'] || bearer || req.query.secret;
  return headerSecret === secret;
}

/**
 * GET /api/config/by-token/:token
 * Utilisé par la page /env?token=... pour charger la config liée à une session.
 */
router.get('/by-token/:token', async (req, res) => {
  try {
    const profile = await getProfileByToken(req.params.token);
    if (!profile) {
      return res.status(404).json({
        error: 'Session introuvable ou expirée. Veuillez reconnecter votre numéro.',
        code: 'SESSION_NOT_FOUND',
      });
    }
    if (!profile.session_id) {
      return res.status(409).json({
        error: 'Session ID manquant pour ce profil. Veuillez refaire le couplage.',
        code: 'SESSION_MISSING',
      });
    }
    return res.json({ profile: toPublicProfile(profile) });
  } catch (err) {
    console.error('[CONFIG API GET TOKEN ERR] :', err.message);
    return res.status(500).json({ error: 'Erreur serveur lors de la lecture du profil.' });
  }
});

/**
 * PUT /api/config/by-token/:token
 * Enregistre la configuration simplifiée dans Supabase.
 */
router.put('/by-token/:token', async (req, res) => {
  try {
    const existing = await getProfileByToken(req.params.token);
    if (!existing) {
      return res.status(404).json({
        error: 'Session introuvable ou expirée. Veuillez reconnecter votre numéro.',
        code: 'SESSION_NOT_FOUND',
      });
    }
    if (!existing.session_id) {
      return res.status(409).json({
        error: 'Session ID manquant pour ce profil. Veuillez refaire le couplage.',
        code: 'SESSION_MISSING',
      });
    }

    const updated = await updateProfileByToken(req.params.token, req.body || {});
    return res.json({
      success: true,
      profile: toPublicProfile(updated),
      message: 'Configuration enregistrée avec succès.',
    });
  } catch (err) {
    console.error('[CONFIG API PUT TOKEN ERR] :', err.message);
    return res.status(500).json({ error: 'Erreur serveur lors de la sauvegarde.' });
  }
});

/**
 * GET /api/config/resolve?phone=224XXXXXXXXX
 * Utilisé par MENMA_MD au démarrage : le bot envoie uniquement son numéro
 * et récupère sa SESSION_ID + ses configurations centralisées.
 */
router.get('/resolve', async (req, res) => {
  if (!checkBotSecret(req)) {
    return res.status(401).json({ error: 'Clé API invalide.' });
  }

  const phone = normalizePhone(req.query.phone || req.query.number);
  if (!phone || phone.length < 7) {
    return res.status(400).json({ error: 'Numéro de téléphone invalide ou manquant.' });
  }

  try {
    const profile = await getProfileByPhone(phone);
    if (!profile) {
      return res.status(404).json({
        error: `Aucun profil trouvé pour le numéro +${phone}. Connectez d'abord ce numéro sur /pair.`,
        code: 'PROFILE_NOT_FOUND',
      });
    }
    if (!profile.session_id) {
      return res.status(409).json({
        error: `Session ID manquant pour +${phone}. Refaites le couplage sur /pair.`,
        code: 'SESSION_MISSING',
      });
    }

    return res.json(toBotConfigPayload(profile));
  } catch (err) {
    console.error('[CONFIG API RESOLVE ERR] :', err.message);
    return res.status(500).json({ error: 'Erreur serveur lors de la récupération de la config.' });
  }
});

module.exports = router;
