import { useEffect, useState } from 'react';
import { apiFetch } from '../lib/api';

export default function AuthenticatedImage({ src, alt, className = '' }) {
  const [imageState, setImageState] = useState({ src: '', url: '', error: '' });

  useEffect(() => {
    let active = true;
    let objectUrl = '';
    if (!src) return undefined;
    apiFetch(src)
      .then((response) => response.blob())
      .then((blob) => {
        if (active) {
          objectUrl = URL.createObjectURL(blob);
          setImageState({ src, url: objectUrl, error: '' });
        }
      })
      .catch((requestError) => {
        if (active) setImageState({ src, url: '', error: requestError.message });
      });
    return () => {
      active = false;
      if (objectUrl) URL.revokeObjectURL(objectUrl);
    };
  }, [src]);

  if (imageState.src !== src || (!imageState.url && !imageState.error)) return <span className={`portal-thumbnail-loading ${className}`} aria-label="Loading image preview" />;
  if (imageState.error) return <span className={`portal-thumbnail-error ${className}`} role="img" aria-label={`${alt}: failed to load`}>Image unavailable</span>;
  return <img className={className} src={imageState.url} alt={alt} />;
}
