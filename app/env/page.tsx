'use client';

import { useState, useEffect, Suspense } from 'react';
import { useSearchParams } from 'next/navigation';
import Link from 'next/link';
import {
  FileCode2,
  ArrowLeft,
  Copy,
  Check,
  Download,
  Save,
  AlertTriangle,
  CheckCircle2,
  Loader2,
  SlidersHorizontal,
  ChevronDown,
  ChevronUp,
  Database,
  Bot,
  Sticker,
  QrCode,
  Link2,
} from 'lucide-react';
import { showToast } from '@/components/ui/Toast';

interface BotProfile {
  phone_number: string;
  token: string;
  has_session: boolean;
  owner_name: string;
  bot_name: string;
  prefix: string;
  mode: 'private' | 'public';
  timezone: string;
  auto_read_status: 'non' | 'oui';
  auto_like_status: 'oui' | 'non';
  like_status_emojis: string;
  sticker_packname: string;
  sticker_author: string;
  database_url: string;
}

const DEFAULT_PROFILE: BotProfile = {
  phone_number: '',
  token: '',
  has_session: false,
  owner_name: 'Dr Djibi',
  bot_name: '𝙼𝙴𝙽𝙼𝙰-𝙼𝙳',
  prefix: '.',
  mode: 'private',
  timezone: 'Africa/Conakry',
  auto_read_status: 'non',
  auto_like_status: 'oui',
  like_status_emojis: '💚,❤️,✨,🔥,🙌',
  sticker_packname: 'Menma-MD',
  sticker_author: 'Dr-Djibi',
  database_url: '',
};

