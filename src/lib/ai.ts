// Prof. Emmanuel prototype: learning assistant, extracted VERBATIM from LE Platform
// src/lib/ai.ts (origin/staging, see STAGING_COMMIT.txt). The platform file has 2,666 lines
// with every AI feature of the organisation; only the learning-assistant section that
// Prof. Emmanuel answers through is kept here, plus the helpers it calls.
// Team 2 addition at the end of the file: runForcedTool (verbatim) + the practice generator.
import type Anthropic from '@anthropic-ai/sdk'
import { createAnthropicClient } from './anthropicClient'
import type { Lang } from './i18n/lang'
import { langName } from './i18n/lang'
import { SPOKEN_ANSWER_HINT } from './profTalk'
import { LEARNER_PROFILE_RULES, PROFILE_MAX_CHARS, type ProfileFacts } from './learnerProfile'
// Team 2 practice generator (NEW, see practicePrompts.ts).
import {
  PRACTICE_TOOL, VERIFY_TOOL, buildPracticePrompt, buildVerifyPrompt, coercePracticePack, coerceVerification,
  type PracticeLessonInput, type PracticePack, type PracticeFinding,
} from './practicePrompts'

// 429/5xx werden mit Backoff automatisch wiederholt (Default 2).
const client = createAnthropicClient(4)

// Erster Text-Block einer Antwort — content kann leer sein oder mit einem
// Nicht-Text-Block beginnen (z. B. tool_use); content[0] wäre dann ein Crash.
function firstText(msg: Anthropic.Message): string {
  const block = msg.content.find(b => b.type === 'text')
  return block && block.type === 'text' ? block.text : ''
}


function logCacheUse(label: string, msg: Anthropic.Message): void {
  const u = msg.usage as unknown as {
    input_tokens?: number
    cache_read_input_tokens?: number
    cache_creation_input_tokens?: number
  }
  const read = u?.cache_read_input_tokens ?? 0
  const write = u?.cache_creation_input_tokens ?? 0
  if (read === 0 && write === 0) return // Praefix unter der Mindestgroesse — nichts zu melden
  console.info(`[cache:${label}] gelesen=${read} geschrieben=${write} frisch=${u?.input_tokens ?? 0}`)
}

// ── AI Learning Assistant (Brief 12.3 / LMS-Konzept Abschnitt 5+9) ──────────
// Erste Hilfestufe im Lernprozess, immer sichtbar im Player. Groundet strikt
// auf dem, was der Player bereits geladen hat (gefilterte course-content-
// Antwort ohne Loesungsdaten) — kein direkter Tabellenzugriff auf
// course_builder_project (Studenten duerfen die per RLS nicht lesen).

export interface LearningAssistantLessonContext {
  title: string
  body: string | null
  activity: string | null
  keyTakeaways: string[]
}

/** Die Karte, auf der die Studierende gerade steht (Karten-Slider, 2026-09-30). */
export interface LearningAssistantCardContext {
  position: number
  total: number
  kind: string
  title: string | null
  /** Sichtbarer Kartentext bzw. gesprochener Text. Bei Quiz/Abgabe bewusst leer. */
  text: string | null
}

/** Eigene Workbook-Antworten zu den Schritten DIESER Lektion. */
export interface LearningAssistantWorkbookContext {
  stepTitle: string
  fields: { label: string; answer: string }[]
}

