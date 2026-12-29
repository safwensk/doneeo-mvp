import { useId, useRef, useState, type ChangeEvent } from "react";
import { ImagePlus, X } from "lucide-react";
import type { JobPhotoAnalysis } from "../../../lib/job-photos";
import photoStyles from "./job-photos.css?inline";

export type JobPhotoPreview = {
  id: string;
  src: string;
  name?: string;
  detail?: string;
  analysis?: JobPhotoAnalysis | null;
  analyze?: () => void;
  analyzing?: boolean;
  reviewError?: string;
};

type PhotoGalleryProps = {
  photos: readonly JobPhotoPreview[];
  onRemove?: (id: string) => void | Promise<void>;
  disabled?: boolean;
  label?: string;
};

export type PhotoPickerProps = PhotoGalleryProps & {
  onAdd: (files: File[]) => void | Promise<void>;
  onRetry?: () => void;
  limit?: number;
  maxBytes?: number;
  busy?: boolean;
  error?: string;
  hint?: string;
  request?: { label: string; guidance: string; onSkip: () => void };
};

const acceptedTypes = new Set(["image/jpeg", "image/png"]);
const bytesPerMb = 1024 * 1024;

function PhotoGrid({ photos, onRemove, disabled, label = "Request photos" }: PhotoGalleryProps) {
  if (!photos.length) return null;
  return (
    <ul className="doneeo-photo-grid" aria-label={label} role="list">
      {photos.map((photo, index) => {
        const name = photo.name || `Photo ${index + 1}`;
        return (
          <li className="doneeo-photo-tile" key={photo.id}>
            <div className="doneeo-photo-preview">
              <a href={photo.src} target="_blank" rel="noopener noreferrer" aria-label={`Open ${name} in a new tab`}>
                <img src={photo.src} alt={name} loading="lazy" decoding="async" />
              </a>
              {onRemove && (
                <button type="button" className="doneeo-photo-remove" aria-label={`Remove ${name}`} disabled={disabled}
                  onClick={() => void onRemove(photo.id)}>
                  <X size={17} aria-hidden="true" />
                </button>
              )}
            </div>
            {photo.detail && <p className="doneeo-photo-caption">{photo.detail}</p>}
          </li>
        );
      })}
    </ul>
  );
}

export function PhotoGallery(props: PhotoGalleryProps) {
  if (!props.photos.length) return null;
  return <><style>{photoStyles}</style><PhotoGrid {...props} /><PhotoInsights photos={props.photos} disabled={props.disabled} /></>;
}

function PhotoInsights({ photos, disabled }: Pick<PhotoGalleryProps, "photos" | "disabled">) {
  return photos.filter(photo => photo.analyze || photo.analysis || photo.analyzing).map(photo => (
    <div className="doneeo-photo-insight" key={photo.id}>
      <strong>{photo.analysis ? "What Doneeo sees" : photo.name || "Job photo"}</strong>
      {photo.analysis && <>
        <p>{photo.analysis.observation}</p>
        {photo.analysis.needsConfirmation && <p><strong>Please confirm:</strong> {photo.analysis.needsConfirmation}</p>}
      </>}
      {photo.analyzing && <p role="status">Doneeo is looking at this photo…</p>}
      {photo.reviewError && <p className="doneeo-photo-error" role="alert">{photo.reviewError}</p>}
      {photo.analyze && !photo.analysis && !photo.analyzing && <div className="doneeo-photo-controls">
        <button type="button" className="doneeo-photo-add" disabled={disabled} onClick={photo.analyze}>
          {photo.reviewError ? "Try photo analysis again" : "Ask Doneeo to look at this photo"}
        </button>
        <p className="doneeo-photo-hint">This sends the selected image to OpenAI for analysis.</p>
      </div>}
    </div>
  ));
}

export function PhotoPicker({ photos, onAdd, onRemove, onRetry, limit = 3, maxBytes = 2 * bytesPerMb,
  busy, disabled, error, label = "Add photos", hint, request }: PhotoPickerProps) {
  const hintId = useId();
  const errorId = useId();
  const input = useRef<HTMLInputElement>(null);
  const [working, setWorking] = useState<"adding" | "removing" | null>(null);
  const [localError, setLocalError] = useState("");
  const atLimit = photos.length >= limit;
  const processing = busy || Boolean(working);
  const unavailable = disabled || processing;
  const message = localError || error;
  const maxSize = `${Number((maxBytes / bytesPerMb).toFixed(2))} MB`;

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const files = Array.from(event.currentTarget.files ?? []);
    event.currentTarget.value = "";
    if (!files.length || unavailable) return;
    setLocalError("");
    if (photos.length + files.length > limit) {
      setLocalError(`You can add up to ${limit} photos. Remove a photo or choose fewer files.`);
      return;
    }
    if (files.some(file => !acceptedTypes.has(file.type) && (file.type !== "" || !/\.(?:jpe?g|png)$/i.test(file.name)))) {
      setLocalError("Choose a JPEG or PNG photo.");
      return;
    }
    if (files.some(file => file.size === 0 || file.size > maxBytes)) {
      setLocalError(`Choose photos that are readable and no larger than ${maxSize} each.`);
      return;
    }
    setWorking("adding");
    try {
      await onAdd(files);
    } catch (caught) {
      setLocalError(caught instanceof Error ? caught.message : "Could not add the photos. Please try again.");
    } finally {
      setWorking(null);
    }
  }

  async function remove(id: string) {
    if (!onRemove || unavailable) return;
    setLocalError("");
    setWorking("removing");
    try {
      await onRemove(id);
    } catch (caught) {
      setLocalError(caught instanceof Error ? caught.message : "Could not remove the photo. Please try again.");
    } finally {
      setWorking(null);
    }
  }

  return (
    <div className="doneeo-photo-picker">
      <style>{photoStyles}</style>
      {request && <div className="doneeo-photo-request">
        <p className="doneeo-photo-request-byline">Doneeo · Photo request</p>
        <strong>{request.label}</strong>
        <p>{request.guidance}</p>
      </div>}
      <PhotoGrid photos={photos} disabled={unavailable} onRemove={onRemove ? remove : undefined} />
      <div className="doneeo-photo-controls">
        <input ref={input} type="file" accept="image/jpeg,image/png,.jpg,.jpeg,.png" multiple hidden
          disabled={unavailable || atLimit} onChange={event => void choose(event)} />
        <button type="button" className="doneeo-photo-add" disabled={unavailable || atLimit}
          aria-describedby={message ? `${hintId} ${errorId}` : hintId} onClick={() => input.current?.click()}>
          <ImagePlus size={17} aria-hidden="true" />{request ? "Add requested photo" : label}
        </button>
        {request && <button type="button" className="doneeo-photo-add" onClick={request.onSkip}>Describe it instead</button>}
        <p id={hintId} className="doneeo-photo-hint">
          {hint && <span>{hint}</span>}
          <span>{photos.length} of {limit} photos · JPEG or PNG · {maxSize} each</span>
        </p>
      </div>
      <PhotoInsights photos={photos} disabled={unavailable || photos.some(photo => photo.analyzing)} />
      {processing && <p className="doneeo-photo-status" role="status">
        {working === "removing" ? "Removing photo…" : "Adding photos…"}
      </p>}
      {message && <p id={errorId} className="doneeo-photo-error" role="alert">{message}</p>}
      {error && !localError && onRetry && (
        <div><button type="button" className="doneeo-photo-add" disabled={unavailable} onClick={onRetry}>Retry photos</button></div>
      )}
    </div>
  );
}
