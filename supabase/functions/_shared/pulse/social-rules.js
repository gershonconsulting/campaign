// Copied from gershonconsulting/pulse, functions/_social-rules.js (commit 6e598f5, Pulse 5.16.1).
// Change the rules there first, then copy them here.
const PLEASANTRY = new RegExp([
  'happy\\s+(belated\\s+)?b(irth)?-?day', '\\bh\\.?b\\.?d\\b', 'happy\\s+bday',
  'many\\s+happy\\s+returns', 'best\\s+wishes\\s+(on|for)\\s+your\\s+birthday',
  'birthday\\s+wishes', 'have\\s+a\\s+(great|wonderful|fantastic|lovely|nice)\\s+birthday',
  'joyeux\\s+anniv', 'bon(ne)?\\s+anniv', 'bel\\s+anniv', 'heureux\\s+anniv',
  'feliz\\s+(cumplea|anivers)', 'feliz\\s+cumple', 'buon\\s+compleanno', 'tanti\\s+auguri',
  'alles\\s+gute\\s+zum\\s+geburtstag', 'herzlichen\\s+gl[uü]ckwunsch\\s+zum\\s+geburtstag',
  'gefeliciteerd\\s+met\\s+je\\s+verjaardag', 'fijne\\s+verjaardag',
  'yom\\s+hul[ae]det', 'с\\s+днём\\s+рождения', 'с\\s+днем\\s+рождения',
  'happy\\s+work\\s+anniversary', 'congrat\\w*\\s+on\\s+your\\s+work\\s+anniversary',
  'joyeux\\s+anniversaire\\s+professionnel', '🎂',
  // 2026-10-04 — "Congrats on your 5 year anniversary at X!" and new-role congrats slipped through.
  'congrat\\w*\\s+on\\s+(your\\s+)?(\\d+\\s*-?\\s*(year|yr)s?\\s+)?(work\\s+)?anniversary',
  'happy\\s+\\d+\\s*-?\\s*(year|yr)s?\\s+(work\\s+)?anniversary',
  'congrat\\w*\\s+on\\s+(the|your)\\s+new\\s+(role|position|job)',
  'f[ée]licitations\\s+pour\\s+(ton|votre)\\s+(nouveau\\s+poste|anniversaire)',
].join('|'), 'i');

const BUSINESS = /\b(call|meeting|meet\s+up|rdv|rendez|demo|proposal|propos|quote|devis|pricing|price|tarif|budget|contract|contrat|collab\w*|partner\w*|opportunit\w*|project|projet|discuss\w*|discut\w*|schedule|calendly|zoom|teams|appel|r[ée]union|offre|offer|service|client|lead|introduc\w*|intro)\b/i;

export function isSocialPleasantry(msg) {
  if (!msg || msg.lastSender === 'you') return false;
  const text = String(msg.snippet || '');
  if (!text || !PLEASANTRY.test(text)) return false;
  if (BUSINESS.test(text)) return false;
  return true;
}
