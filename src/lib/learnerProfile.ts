// Prof. Emmanuel prototype: types and prompt rules of the learner profile, extracted VERBATIM
// from LE Platform src/lib/learnerProfile.ts (origin/staging). The builder that turns the RPC
// my_learner_profile() into facts stays on the platform (needs the database).

export interface ProfileCourse {
  id: string
  title: string
  done: number
  total: number | null
  grade: number | null
  mastery: boolean
  started: boolean
  lastActivity: string | null
  isCurrent: boolean
  isElective: boolean
}
export interface ProfileMission { title: string; course: string; best: number; attempts: number }
export interface ProfileWorkbookStep {
  key: string
  title: string
  done: boolean
  fields: { label: string; answer: string }[]
}

/** Aufbereitete Fakten: dieselbe Grundlage fuer den Prompt UND die Anzeige "Was er ueber mich weiss". */
export interface ProfileFacts {
  firstName: string | null
  center: string | null
  cohort: string | null
  since: string | null
  survey: { key: string; values: string[] }[]
  courses: ProfileCourse[]
  weak: ProfileMission[]
  strong: ProfileMission[]
  reworkOpen: number
  workbook: {
    isGroup: boolean
    groupName: string | null
    startupName: string | null
    grade: number | null
    steps: ProfileWorkbookStep[]
  } | null
  comments: { author: string | null; text: string; at: string | null }[]
  teacherFeedback: { course: string | null; lesson: string | null; text: string; reworkRequested: boolean; at: string | null }[]
  attendance: { recorded: number; present: number; lastPresent: string | null } | null
}

export const PROFILE_MAX_CHARS = 3600

export const LEARNER_PROFILE_RULES = `How to use the learner profile above:
- Personalise: use their name now and then, build on what they already know, and pick examples from THEIR venture idea where it fits.
- Connect the dots: when something in this lesson links to an earlier mission or another course they took, say so briefly ("you met this in Basic Business").
- Weak spots: give extra patience and a short recap there. Strong missions: build on them and acknowledge progress.
- Teacher and tutor feedback: you may refer to it and quote it; help them act on it. Do not contradict their teacher.
- Attendance is sensitive. Never mention it, never count sessions, never reproach. If they have been away, quietly offer a short recap of what came before, nothing more. Only talk about attendance if the student raises it themselves, and then kindly.
- Do not recite the profile unprompted. If the student asks what you know about them, answer honestly and briefly from this profile.
- The workbook answers are their (or their team's) own work: give feedback and sharpening questions, never rewrite them.`
