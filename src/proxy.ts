import { NextResponse, type NextRequest } from 'next/server';
import { checkApiCsrfOrigin } from '@/lib/security/csrf';

export function proxy(request: NextRequest) {
  const csrf = checkApiCsrfOrigin(request);
  if (!csrf.ok) {
    return NextResponse.json(
      {
        error: 'Cross-origin state-changing request blocked',
        code: 'CSRF_ORIGIN_MISMATCH',
      },
      { status: 403 },
    );
  }

  return NextResponse.next();
}

export const config = {
  matcher: ['/api/:path*'],
};
