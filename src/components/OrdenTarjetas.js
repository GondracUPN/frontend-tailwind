import React, { useId, useLayoutEffect, useRef, useState } from 'react';
import { FiMenu } from 'react-icons/fi';

export const CARD_GRID_CLASS = 'grid gap-3 sm:grid-cols-2 lg:grid-cols-3';

const EASE = 'cubic-bezier(.2, .8, .2, 1)';
const SWAP_MS = 200; // tarjeta que cambia de lugar
const DROP_MS = 220; // tarjeta que se suelta en su sitio

const reducedMotion = () => typeof window !== 'undefined'
  && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;

// Intercambia `id` con `targetId`; las demás tarjetas no se mueven
// (misma regla que moveCard del panel).
function swapOrder(ids, id, targetId) {
  const from = ids.indexOf(id);
  const to = ids.indexOf(targetId);
  if (from < 0 || to < 0 || from === to) return ids;
  const next = [...ids];
  [next[from], next[to]] = [next[to], next[from]];
  return next;
}

export default function OrdenTarjetas({ cards, onMove, onDone }) {
  const listRef = useRef(null);
  const slotRefs = useRef(new Map()); // <li>: hueco fijo de la grilla
  const cardRefs = useRef(new Map()); // <button>: lo que se anima
  const visualRects = useRef(null); // posición visible de cada tarjeta justo antes de cambiar el destino
  const drag = useRef(null);
  const frame = useRef(0);
  const [dragging, setDragging] = useState(null);
  const [target, setTargetState] = useState(null); // tarjeta con la que se intercambiaría
  const targetRef = useRef(null); // copia actual para los eventos del mouse
  const setTarget = (value) => { targetRef.current = value; setTargetState(value); };
  const instructionsId = useId();

  const ids = cards.map((card) => String(card.id));
  const order = dragging && target ? swapOrder(ids, dragging, target) : ids;
  const byId = new Map(cards.map((card) => [String(card.id), card]));

  // Coloca la tarjeta arrastrada bajo el puntero, relativa a su hueco actual.
  // Solo usa transform (sin transición) para que siga al mouse sin retraso.
  const followPointer = () => {
    const d = drag.current;
    const slot = d && slotRefs.current.get(d.id);
    const card = d && cardRefs.current.get(d.id);
    if (!slot || !card) return;
    const rect = slot.getBoundingClientRect();
    card.style.transition = 'none';
    card.style.transform = `translate3d(${d.x - d.grabX - rect.left}px, ${d.y - d.grabY - rect.top}px, 0) rotate(1.5deg) scale(1.04)`;
  };

  // FLIP: la tarjeta desplazada parte de donde se veía y se desliza a su
  // nuevo hueco; si estaba a medio camino, continúa desde ahí sin saltos.
  useLayoutEffect(() => {
    const before = visualRects.current;
    visualRects.current = null;
    if (before && !reducedMotion()) {
      slotRefs.current.forEach((slot, id) => {
        const card = cardRefs.current.get(id);
        const prev = before.get(id);
        if (!card || !prev || id === drag.current?.id) return;
        const rect = slot.getBoundingClientRect();
        const dx = prev.left - rect.left;
        const dy = prev.top - rect.top;
        if (Math.abs(dx) < 1 && Math.abs(dy) < 1) return;
        card.style.transition = 'none';
        card.style.transform = `translate3d(${dx}px, ${dy}px, 0)`;
        void card.offsetWidth;
        card.style.transition = `transform ${SWAP_MS}ms ${EASE}`;
        card.style.transform = '';
      });
    }
    followPointer();
  }, [order.join('|')]); // eslint-disable-line react-hooks/exhaustive-deps

  const snapshotVisualRects = () => {
    const rects = new Map();
    cardRefs.current.forEach((card, id) => rects.set(id, card.getBoundingClientRect()));
    visualRects.current = rects;
  };

  // Hueco bajo el puntero -> tarjeta original de ese hueco. Sobre su hueco
  // de origen no intercambia nada. Es estable: no oscila al mover el mouse.
  const targetAt = (x, y) => {
    const slot = document.elementFromPoint(x, y)?.closest('[data-card-order-slot]');
    if (!slot || !listRef.current.contains(slot)) return undefined; // fuera: mantener
    const original = ids[Number(slot.dataset.cardOrderSlot)];
    return original === drag.current.id ? null : original;
  };

  const startDrag = (event, id) => {
    if (event.button !== 0 || drag.current || cards.length < 2) return;
    event.preventDefault();
    const rect = cardRefs.current.get(id).getBoundingClientRect();
    drag.current = {
      id, pointerId: event.pointerId, x: event.clientX, y: event.clientY,
      grabX: event.clientX - rect.left, grabY: event.clientY - rect.top,
    };
    listRef.current.setPointerCapture(event.pointerId);
    setDragging(id);
  };

  const moveDrag = (event) => {
    const d = drag.current;
    if (d?.pointerId !== event.pointerId) return;
    d.x = event.clientX;
    d.y = event.clientY;
    // Una actualización por cuadro de pantalla, aunque el mouse envíe más eventos.
    if (frame.current) return;
    frame.current = requestAnimationFrame(() => {
      frame.current = 0;
      if (!drag.current) return;
      followPointer();
      const next = targetAt(d.x, d.y);
      if (next !== undefined && next !== targetRef.current) {
        snapshotVisualRects();
        setTarget(next);
      }
    });
  };

  const finishDrag = (event, dropped) => {
    const d = drag.current;
    if (!d || d.pointerId !== event.pointerId) return;
    // Si se suelta antes del siguiente cuadro, usa la posición final del puntero.
    if (frame.current) {
      cancelAnimationFrame(frame.current);
      frame.current = 0;
      if (dropped) {
        const last = targetAt(event.clientX ?? d.x, event.clientY ?? d.y);
        if (last !== undefined) targetRef.current = last;
      }
    }
    drag.current = null;
    const card = cardRefs.current.get(d.id);
    // La tarjeta "aterriza" suavemente en su hueco.
    if (card) {
      card.style.transition = reducedMotion() ? 'none' : `transform ${DROP_MS}ms ${EASE}`;
      card.style.transform = '';
    }
    const swapWith = targetRef.current;
    if (!dropped && swapWith) snapshotVisualRects(); // al cancelar, la otra vuelve deslizándose
    setDragging(null);
    setTarget(null);
    if (dropped && swapWith) onMove(d.id, swapWith);
  };

  const moveWithKeyboard = (event, index) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const other = order[index + (event.key === 'ArrowLeft' ? -1 : 1)];
    if (other) onMove(order[index], other);
  };

  return (
    <div>
      <p id={instructionsId} className="mt-1 text-sm text-gray-600">
        {cards.length > 1 ? 'Arrastra una tarjeta sobre otra para intercambiarlas.' : 'Agrega al menos dos tarjetas para cambiar el orden.'}
        {cards.length > 1 && <span className="sr-only">Con el teclado, usa las flechas izquierda y derecha sobre una tarjeta.</span>}
      </p>
      <ul ref={listRef} aria-label="Orden de tarjetas" aria-describedby={instructionsId} className={`mt-4 ${CARD_GRID_CLASS}`}
        onPointerMove={moveDrag}
        onPointerUp={(event) => finishDrag(event, true)}
        onPointerCancel={(event) => finishDrag(event, false)}
        onLostPointerCapture={(event) => {
          if (event.target === event.currentTarget) finishDrag(event, false);
        }}>
        {order.map((id, index) => {
          const isDragging = dragging === id;
          const isTarget = dragging && target === id;
          return (
            <li key={id} data-card-order-slot={index} className="relative"
              ref={(el) => { if (el) slotRefs.current.set(id, el); else slotRefs.current.delete(id); }}>
              {isDragging && <div aria-hidden="true" className="absolute inset-0 rounded-xl border-2 border-dashed border-indigo-300 bg-indigo-50/60" />}
              <button type="button" aria-keyshortcuts="ArrowLeft ArrowRight" autoFocus={index === 0}
                ref={(el) => { if (el) cardRefs.current.set(id, el); else cardRefs.current.delete(id); }}
                className={`relative flex h-full min-h-14 w-full touch-none select-none items-center gap-2 rounded-xl p-4 text-left text-sm ring-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-indigo-400 ${
                  isDragging
                    ? 'pointer-events-none z-20 cursor-grabbing bg-white text-gray-800 shadow-xl ring-2 ring-indigo-400'
                    : isTarget
                      ? 'bg-indigo-50 text-gray-700 ring-indigo-300'
                      : `bg-white text-gray-600 ring-gray-200 ${dragging ? 'cursor-grabbing' : 'cursor-grab hover:ring-indigo-200'}`
                }`}
                onPointerDown={(event) => startDrag(event, id)} onKeyDown={(event) => moveWithKeyboard(event, index)}>
                <FiMenu aria-hidden="true" className={`shrink-0 ${isDragging ? 'text-indigo-500' : 'text-gray-500'}`} />
                <span className="min-w-0 break-words">{byId.get(id)?.name}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex justify-end">
        <button type="button" className="rounded-lg bg-indigo-600 px-4 py-2 text-sm font-medium text-white hover:bg-indigo-700"
          onClick={onDone}>Listo</button>
      </div>
    </div>
  );
}
