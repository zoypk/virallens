'use client';

import { ChevronLeft, ChevronRight, Download, FileText, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import type { PDFDocumentLoadingTask, PDFDocumentProxy, RenderTask, TextLayer } from 'pdfjs-dist';
import type { TextContent } from 'pdfjs-dist/types/src/display/api';
import { citationResponseSchema, pageResponseSchema, type Citation } from '../../shared/api';
import { errorMessage, request } from '../api-client';

function findQuote({ items }: TextContent, excerpt: string) {
  const normalize = (value: string) => value.replace(/\s+/gu, ' ');
  const quote = normalize(excerpt.trim());
  if (!quote) return;

  const runs = items.filter((item) => 'str' in item);
  const pageText = normalize(runs.map(({ str, hasEOL }) => str + (hasEOL ? '\n' : '')).join(''));
  const separated = normalize(runs.map(({ str }) => str).join(' '));
  const start = pageText.indexOf(quote);
  const separatedStart = separated.indexOf(quote);
  if (start < 0 || pageText.indexOf(quote, start + 1) >= 0 ||
      separatedStart < 0 || separated.indexOf(quote, separatedStart + 1) >= 0) return;

  const word = '[\\p{L}\\p{N}\\p{M}]';
  const escaped = quote.split(' ').map((part) => part.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('\\s+');
  const prefix = /^\d/u.test(quote) ? `(?<!${word}|[+−-]\\s*[$€£]?\\s*|\\d[.,])` : `(?<!${word})`;
  const suffix = /\d$/u.test(quote) ? `(?!${word}|[.,]\\d)` : `(?!${word})`;
  const pattern = new RegExp(prefix + escaped + suffix, 'u');
  if (pattern.exec(pageText)?.index !== start) return;

  // shortcut: match within one horizontal text run, until stored evidence maps back to PDF text ranges.
  for (const item of runs) {
    const match = pattern.exec(item.str);
    if (match && item.dir === 'ltr' && item.transform[0] > 0 && item.transform[3] > 0 &&
        item.transform[1] === 0 && item.transform[2] === 0) {
      return { item, start: match.index, end: match.index + match[0].length };
    }
  }
}

function PdfPage({ fileUrl, page, excerpt, onPageCount }: {
  fileUrl: string; page: number; excerpt?: string; onPageCount: (count: number) => void;
}) {
  const [document, setDocument] = useState<PDFDocumentProxy | null>(null);
  const [loadError, setLoadError] = useState(false);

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

  if (document) return <PdfCanvas key={page} document={document} page={page} excerpt={excerpt} />;
  return <div className="pdf-surface" aria-busy={!loadError}>
    <p role="status">{loadError ? 'Could not show the PDF preview. Download the PDF to view the original page.' : `Loading page ${page}…`}</p>
  </div>;
}

function PdfCanvas({ document, page, excerpt }: { document: PDFDocumentProxy; page: number; excerpt?: string }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const measure = useRef<HTMLDivElement>(null);
  const [rendered, setRendered] = useState(false);
  const [renderError, setRenderError] = useState(false);
  type Highlight = { left: number; top: number; width: number; height: number };
  const [highlight, setHighlight] = useState<Highlight | null>();

  useEffect(() => {
    const target = canvas.current;
    const container = measure.current;
    if (!target || !container) return;
    let cancelled = false;
    let render: RenderTask | undefined;
    let layer: TextLayer | undefined;

    async function paint(target: HTMLCanvasElement, container: HTMLDivElement) {
      const [pdfPage, { AnnotationMode, TextLayer }] = await Promise.all([document.getPage(page), import('pdfjs-dist')]);
      if (cancelled) return;
      const size = pdfPage.getViewport({ scale: 1 });
      const viewport = pdfPage.getViewport({ scale: Math.min(2, 1000 / size.width, 1600 / size.height) });
      target.width = Math.ceil(viewport.width);
      target.height = Math.ceil(viewport.height);
      render = pdfPage.render({ canvas: target, viewport, annotationMode: AnnotationMode.DISABLE });
      await render.promise;
      if (cancelled) return;
      setRendered(true);
      if (!excerpt) return;

      let position: Highlight | null = null;
      try {
        const content = await pdfPage.getTextContent();
        if (cancelled) return;
        const match = findQuote(content, excerpt);
        if (!match) return;
        container.style.setProperty('--pdf-text-scale', String(viewport.scale * viewport.userUnit));
        layer = new TextLayer({ textContentSource: { ...content, items: [match.item] }, container, viewport });
        await layer.render();
        if (cancelled) return;

        const text = layer.textDivs[0]?.firstChild;
        if (!text) return;
        const range = container.ownerDocument.createRange();
        range.setStart(text, match.start);
        range.setEnd(text, match.end);
        const box = range.getBoundingClientRect();
        const origin = container.getBoundingClientRect();
        const left = box.left - origin.left;
        const top = box.top - origin.top;
        if (box.width > 0 && box.height > 0 && left >= 0 && top >= 0 &&
            left + box.width <= target.width && top + box.height <= target.height) {
          position = { left: left / target.width, top: top / target.height,
            width: box.width / target.width, height: box.height / target.height };
        }
      } catch {
        // Keep the rendered canvas and excerpt if measuring the text fails.
      } finally {
        container.replaceChildren();
        if (!cancelled) setHighlight(position);
      }
    }

    paint(target, container).catch(() => { if (!cancelled) setRenderError(true); });
    return () => {
      cancelled = true;
      render?.cancel();
      layer?.cancel();
    };
  }, [document, excerpt, page]);

  return (
    <div className="pdf-surface" aria-busy={!rendered && !renderError}>
      {renderError ? <p role="status">Could not show the PDF preview. Download the PDF to view the original page.</p>
        : !rendered && <p role="status">Loading page {page}…</p>}
      <div className="pdf-page" hidden={!rendered}>
        <canvas ref={canvas} role="img" aria-label={`PDF page ${page}`} />
        {highlight && <span className="pdf-highlight" aria-hidden="true" style={{ left: `${100 * highlight.left}%`,
          top: `${100 * highlight.top}%`, width: `${100 * highlight.width}%`, height: `${100 * highlight.height}%` }} />}
      </div>
      <div ref={measure} className="pdf-quote-measure" aria-hidden="true" />
      {excerpt && highlight !== undefined && <p role="status">{highlight ? 'Cited excerpt highlighted on the page.' : 'See the cited excerpt below. No exact location could be highlighted.'}</p>}
    </div>
  );
}

export function SourceViewer({ citationId, onClose }: { citationId: string; onClose: () => void }) {
  const [citation, setCitation] = useState<Citation | null>(null);
  const [page, setPage] = useState(0);
  const [pageText, setPageText] = useState<{ number: number; text: string; ocr: boolean } | null>(null);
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
        if (!controller.signal.aborted) setPageText({ number: entry.page, text: entry.text, ocr: entry.ocr });
      }).catch((error: unknown) => { if (!controller.signal.aborted) setPageError(errorMessage(error)); });
    return () => controller.abort();
  }, [citation, page]);

  function move(delta: number) {
    setPageError('');
    setPage((current) => current + delta);
  }

  const fileUrl = citation ? `/api/documents/${citation.documentId}/file?version=${citation.version}` : '';
  const citedPage = page === citation?.page;
  const ocr = citedPage ? citation?.ocr : pageText?.number === page && pageText.ocr;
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
        <PdfPage fileUrl={fileUrl} page={page} excerpt={citedPage && !ocr ? citation.excerpt : undefined} onPageCount={setPageCount} />
        <div className="source-excerpt">
          <h3>{citedPage ? (ocr ? 'OCR-transcribed excerpt' : 'Cited excerpt') : (ocr ? 'OCR-transcribed page text' : 'Extracted page text')}</h3>
          {ocr && <p>Check this transcription against the original scan.</p>}
          {citedPage ? <blockquote>{citation.excerpt}</blockquote>
            : pageText?.number === page ? <p className="page-text">{pageText.text}</p>
              : <p role="status">{pageError || 'Loading page text…'}</p>}
        </div>
        <a className="button secondary source-download" href={fileUrl} download={citation.displayName}><Download size={16} aria-hidden="true" /> Download PDF</a>
      </div>}
    </>
  );
}
