import type { Data, Campaign } from './model.ts';

/** What a client sells and to whom. Field names and validation states are those of
 * the client record in kyc.gershon.ai, so the two can be linked without a mapping. */
export type KnowledgeStatus = 'draft' | 'validated_internal' | 'validated_client';
export type Knowledge = {
  knowledge: Record<string, string>;
  icp: Record<string, string>;
  knowledge_status: KnowledgeStatus;
  knowledge_validated_internal_at: string | null;
  knowledge_validated_client_at: string | null;
};
/** Optional narrowing for one campaign. Empty means the client's record applies as is. */
export type Brief = { offer: string; audience: string; ask: string };

export type KnowledgeField = {
  key: string; // "knowledge.value_prop", as in KYC
  label: string;
  hint: string;
  required?: boolean;
};
export const valueFields: KnowledgeField[] = [
  {
    key: 'knowledge.value_prop',
    label: 'Value proposition',
    hint: 'The problem solved, for whom, and why this company rather than another.',
    required: true,
  },
  {
    key: 'knowledge.description',
    label: 'Company description',
    hint: 'In two or three sentences.',
  },
  { key: 'knowledge.products', label: 'Products / services', hint: 'What a prospect can buy.' },
  { key: 'knowledge.us_goal', label: 'US goal', hint: 'What success in the US looks like.' },
];
export const icpFields: KnowledgeField[] = [
  {
    key: 'icp.industries',
    label: 'Target industries',
    hint: 'The sectors to reach, most important first.',
    required: true,
  },
  {
    key: 'icp.size_geo',
    label: 'Company size and geography',
    hint: 'Staff or revenue range, and where the companies are.',
    required: true,
  },
  {
    key: 'icp.personas',
    label: 'Personas / job titles',
    hint: 'Who decides, and who feels the problem.',
    required: true,
  },
  {
    key: 'icp.exclusions',
    label: 'Do not contact / exclusions',
    hint: 'Companies, sectors or roles to leave out.',
  },
];
export const messageFields: KnowledgeField[] = [
  {
    key: 'knowledge.references',
    label: 'References / case studies',
    hint: 'Only what may be named in a message.',
  },
  { key: 'knowledge.competitors', label: 'Competitors', hint: 'Who prospects compare with.' },
  {
    key: 'knowledge.tone',
    label: 'Tone of voice / brand rules',
    hint: 'Words to use, words to avoid.',
  },
  { key: 'knowledge.keywords', label: 'Keywords / hashtags', hint: 'Terms prospects recognise.' },
];
const allFields = [...valueFields, ...icpFields, ...messageFields];

export const statusLabels: Record<KnowledgeStatus, string> = {
  draft: 'Draft',
  validated_internal: 'Validated by us',
  validated_client: 'Validated by client',
};
export const emptyKnowledge = (): Knowledge => ({
  knowledge: {},
  icp: {},
  knowledge_status: 'draft',
  knowledge_validated_internal_at: null,
  knowledge_validated_client_at: null,
});
export const knowledgeOf = (d: Data, clientId: string): Knowledge =>
  d.knowledge?.[clientId] || emptyKnowledge();

const split = (key: string) => key.split('.') as ['knowledge' | 'icp', string];
export function fieldValue(k: Knowledge, key: string): string {
  const [group, name] = split(key);
  return k[group][name] || '';
}
/** Changing validated content makes it a draft again: a validation covers one text. */
export function setField(k: Knowledge, key: string, value: string): Knowledge {
  if (fieldValue(k, key) === value.trim()) return k;
  const [group, name] = split(key);
  return {
    ...k,
    [group]: { ...k[group], [name]: value.trim() },
    knowledge_status: 'draft',
    knowledge_validated_internal_at: null,
    knowledge_validated_client_at: null,
  };
}
export const missingFields = (k: Knowledge): KnowledgeField[] =>
  allFields.filter((f) => f.required && !fieldValue(k, f.key).trim());

/** Ours first, then the client's: the same two levels as in KYC and Publish. */
export function validateKnowledge(k: Knowledge, by: 'internal' | 'client', day: string): Knowledge {
  if (missingFields(k).length) return k;
  if (by === 'internal')
    return k.knowledge_status === 'draft'
      ? { ...k, knowledge_status: 'validated_internal', knowledge_validated_internal_at: day }
      : k;
  return k.knowledge_status === 'validated_internal'
    ? { ...k, knowledge_status: 'validated_client', knowledge_validated_client_at: day }
    : k;
}
/** Why a campaign for this client cannot start yet; empty when it can. */
export function knowledgeProblem(d: Data, clientId: string): string {
  const k = knowledgeOf(d, clientId);
  const missing = missingFields(k);
  if (missing.length)
    return `Complete the Knowledge page first: ${missing.map((f) => f.label.toLowerCase()).join(', ')}.`;
  if (k.knowledge_status === 'draft')
    return 'Validate the value proposition and ICP on the Knowledge page first.';
  return '';
}
export const briefOf = (c: Campaign): Brief => ({ offer: '', audience: '', ask: '', ...c.brief });
