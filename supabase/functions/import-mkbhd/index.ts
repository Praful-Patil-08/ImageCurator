import { createClient } from 'npm:@supabase/supabase-js@2'
import { discovery } from '../_shared/youtube.ts'

const discover = discovery(Deno.env.get('YOUTUBE_API_KEY') ?? '')
const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, apikey, x-client-info, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'no-store',
}

Deno.serve(async request => {
  if (request.method === 'OPTIONS') return new Response(null, { headers })
  if (request.method !== 'POST') return Response.json({ error: 'Use POST.' }, { status: 405, headers })
  const auth = request.headers.get('Authorization')
  if (!auth?.startsWith('Bearer ')) return Response.json({ error: 'Sign in.' }, { status: 401, headers })
  const client = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_ANON_KEY')!)
  const { data, error } = await client.auth.getUser(auth.slice(7))
  if (error || !data.user) return Response.json({ error: 'Sign in again.' }, { status: 401, headers })
  try {
    const query = new URL(request.url).searchParams
    return Response.json(await discover(query.get('action'), query.get('value'), query.get('years'),
      query.get('category') ?? '', query.get('cursor') ?? undefined, query.get('format') ?? undefined), { headers })
  } catch (error) {
    return Response.json({ error: error instanceof Error ? error.message : 'Import failed.' }, { status: 502, headers })
  }
})
