import { ChatArea } from '../components/Chat/ChatArea';
import { useAppStore } from '../lib/store';

export function ChatPage() {
  return (
    <div className="flex h-full overflow-hidden">
      <div className="flex-1">
        <ChatArea />
      </div>
    </div>
  );
}
