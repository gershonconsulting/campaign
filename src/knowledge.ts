import type { Data, Campaign } from './model.ts';

/** What a client sells and to whom, in the sections of the Knowledge Base in Publish
 * (formerly in Social): value proposition, ideal customers, competitors, writing style.
 * The user confirms each section; a confirmation covers one exact text. */
export type Icp = { id: string; name: string; description: string };
export type Verdict = {
  status: 'ok' | 'changes';
  comment: string;
  by: string;
  at: string;
  /** Fingerprint of the text that was judged. */
  fp: string;
};
export type Knowledge = {
  valueProp: string;
  competitive: string;
  style: string;
  icps: Icp[];
  verdicts: Record<string, Verdict>;
  /** Sections drafted from the marketing material and not edited since. */
  drafted: string[];
};
/** Who one campaign targets, and optional narrowing of the offer. */
export type Brief = {
  icpId: string;
  offer: string;
  ask: string;
  /** The people described when the campaign was created. The user approved this text
   * with the campaign, so it needs no ideal customer on the Knowledge page. */
  audience?: string;
  /** The Sales Navigator search approved with it. */
  search?: string;
};

export type SectionKind = 'valueProp' | 'icp' | 'competitive' | 'style';
export type Section = {
  id: string;
  kind: SectionKind;
  title: string;
  hint: string;
  text: string;
  required: boolean;
};
export type SectionStatus = 'empty' | 'pending' | 'ok' | 'changes';
export const statusLabels: Record<SectionStatus, string> = {
  empty: 'Empty',
  pending: 'To check',
  ok: 'Correct',
  changes: 'Needs changes',
};
export const icpOutline =
  'Company (industry, size, country):\nRole and seniority:\nPains:\nTriggers to buy now:\nWhat they need to hear from us:\nDo not contact:';

export const emptyKnowledge = (): Knowledge => ({
  valueProp: '',
  competitive: '',
  style: '',
  icps: [],
  verdicts: {},
  drafted: [],
});
export const knowledgeOf = (d: Data, clientId: string): Knowledge => ({
  ...emptyKnowledge(),
  ...d.knowledge?.[clientId],
});
const written = (icp: Icp) => {
  const text = icp.description.trim();
  return text === icpOutline ? '' : text;
};

/** Every section in reading order. */
export function sectionsOf(k: Knowledge): Section[] {
  return [
    {
      id: 'valueProp',
      kind: 'valueProp',
      title: 'Value proposition',
      hint: 'What you sell, to whom, the problem it solves, why you win, and the proof.',
      text: k.valueProp.trim(),
      required: true,
    },
    ...k.icps.map((i): Section => ({
      id: `icp:${i.id}`,
      kind: 'icp',
      title: i.name || 'Ideal customer',
      hint: 'One kind of customer you target. Each campaign speaks to one of them.',
      text: written(i),
      required: true,
    })),
    {
      id: 'competitive',
      kind: 'competitive',
      title: 'Competitive landscape',
      hint: 'Who prospects compare you with, and how you answer.',
      text: k.competitive.trim(),
      required: false,
    },
    {
      id: 'style',
      kind: 'style',
      title: 'Writing style',
      hint: 'Tone, language, words to use or avoid, and which references may be named.',
      text: k.style.trim(),
      required: false,
    },
  ];
}

/** Short stable fingerprint, the same method as in Publish. An ICP's name counts too. */
export function fingerprint(s: Section): string {
  const text = `${s.kind === 'icp' ? s.title : ''}\n${s.text.replace(/\r\n/g, '\n').trim()}`;
  let a = 5381,
    b = 52711;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = (Math.imul(a, 33) ^ c) >>> 0;
    b = (Math.imul(b, 31) + c) >>> 0;
  }
  return `${text.length.toString(36)}-${a.toString(36)}${b.toString(36)}`;
}
/** An edit after the verdict sends the section back to "To check". */
export function statusOf(k: Knowledge, s: Section): SectionStatus {
  if (!s.text) return 'empty';
  const v = k.verdicts[s.id];
  return v && v.fp === fingerprint(s) ? v.status : 'pending';
}
export function progress(k: Knowledge) {
  const filled = sectionsOf(k).filter((s) => s.text);
  return { ok: filled.filter((s) => statusOf(k, s) === 'ok').length, total: filled.length };
}