function EnvConfiguratorInner() {
  const searchParams = useSearchParams();
  const token = searchParams.get('token')?.trim() || '';

  const [loading, setLoading] = useState<boolean>(Boolean(token));
  const [saving, setSaving] = useState<boolean>(false);
  const [error, setError] = useState<string>('');
  const [savedAt, setSavedAt] = useState<string>('');
  const [profile, setProfile] = useState<BotProfile>(DEFAULT_PROFILE);
  const [showAdvanced, setShowAdvanced] = useState<boolean>(false);
  const [copiedEnv, setCopiedEnv] = useState<boolean>(false);
  const [copiedJson, setCopiedJson] = useState<boolean>(false);

  useEffect(() => {
    if (!token) {
      setLoading(false);
      setError('Session ID manquant. Connectez d’abord votre numéro WhatsApp pour recevoir votre lien de configuration.');
      return;
    }

    let cancelled = false;
    setLoading(true);
    setError('');

    fetch(`/api/config/by-token/${encodeURIComponent(token)}`)
      .then(async (res) => {
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(data.error || 'Session introuvable ou expirée.');
        }
        if (!cancelled && data.profile) {
          setProfile({
            ...DEFAULT_PROFILE,
            ...data.profile,
          });
        }
      })
      .catch((err) => {
        if (!cancelled) {
          setError(err.message || 'Impossible de charger votre session.');
        }
      })
      .finally(() => {
        if (!cancelled) setLoading(false);
      });

    return () => {
      cancelled = true;
    };
  }, [token]);

  const handleChange = (field: keyof BotProfile, value: string) => {
    setProfile((prev) => ({ ...prev, [field]: value }));
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!token) return;

    setSaving(true);
    try {
      const res = await fetch(`/api/config/by-token/${encodeURIComponent(token)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          owner_name: profile.owner_name,
          bot_name: profile.bot_name,
          prefix: profile.prefix,
          mode: profile.mode,
          timezone: profile.timezone,
          auto_read_status: profile.auto_read_status,
          auto_like_status: profile.auto_like_status,
          like_status_emojis: profile.like_status_emojis,
          sticker_packname: profile.sticker_packname,
          sticker_author: profile.sticker_author,
          database_url: profile.database_url,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.error || 'Échec de la sauvegarde.');
      }
      if (data.profile) {
        setProfile((prev) => ({ ...prev, ...data.profile }));
      }
      setSavedAt(new Date().toLocaleTimeString('fr-FR', { hour: '2-digit', minute: '2-digit' }));
      showToast('Configuration enregistrée ! Votre bot peut maintenant démarrer.');
    } catch (err: any) {
      showToast(err.message || 'Erreur lors de la sauvegarde.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const minimalEnvText = `NUMERO_OWNER="${profile.phone_number || '224XXXXXXXXX'}"`;

  const configJsonText = JSON.stringify(
    {
      NUMERO_OWNER: profile.phone_number,
      NOM_OWNER: profile.owner_name,
      NOM_BOT: profile.bot_name,
      PREFIX: profile.prefix,
      MODE: profile.mode,
      ZONE_DE_TEMPS: profile.timezone,
      LECTURE_AUTO_STATUS: profile.auto_read_status,
      AUTO_LIKE_STATUS: profile.auto_like_status,
      LIKE_STATUS_EMOJIS: profile.like_status_emojis,
      STICKER_PACKNAME: profile.sticker_packname,
      STICKER_AUTHOR: profile.sticker_author,
      ...(profile.database_url.trim() ? { DATABASE_URL: profile.database_url.trim() } : {}),
    },
    null,
    2
  );

  const copyText = (text: string, type: 'env' | 'json') => {
    navigator.clipboard?.writeText(text);
    if (type === 'env') {
      setCopiedEnv(true);
      setTimeout(() => setCopiedEnv(false), 2000);
      showToast('.env minimal copié !');
    } else {
      setCopiedJson(true);
      setTimeout(() => setCopiedJson(false), 2000);
      showToast('JSON de configuration copié !');
    }
  };

  const downloadFile = (content: string, filename: string, mime: string) => {
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  return (
    <div className="px-4 sm:px-6 max-w-3xl mx-auto py-8 pb-32">
      <div className="mb-6">
        <Link
          href="/"
          className="inline-flex items-center gap-2 text-xs font-semibold text-neutral-400 hover:text-white transition-colors"
        >
          <ArrowLeft className="w-4 h-4" />
          <span>RETOUR À L&apos;ACCUEIL</span>
        </Link>
      </div>

      <div className="glass-panel-accent rounded-3xl p-6 sm:p-8 relative overflow-hidden shadow-2xl border border-white/10">
        <div className="absolute -top-24 left-1/2 -translate-x-1/2 w-64 h-64 bg-gold/15 rounded-full blur-3xl pointer-events-none" />

        <div className="relative z-10 text-center mb-8">
          <div className="w-12 h-12 rounded-2xl bg-gold/15 border border-gold/30 mx-auto flex items-center justify-center text-gold mb-3 shadow-lg">
            <FileCode2 className="w-6 h-6" />
          </div>
          <h1 className="text-2xl sm:text-3xl font-extrabold text-white tracking-tight">
            Configuration Rapide
          </h1>
          <p className="text-xs sm:text-sm text-neutral-400 mt-1 max-w-md mx-auto">
            Personnalisez l&apos;essentiel. Votre session et vos réglages sont sauvegardés automatiquement.
          </p>
        </div>

        {loading ? (
          <div className="py-16 flex flex-col items-center justify-center gap-3 text-neutral-400">
            <Loader2 className="w-8 h-8 animate-spin text-gold" />
            <p className="text-sm">Chargement de votre session…</p>
          </div>
        ) : error ? (
          <div className="rounded-2xl bg-red-500/10 border border-red-500/30 p-6 text-center space-y-4">
            <AlertTriangle className="w-10 h-10 text-red-400 mx-auto" />
            <div>
              <h2 className="text-lg font-bold text-white">Session ID manquant</h2>
              <p className="text-sm text-red-200/90 mt-1">{error}</p>
            </div>
            <div className="flex flex-col sm:flex-row gap-3 justify-center pt-2">
              <Link
                href="/pair"
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-gold text-black font-bold text-sm hover:opacity-90 transition"
              >
                <Link2 className="w-4 h-4" />
                Connecter par Code Pair
              </Link>
              <Link
                href="/qr"
                className="inline-flex items-center justify-center gap-2 px-5 py-2.5 rounded-xl bg-white/10 text-white font-semibold text-sm hover:bg-white/15 transition border border-white/10"
              >
                <QrCode className="w-4 h-4" />
                Scanner un QR Code
              </Link>
            </div>
          </div>
        ) : (
          <form onSubmit={handleSave} className="space-y-6 relative z-10">
            {/* Linked Session Badge */}
            <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 px-4 py-3 rounded-2xl bg-emerald-500/10 border border-emerald-500/25">
              <div className="flex items-center gap-2.5 text-emerald-300 text-sm font-medium">
                <CheckCircle2 className="w-5 h-5 shrink-0" />
                <span>
                  Session active liée au numéro{' '}
                  <strong className="text-white">+{profile.phone_number}</strong>
                </span>
              </div>
              {savedAt && (
                <span className="text-xs text-emerald-200/80">
                  Sauvegardé à {savedAt}
                </span>
              )}
            </div>

            {/* Identity */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-gold">
                <Bot className="w-4 h-4" />
                <span>Identité du bot</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
                    Nom du propriétaire
                  </label>
                  <input
                    type="text"
                    value={profile.owner_name}
                    onChange={(e) => handleChange('owner_name', e.target.value)}
                    placeholder="Ex: Dr Djibi"
                    className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/10 text-white text-sm focus:outline-none focus:border-gold/60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
                    Nom du bot
                  </label>
                  <input
                    type="text"
                    value={profile.bot_name}
                    onChange={(e) => handleChange('bot_name', e.target.value)}
                    placeholder="Ex: MENMA-MD"
                    className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/10 text-white text-sm focus:outline-none focus:border-gold/60"
                  />
                </div>
              </div>
            </div>

            {/* Stickers */}
            <div className="space-y-4">
              <div className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-gold">
                <Sticker className="w-4 h-4" />
                <span>Packs & Stickers</span>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
                    Nom du pack sticker
                  </label>
                  <input
                    type="text"
                    value={profile.sticker_packname}
                    onChange={(e) => handleChange('sticker_packname', e.target.value)}
                    placeholder="Menma-MD"
                    className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/10 text-white text-sm focus:outline-none focus:border-gold/60"
                  />
                </div>

                <div>
                  <label className="block text-xs font-semibold text-neutral-300 mb-1.5">
                    Auteur du sticker
                  </label>
                  <input
                    type="text"
                    value={profile.sticker_author}
                    onChange={(e) => handleChange('sticker_author', e.target.value)}
                    placeholder="Dr-Djibi"
                    className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/10 text-white text-sm focus:outline-none focus:border-gold/60"
                  />
                </div>
              </div>
            </div>

            {/* Optional DB */}
            <div className="space-y-2">
              <label className="flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-gold">
                <Database className="w-4 h-4" />
                <span>Base de données (optionnelle)</span>
              </label>
              <input
                type="text"
                value={profile.database_url}
                onChange={(e) => handleChange('database_url', e.target.value)}
                placeholder="postgres://... (laisser vide si non utilisé)"
                className="w-full px-4 py-2.5 rounded-xl bg-black/50 border border-white/10 text-white text-sm focus:outline-none focus:border-gold/60"
              />
            </div>

            {/* Collapsible Advanced */}
            <div className="rounded-2xl border border-white/10 bg-black/30 overflow-hidden">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="w-full px-4 py-3 flex items-center justify-between text-xs font-semibold text-neutral-300 hover:text-white transition"
              >
                <span className="inline-flex items-center gap-2">
                  <SlidersHorizontal className="w-4 h-4 text-gold" />
                  Options supplémentaires (préfixe, mode, statuts)
                </span>
                {showAdvanced ? <ChevronUp className="w-4 h-4" /> : <ChevronDown className="w-4 h-4" />}
              </button>

              {showAdvanced && (
                <div className="px-4 pb-4 pt-1 grid grid-cols-1 sm:grid-cols-2 gap-4 border-t border-white/5">
                  <div>
                    <label className="block text-xs text-neutral-400 mb-1">Préfixe</label>
                    <input
                      type="text"
                      value={profile.prefix}
                      onChange={(e) => handleChange('prefix', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/10 text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-400 mb-1">Mode</label>
                    <select
                      value={profile.mode}
                      onChange={(e) => handleChange('mode', e.target.value as 'private' | 'public')}
                      className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/10 text-white text-sm"
                    >
                      <option value="private">Privé (recommandé)</option>
                      <option value="public">Public</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-400 mb-1">Lecture auto statuts</label>
                    <select
                      value={profile.auto_read_status}
                      onChange={(e) => handleChange('auto_read_status', e.target.value as 'oui' | 'non')}
                      className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/10 text-white text-sm"
                    >
                      <option value="non">Non</option>
                      <option value="oui">Oui</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-400 mb-1">Like auto statuts</label>
                    <select
                      value={profile.auto_like_status}
                      onChange={(e) => handleChange('auto_like_status', e.target.value as 'oui' | 'non')}
                      className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/10 text-white text-sm"
                    >
                      <option value="oui">Oui</option>
                      <option value="non">Non</option>
                    </select>
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-400 mb-1">Emojis de like</label>
                    <input
                      type="text"
                      value={profile.like_status_emojis}
                      onChange={(e) => handleChange('like_status_emojis', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/10 text-white text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-xs text-neutral-400 mb-1">Fuseau horaire</label>
                    <input
                      type="text"
                      value={profile.timezone}
                      onChange={(e) => handleChange('timezone', e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-black/50 border border-white/10 text-white text-sm"
                    />
                  </div>
                </div>
              )}
            </div>

            {/* Save Button */}
            <button
              type="submit"
              disabled={saving}
              className="w-full py-3.5 rounded-2xl bg-gold text-black font-extrabold text-sm flex items-center justify-center gap-2 hover:opacity-90 transition disabled:opacity-60 shadow-lg"
            >
              {saving ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  Enregistrement…
                </>
              ) : (
                <>
                  <Save className="w-4 h-4" />
                  Enregistrer ma configuration
                </>
              )}
            </button>

            {/* Minimal Deploy Box */}
            <div className="pt-4 border-t border-white/10 space-y-3">
              <div className="text-xs text-neutral-400">
                Pour déployer sur <strong className="text-white">Render, Koyeb, Railway ou un Panel</strong>, il suffit maintenant d&apos;ajouter cette seule variable :
              </div>

              <div className="flex items-center justify-between gap-3 px-4 py-3 rounded-xl bg-black/70 border border-white/10 font-mono text-sm text-gold">
                <span className="truncate">{minimalEnvText}</span>
                <button
                  type="button"
                  onClick={() => copyText(minimalEnvText, 'env')}
                  className="shrink-0 inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-white/10 hover:bg-white/15 text-white font-sans text-xs font-semibold transition"
                >
                  {copiedEnv ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  {copiedEnv ? 'Copié' : 'Copier'}
                </button>
              </div>

              <div className="flex flex-wrap gap-2">
                <button
                  type="button"
                  onClick={() => downloadFile(minimalEnvText + '\n', '.env', 'text/plain;charset=utf-8')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition"
                >
                  <Download className="w-3.5 h-3.5" />
                  Télécharger .env minimal
                </button>
                <button
                  type="button"
                  onClick={() => copyText(configJsonText, 'json')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-xl bg-white/5 hover:bg-white/10 border border-white/10 text-xs font-semibold text-neutral-200 transition"
                >
                  {copiedJson ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
                  Copier JSON
                </button>
              </div>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

export default function EnvGeneratorPage() {
  return (
    <Suspense
      fallback={
        <div className="px-4 py-20 flex flex-col items-center justify-center gap-3 text-neutral-400">
          <Loader2 className="w-8 h-8 animate-spin text-gold" />
          <p className="text-sm">Chargement…</p>
        </div>
      }
    >
      <EnvConfiguratorInner />
    </Suspense>
  );
}
