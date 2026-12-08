/** Classify resolver failures without treating a missing DNS record as a transient outage. */
export function classifyDnsFailure(error) {
  const messages = [];
  const codes = [];
  const pending = [error];
  const seen = new Set();
  while (pending.length) {
    const current = pending.shift();
    if (!current || (typeof current !== 'object' && typeof current !== 'function') || seen.has(current)) continue;
    seen.add(current);
    if (current.message) messages.push(String(current.message));
    if (current.code) codes.push(String(current.code).toUpperCase());
    if (current.cause) pending.push(current.cause);
  }
  if (codes.some((code) => ['ENODATA', 'ENOTFOUND', 'NXDOMAIN', 'ENONAME'].includes(code))
    || messages.some((message) => /(?:NXDOMAIN|getaddrinfo ENOTFOUND|query(?:A|AAAA) ENODATA|no published (?:A|AAAA)|no (?:A|AAAA) address)/i.test(message))) return 'no_dns_record';
  if (codes.some((code) => ['EAI_AGAIN', 'ETIMEOUT', 'ETIMEDOUT'].includes(code))
    || messages.some((message) => /(?:getaddrinfo EAI_AGAIN|DNS (?:lookup )?timed out)/i.test(message))) return 'transient_dns';
  return 'not_dns';
}
