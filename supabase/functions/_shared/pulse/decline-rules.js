// Copied from gershonconsulting/pulse, functions/_decline-rules.js (commit 6e598f5, Pulse 5.16.1).
// Change the rules there first, then copy them here.
// Keyword rules only: Pulse's AI fallback needs a key Campaign does not have.
const HARD_NO = new RegExp([
  // English
  'no,?\\s+thank(s| you)', '\\bno\\s+thx\\b', 'thanks?,?\\s+but\\s+no', 'thank you,?\\s+but\\s+(no|we|i)',
  'not interested', 'not for (us|me|now)', 'not (a|the) (good |right )?fit', "doesn'?t fit", 'not relevant',
  'no need', 'no interest', "we'?re (all )?set", "we are (all )?set", "i'?m (all )?set", "we'?re good",
  'not looking', 'not in the market', 'no budget', "(i|we)(\\s+will|'ll)\\s+pass", 'pass on this',
  'not at this (time|stage|point)', 'not right now', "don'?t (need|want)", 'do not (need|want)',
  'please remove', 'remove me', 'unsubscribe', 'stop (messaging|contacting)', 'not the right person',
  'already (have|work with|working with) (a|an|our)', 'we (have|handle) (this|that) (in-house|internally)',
  'declin', 'politely decline', 'have to decline',
  // French
  'non,?\\s+merci', 'merci,?\\s+mais\\s+(non|nous|je)', 'pas int[ée]ress', 'ne m.int[ée]resse', 'ne nous int[ée]resse',
  'aucun besoin', 'pas (de|le) besoin', 'pas besoin', 'pas pour (nous|moi)', 'pas le bon moment',
  'pas pertinent', 'pas d.actualit[ée]', 'nous avons d[ée]j[àa]', 'on a d[ée]j[àa]', 'je passe mon tour',
  'pas de budget', 'merci de ne plus', 'ne plus me contacter', 'pas concern[ée]',
  // Spanish / German / Italian / Dutch (common short refusals)
  'no,?\\s+gracias', 'no me interesa', 'nein,?\\s+danke', 'kein interesse', 'no,?\\s+grazie', 'non mi interessa',
  'nee,?\\s+dank', 'geen interesse',
].join('|'), 'i');

const LATER = new RegExp([
  'maybe later', 'perhaps later', 'later this year', 'later in the year', 'not now', 'not yet',
  'next (quarter|year|month)', 'in a few (months|weeks)', 'circle back', 'reconnect (later|in)',
  'reach out (again )?(later|in|next)', 'get back to you (later|in|next)', 'keep (you|your details) in mind',
  'on file', 'down the (road|line)', 'in the future', 'timing is(n.t| not) right',
  'peut-[êe]tre plus tard', 'plus tard', 'pas maintenant', 'pas pour l.instant', "pas pour le moment",
  'dans quelques (mois|semaines)', 'l.ann[ée]e prochaine', 'le trimestre prochain', 'revenir vers (moi|nous) (plus tard|dans)',
  'je garde (vos|votre)', 'quizás más adelante', 'vielleicht später',
].join('|'), 'i');

// Someone selling TO us. High-precision phrases only — the AI tier catches the rest.
// (Prospects describe their own company too, so generic "we help companies…" is NOT here.)
const PITCH = new RegExp([
  'book a (quick |short |free )?(demo|call with (me|us))', 'schedule a (quick |short |free )?demo', 'quick demo',
  'free (audit|trial|consultation|assessment|strategy (call|session)|pilot)', "i'?d love to (show|walk) you",
  'we can help you', 'help (you|your (team|company|business)) (grow|scale|increase|generate|get more|boost|automate|save|reduce)',
  'increase your (sales|revenue|leads|pipeline|conversions)', '(more|qualified) leads for you', 'leads? (to|for) your (business|company)',
  'companies like yours', 'businesses like yours', 'white[- ]label', 'outsourc', 'offshore', 'nearshore', 'dedicated (developers|devs|team)',
  'hire (top )?(developers|devs|engineers)', 'seo services', '(web|app|software|mobile) development (services|agency|company)',
  '\\bour (services|agency|pricing|packages?|offer)\\b', 'limited[- ]time offer', '\\d+ ?% (off|discount)', 'special (offer|discount|pricing)',
  'pricing (starts|from)', 'i help (founders|ceos|companies|businesses|agencies|consultants|coaches|b2b)',
  'partnership opportunit', 'would you be interested in (our|a) (service|solution|platform|tool)',
  // French
  'audit gratuit', 'd[ée]mo gratuite', 'nos (services|offres|prestations|tarifs)', 'externalis', 'prestataire',
  'd[ée]veloppeurs? d[ée]di[ée]s', 'des (entreprises|soci[ée]t[ée]s) comme la v[ôo]tre', 'je vous propose (nos|notre|un audit|une d[ée]mo)',
].join('|'), 'i');

// A refusal phrase next to a real ask is NOT a refusal ("No thanks for the deck — can we talk Tuesday?").
export const ASK = /\?|would love|happy to (chat|talk|connect|meet)|interested in (learning|hearing|knowing)|send (me|us)|let'?s (talk|chat|meet|connect)|call me|book a|schedule|calendly|zoom|teams|appel|rdv|rendez|envoyez|on peut (se )?(parler|appeler)|disponible|available (on|for|next)/i;

function text(msg) { return String((msg && msg.snippet) || '').trim(); }

function eligible(msg) {
  if (!msg || msg.manualStatus) return false;
  if (msg.lastSender === 'you') return false;           // you replied last → already Green
  if (msg.category === 'social') return false;           // birthday rule owns these
  const t = text(msg);
  if (!t || /^\(no (reply|preview)/i.test(t)) return false;
  return true;
}

// Pure keyword verdict: 'pitch' | 'decline' | 'later' | null
export function keywordVerdict(msg) {
  if (!eligible(msg)) return null;
  const t = text(msg);
  if (PITCH.test(t)) return 'pitch';               // a sales pitch to us is never your turn
  const no = HARD_NO.test(t), later = LATER.test(t);
  if (!no && !later) return null;
  if (ASK.test(t) && !/remove me|unsubscribe|stop (messaging|contacting)|ne plus me contacter/i.test(t)) return null;
  return later ? 'later' : 'decline';
}
