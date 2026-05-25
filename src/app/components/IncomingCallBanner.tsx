import { motion, AnimatePresence } from "motion/react";
import { Phone, PhoneOff, Video } from "lucide-react";
import Button from "@/app/components/Button";
import i18n from "@/i18n/i18n";

export interface IncomingCallInfo {
  roomId: string;
  chatId: string;
  chatName: string;
  chatAvatar: string;
  callType: 'audio' | 'video';
}

interface Props {
  incomingCall: IncomingCallInfo | null;
  onAccept: () => void;
  onReject: () => void;
}

export default function IncomingCallBanner({ incomingCall, onAccept, onReject }: Props) {
  return (
    <AnimatePresence>
      {incomingCall && (
        <motion.div
          initial={{ y: -100, opacity: 0 }}
          animate={{ y: 0, opacity: 1 }}
          exit={{ y: -100, opacity: 0 }}
          className="fixed top-0 inset-x-0 z-[200] p-4 bg-gray-900/95 backdrop-blur-xl border-b border-gray-700 shadow-2xl"
        >
          <div className="flex items-center gap-4 max-w-lg mx-auto">
            <div className="p-3 rounded-full bg-blue-600/20 text-blue-400">
              {incomingCall.callType === 'video' ? <Video size={24} /> : <Phone size={24} />}
            </div>
            <div className="flex-1 min-w-0">
              <p className="text-white font-bold truncate">{incomingCall.chatName}</p>
              <p className="text-gray-400 text-sm">
                {incomingCall.callType === 'video' ? 'Eingehender Videoanruf...' : 'Eingehender Anruf...'}
              </p>
            </div>
            <div className="flex gap-3">
              <Button
                variant="danger"
                size="icon"
                onClick={onReject}
                aria-label={i18n.t('common.reject', { defaultValue: 'Ablehnen' })}
                className="shadow-lg"
              >
                <PhoneOff size={20} aria-hidden="true" />
              </Button>
              <Button
                size="icon"
                onClick={onAccept}
                aria-label={i18n.t('common.accept', { defaultValue: 'Annehmen' })}
                className="bg-green-600 hover:bg-green-500 active:bg-green-700 focus-visible:ring-green-500 shadow-lg"
              >
                <Phone size={20} aria-hidden="true" />
              </Button>
            </div>
          </div>
        </motion.div>
      )}
    </AnimatePresence>
  );
}
