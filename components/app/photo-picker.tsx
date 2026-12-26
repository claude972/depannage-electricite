"use client";
// Photo button + thumbnail. The browser's own file field is hidden: it is emptied after each choice,
// so it would keep saying « Aucun fichier choisi » next to a photo that is attached.
import { useEffect, useId, useRef, useState } from "react";
import { PHOTO_TYPES } from "./api";

export function PhotoPicker({ label, hint, error, multiple = false, disabled = false, onFiles }: { label: string; hint?: string; error?: string; multiple?: boolean; disabled?: boolean; onFiles(files: File[]): void }) {
  const input = useRef<HTMLInputElement>(null);
  const id = useId();
  const describedBy = [hint ? `${id}-hint` : "", error ? `${id}-error` : ""].filter(Boolean).join(" ") || undefined;
  return (
    <div className={`field ${error ? "field-invalid" : ""}`} data-photo-picker="">
      <button type="button" className="button outline" style={{ alignSelf: "start", justifySelf: "start" }} disabled={disabled} aria-describedby={describedBy} onClick={() => input.current?.click()}>
        {label}
      </button>
      <input
        ref={input}
        type="file"
        aria-label={label}
        accept={PHOTO_TYPES.join(",")}
        multiple={multiple}
        disabled={disabled}
        hidden
        style={{ display: "none" }}
        onChange={(event) => {
          const files = Array.from(event.currentTarget.files ?? []);
          event.currentTarget.value = "";
          if (files.length) onFiles(files);
        }}
      />
      {hint && <small id={`${id}-hint`}>{hint}</small>}
      {error && <small className="field-error" id={`${id}-error`} role="alert">{error}</small>}
    </div>
  );
}

export function PhotoThumb({ file }: { file: File }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt="" width={48} height={48} style={{ width: 48, height: 48, objectFit: "cover", borderRadius: 6, flex: "none" }} /> : null;
}
