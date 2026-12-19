import { NextResponse } from 'next/server';
import groupLinksLib from '@/lib/groupLinks';

const DASHBOARD_PASSWORD = process.env.DASHBOARD_PASSWORD;

export async function POST(request: Request) {
  try {
    const body = await request.json();
    const { password, action, links } = body || {};

    if (!password || password !== DASHBOARD_PASSWORD) {
      return NextResponse.json({ error: 'Mot de passe incorrect.' }, { status: 401 });
    }

    if (action === 'save') {
      const saved = await groupLinksLib.saveGroupLinks(links);
      return NextResponse.json({ success: true, links: saved });
    }

    const current = await groupLinksLib.getGroupLinks({ onlyEnabled: false });
    return NextResponse.json({ links: current });
  } catch (err: any) {
    console.error('[DASHBOARD GROUP LINKS ERR] :', err);
    return NextResponse.json(
      { error: err?.message || 'Erreur lors de la gestion des liens.' },
      { status: 500 }
    );
  }
}
