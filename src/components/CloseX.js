import React, { useId } from 'react';

// Botón único para cerrar ventanas. `inline` lo deja dentro de la cabecera en vez de fijarlo a la esquina.
export default function CloseX({ onClick, className = '', title = 'Cerrar', ariaLabel = 'Cerrar', inline = false }) {
  const gradientId = `closex_${useId().replace(/:/g, '')}`;
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      className={`${inline ? 'shrink-0' : 'absolute top-4 right-4 z-10'} inline-flex items-center justify-center w-10 h-10 rounded-full border border-gray-200 bg-white/80 text-gray-700 shadow-sm hover:bg-white focus:outline-none focus:ring-2 focus:ring-violet-300 ${className}`}
    >
      <svg width="22" height="22" viewBox="0 0 18 18" xmlns="http://www.w3.org/2000/svg" aria-hidden="true">
        <defs>
          <linearGradient id={gradientId} x1="0" y1="0" x2="18" y2="18" gradientUnits="userSpaceOnUse">
            <stop offset="0%" stopColor="#6366F1"/>
            <stop offset="100%" stopColor="#A855F7"/>
          </linearGradient>
        </defs>
        <path d="M2 2 L16 16" stroke={`url(#${gradientId})`} strokeWidth="2.5" strokeLinecap="round"/>
        <path d="M16 2 L2 16" stroke={`url(#${gradientId})`} strokeWidth="2.5" strokeLinecap="round"/>
      </svg>
    </button>
  );
}
