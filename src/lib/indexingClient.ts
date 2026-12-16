import { auth } from './firebase.ts';

export async function invalidateSeoCache(): Promise<void> {
  try {
    const headers: Record<string, string> = {
      'Content-Type': 'application/json',
      'X-Requested-With': 'XMLHttpRequest',
    };
    const user = auth.currentUser;
    if (user) {
      const token = await user.getIdToken();
      if (token) headers.Authorization = `Bearer ${token}`;
    }
    await fetch('/api/seo/invalidate-cache', {
      method: 'POST',
      credentials: 'include',
      headers,
    });
  } catch {
    // SEO cache expiration is bounded even when this optional request fails.
  }
}
