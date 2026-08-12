import { useEffect, useState } from 'react';
import { useTranslation } from "@/i18n/react";
import { Tag, Check, MessageSquare } from 'lucide-react';

import { CenteredAlertDialog, AlertDialogTitle, AlertDialogDescription } from '@/app/components/ui/AppDialog';
import Button from './Button';
import { appendSupportDraft } from '@/app/lib/supportTickets';
import {
  AL_ID_FORCED_EVENT,
  SPACE_AL_ID_FORCED_EVENT,
  dismissForcedAlIdNotice,
  dismissForcedSpaceAlIdNotice,
  loadPendingForcedAlIdNotice,
  loadPendingForcedSpaceAlIdNotice,
  type ForcedAlIdNotice,
  type ForcedSpaceAlIdNotice,
} from '@/app/lib/al-id-forced-notice';

/**
 * Den Sprachnamen in der Sprache des Nutzers — aus dem Kürzel, das die Sperrliste
 * mitführt (`en` → „Englisch"). `Intl.DisplayNames` gehört zum Browser, dafür
 * braucht es keine eigene Tabelle über 27 Sprachen. Kennt er das Kürzel nicht
 * (oder fehlt die Schnittstelle), steht eben das Kürzel da — besser als nichts.
 */
const languageName = (code: string, uiLang: string): string => {
  try {
    return new Intl.DisplayNames([uiLang], { type: 'language' }).of(code) || code;
  } catch {
    return code;
  }
};

/**
 * 1094b/1094d — „Deine AL-ID wurde getauscht" (Card 2.1.19).
 *
 * Landet eine schon vergebene AL-ID auf einer der beiden Sperrlisten (2.1.14),
 * tauscht der Server sie von sich aus. Das ist eine harte Sache: der Mensch hat
 * sich die ID nicht ausgesucht, sie kam aus einem Zähler. Darum ist dieser Dialog
 * AUSFÜHRLICH und nennt alles, was zur Sache gehört — das getroffene Wort, wie die
 * neue AL-ID lautet, was sich sonst nicht ändert, und dass es kein Urteil über ihn
 * ist (S11).
 *
 * ZWEI Anlässe, zwei Nachrichten (`kind`): ein **Schimpfwort** in der ID (dann
 * stehen Sprache und Bedeutung dabei) oder ein **geschützter Name** (dann steht
 * dabei, warum er geschützt ist). Beides mit demselben Satz zu erklären ginge nicht
 * — dem einen sagt man „da steckte ein Schimpfwort drin", dem anderen „der Name
 * gehört jemandem".
 *
 * Der Widerspruch läuft über den Support-Chat, den es schon gibt (2.3.1) — kein
 * eigener Kanal: der Knopf legt den fertigen Text als Entwurf in die
 * Support-Schreibzeile und wechselt dorthin, genauso wie „AL-ID melden" (2.1.13).
 * Abgeschickt wird nichts von selbst; der Mensch sieht, was rausgeht, kann
 * ergänzen und drückt selbst auf Senden.
 *
 * Weggeklickt wird nur über die beiden Knöpfe. Esc/Schließen versteckt ihn nur für
 * diese Sitzung — beim nächsten Start steht er wieder da (der Server wiederholt
 * die Meldung bis zu seiner Frist). Eine Erklärung, die man versehentlich für
 * immer verliert, wäre keine.
 *
 * 1099d — DERSELBE Dialog trägt auch die HAUS-Meldung. Seit 1099d tauscht der
 * Nachlauf auch eine gesperrte AL-H-ID (Aras: „AL-H-ID behandeln wir genauso wie
 * AL-ID"), und der Gründer erfährt es beim nächsten Heartbeat seines Hauses. Die
 * Sache ist dieselbe — eine Adresse, die wir getauscht haben, mit Grund, neuer
 * Nummer und Weg zum Widerspruch —, also ist es auch derselbe Dialog: ein zweiter
 * mit gleichem Aufbau liefe irgendwann davon weg. Verschieden sind nur die vier
 * Sätze, die vom Konto sprechen, und die Zeile mit dem Haus-Namen. Kommt beides
 * zusammen, hat das KONTO Vorrang: es ist der Name des Menschen selbst.
 */