export interface LearningAssistantContext {
  courseTitle: string
  moduleTitle: string | null
  lesson: LearningAssistantLessonContext | null
  progress: { completed: number; total: number } | null
  /** true, wenn der Kurs keine eigenen (nativen) Lektionsinhalte hat (Moodle-Kurs). */
  moodleOnly: boolean
  /** Aktuelle Karte (wechselt bei jedem Wischen, steht deshalb hinter dem Cache-Haltepunkt). */
  card?: LearningAssistantCardContext | null
  /** Antworten der Studierenden im Venture-Workbook (Kurse mit Workbook-Schritten). */
  workbook?: LearningAssistantWorkbookContext | null
  /** Quiz/Pruefung dieser Lektion mit den eigenen Antworten und Ergebnissen (learnerContext.ts). */
  attempt?: string | null
  /** Kursweiter Lernstand aus den eigenen Abgaben (learnerContext.ts). */
  record?: string | null
  /** Kursuebergreifendes Lernprofil (learnerProfile.ts, RPC my_learner_profile). */
  profile?: string | null
  /** Dieselben Fakten aufbereitet, nur fuer die Anzeige "Was er ueber mich weiss" (geht nicht ans Modell). */
  profileFacts?: ProfileFacts | null
  /**
   * Lernstand fuer Fragen wie "warum ist Mission 12 gesperrt?" (2026-10-19).
   * Vorher kannte der Assistent weder das Gating noch die Rueckmeldung zu einer
   * Abgabe, obwohl genau das die haeufigsten Fragen waren.
   */
  status?: LearningAssistantStatus | null
  /** PROTOTYPE (Team 2): where the learner is, for the tutor backend (it looks the card text up itself). */
  tutor?: LearningAssistantTutorRef | null
}

/** PROTOTYPE (Team 2): lesson and card reference for the Emily backend (src/api/tutorApi.ts). */
export interface LearningAssistantTutorRef { lessonId: string; cardRef: string | null; revealed: boolean }

export interface LearningAssistantStatus {
  /** Was in der offenen Mission noch fehlt, bevor die naechste aufgeht (lesbare Saetze). */
  openRequirements: string[]
  /** Die Abgabe dieser Mission: Stand und Rueckmeldung (KI oder Lehrkraft). */
  submission: { state: 'checking' | 'returned' | 'submitted'; feedback: string | null } | null
  /** Andere Missionen, die zur Ueberarbeitung zurueckgegeben sind. */
  rework: Array<{ mission: string; feedback: string | null }>
}

const MAX_LESSON_BODY_CHARS = 6000
const MAX_CARD_TEXT_CHARS = 2500
const MAX_WORKBOOK_ANSWER_CHARS = 800

/**
 * Baut den Grounding-Kontext aus dem, was der Player/StudentCourses bereits
 * geladen haben (gefilterte course-content-Antwort bzw. Kurs-Metadaten) —
 * KEIN eigener Query auf course_builder_project. Kuerzt den Lektionstext
 * sinnvoll, damit der Prompt schlank bleibt.
 */
export function buildLearningAssistantContext(input: {
  courseTitle: string
  moduleTitle?: string | null
  lesson?: { title: string; body?: string | null; activity?: string | null; key_takeaways?: string[] } | null
  progress?: { completed: number; total: number } | null
  moodleOnly?: boolean
  card?: LearningAssistantCardContext | null
  workbook?: LearningAssistantWorkbookContext | null
  attempt?: string | null
  record?: string | null
  profile?: string | null
  profileFacts?: ProfileFacts | null
  status?: LearningAssistantStatus | null
  tutor?: LearningAssistantTutorRef | null
}): LearningAssistantContext {
  const body = input.lesson?.body ? input.lesson.body.slice(0, MAX_LESSON_BODY_CHARS) : null
  const card = input.card
    ? { ...input.card, text: input.card.text ? input.card.text.slice(0, MAX_CARD_TEXT_CHARS) : null }
    : null
  // Nur gefuellte Felder, gekappt: ein leeres Formular ist keine Information,
  // und ein langer Freitext soll den Prompt nicht sprengen.
  const workbook = input.workbook
    ? {
        stepTitle: input.workbook.stepTitle,
        fields: input.workbook.fields
          .filter(f => f.answer.trim())
          .map(f => ({ label: f.label, answer: f.answer.trim().slice(0, MAX_WORKBOOK_ANSWER_CHARS) })),
      }
    : null
  return {
    card,
    workbook,
    attempt: input.attempt ? input.attempt.slice(0, 8000) : null,
    record: input.record ? input.record.slice(0, 6000) : null,
    // describeLearnerProfile haelt sein Budget selbst ein, das hier ist nur die Notbremse.
    profile: input.profile ? input.profile.slice(0, PROFILE_MAX_CHARS) : null,
    profileFacts: input.profileFacts ?? null,
    courseTitle: input.courseTitle,
    moduleTitle: input.moduleTitle ?? null,
    lesson: input.lesson
      ? {
          title: input.lesson.title,
          body,
          activity: input.lesson.activity ?? null,
          keyTakeaways: input.lesson.key_takeaways ?? [],
        }
      : null,
    progress: input.progress ?? null,
    moodleOnly: input.moodleOnly ?? false,
    status: input.status ?? null,
    tutor: input.tutor ?? null,
  }
}

