/* PROTOTYPE (Team 2): the lesson the player shows, given by the route (LessonPage) or the builder preview. */
import { createContext, useContext } from 'react'
import type { BuiltLesson } from './mission'

export const LessonContext = createContext<BuiltLesson | null>(null)

export function useLesson(): BuiltLesson {
  const lesson = useContext(LessonContext)
  if (!lesson) throw new Error('useLesson() needs a <LessonContext.Provider>')
  return lesson
}
