import { Sidebar } from './Sidebar'
import { TitleBar } from './TitleBar'
import { useAppStore } from '../../stores/appStore'
import { MeetingView } from '../meeting/MeetingView'
import { LearningView } from '../learning/LearningView'
import { ArchiveView } from '../archive/ArchiveView'
import { SettingsView } from '../settings/SettingsView'

export function MainLayout() {
  const { currentPage } = useAppStore()

  return (
    <div className="h-screen flex">
      <Sidebar />
      <div className="flex-1 flex flex-col overflow-hidden">
        <TitleBar />
        <main className="flex-1 overflow-auto">
          {currentPage === 'meeting' && <MeetingView />}
          {currentPage === 'learning' && <LearningView />}
          {currentPage === 'archive' && <ArchiveView />}
          {currentPage === 'settings' && <SettingsView />}
        </main>
      </div>
    </div>
  )
}
