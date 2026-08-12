/**
 * Aregoland — gebundenen Inhalt ansehen (Card 6.95, Aufgabe 1081b).
 *
 * Die einzige Stelle, an der der Klartext eines gebundenen Download-Eintrags
 * sichtbar wird. Sie zeigt ihn und gibt ihn nicht heraus: keine Herunterladen-
 * Schaltfläche, kein `<a download>`, kein Teilen-Aufruf. Was hier zu sehen ist,
 * hängt an einer Objekt-Adresse, die beim Schließen zurückgenommen wird
 * (`space-download-open.ts`) — und ohne Zutun auch dann, wenn die App zugeht.
 *
 * WELCHE ARTEN WIR ZEIGEN: Bild, Ton, Film und einfacher Text. Alles andere
 * bekommt einen ehrlichen Satz statt eines leeren Fensters — wir behaupten
 * nicht, etwas anzeigen zu können, was wir nicht anzeigen können (**S7**).
 *
 * ZWEI ARTEN BEWUSST NICHT:
 *  - **SVG** läuft nicht durch `<img>`. Eine Objekt-Adresse ist gleich-herkünftig;
 *    ein SVG darf Skripte tragen, und die liefen dann in unserer App. Es ist
 *    Text — also wird es als Text gezeigt.
 *  - **PDF und Ähnliches** übergeben wir nicht an den eingebauten Betrachter des
 *    Systems. Der ist bei Android eine eigene App, und damit wäre der Inhalt
 *    genau dort, wo er nach **S16** nie hinsoll.
 *
 * WAS WIR HIER NICHT ABHALTEN, und was darum auch nirgends behauptet wird
 * (**S7**): einen Bildschirm-Abzug, ein abfotografiertes Bild und das
 * Halte-Menü mancher Systeme über einem `<img>`/`<video>`. `controlsList` und
 * `disablePictureInPicture` nehmen dem eingebauten Abspieler nur seinen eigenen
 * Herunterladen-Eintrag — das sind Hinweise an die Darstellung, keine Sperren.
 * Was hier aufhört, ist das beiläufige Weitergeben der DATEI; wer den Inhalt
 * abfilmt, hat ihn. Steht auch so am Betrachter (`viewerNotice`).
 *
 * Bausteine aus [[0.1 Bausteine]] (**P3**): `FullScreenDialog`, `Button`,
 * `NoticeBox`. Schwarze Fläche hinter Medien und weiße Aufschrift darauf sind
 * die Medien-Regel (0.1.27). Texte nur `de`.
 */
import { useEffect, useState } from 'react';
import { useTranslation } from '@/i18n/react';
import { FullScreenDialog } from '@/app/components/ui/AppDialog';
import NoticeBox from '@/app/components/NoticeBox';
import { FileQuestion, Loader2 } from 'lucide-react';
import { viewerShapeFor, type OpenBoundContent } from '@/app/lib/space-download-open';

/** Wie viel Text wir höchstens in den Bildschirm holen (ein Installer ist kein Text). */
const MAX_TEXT_BYTES = 1_000_000;

interface BoundDownloadViewerProps {
  /** Der geöffnete Inhalt. `null` = Fenster zu. */
  content: OpenBoundContent | null;
  /** Titel des Eintrags (nicht der Datei-Name). */
  title: string;
  onClose: () => void;
}

export default function BoundDownloadViewer({ content, title, onClose }: BoundDownloadViewerProps) {
  const { t } = useTranslation();
  const [text, setText] = useState<string | null>(null);
  const [textBusy, setTextBusy] = useState(false);
  const shape = content ? viewerShapeFor(content.mimeType) : 'none';

  // Text wird geholt, nicht eingebettet: `<iframe>` und `<object>` reichen den
  // Inhalt an eine fremde Darstellung weiter, `fetch` auf die eigene
  // Objekt-Adresse bleibt in der App.
  useEffect(() => {
    if (!content || shape !== 'text') { setText(null); return; }
    let alive = true;
    setTextBusy(true);
    void (async () => {
      try {
        const res = await fetch(content.url);
        const buf = await res.arrayBuffer();
        const cut = buf.byteLength > MAX_TEXT_BYTES;
        const slice = cut ? buf.slice(0, MAX_TEXT_BYTES) : buf;
        const decoded = new TextDecoder('utf-8', { fatal: false }).decode(slice);
        if (alive) setText(cut ? `${decoded}\n\n${t('spaceDownloads.viewerTextCut')}` : decoded);
      } catch {
        if (alive) setText(null);
      } finally {
        if (alive) setTextBusy(false);
      }
    })();
    return () => { alive = false; };
  }, [content, shape, t]);

  if (!content) return <></>;

  return (
    <FullScreenDialog
      open
      onClose={onClose}
      title={title}
      ariaLabel={t('spaceDownloads.viewerAria', { title })}
      padding="compact"
    >
      <div className="space-y-3">
        <NoticeBox tone="info">{t('spaceDownloads.viewerNotice')}</NoticeBox>

        {shape === 'image' && (
          <div className="bg-black rounded-xl overflow-hidden flex items-center justify-center">
            <img
              src={content.url}
              alt={t('spaceDownloads.viewerImageAlt', { title })}
              className="max-h-[70vh] max-w-full object-contain"
            />
          </div>
        )}

        {shape === 'video' && (
          <div className="bg-black rounded-xl overflow-hidden">
            <video
              src={content.url}
              controls
              controlsList="nodownload"
              disablePictureInPicture
              className="max-h-[70vh] w-full"
              aria-label={t('spaceDownloads.viewerVideoAria', { title })}
            />
          </div>
        )}

        {shape === 'audio' && (
          <audio
            src={content.url}
            controls
            controlsList="nodownload"
            className="w-full"
            aria-label={t('spaceDownloads.viewerAudioAria', { title })}
          />
        )}

        {shape === 'text' && (
          textBusy
            ? (
              <div className="flex items-center gap-2 text-sm text-fg-muted py-6 justify-center">
                <Loader2 size={16} className="animate-spin" aria-hidden="true" />
                {t('spaceDownloads.viewerLoading')}
              </div>
            )
            : (
              <pre
                className="text-xs text-fg bg-surface-2 rounded-xl p-3 overflow-auto max-h-[70vh] whitespace-pre-wrap break-words"
                tabIndex={0}
                aria-label={t('spaceDownloads.viewerTextAria', { title })}
              >
                {text ?? t('spaceDownloads.viewerTextFailed')}
              </pre>
            )
        )}

        {shape === 'none' && (
          <div className="text-center py-10 text-fg-muted">
            <FileQuestion size={24} className="mx-auto mb-2 opacity-50" aria-hidden="true" />
            <p className="text-sm font-medium text-fg">{t('spaceDownloads.viewerUnsupported')}</p>
            <p className="text-xs mt-1">{t('spaceDownloads.viewerUnsupportedHint')}</p>
          </div>
        )}

        <p className="text-xs text-fg-muted">
          {content.fileName}
          {content.fromDevice ? ` · ${t('spaceDownloads.viewerFromDevice')}` : ''}
        </p>
      </div>
    </FullScreenDialog>
  );
}
