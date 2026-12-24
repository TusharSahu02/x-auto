interface Env { API_ORIGIN: string }

export async function onRequest({ request, env }: { request: Request; env: Env }): Promise<Response> {
  const incoming = new URL(request.url);
  const target = new URL(`/api${incoming.pathname.slice('/api'.length)}${incoming.search}`, env.API_ORIGIN);
  const headers = new Headers(request.headers);
  headers.delete('host');
  const response = await fetch(target, { method: request.method, headers, body: ['GET', 'HEAD'].includes(request.method) ? undefined : request.body, redirect: 'manual' });
  const out = new Response(response.body, { status: response.status, statusText: response.statusText, headers: response.headers });
  const cookie = response.headers.get('set-cookie');
  if (cookie) out.headers.set('set-cookie', cookie);
  return out;
}