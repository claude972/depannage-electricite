import type { CSSProperties } from "react";

/**
 * Illustration of `public/home/`: light WebP copies (480 and 960 px, scripts/photos-publiques.mjs)
 * with the original JPEG as fallback. `sizes` is the displayed width.
 * `srcSet`, `sizes` and `loading` come before `src`: React sets them in this order in the browser.
 */
export function PublicPhoto({ src, sizes, alt = "", width, height, eager = false, priority = false, style }: {
  src: string; sizes: string; alt?: string; width: number; height: number;
  /** Visible on arrival: not lazy. */ eager?: boolean; /** Main image of the screen. */ priority?: boolean;
  style?: CSSProperties;
}) {
  const base = src.replace(/\.jpg$/, "");
  return (
    <img srcSet={`${base}-480.webp 480w, ${base}-960.webp 960w`} sizes={sizes} loading={eager || priority ? undefined : "lazy"}
      fetchPriority={priority ? "high" : undefined} src={src} alt={alt} width={width} height={height} decoding="async" style={style} />
  );
}
