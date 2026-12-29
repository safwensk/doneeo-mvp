import { useCallback, useEffect, useRef, useState } from 'react';
import { analyzeJobPhoto, jobPhotoLimit, listJobPhotos, removeJobPhoto, uploadJobPhoto, type JobPhoto, type JobPhotoContext, type JobPhotoPurpose } from './job-photos';

type DraftPhoto = JobPhotoContext & { id: string; file: File };

function draftPhoto(file: File, context?: JobPhotoContext): DraftPhoto {
  return { ...context, id: `draft-${crypto.randomUUID()}`, file };
}

export function usePhotoDraft(initialFiles: readonly File[] = []) {
  const [items, setItems] = useState<DraftPhoto[]>(() => initialFiles.slice(0, jobPhotoLimit).map(file => draftPhoto(file)));
  const [urls, setUrls] = useState<Map<string, string>>(new Map());

  useEffect(() => {
    const nextUrls = new Map(items.map(photo => [photo.id, URL.createObjectURL(photo.file)]));
    setUrls(nextUrls);
    return () => nextUrls.forEach(url => URL.revokeObjectURL(url));
  }, [items]);

  function add(files: File[], context?: JobPhotoContext, slots = jobPhotoLimit) {
    const incoming = files.map(file => draftPhoto(file, context));
    setItems(current => [...current, ...incoming].slice(0, Math.max(0, slots)));
  }

  const remove = useCallback((id: string) => setItems(current => current.filter(photo => photo.id !== id)), []);

  return {
    items,
    previews: items.flatMap(photo => {
      const src = urls.get(photo.id);
      return src ? [{ id: photo.id, src, name: photo.file.name }] : [];
    }),
    add,
    remove,
    clear: () => setItems([]),
  };
}

type ReadResult = { caseId: string; photos: JobPhoto[]; error?: string };
type UploadIssue = { caseId: string; id: string; error: string };

function photoError(error: unknown, fallback: string) {
  return error instanceof Error ? error.message : fallback;
}

export function useJobPhotos(caseId: string | undefined, initialFiles: readonly File[]) {
  const draft = usePhotoDraft(initialFiles);
  const [read, setRead] = useState<ReadResult | null>(null);
  const [retryRead, setRetryRead] = useState(0);
  const [upload, setUpload] = useState<Pick<UploadIssue, 'caseId' | 'id'> | null>(null);
  const [uploadIssue, setUploadIssue] = useState<UploadIssue | null>(null);
  const [deleting, setDeleting] = useState(false);
  const [deleteIssue, setDeleteIssue] = useState<{ caseId: string; error: string } | null>(null);
  const [analyzing, setAnalyzing] = useState<Pick<UploadIssue, 'caseId' | 'id'> | null>(null);
  const [analysisIssue, setAnalysisIssue] = useState<UploadIssue | null>(null);
  const analysisInFlight = useRef(false);
  const [first] = draft.items;
  const saved = read?.caseId === caseId ? read : null;
  const loaded = Boolean(saved && !saved.error);
  const failed = uploadIssue?.caseId === caseId && uploadIssue?.id === first?.id ? uploadIssue : null;
  const removeDraft = draft.remove;

  useEffect(() => {
    if (!caseId) return;
    let active = true;
    void listJobPhotos(caseId).then(photos => {
      if (active) setRead({ caseId, photos });
    }).catch(error => {
      if (active) setRead({ caseId, photos: [], error: photoError(error, 'Could not load job photos.') });
    });
    return () => { active = false; };
  }, [caseId, retryRead]);

  useEffect(() => {
    if (!caseId || !loaded || !first || failed) return;
    let active = true;
    setUpload({ caseId, id: first.id });
    void uploadJobPhoto(caseId, first.file, { taskId: first.taskId, questionId: first.questionId }).then(photo => {
      if (!active) return;
      setUpload(null);
      setRead(current => current?.caseId === caseId && !current.photos.some(item => item.id === photo.id)
        ? { ...current, photos: [...current.photos, photo] }
        : current);
      removeDraft(first.id);
    }).catch(error => {
      if (!active) return;
      setUpload(null);
      setUploadIssue({ caseId, id: first.id, error: photoError(error, 'Could not upload this photo.') });
    });
    return () => { active = false; };
  }, [caseId, loaded, first, failed, removeDraft]);

  async function remove(id: string) {
    if (draft.items.some(item => item.id === id)) {
      draft.remove(id);
      return;
    }
    if (!caseId || deleting) return;
    setDeleting(true);
    setDeleteIssue(null);
    try {
      await removeJobPhoto(caseId, id);
      setRead(current => current?.caseId === caseId
        ? { ...current, photos: current.photos.filter(photo => photo.id !== id) }
        : current);
    } catch (error) {
      setDeleteIssue({ caseId, error: photoError(error, 'Could not remove this photo.') });
    } finally {
      setDeleting(false);
    }
  }

  async function analyze(id: string, purpose: JobPhotoPurpose, questionId?: string) {
    if (!caseId || analysisInFlight.current) return;
    analysisInFlight.current = true;
    setAnalyzing({ caseId, id });
    setAnalysisIssue(null);
    try {
      const analysis = await analyzeJobPhoto(caseId, id, purpose, questionId);
      setRead(current => current?.caseId === caseId ? {
        ...current,
        photos: current.photos.map(photo => photo.id === id ? { ...photo, analysis } : photo),
      } : current);
    } catch (error) {
      setAnalysisIssue({ caseId, id, error: photoError(error, 'Could not review this photo. You can describe it in your reply.') });
    } finally {
      analysisInFlight.current = false;
      setAnalyzing(null);
    }
  }

  return {
    saved: saved?.photos ?? [],
    pendingPreviews: draft.previews,
    busy: Boolean(caseId && (!saved || upload?.caseId === caseId)) || deleting,
    error: saved?.error || failed?.error || (deleteIssue?.caseId === caseId ? deleteIssue?.error : undefined),
    onRetry: saved?.error ? () => { setRead(null); setRetryRead(value => value + 1); }
      : failed ? () => setUploadIssue(null) : undefined,
    add: (files: File[], context?: JobPhotoContext) => draft.add(files, context, jobPhotoLimit - (saved?.photos.length ?? 0)),
    remove,
    analyze,
    analyzingId: analyzing?.caseId === caseId ? analyzing?.id : undefined,
    analysisIssue: analysisIssue?.caseId === caseId ? analysisIssue : null,
    clearDraft: draft.clear,
  };
}