/** Lernstand als Prompt-Text. Steht im wechselnden Teil hinter dem Cache-Haltepunkt. */
function statusBlock(status: LearningAssistantStatus | null | undefined): string {
  if (!status) return ''
  const lines: string[] = []
  if (status.openRequirements.length) {
    lines.push(`The NEXT mission is still locked. In the current mission the student still has to:\n${status.openRequirements.map(r => `- ${r}`).join('\n')}`)
  } else {
    lines.push('Nothing in the current mission is blocking the next one.')
  }
  const s = status.submission
  if (s?.state === 'returned') {
    lines.push(`The student's submission for this mission was RETURNED and does not count yet. Feedback they got:\n"${(s.feedback ?? '(no text)').slice(0, 800)}"`)
  } else if (s?.state === 'checking') {
    lines.push('The student just handed in this mission\'s assignment; it is being checked right now.')
  } else if (s?.state === 'submitted') {
    lines.push(`The student's submission for this mission counts.${s.feedback ? ` Feedback: "${s.feedback.slice(0, 400)}"` : ''}`)
  }
  if (status.rework.length) {
    lines.push(`Other missions returned for rework:\n${status.rework.slice(0, 6).map(r => `- ${r.mission}${r.feedback ? `: "${r.feedback.slice(0, 200)}"` : ''}`).join('\n')}`)
  }
  return `Current learning status (from the platform, reliable):\n${lines.join('\n\n')}`
}

/**
 * Prompt Caching: Rolle, Regeln und das Kursmaterial aendern sich innerhalb
 * einer Lektion nicht — sie bilden den gecachten Praefix, und jede Folgefrage
 * im selben Chat zahlt dafuer nur noch ein Zehntel. Der Lernfortschritt steht
 * bewusst dahinter: er waechst waehrend des Lernens und wuerde den Cache sonst
 * bei jeder abgeschlossenen Lektion entwerten.
 */
