import { BrowserRouter, Route, Routes } from 'react-router-dom'
import { LanguageProvider } from './contexts/LanguageContext'
import HomePage from './pages/HomePage'
import ChatPage from './pages/chat/ChatPage'
import NewLessonPage from './pages/NewLessonPage'
import LessonPage from './pages/LessonPage'
import LegacyRedirect from './pages/LegacyRedirect'
import { BootError } from './BootScreen'
import AccessGate from './AccessGate'

export default function App() {
  return (
    <LanguageProvider>
      {/* Nothing opens without the access code (the backend checks it on every endpoint too). */}
      <AccessGate>
        <BrowserRouter>
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/lessons/new" element={<NewLessonPage />} />
            <Route path="/chat/:sessionId" element={<ChatPage />} />
            <Route path="/learn/:lessonId" element={<LessonPage />} />
            <Route path="/portal/*" element={<LegacyRedirect />} />
            <Route path="/curriculum/*" element={<LegacyRedirect />} />
            <Route
              path="*"
              element={<BootError message="This page does not exist." onRetry={() => window.location.assign('/')} />}
            />
          </Routes>
        </BrowserRouter>
      </AccessGate>
    </LanguageProvider>
  )
}
