import { useRef, useState } from "react";
import { AlertTriangle, Camera, Check, ChevronRight, Download, Globe, ImageIcon, Link2, Pencil, Settings } from "lucide-react";
import { useTranslation } from "@/i18n/react";
import { BottomSheet, DialogTitle } from "./ui/AppDialog";
import Button from "./Button";
import TextField from "./TextField";
import NoticeBox from "./NoticeBox";
import InlineError from "./InlineError";
import { showAppToast } from "@/app/lib/app-toast";
import { addRecipe } from "@/app/lib/recipes";
import {
  WIKIBOOKS_SOURCE,
  importFromLink,
  loadWikibooksRecipe,
  searchWikibooks,
  wikibooksUrl,
  type ImportedRecipe,
  type NetHit,
} from "@/app/lib/recipe-import";
import type { CookingSettings } from "@/app/lib/cooking-settings";
import { readPhotoText } from "@/app/lib/photo-text";
import { recipeFromPhotoText, type PhotoRecipe } from "@/app/lib/recipe-from-text";
import type { Recipe } from "@/app/types";

function ChoiceRow({ icon: Icon, title, hint, onClick }: { icon: typeof Pencil; title: string; hint: string; onClick: () => void }) {
  return (
    <button
      type="button"
      onClick={onClick}
      className="w-full flex items-center gap-3 rounded-2xl border border-line bg-surface-2 px-3 py-3 min-h-[56px] text-start focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent"
    >
      <Icon size={18} className="text-accent shrink-0" aria-hidden="true" />
      <span className="flex-1 min-w-0">
        <span className="block text-sm font-semibold text-fg">{title}</span>
        <span className="block text-xs text-fg-muted">{hint}</span>
      </span>
      <ChevronRight size={16} className="rtl-mirror text-fg-muted shrink-0" aria-hidden="true" />
    </button>
  );
}

/** „Rezept hinzufügen" (0.1.106): Selbst schreiben · Aus einem Link (native apps only) · Von einem Foto. */
export function AddRecipeSheet({ onSelf, onLink, onPhoto, onClose }: { onSelf: () => void; onLink?: () => void; onPhoto: () => void; onClose: () => void }) {
  const { t } = useTranslation();
  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-2">
        <DialogTitle className="text-lg font-bold pb-1">{t("cooking.add.title")}</DialogTitle>
        <ChoiceRow icon={Pencil} title={t("cooking.add.self")} hint={t("cooking.add.selfHint")} onClick={onSelf} />
        {onLink && <ChoiceRow icon={Link2} title={t("cooking.add.link")} hint={t("cooking.add.linkHint")} onClick={onLink} />}
        <ChoiceRow icon={Camera} title={t("cooking.add.photo")} hint={t("cooking.add.photoHint")} onClick={onPhoto} />
      </div>
    </BottomSheet>
  );
}

/** „Aus einem Link": read the page on the device, then check the recipe in the form. */
export function LinkImportSheet({ onTake, onClose }: { onTake: (r: ImportedRecipe) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const [link, setLink] = useState("");
  const [busy, setBusy] = useState(false);
  const [found, setFound] = useState<ImportedRecipe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = async () => {
    setBusy(true);
    setError(null);
    const r = await importFromLink(link);
    setBusy(false);
    if (typeof r === "string") {
      setError(t(r === "no_recipe" ? "cooking.add.noRecipe" : r === "bad_link" ? "cooking.add.badLink" : "cooking.add.unreachable"));
      return;
    }
    setFound(r);
  };
  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-3">
        <DialogTitle className="text-lg font-bold">{t("cooking.add.link")}</DialogTitle>
        <TextField
          label={t("cooking.add.linkLabel")}
          value={link}
          onChange={(v) => { setLink(v); setFound(null); setError(null); }}
          placeholder="https://…"
          inputMode="url"
          autoCapitalize="none"
          autoCorrect="off"
        />
        <InlineError>{error}</InlineError>
        {found ? (
          <>
            <NoticeBox tone="accent" icon={<Check size={14} aria-hidden="true" />}>
              <strong>{t("cooking.add.found", { name: found.name })}</strong>
              <span className="block">{t("cooking.add.foundCounts", { ingredients: found.ingredients.length, steps: found.steps.length })}</span>
            </NoticeBox>
            <Button block onClick={() => onTake(found)}>{t("cooking.add.takeAndCheck")}</Button>
          </>
        ) : (
          <Button block disabled={!link.trim() || busy} onClick={() => void read()}>
            {busy ? t("cooking.add.reading") : t("cooking.add.read")}
          </Button>
        )}
      </div>
    </BottomSheet>
  );
}