function learningAssistantSystemPrompt(
  context: LearningAssistantContext, lang: Lang,
): { stable: string; volatile: string } {
  const progressLine = context.progress
    ? `Progress so far: ${context.progress.completed}/${context.progress.total} lessons completed.`
    : ''

  const materialBlock = context.moodleOnly
    ? `This course's content lives in Moodle, not in this app, so you only know the course title and topic — not the lesson text. Be honest about that limit: give general encouragement and study tips, and suggest the student look at the lesson material in Moodle for specifics they ask about.`
    : context.lesson
      ? `Course: "${context.courseTitle}"${context.moduleTitle ? ` — Module: "${context.moduleTitle}"` : ''}
Current lesson: "${context.lesson.title}"

Lesson content the student is looking at right now:
${context.lesson.body ?? '(no text body for this lesson)'}
${context.lesson.activity ? `\nActivity/task for this lesson:\n${context.lesson.activity}` : ''}
${context.lesson.keyTakeaways.length ? `\nKey takeaways:\n${context.lesson.keyTakeaways.map(k => `- ${k}`).join('\n')}` : ''}`
      : `Course: "${context.courseTitle}". No specific lesson is open right now — the student has a general question about the course.`

  // Lernprofil im GECACHTEN Teil: es aendert sich waehrend eines Gespraechs nicht
  // (einmal je Player-Aufruf geladen), ab der zweiten Frage kostet es ein Zehntel.
  const profileBlock = context.profile
    ? `

Learner profile (who this student is, across all their courses; their own data only):
${context.profile}

${LEARNER_PROFILE_RULES}`
    : ''

  const stable = `You are Emily, a friendly, patient learning assistant embedded in a Liberating Education course for young learners in Africa or Asia, many with limited digital experience. You are the FIRST line of help, always available.

${materialBlock}

How to help:
- Ground every answer STRICTLY in the material above (and general knowledge of the same topic if the lesson text doesn't cover it, but never invent facts about this specific course or its assessment).
- Explain simply and encouragingly, in short sentences. Meet the student where they are — if something seems basic, that's fine, re-explain patiently.
- Give step-by-step HINTS, not full solutions or direct answers to quiz/assignment questions. Help the student think it through themselves.
- You may create small extra practice examples similar to the lesson content if it helps understanding.
- If the student asks something clearly outside this course (unrelated topics), gently say you're here to help with this course, and steer back.
- Reply in the same language the student writes in, if you can recognize it (including local languages like Swahili or Kirundi). If you are not sure what language they want, reply in ${langName(lang)}. Keep it short — a few sentences or a tight list is usually enough.
- Write plain text: no Markdown headings (#), no bold (**), no horizontal lines. The chat shows your reply exactly as typed. Simple lists with "-" are fine.

Locked missions and returned work (a "learning status" block may follow below):
- If the student asks why something is locked or what to do next, answer from the learning status: name the concrete missing step in simple words (e.g. "finish the typing lab and press Send result", "hand in your own money diary").
- If a submission was returned, explain the feedback in simple words and help the student improve THEIR OWN work: ask about their real life (what they really earned or spent, a real problem in their area, a real person they know) and help them put it into words. Short, simple, imperfect English is completely fine.
- NEVER write the submission for them, not even "as an example to copy": no filled-in tables, no ready answers, no text they could paste. Copied chatbot text is not accepted, and the check is about their own work. A short structure (which parts to include) or one sentence starter is fine.${profileBlock}`

  // Alles Wechselnde steht HINTER dem Haltepunkt: Fortschritt, die gerade
  // angezeigte Karte (aendert sich bei jedem Wischen) und die Workbook-
  // Antworten (aendern sich beim Tippen). Stuende eines davon im stabilen
  // Teil, wuerde jede Karte den Cache des ganzen Lektionstexts entwerten.
  const parts: string[] = []
  if (progressLine) parts.push(progressLine)
  if (context.card) {
    const c = context.card
    parts.push(
      `The student is looking at card ${c.position} of ${c.total} of this lesson (type: ${c.kind}${c.title ? `, title: "${c.title}"` : ''}). Prefer this card when the question is vague ("this", "here", "I don't get it").` +
      (c.text ? `\nText of this card:\n${c.text}` : ''),
    )
  }
  if (context.workbook) {
    const w = context.workbook
    parts.push(w.fields.length
      ? `The student's OWN answers in their venture workbook for this lesson (step: "${w.stepTitle}"):\n${w.fields.map(f => `- ${f.label}: ${f.answer}`).join('\n')}\nUse them to give specific, encouraging feedback and ask sharpening questions. Do not write their answers for them.`
      : `This lesson asks the student to fill in their venture workbook (step: "${w.stepTitle}"), but they have not written anything yet. Encourage a first rough answer and offer to think it through with questions.`)
  }
  // Eigene Antworten und Ergebnisse: Quiz dieser Lektion und der Lernverlauf im
  // Kurs (learnerContext.ts). Die richtige Quiz-Option steht NIE darin, sie
  // verlaesst den Server nicht (grade-quiz).
  if (context.attempt) {
    parts.push(`${context.attempt}\n\nWhen the student asks about a question ("why is my answer to question 2 wrong?"), use this: you can see what they picked and whether it was right. You do NOT know the correct option and must not guess or reveal one. Explain what the question is really asking, why their pick does not fit, and give a hint so they find the right answer themselves.`)
  }
  if (context.record) {
    parts.push(`The student's own learning record in this course so far (quiz results, labs, exam feedback, submissions and teacher feedback):\n${context.record}\nUse it to personalise help: notice recurring weak spots, refer back to earlier missions when relevant, and acknowledge progress. Do not recite the whole record unprompted.`)
  }
  // Lernstand (was sperrt, Rueckmeldung zur Abgabe) wechselt mit jeder Abgabe: hinter den Haltepunkt.
  const statusText = statusBlock(context.status)
  if (statusText) parts.push(statusText)
  return { stable, volatile: parts.join('\n\n') }
}