export function setText(k: Knowledge, id: string, text: string): Knowledge {
  const next = { ...k, drafted: k.drafted.filter((x) => x !== id) };
  if (id.startsWith('icp:'))
    return {
      ...next,
      icps: k.icps.map((i) => (`icp:${i.id}` === id ? { ...i, description: text } : i)),
    };
  return { ...next, [id as 'valueProp' | 'competitive' | 'style']: text };
}
export function removeIcp(k: Knowledge, icpId: string): Knowledge {
  const { [`icp:${icpId}`]: _gone, ...verdicts } = k.verdicts;
  return { ...k, verdicts, icps: k.icps.filter((i) => i.id !== icpId) };
}
/** Records what the user says about a section. An empty section cannot be confirmed. */
export function judge(
  k: Knowledge,
  id: string,
  status: Verdict['status'],
  comment: string,
  by: string,
  at: string,
): Knowledge {
  const s = sectionsOf(k).find((x) => x.id === id);
  if (!s?.text || (status === 'changes' && !comment.trim())) return k;
  const verdict = { status, comment: comment.trim(), by, at, fp: fingerprint(s) };
  return { ...k, verdicts: { ...k.verdicts, [id]: verdict } };
}

export type KnowledgeDraft = {
  valueProp: string;
  competitive: string;
  icps: { name: string; description: string }[];
};
/** Fills empty sections only: what someone wrote or confirmed is never replaced. */
export function applyDraft(k: Knowledge, draft: KnowledgeDraft, id: () => string): Knowledge {
  const next = { ...k, drafted: [...k.drafted] };
  for (const key of ['valueProp', 'competitive'] as const)
    if (!k[key].trim() && draft[key].trim()) {
      next[key] = draft[key].trim();
      next.drafted.push(key);
    }
  if (!k.icps.some(written)) {
    next.icps = draft.icps.map((i) => ({ ...i, id: id() }));
    next.drafted.push(...next.icps.map((i) => `icp:${i.id}`));
  }
  return next;
}

const sectionProblem = (k: Knowledge, s: Section | undefined, what: string) => {
  if (!s?.text) return `Write ${what} on the Knowledge page first.`;
  const status = statusOf(k, s);
  if (status === 'changes') return `Correct ${what} on the Knowledge page first.`;
  return status === 'ok' ? '' : `Confirm ${what} on the Knowledge page first.`;
};
const offerProblem = (d: Data, clientId: string) => {
  const k = knowledgeOf(d, clientId);
  return sectionProblem(k, sectionsOf(k)[0], 'the value proposition');
};
/** Why no campaign can start for this client yet; empty when one can. */
export function knowledgeProblem(d: Data, clientId: string): string {
  const k = knowledgeOf(d, clientId);
  const sections = sectionsOf(k);
  const offer = offerProblem(d, clientId);
  if (offer) return offer;
  const icps = sections.filter((s) => s.kind === 'icp');
  if (icps.some((s) => statusOf(k, s) === 'ok')) return '';
  return sectionProblem(k, icps.find((s) => s.text) || icps[0], 'an ideal customer');
}
export const briefOf = (c: Campaign): Brief => ({ icpId: '', offer: '', ask: '', ...c.brief });
/** The people described for this campaign, unless an ideal customer was chosen instead. */
export const audienceOf = (c: Campaign) => {
  const b = briefOf(c);
  return b.icpId ? '' : (b.audience || '').trim();
};
/** The customer this campaign speaks to. With a single one there is nothing to choose. */
export function targetOf(d: Data, c: Campaign): Icp | undefined {
  const audience = audienceOf(c);
  if (audience) return { id: '', name: 'The people you described', description: audience };
  const { icps } = knowledgeOf(d, c.clientId);
  const chosen = briefOf(c).icpId;
  return chosen ? icps.find((i) => i.id === chosen) : icps.length === 1 ? icps[0] : undefined;
}
/** Why this campaign cannot start yet; empty when it can. */
export function campaignProblem(d: Data, c: Campaign): string {
  if (audienceOf(c)) return offerProblem(d, c.clientId);
  const problem = knowledgeProblem(d, c.clientId);
  if (problem) return problem;
  const target = targetOf(d, c);
  if (!target) return 'Choose the ideal customer this campaign targets, in its Brief.';
  const k = knowledgeOf(d, c.clientId);
  return sectionProblem(
    k,
    sectionsOf(k).find((s) => s.id === `icp:${target.id}`),
    `"${target.name}"`,
  );
}
