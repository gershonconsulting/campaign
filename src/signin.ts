/** Sign-in helpers with no browser or network dependency. */
export const linkedInEnabled = (settings: { external?: Record<string, boolean> } | null) =>
  settings?.external?.linkedin_oidc === true;

export const noAccess = (email?: string) =>
  `This LinkedIn account${email ? ` (${email})` : ''} has no Campaign workspace yet. Ask your administrator to add this email address.`;

/** Supabase reports a cancelled or failed sign-in in the address it returns to. */
export function signInError(search: string, hash: string): string {
  for (const part of [search, hash]) {
    const q = new URLSearchParams(part.replace(/^[?#]/, ''));
    if (!q.get('error')) continue;
    if (/cancel|denied/i.test(`${q.get('error')} ${q.get('error_description')}`))
      return 'LinkedIn sign-in was cancelled.';
    return 'Sign-in did not complete. Please try again.';
  }
  return '';
}