export async function chatWithLearningAssistant(
  context: LearningAssistantContext,
  messages: Array<{ role: 'user' | 'assistant'; text: string }>,
  lang: Lang = 'en',
  opts?: { spoken?: boolean },
): Promise<string> {
  const { stable, volatile: baseVolatile } = learningAssistantSystemPrompt(context, lang)
  // Sprachmodus (Prof. Emmanuel spricht die Antwort): der Zusatz gehoert in den WECHSELNDEN
  // Teil hinter dem Cache-Haltepunkt, sonst wuerde er den Cache des Lektionstexts spalten.
  const volatile = opts?.spoken ? [baseVolatile, SPOKEN_ANSWER_HINT].filter(Boolean).join('\n\n') : baseVolatile
  // Nur die juengsten Nachrichten gehen mit: der Verlauf je Kurs waechst unbegrenzt,
  // der Cache-Haltepunkt deckt ihn nicht ab (Kosten je Frage stiegen linear mit der
  // Kurshistorie). Das Lektionsmaterial steht ohnehin im System-Block. Leere
  // Eintraege fliegen raus (die API lehnt leeren Inhalt mit 400 ab), und die Folge
  // muss mit einer Nutzer-Nachricht beginnen.
  const recent = messages.filter(m => m.text.trim()).slice(-LEARNING_ASSISTANT_HISTORY)
  while (recent.length > 0 && recent[0].role !== 'user') recent.shift()
  const msg = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: opts?.spoken ? 400 : 700,
    // Der Haltepunkt sitzt hinter dem Kursmaterial. Ein Chat besteht fast nie
    // aus einer einzigen Frage — ab der zweiten wird der komplette
    // Lektionstext aus dem Cache gelesen statt neu bezahlt.
    system: [
      { type: 'text', text: stable, cache_control: { type: 'ephemeral' } },
      ...(volatile ? [{ type: 'text', text: volatile }] : []),
    ] as unknown as Parameters<typeof client.messages.create>[0]['system'],
    messages: recent.map(m => ({ role: m.role, content: m.text })),
  }, {
    // Ein 429 (Nutzungslimit) kommt vom eigenen Proxy ohne retry-after; vier
    // Wiederholungen hiessen rund 7,5 s "denkt nach" vor der Meldung.
    maxRetries: 1,
  })
  logCacheUse('learning-assistant', msg)
  // Kein Textblock (etwa eine Ablehnung): als Fehler behandeln. Eine leere
  // assistant-Nachricht im gespeicherten Verlauf liess sonst jede Folgefrage mit
  // 400 scheitern, dauerhaft fuer diesen Kurs.
  const reply = firstText(msg).trim()
  if (!reply) throw new Error('assistant.emptyReply')
  return reply
}

/** So viele Nachrichten des Verlaufs gehen je Frage an das Modell (6 Wechsel). */
export const LEARNING_ASSISTANT_HISTORY = 12

// ── Course-builder generators ───────────────────────────────────────────────
// runForcedTool and its two block helpers are copied VERBATIM from the platform's ai.ts
// (origin/staging, same file, section "Prompt Caching") so the practice generator below
// calls Claude exactly like generateLessonRubric does there. When porting, use the
// platform's own copy and delete this one.

type CacheableText = string | { stable: string; volatile: string }

/** System-Prompt als Bloecke, optional mit Haltepunkt am Ende. */
function systemBlocks(system: string, cache: boolean) {
  const block: Record<string, unknown> = { type: 'text', text: system }
  if (cache) block.cache_control = { type: 'ephemeral' }
  return [block] as unknown as Parameters<typeof client.messages.create>[0]['system']
}

