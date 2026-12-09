/* Legacy links keep working: ?lesson=x -> /learn/x (keeping other query params), everything else -> /. */
import { Navigate, useSearchParams } from 'react-router-dom'

export default function LegacyRedirect() {
  const [search] = useSearchParams()
  const lesson = search.get('lesson')?.trim()
  if (lesson) {
    const rest = new URLSearchParams(search)
    rest.delete('lesson')
    const q = rest.toString() ? `?${rest.toString()}` : ''
    return <Navigate replace to={`/learn/${encodeURIComponent(lesson)}${q}`} />
  }
  return <Navigate replace to="/" />
}
