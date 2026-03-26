import { Sidebar } from './Sidebar'
import { TitleBar } from './TitleBar'
import { useAppStore } from '../../stores/appStore'
import { MeetingView } from '../meeting/MeetingView'
import { TranscribeView } from '../learning/TranscribeView'
import { ArchiveView } from '../archive/ArchiveView'
import { SettingsView } from '../settings/SettingsView'

export function MainLayout() {
  const { currentPage } = useAppStore()

  return (
    <div className="h-screen flex">
      <Sidebar />
      <div className="flex-1 flex flex-col overflow-hidden">
        <TitleBar />
        <main className="flex-1 overflow-hidden relative">
          <div className={currentPage === 'meeting' ? 'h-full overflow-auto' : 'hidden'}>
            <MeetingView />
          </div>
          <div className={currentPage === 'transcribe' ? 'h-full overflow-auto' : 'hidden'}>
            <TranscribeView />
          </div>
          <div className={currentPage === 'archive' ? 'h-full overflow-auto' : 'hidden'}>
            <ArchiveView />
          </div>
          <div className={currentPage === 'settings' ? 'h-full overflow-auto' : 'hidden'}>
            <SettingsView />
          </div>
        </main>
      </div>
    </div>
  )
}
