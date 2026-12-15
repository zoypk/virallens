'use client';

import { ChevronLeft, ChevronRight, Download, FileText, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask } from 'pdfjs-dist';
import { citationResponseSchema, pageResponseSchema, type Citation } from '../../shared/api';
import { errorMessage, request } from '../api-client';

function PdfPage({ fileUrl, page, onPageCount }: { fileUrl: string; page: number; onPageCount: (count: number) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [renderError, setRenderError] = useState(false);
  const [renderedPage, setRenderedPage] = useState<number | null>(null);

  useEffect(() => {
    const abort = new AbortController();
    let task: PDFDocumentLoadingTask | undefined;

    async function load() {
      const [pdfjs, response] = await Promise.all([
        import('pdfjs-dist'),
        fetch(fileUrl, { signal: abort.signal, cache: 'no-store', credentials: 'same-origin' }),
      ]);
      if (!response.ok) throw new Error('PDF unavailable');
      const data = new Uint8Array(await response.arrayBuffer());
      if (abort.signal.aborted) return;
      pdfjs.GlobalWorkerOptions.workerSrc = new URL('pdfjs-dist/build/pdf.worker.min.mjs', import.meta.url).toString();
      task = pdfjs.getDocument({ data, enableXfa: false, useWasm: false, maxImageSize: 16_000_000, stopAtErrors: true });
      const value = await task.promise;
      if (!abort.signal.aborted) {
        setDocument(value);
        onPageCount(value.numPages);
      }
    }

    load().catch(() => { if (!abort.signal.aborted) setLoadError(true); });
    return () => {
      abort.abort();
      void task?.destroy().catch(() => {});
    };
  }, [fileUrl, onPageCount]);

  useEffect(() => {
    const target = canvas.current;
    if (!document || !target) return;
    let cancelled = false;
    let render: RenderTask | undefined;

    async function paint(document: PDFDocumentProxy, target: HTMLCanvasElement) {
      const [pdfPage, { AnnotationMode }] = await Promise.all([document.getPage(page), import('pdfjs-dist')]);
      if (cancelled) return;
      const size = pdfPage.getViewport({ scale: 1 });
      const viewport = pdfPage.getViewport({ scale: Math.min(2, 1000 / size.width, 1600 / size.height) });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      render = pdfPage.render({ canvas: target, viewport, annotationMode: AnnotationMode.DISABLE });
      await render.promise;
      if (!cancelled) {
        setRenderedPage(page);
        setRenderError(false);
      }
    }

    paint(document, target).catch(() => { if (!cancelled) setRenderError(true); });
    return () => {
      cancelled = true;
      render?.cancel();
    };
  }, [document, page]);

  const visible = renderedPage === page && !renderError;
  return (
    <div className="pdf-surface" aria-busy={!visible && !loadError && !renderError}>
      {loadError || renderError ? <p role="status">Could not show the PDF preview. Download the PDF to view the original page.</p>
        : !visible && <p role="status">Loading page {page}…</p>}
      <canvas ref={canvas} hidden={!visible} role="img" aria-label={`PDF page ${page}`} />
    </div>
  );
}

export function SourceViewer({ citationId, onClose }: { citationId: string; onClose: () => void }) {
  const [citation, setCitation] = useState<Citation | null>(null);
  const [page, setPage] = useState(0);
  const [pageText, setPageText] = useState<{ number: number; text: string } | null>(null);
  const [pageCount, setPageCount] = useState(0);
  const [error, setError] = useState('');
  const [pageError, setPageError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const close = useRef<HTMLButtonElement>(null);

  useEffect(() => { close.current?.focus(); }, []);

  useEffect(() => {
    const controller = new AbortController();
    request(`/api/citations/${citationId}`, citationResponseSchema, { signal: controller.signal }).then(({ citation }) => {
      if (controller.signal.aborted) return;
      setCitation(citation);
      setPage(citation.page);
      setError('');
    }).catch((error: unknown) => { if (!controller.signal.aborted) setError(errorMessage(error)); });
    return () => controller.abort();
  }, [attempt, citationId]);

  useEffect(() => {
    if (!citation || page === citation.page) return;
    const controller = new AbortController();
    request(`/api/documents/${citation.documentId}/pages/${page}?version=${citation.version}`, pageResponseSchema, { signal: controller.signal })
      .then(({ page: entry }) => {
        if (!controller.signal.aborted) setPageText({ number: entry.page, text: entry.text });
      }).catch((error: unknown) => { if (!controller.signal.aborted) setPageError(errorMessage(error)); });
    return () => controller.abort();
  }, [citation, page]);

  function move(delta: number) {
    setPageError('');
    setPage((current) => current + delta);
  }

  const fileUrl = citation ? `/api/documents/${citation.documentId}/file?version=${citation.version}` : '';
  return (
    <>
      <header className="source-header">
        <h2 id="source-heading"><FileText size={18} aria-hidden="true" /> Source</h2>
        <button className="icon-button" type="button" aria-label="Close source" onClick={onClose} ref={close}><X size={20} aria-hidden="true" /></button>
      </header>
      {error && <div className="source-scroll"><p className="notice danger" role="alert">{error}</p>
        <button className="button secondary" type="button" onClick={() => { setError(''); setAttempt((value) => value + 1); }}>Retry source</button></div>}
      {!error && !citation && <p className="source-scroll muted" role="status">Checking source…</p>}
      {citation && <div className="source-scroll">
        <div className="source-title"><h3>{citation.displayName}</h3><p>Version {citation.version} · Cited page {citation.page}</p></div>
        <div className="page-controls">
          <button className="icon-button" type="button" aria-label="Previous page" disabled={page <= 1} onClick={() => move(-1)}><ChevronLeft size={19} aria-hidden="true" /></button>
          <span aria-live="polite">Page {page}{pageCount > 0 && ` of ${pageCount}`}</span>
          <button className="icon-button" type="button" aria-label="Next page" disabled={page >= pageCount} onClick={() => move(1)}><ChevronRight size={19} aria-hidden="true" /></button>
        </div>
        <PdfPage fileUrl={fileUrl} page={page} onPageCount={setPageCount} />
        <div className="source-excerpt">
          <h3>{page === citation.page ? 'Cited excerpt' : 'Extracted page text'}</h3>
          {page === citation.page ? <blockquote>{citation.excerpt}</blockquote>
            : pageText?.number === page ? <p className="page-text">{pageText.text}</p>
              : <p role="status">{pageError || 'Loading page text…'}</p>}
        </div>
        <a className="button secondary source-download" href={fileUrl} download={citation.displayName}><Download size={16} aria-hidden="true" /> Download PDF</a>
      </div>}
    </>
  );
}
