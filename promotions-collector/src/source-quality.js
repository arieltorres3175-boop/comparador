/** Detect known HTTP-200 error templates so they cannot masquerade as legal evidence. */
const SOFT_ERROR_PATTERNS = Object.freeze([
  ['coto_request_not_completed', /en este momento no pudimos completar tu solicitud/i],
  ['coto_menu_load_error', /se produjo un error al obtener el men[uú]/i],
  ['access_denied_template', /access denied|request blocked by security policy/i],
  ['browser_challenge_template', /verify you are human|checking your browser before accessing/i],
]);

export function detectSoftErrorPage(value) {
  const text = String(value ?? '').replace(/\s+/g, ' ').trim();
  for (const [reason, pattern] of SOFT_ERROR_PATTERNS) {
    if (pattern.test(text)) return { detected: true, reason };
  }
  return { detected: false, reason: null };
}
