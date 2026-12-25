import { emptyKnowledge, judge, type Knowledge } from '../../src/knowledge.ts';

/** Invented content: one offer and two customers, the first of them confirmed. */
export const writtenKnowledge = (): Knowledge => ({
  ...emptyKnowledge(),
  valueProp: 'Fake offer',
  icps: [{ id: 'a', name: 'Fake CEO', description: 'Fake pains' }],
});
export const confirmedKnowledge = (): Knowledge =>
  ['valueProp', 'icp:a'].reduce(
    (k, id) => judge(k, id, 'ok', '', 'Tester', '2026-12-25T10:00:00Z'),
    writtenKnowledge(),
  );
