import React, { useEffect, useState } from 'react';
import { FiCopy, FiRefreshCw } from 'react-icons/fi';
import api from '../api';

const formatDate = new Intl.DateTimeFormat('es', {
  dateStyle: 'medium',
  timeStyle: 'short',
});

export default function TextVerified() {
  const [inbox, setInbox] = useState(null);
  const [error, setError] = useState('');
  const [refresh, setRefresh] = useState(0);
  const [copyStatus, setCopyStatus] = useState('');

  useEffect(() => {
    const controller = new AbortController();
    let timer;

    const loadMessages = async () => {
      let delay = 3_000;
      try {
        const nextInbox = await api.get('/textverified/messages', { signal: controller.signal });
        if (controller.signal.aborted) return;
        setInbox(nextInbox);
        setError('');
      } catch (err) {
        if (controller.signal.aborted) return;
        setError(err.data?.message || 'No se pudieron actualizar los mensajes.');
        if (err.status === 401 || err.status === 403 ||
          ['TEXTVERIFIED_NOT_CONFIGURED', 'TEXTVERIFIED_INVALID_CREDENTIALS'].includes(err.data?.code)) {
          setInbox(null);
          return;
        }
        delay = err.status === 429 ? 30_000 : 15_000;
      }
      timer = window.setTimeout(loadMessages, delay);
    };

    loadMessages();
    return () => {
      controller.abort();
      window.clearTimeout(timer);
    };
  }, [refresh]);

  const copy = async (message) => {
    try {
      await navigator.clipboard.writeText(message.parsedCode || message.smsContent);
      setCopyStatus(message.parsedCode ? 'Código copiado.' : 'Mensaje copiado.');
    } catch {
      setCopyStatus('No se pudo copiar. Puedes seleccionar el texto y copiarlo manualmente.');
    }
  };

  return (
    <div className="mx-auto max-w-3xl space-y-4 p-4 sm:p-6">
      <header className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <h1 className="text-2xl font-semibold text-slate-950">SMS de TextVerified</h1>
          {inbox && <p className="mt-1 text-sm text-slate-600">{inbox.number} · Actualización automática</p>}
        </div>
        <div className="flex flex-wrap items-center gap-3">
          <a href="https://app.textverified.com/rentals" target="_blank" rel="noreferrer" className="text-sm font-medium text-slate-700 underline">
            Abrir Rentals
          </a>
          <button type="button" className="ux-button flex items-center gap-2" onClick={() => setRefresh((value) => value + 1)}>
            <FiRefreshCw aria-hidden="true" /> Actualizar
          </button>
        </div>
      </header>

      <div role="status" className={copyStatus ? 'text-sm text-slate-700' : 'sr-only'}>{copyStatus}</div>
      {error && <p role="alert" className="rounded-lg bg-amber-50 p-3 text-sm text-amber-900">{error}</p>}
      {!inbox && !error && <p role="status" className="text-sm text-slate-600">Consultando mensajes…</p>}
      {inbox?.messages.length === 0 && !error && (
        <p role="status" className="rounded-xl border border-slate-200 bg-white p-5 text-sm text-slate-600">
          Esperando mensajes. Si tu línea usa activación manual, pulsa Wake en TextVerified antes de solicitar el SMS.
        </p>
      )}

      <ul className="space-y-3">
        {inbox?.messages.map((message) => (
          <li key={message.id} className="rounded-xl border border-slate-200 bg-white p-4">
            <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
              <span className="text-sm font-semibold text-slate-900">{message.from || 'Remitente desconocido'}</span>
              <time dateTime={message.createdAt} className="text-sm text-slate-600">{formatDate.format(new Date(message.createdAt))}</time>
            </div>
            <p className="mt-2 whitespace-pre-wrap break-words text-sm text-slate-700">
              {message.smsContent || (!message.parsedCode && 'Contenido no disponible.')}
            </p>
            {(message.parsedCode || message.smsContent) && (
              <div className="mt-3 flex flex-wrap items-center gap-3">
                {message.parsedCode && <span className="font-mono text-xl font-semibold text-slate-950">{message.parsedCode}</span>}
                <button type="button" className="ux-button flex items-center gap-2" onClick={() => copy(message)}>
                  <FiCopy aria-hidden="true" /> {message.parsedCode ? 'Copiar código' : 'Copiar mensaje'}
                </button>
              </div>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}