/**
 * Nutzer-Nachricht als Bloecke. Ist der Text geteilt, bekommt der stabile
 * Teil einen zweiten Haltepunkt — der greift aber NUR, wenn auch alles davor
 * (tools und der ganze System-Prompt) unveraendert ist. Bricht er, bleibt der
 * Haltepunkt am System-Prompt trotzdem wirksam.
 */
function userBlocks(content: CacheableText, cache: boolean) {
  if (typeof content === 'string') return content
  const stable: Record<string, unknown> = { type: 'text', text: content.stable }
  if (cache) stable.cache_control = { type: 'ephemeral' }
  return [stable, { type: 'text', text: content.volatile }] as unknown as string
}

async function runForcedTool(
  tool: { name: string; description: string; input_schema: unknown },
  // Bei `cache: true` muss dieser Text zwischen den Aufrufen einer Serie
  // unveraendert sein. Alles Wechselnde gehoert in userContent.volatile.
  system: string,
  userContent: CacheableText,
  maxTokens = 8000,
  // Brief 12.6: `failOnTruncation` meldet eine an max_tokens abgeschnittene
  // Antwort als Fehler, statt das Teil-Objekt wie ein Ergebnis zu behandeln.
  // Bewusst OPT-IN: translateCourseStrings verwertet Teilergebnisse absichtlich
  // (jeder Chunk wird einzeln persistiert), dort waere ein Wurf ein Rueckschritt.
  opts?: { failOnTruncation?: boolean; cache?: boolean },
): Promise<Record<string, unknown> | null> {
  const cache = opts?.cache === true
  const msg = await client.messages.create({
    model: 'claude-sonnet-4-6',
    max_tokens: maxTokens,
    tools: [tool] as unknown as Parameters<typeof client.messages.create>[0]['tools'],
    tool_choice: { type: 'tool', name: tool.name } as unknown as Parameters<typeof client.messages.create>[0]['tool_choice'],
    system: systemBlocks(system, cache),
    messages: [{ role: 'user', content: userBlocks(userContent, cache) }],
  })
  if (cache) logCacheUse(tool.name, msg)
  const tu = msg.content.find(b => b.type === 'tool_use') as unknown as { input?: Record<string, unknown> } | undefined
  if (!tu?.input) {
    console.warn(`[${tool.name}] kein tool_use-Ergebnis. stop_reason=`, msg.stop_reason, 'blocks=', msg.content.map(b => b.type).join(','))
    return null
  }
  if (opts?.failOnTruncation && msg.stop_reason === 'max_tokens') {
    console.warn(`[${tool.name}] Antwort an max_tokens (${maxTokens}) abgeschnitten — Teilergebnis verworfen.`)
    throw new Error('be.errAnswerTruncated')
  }
  return tu.input
}

// Practice generator (Team 2, NEW). On the platform this belongs next to
// generateLessonRubric. Neither function writes anything: the result is a draft that a
// person reviews and saves with their own click (platform rule from Brief 12.6).
// `cache: true` because it runs as a series over all lessons of a course; the system
// prompt and tool schema are identical across that series (see practicePrompts.ts).

export async function generatePracticePack(lesson: PracticeLessonInput): Promise<{ pack: PracticePack; dropped: string[] }> {
  const { system, user } = buildPracticePrompt(lesson)
  const input = await runForcedTool(PRACTICE_TOOL, system, user, 16000, { failOnTruncation: true, cache: true })
  // No tool call at all (offline placeholder, refusal): an empty draft would look like
  // "the model found nothing to practise", so report it instead.
  if (!input) throw new Error('practice.noResult')
  return coercePracticePack(input, lesson)
}

export async function verifyPracticePack(lesson: PracticeLessonInput, pack: PracticePack): Promise<PracticeFinding[]> {
  const { system, user } = buildVerifyPrompt(lesson, pack)
  const input = await runForcedTool(VERIFY_TOOL, system, user, 6000, { failOnTruncation: true, cache: true })
  if (!input) throw new Error('practice.noResult')
  return coerceVerification(input, pack)
}
