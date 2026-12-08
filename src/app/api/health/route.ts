import { NextResponse } from 'next/server';
import { checkDbHealth } from '@/db';

export const dynamic = 'force-dynamic';

export async function GET() {
  const connected = await checkDbHealth();
  if (!connected) {
    return NextResponse.json({ ok: false, db: 'disconnected' }, { status: 503 });
  }
  return NextResponse.json({ ok: true, db: 'connected' }, { status: 200 });
}
