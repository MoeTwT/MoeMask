// Only use Cloudflare's request metadata. Do not forward or echo the client's IP.
const headers = {
  'Content-Type': 'text/plain; charset=utf-8',
  'Cache-Control': 'private, no-store',
  'X-Content-Type-Options': 'nosniff',
  'Content-Security-Policy': "default-src 'none'",
};
export default {
  fetch(request) {
    const url = new URL(request.url);
    if (!['/', '/timezone'].includes(url.pathname) || url.search) {
      return new Response(null, {status:404, headers});
    }
    if (request.method !== 'GET') {
      return new Response(null, {status:405, headers:{...headers, Allow:'GET'}});
    }
    const zone = request.cf?.timezone;
    if (typeof zone !== 'string' || !/^(?:UTC|[A-Za-z_]+(?:\/[A-Za-z0-9_+-]+){1,2})$/.test(zone)) {
      return new Response(null, {status:503, headers});
    }
    return new Response(zone, {headers});
  },
};
