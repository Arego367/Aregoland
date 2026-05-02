import { lazy, Suspense, useState } from "react";
import { useTranslation } from "react-i18next";
import { ArrowLeft, ChevronRight, MessageCircle, BookOpen, Shield, Phone } from "lucide-react";

const BedienungTab = lazy(() => import("./BedienungTab"));
const SecurityFaqTab = lazy(() => import("./SecurityFaqTab"));

type HelpSubmenu = "main" | "usage" | "securityFaq" | "emergency";

interface HelpScreenProps {
  onBack: () => void;
  onOpenSupport: () => void;
}

export default function HelpScreen({ onBack, onOpenSupport }: HelpScreenProps) {
  const [active, setActive] = useState<HelpSubmenu>("main");
  const { t } = useTranslation();

  const goMain = () => setActive("main");

  if (active === "usage") {
    return (
      <Suspense fallback={<BedienungLoading />}>
        <BedienungTab onBack={goMain} />
      </Suspense>
    );
  }
  if (active === "securityFaq") {
    return (
      <Suspense fallback={<TabLoading chapter="2.3.4" />}>
        <SecurityFaqTab onBack={goMain} />
      </Suspense>
    );
  }
  if (active === "emergency") return <PlaceholderTab onBack={goMain} title={t("help.emergency")} chapter="2.3.5" />;

  return (
    <div data-chapter="2.3" className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button
          onClick={onBack}
          className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
        >
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold">{t("help.title")}</h1>
      </header>

      <div className="flex-1 overflow-y-auto p-4">
        <div className="space-y-4 max-w-lg mx-auto">
          <div className="bg-gray-800/50 rounded-2xl overflow-hidden border border-gray-700/50">
            <button
              data-chapter="2.3.1"
              onClick={onOpenSupport}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-blue-500/20 p-2 rounded-lg text-blue-400">
                  <MessageCircle size={20} />
                </div>
                <span className="font-medium">{t("help.supportChat")}</span>
              </div>
              <ChevronRight size={20} className="text-gray-500" />
            </button>

            <button
              data-chapter="2.3.2"
              onClick={() => setActive("usage")}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-emerald-500/20 p-2 rounded-lg text-emerald-400">
                  <BookOpen size={20} />
                </div>
                <span className="font-medium">{t("help.usage")}</span>
              </div>
              <ChevronRight size={20} className="text-gray-500" />
            </button>

            <button
              data-chapter="2.3.4"
              onClick={() => setActive("securityFaq")}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-yellow-500/20 p-2 rounded-lg text-yellow-400">
                  <Shield size={20} />
                </div>
                <span className="font-medium">{t("help.securityFaq")}</span>
              </div>
              <ChevronRight size={20} className="text-gray-500" />
            </button>

            <button
              data-chapter="2.3.5"
              onClick={() => setActive("emergency")}
              className="w-full flex items-center justify-between p-4 hover:bg-gray-800 transition-colors border-b border-gray-700/50 last:border-0"
            >
              <div className="flex items-center gap-3">
                <div className="bg-red-500/20 p-2 rounded-lg text-red-400">
                  <Phone size={20} />
                </div>
                <span className="font-medium">{t("help.emergency")}</span>
              </div>
              <ChevronRight size={20} className="text-gray-500" />
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

function BedienungLoading() {
  return <TabLoading chapter="2.3.2" />;
}

function TabLoading({ chapter }: { chapter: string }) {
  return (
    <div data-chapter={chapter} className="flex flex-col h-screen w-full bg-gray-900 text-white items-center justify-center">
      <div className="h-6 w-6 rounded-full border-2 border-gray-700 border-t-emerald-400 animate-spin" />
    </div>
  );
}

function PlaceholderTab({ onBack, title, chapter }: { onBack: () => void; title: string; chapter: string }) {
  const { t } = useTranslation();
  return (
    <div data-chapter={chapter} className="flex flex-col h-screen w-full bg-gray-900 text-white font-sans">
      <header className="px-4 py-4 flex items-center gap-4 bg-gray-900 sticky top-0 z-20 border-b border-gray-800">
        <button
          onClick={onBack}
          className="p-2 -ml-2 text-gray-400 hover:text-white hover:bg-white/10 rounded-full transition-all"
        >
          <ArrowLeft size={24} />
        </button>
        <h1 className="text-xl font-bold">{title}</h1>
      </header>

      <div className="flex-1 flex items-center justify-center p-8">
        <p className="text-gray-500 text-sm">{t("help.placeholder")}</p>
      </div>
    </div>
  );
}
