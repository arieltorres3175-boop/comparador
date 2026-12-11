/** Classify nested Node/Undici failures without confusing DNS, TLS, sockets and timeouts. */
function collectErrorDetails(error) {
  const messages = [];
  const codes = [];
  const statuses = [];
  const pending = [error];
  const seen = new Set();
  while (pending.length) {
    const current = pending.shift();
    if (!current || (typeof current !== 'object' && typeof current !== 'function') || seen.has(current)) continue;
    seen.add(current);
    if (current.message) messages.push(String(current.message));
    if (current.code) codes.push(String(current.code).toUpperCase());
    if (Number.isInteger(current.status)) statuses.push(current.status);
    if (Number.isInteger(current.statusCode)) statuses.push(current.statusCode);
    if (current.cause) pending.push(current.cause);
    if (Array.isArray(current.errors)) pending.push(...current.errors);
  }
  return { messages, codes, statuses };
}

export function classifyNetworkFailure(error) {
  const { messages, codes, statuses } = collectErrorDetails(error);
  if (statuses.some((status) => status >= 400)) return 'http_response';
  if (codes.some((code) => ['ENODATA', 'ENOTFOUND', 'NXDOMAIN', 'ENONAME'].includes(code))
    || messages.some((message) => /(?:NXDOMAIN|getaddrinfo ENOTFOUND|query(?:A|AAAA) ENODATA|no published (?:A|AAAA)|no (?:A|AAAA) address)/i.test(message))) return 'no_dns_record';
  if (codes.some((code) => ['EAI_AGAIN', 'ETIMEOUT', 'ETIMEDOUT'].includes(code))
    || messages.some((message) => /(?:getaddrinfo EAI_AGAIN|DNS (?:lookup )?timed out)/i.test(message))) return 'transient_dns';
  if (codes.some((code) => ['ABORT_ERR', 'UND_ERR_CONNECT_TIMEOUT', 'UND_ERR_HEADERS_TIMEOUT', 'UND_ERR_BODY_TIMEOUT', 'ETIMEDOUT', 'ESOCKETTIMEDOUT'].includes(code))
    || messages.some((message) => /(?:timed? ?out|timeout|aborted by timeout)/i.test(message))) return 'timeout';
  if (codes.some((code) => /^(?:CERT_|ERR_TLS_|ERR_SSL_|UNABLE_TO_VERIFY_LEAF_SIGNATURE|DEPTH_ZERO_SELF_SIGNED_CERT)/.test(code))
    || messages.some((message) => /(?:certificate|TLS handshake|SSL routines)/i.test(message))) return 'tls';
  if (codes.some((code) => ['ECONNRESET', 'ECONNREFUSED', 'EHOSTUNREACH', 'ENETUNREACH', 'EPIPE', 'UND_ERR_SOCKET'].includes(code))
    || messages.some((message) => /(?:socket hang up|fetch failed|connection reset|connection refused|network socket)/i.test(message))) return 'socket_or_transport';
  return 'other_network';
}

/** Backwards-compatible DNS-only classification used by the resolver fallback. */
export function classifyDnsFailure(error) {
  const classification = classifyNetworkFailure(error);
  return ['no_dns_record', 'transient_dns'].includes(classification) ? classification : 'not_dns';
}
