// PROTOTYPE (Team 2, NEW): small helpers for LessonExtras.tsx (kept apart for React fast refresh).

export type SkillState = 'own' | 'help' | 'none'

/** A per-browser number so two learners side by side get different cases (no account in the demo). */
export function learnerSeed(): number {
  try {
    const k = 'le_learner_seed'
    const v = Number(localStorage.getItem(k))
    if (Number.isFinite(v) && v > 0) return v
    const n = 1 + Math.floor(Math.random() * 1000)
    localStorage.setItem(k, String(n))
    return n
  } catch { return 1 }
}

/** own > help > none: a later success upgrades, a later miss never downgrades. */
export function mergeSkill(prev: SkillState | undefined, next: SkillState): SkillState {
  const rank = { none: 0, help: 1, own: 2 }
  return !prev || rank[next] > rank[prev] ? next : prev
}
