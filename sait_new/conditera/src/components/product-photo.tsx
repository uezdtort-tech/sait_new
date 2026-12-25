'use client';

// Фотография карточки (ТЗ §4.3): корректное состояние отсутствия/ошибки изображения.
// Пустой URL или ошибка загрузки → фирменная иллюстрация-заглушка вместо «сломанного» <img>.
import { useState } from 'react';

const FALLBACK = '/products/bento-malenkiy.svg';

export function ProductPhoto({ src, alt, className }: { src: string; alt: string; className?: string }) {
  const [failed, setFailed] = useState(false);
  const valid = src && src.startsWith('/');
  if (!valid || failed) {
    return (
      <span className={`flex items-center justify-center bg-powder-soft ${className ?? ''}`} aria-label={alt} role="img">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={FALLBACK} alt="" className="h-full w-full object-cover" loading="lazy" />
      </span>
    );
  }
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt={alt}
      className={className}
      loading="lazy"
      onError={() => setFailed(true)}
    />
  );
}