export function AlIdForcedNoticeDialog({ onOpenHelp }: { onOpenHelp?: () => void }) {
  const { t, i18n } = useTranslation();
  const [notice, setNotice] = useState<ForcedAlIdNotice | null>(null);
  const [spaceNotice, setSpaceNotice] = useState<ForcedSpaceAlIdNotice | null>(null);

  useEffect(() => {
    const lesen = () => setNotice(loadPendingForcedAlIdNotice());
    const lesenHaus = () => setSpaceNotice(loadPendingForcedSpaceAlIdNotice());
    lesen(); // beim Start: die Meldung kann schon vor dem ersten Rendern gekommen sein
    lesenHaus();
    window.addEventListener(AL_ID_FORCED_EVENT, lesen);
    window.addEventListener(SPACE_AL_ID_FORCED_EVENT, lesenHaus);
    return () => {
      window.removeEventListener(AL_ID_FORCED_EVENT, lesen);
      window.removeEventListener(SPACE_AL_ID_FORCED_EVENT, lesenHaus);
    };
  }, []);

  // Konto zuerst: der eigene Name geht vor der Adresse eines Hauses. Das Haus
  // kommt danach dran (der Server wiederholt seine Meldung bis zur Frist).
  const haus = !notice && spaceNotice ? spaceNotice : null;
  const aktiv = notice ?? haus;
  if (!aktiv) return null;

  // 1094d: Zwei Anlässe, zwei Nachrichten. Ein Schimpfwort in der ID ist etwas
  // anderes als ein geschützter Name, den jemand anderes führen darf — dem
  // Menschen davor schuldet man den richtigen Satz, nicht einen für beides.
  // Fehlt die Angabe (Meldung von vor 1094d), gilt der Schimpfwort-Fall.
  const geschuetzt = aktiv.kind === 'reserved';
  // 1100m: Der dritte Anlass, und der einzige freundliche — WIR haben die
  // Adresse eines Hauses gesetzt, weil sein Gründer sie nachgewiesen hat. Es
  // wurde nichts weggenommen, sondern etwas gegeben: kein getroffenes Wort, kein
  // Grund zum Nachlesen, nichts zum Widersprechen. Nur bei einem Haus möglich —
  // für ein Konto gibt es diesen Weg nicht (dort ist es der Gutschein).
  const zugeteilt = !!haus && aktiv.kind === 'assigned';
  const sprache = aktiv.lang ? languageName(aktiv.lang, i18n.language) : null;

  const abhaken = () => {
    if (haus) {
      dismissForcedSpaceAlIdNotice(haus.spaceId);
      setSpaceNotice(loadPendingForcedSpaceAlIdNotice()); // ggf. steht schon das nächste Haus an
      return;
    }
    dismissForcedAlIdNotice();
    setNotice(null);
  };

  const widersprechen = () => {
    // Zwei Vorlagen, weil im Entwurf die BESCHRIFTUNG mit steht: „Sprache: …"
    // passt beim geschützten Namen nicht, dort gehört „Warum geschützt: …" hin.
    appendSupportDraft(geschuetzt
      ? t('profile.idForcedReportTextReserved', {
        word: aktiv.word,
        note: aktiv.note ?? '—',
        id: aktiv.alId ?? '—',
      })
      : t('profile.idForcedReportText', {
        word: aktiv.word,
        lang: sprache ?? '—',
        id: aktiv.alId ?? '—',
      }));
    abhaken();
    onOpenHelp?.();
    // Erst wechselt App.tsx auf die Hilfe, dann wählt der Deep-Link den
    // Support-Chat — gleiche Reihenfolge wie bei „AL-ID melden" (2.1.13).
    setTimeout(() => window.dispatchEvent(new CustomEvent('aregoland-open-support')), 100);
  };

  return (
    <CenteredAlertDialog
      open
      // Esc/Schließen hakt NICHT ab (siehe oben) — nur für diese Sitzung weg.
      onOpenChange={(o) => { if (!o) { setNotice(null); setSpaceNotice(null); } }}
      size="sm"
      ariaLabel={t(zugeteilt ? 'profile.idAssignedSpaceTitle' : (haus ? 'profile.idForcedSpaceTitle' : 'profile.idForcedTitle'))}
    >
      <div className="space-y-5">
        <div className="flex flex-col items-center text-center space-y-3">
          <div className={`w-16 h-16 rounded-full flex items-center justify-center ${zugeteilt ? 'bg-accent-soft' : 'bg-icon-amber-soft'}`}>
            <Tag size={28} className={zugeteilt ? 'text-accent' : 'text-icon-amber'} aria-hidden="true" />
          </div>
          <AlertDialogTitle className="text-xl font-bold text-fg">
            {t(zugeteilt ? 'profile.idAssignedSpaceTitle' : (haus ? 'profile.idForcedSpaceTitle' : 'profile.idForcedTitle'))}
          </AlertDialogTitle>
          <AlertDialogDescription className="text-sm text-fg-muted leading-relaxed">
            {zugeteilt
              ? t('profile.idAssignedSpaceLead')
              : haus
                ? t(geschuetzt ? 'profile.idForcedSpaceLeadReserved' : 'profile.idForcedSpaceLead')
                : t(geschuetzt ? 'profile.idForcedLeadReserved' : 'profile.idForcedLead')}
          </AlertDialogDescription>
        </div>

        {/* Die Fakten, jede für sich lesbar — nicht in einen Absatz gepackt. */}
        <dl className="space-y-2 rounded-xl bg-surface-2 p-3 text-sm">
          {haus && haus.spaceName && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-fg-muted">{t('profile.idForcedSpaceName')}</dt>
              <dd className="font-semibold text-fg break-words">{haus.spaceName}</dd>
            </div>
          )}
          {!zugeteilt && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-fg-muted">{t(geschuetzt ? 'profile.idForcedName' : 'profile.idForcedWord')}</dt>
              <dd className="font-semibold text-fg break-all">{aktiv.word}</dd>
            </div>
          )}
          {!zugeteilt && !geschuetzt && sprache && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-fg-muted">{t('profile.idForcedLang')}</dt>
              <dd className="text-fg">{sprache}</dd>
            </div>
          )}
          {!zugeteilt && !geschuetzt && aktiv.meaning && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-fg-muted">{t('profile.idForcedMeaning')}</dt>
              <dd className="text-fg">{aktiv.meaning}</dd>
            </div>
          )}
          {!zugeteilt && geschuetzt && aktiv.note && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-fg-muted">{t('profile.idForcedNote')}</dt>
              <dd className="text-fg">{aktiv.note}</dd>
            </div>
          )}
          {aktiv.alId && (
            <div className="flex flex-wrap gap-x-2">
              <dt className="text-fg-muted">{t(zugeteilt ? 'profile.idAssignedSpaceNew' : (haus ? 'profile.idForcedSpaceNew' : 'profile.idForcedNew'))}</dt>
              <dd className="font-semibold text-fg break-all">{aktiv.alId}</dd>
            </div>
          )}
        </dl>

        <p className="text-sm text-fg-muted leading-relaxed">
          {t(zugeteilt ? 'profile.idAssignedSpaceKeep' : (haus ? 'profile.idForcedSpaceKeep' : 'profile.idForcedKeep'))}
        </p>
        {/*
          1100m: Beim Zuteilen fallen zwei Absätze weg, und zwar mit Absicht.
          „Das ist kein Urteil über dich" wäre seltsam, wo niemand etwas
          vorgeworfen bekommt — und ein Widerspruch-Knopf lädt zum Widerspruch
          gegen etwas ein, das der Gründer selbst beantragt hat.
        */}
        {!zugeteilt && (
          <>
            <p className="text-sm text-fg-muted leading-relaxed">
              {t(geschuetzt ? 'profile.idForcedNoJudgementReserved' : 'profile.idForcedNoJudgement')}
            </p>
            <p className="text-sm text-fg-muted leading-relaxed">{t('profile.idForcedObject')}</p>
          </>
        )}

        <div className="space-y-2">
          <Button variant="primary" block size="lg" onClick={abhaken}>
            <Check size={18} aria-hidden="true" />
            {t('profile.idForcedOk')}
          </Button>
          {!zugeteilt && (
            <Button variant="secondary" block onClick={widersprechen}>
              <MessageSquare size={18} aria-hidden="true" />
              {t('profile.idForcedObjectButton')}
            </Button>
          )}
        </div>
      </div>
    </CenteredAlertDialog>
  );
}

export default AlIdForcedNoticeDialog;