/**
 * „Im Netz" below the own hits (0.1.106): asks the switched-on collections
 * only when the person taps — only the search word leaves the device.
 */
export function NetSearchBlock({ query, recipes, settings, onOpen, onChooseSources }: {
  query: string;
  recipes: Recipe[];
  settings: CookingSettings;
  onOpen: (id: string) => void;
  onChooseSources: () => void;
}) {
  const { t } = useTranslation();
  const q = query.trim();
  const [asked, setAsked] = useState<string | null>(null);
  const [hits, setHits] = useState<NetHit[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [taking, setTaking] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const shown = asked === q ? hits : null;
  const takenId = (h: NetHit) => recipes.find((r) => r.source?.url === wikibooksUrl(h.title))?.id;

  const search = async () => {
    setBusy(true);
    setFailed(false);
    try {
      setHits(await searchWikibooks(q));
      setAsked(q);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  const take = async (h: NetHit) => {
    setTaking(h.title);
    try {
      const r = await loadWikibooksRecipe(h.title);
      const saved = addRecipe({ name: r.name, ingredients: r.ingredients, steps: r.steps, servings: r.servings, sorts: r.sorts ?? [], meals: [], source: r.source });
      if (!saved) showAppToast({ type: "danger", text: t("cooking.notSaved") });
      else showAppToast({ type: "success", text: t("cooking.net.taken", { name: saved.name }) });
    } catch {
      showAppToast({ type: "warning", text: t("cooking.net.takeFailed") });
    } finally {
      setTaking(null);
    }
  };

  return (
    <section className="space-y-2">
      <h2 className="flex items-center gap-1.5 text-xs font-semibold text-fg-muted">
        <Globe size={13} aria-hidden="true" />
        {t("cooking.net.title")}
      </h2>
      {!settings.sources.wikibooks ? (
        <>
          <p className="text-sm text-fg-muted">{t("cooking.net.noSource")}</p>
          <Button variant="ghost" size="sm" className="ps-0" onClick={onChooseSources}>
            <Settings size={14} aria-hidden="true" />
            {t("cooking.net.chooseSources")}
          </Button>
        </>
      ) : !shown ? (
        <>
          <Button variant="secondary" block disabled={busy} onClick={() => void search()}>
            <Globe size={15} aria-hidden="true" />
            {busy ? t("cooking.net.searching") : t("cooking.net.search", { query: q })}
          </Button>
          <p className="text-xs text-fg-muted">{t("cooking.net.onlyWord", { sources: WIKIBOOKS_SOURCE })}</p>
          <InlineError>{failed ? t("cooking.net.failed") : null}</InlineError>
        </>
      ) : shown.length === 0 ? (
        <p className="text-sm text-fg-muted">{t("cooking.net.nothing", { query: q })}</p>
      ) : (
        <ul className="space-y-2" aria-label={t("cooking.net.title")}>
          {shown.map((h) => {
            const id = takenId(h);
            return (
              <li key={h.title} className="flex items-center gap-2 rounded-2xl border border-line bg-surface ps-3 pe-1 py-1">
                <span className="flex-1 min-w-0 py-1">
                  <span className="block text-sm font-semibold text-fg truncate">{h.name}</span>
                  <span className="block text-xs text-fg-muted">{h.source}</span>
                </span>
                {id ? (
                  <Button size="sm" variant="secondary" onClick={() => onOpen(id)}>
                    <Check size={14} aria-hidden="true" />
                    {t("cooking.net.yours")}
                  </Button>
                ) : (
                  <Button size="sm" variant="soft" disabled={taking !== null} onClick={() => void take(h)} aria-label={t("cooking.net.takeAria", { name: h.name })}>
                    <Download size={14} aria-hidden="true" />
                    {t("cooking.net.take")}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </section>
  );
}

/**
 * „Von einem Foto": a cookbook page, a note, a card — read on the device
 * (`photo-text.ts`), never sent anywhere; then checked in the form.
 */
export function PhotoImportSheet({ onTake, onClose }: { onTake: (r: PhotoRecipe) => void; onClose: () => void }) {
  const { t } = useTranslation();
  const cameraRef = useRef<HTMLInputElement>(null);
  const galleryRef = useRef<HTMLInputElement>(null);
  const [progress, setProgress] = useState<number | null>(null);
  const [found, setFound] = useState<PhotoRecipe | null>(null);
  const [error, setError] = useState<string | null>(null);
  const read = async (file: File | undefined) => {
    if (!file) return;
    setError(null);
    setFound(null);
    setProgress(0);
    try {
      const text = await readPhotoText(file, { onProgress: (p) => setProgress(p) });
      const r = recipeFromPhotoText(text);
      if (!r) setError(t("cooking.add.photoNothing"));
      else setFound(r);
    } catch (e) {
      const reason = e instanceof Error ? e.message : "";
      setError(t(reason === "photo_text_unsupported" ? "cooking.add.photoUnsupported" : reason === "photo_text_blocked" ? "cooking.add.photoUpdateApp" : "cooking.add.photoFailed"));
    } finally {
      setProgress(null);
      if (cameraRef.current) cameraRef.current.value = "";
      if (galleryRef.current) galleryRef.current.value = "";
    }
  };
  const busy = progress !== null;
  return (
    <BottomSheet open onClose={onClose} className="max-w-lg mx-auto">
      <div className="p-4 pt-2 space-y-3">
        <DialogTitle className="text-lg font-bold">{t("cooking.add.photo")}</DialogTitle>
        <input ref={cameraRef} type="file" accept="image/*" capture="environment" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void read(e.target.files?.[0])} />
        <input ref={galleryRef} type="file" accept="image/*" className="sr-only" tabIndex={-1} aria-hidden="true" onChange={(e) => void read(e.target.files?.[0])} />
        {found ? (
          <>
            <NoticeBox tone="accent" icon={<Check size={14} aria-hidden="true" />}>
              <strong>{found.name ? t("cooking.add.photoFound", { name: found.name }) : t("cooking.add.photoFoundNoName")}</strong>
              <span className="block">{t("cooking.add.photoCounts", { ingredients: found.ingredients.length, steps: found.steps.length })}</span>
            </NoticeBox>
            {found.uncertainIds.length > 0 && (
              <NoticeBox tone="warning" icon={<AlertTriangle size={14} aria-hidden="true" />}>{t("cooking.add.photoUncertain")}</NoticeBox>
            )}
            <Button block onClick={() => onTake(found)}>{t("cooking.add.takeAndCheck")}</Button>
          </>
        ) : (
          <>
            <Button block disabled={busy} onClick={() => cameraRef.current?.click()}>
              <Camera size={16} aria-hidden="true" />
              {t("cooking.add.photoTake")}
            </Button>
            <Button block variant="secondary" disabled={busy} onClick={() => galleryRef.current?.click()}>
              <ImageIcon size={16} aria-hidden="true" />
              {t("cooking.add.photoGallery")}
            </Button>
            <p className="text-xs text-fg-muted" aria-live="polite">
              {busy ? t("cooking.add.photoReading", { percent: Math.round((progress ?? 0) * 100) }) : t("cooking.add.photoStays")}
            </p>
          </>
        )}
        <InlineError>{error}</InlineError>
      </div>
    </BottomSheet>
  );
}
