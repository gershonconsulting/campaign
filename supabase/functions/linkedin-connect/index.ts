import { createClient } from 'npm:@supabase/supabase-js@2';
import { getAccount } from '../_shared/unipile-v2.ts';
// The random, expiring request ID is bound to Unipile's redirect URI. The
// account is independently fetched from the provider; callback claims are not trusted.
Deno.serve(async (req) => {
  if (req.method !== 'GET') return new Response('Method not allowed', { status: 405 });
  try {
    const params = new URL(req.url).searchParams;
    const id = params.get('request'),
      // An account linked earlier comes back as "already exists" with its id.
      existing =
        params.get('error_type') === 'api/already_exists'
          ? params.get('error_detail')?.match(/acc_[a-z0-9]+/i)?.[0]
          : undefined,
      providerId = params.get('account_id') || existing;
    if (!id || !providerId || (params.has('error_type') && !existing))
      return new Response('Connection failed. Generate a new connection link.', { status: 400 });
    const db = createClient(
      Deno.env.get('SUPABASE_URL')!,
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!,
    );
    const { data: request, error } = await db
      .from('campaign_connect_requests')
      .update({ used_at: new Date().toISOString() })
      .eq('id', id)
      .is('used_at', null)
      .gt('expires_at', new Date().toISOString())
      .select()
      .single();
    if (error || !request) return new Response('Expired callback', { status: 403 });
    const account = await getAccount(providerId);
    if (account.id !== providerId || account.provider !== 'linkedin')
      return new Response('LinkedIn account required', { status: 400 });
    if (account.status !== 'running' || account.is_locked !== false)
      return new Response('LinkedIn account is not connected. Retry authentication.', {
        status: 409,
      });
    const { error: attachError } = await db.rpc('campaign_engine_attach_sender', {
      p_workspace: request.workspace_id,
      p_account: account.id,
      p_name: account.name || '',
      p_client: request.client_id,
    });
    if (attachError)
      return new Response(
        /another workspace/.test(attachError.message)
          ? 'This LinkedIn account is already connected to another Campaign workspace.'
          : 'LinkedIn connected, but it could not be added to your workspace. Please try again.',
        { status: 409 },
      );
    return new Response(null, {
      status: 303,
      headers: {
        Location: `${Deno.env.get('APP_ORIGIN') || 'https://campaign.gershon.ai'}/#senders`,
        'Cache-Control': 'no-store',
        'Referrer-Policy': 'no-referrer',
      },
    });
  } catch {
    return new Response(
      'Connection could not be completed. Generate a new connection link and retry.',
      { status: 500 },
    );
  }
});
