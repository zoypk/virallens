'use client';

import { FileText, Files, LogOut, MessageSquare, Plus, RefreshCw, ShieldCheck, Trash2, Upload, X } from 'lucide-react';
import Link from 'next/link';
import { useState, type ReactNode, type RefObject } from 'react';
import type { Conversation, DocumentSummary, Job, Library } from '../../shared/api';
import { formatMiB } from '../api-client';
import { Brand } from '../brand';

const progressLabel: Record<Job['phase'], string> = {
  queued: 'Waiting to process', extracting: 'Reading pages', chunking: 'Preparing excerpts',
  embedding: 'Indexing excerpts', publishing: 'Publishing index', retry_wait: 'Waiting to retry',
  failed: 'Processing failed', cancelled: 'Processing cancelled', done: 'Index ready',
};

const jobMessages: Record<string, string> = {
  ENCRYPTED_PDF: 'This PDF is password-protected. Upload an unlocked copy.',
  INVALID_PDF: 'The PDF could not be read. Try exporting a fresh copy.',
  PDF_TOO_MANY_PAGES: 'This PDF exceeds the page limit.',
  PAGE_LIMIT_EXCEEDED: 'This PDF exceeds the page limit.',
  UNSUPPORTED_LAYOUT: 'This PDF could not be read reliably.',
  IMAGE_LIMIT_EXCEEDED: 'Export the PDF with smaller images, then use Replace.',
  OCR_FAILED: 'Scan processing failed or took too long. Try a shorter, sharper scan or add a text layer locally.',
  OCR_PAGE_LIMIT: 'This PDF has too many scan pages. Split it into smaller PDFs or add a text layer locally.',
  OCR_UNAVAILABLE: 'Built-in scan processing is unavailable. Add a text layer locally, then use Replace.',
  OCR_UNRELIABLE: 'ViralLens could not read this scan reliably. Try a clearer copy or add and verify a text layer locally.',
  AI_UNAVAILABLE: 'The AI service could not finish indexing this document.',
  AI_QUOTA_EXCEEDED: 'The AI service reached its quota. Try again later.',
};

function jobProgress(job: Job | null) {
  if (!job) return null;
  if (job.phase === 'embedding' && job.totalChunks !== null) return `${job.chunksDone} of ${job.totalChunks} excerpts indexed`;
  if (job.phase === 'extracting' && job.totalPages !== null) return `${job.pagesDone} of ${job.totalPages} pages read`;
  if (job.phase === 'extracting' && job.pagesDone > 0) return `${job.pagesDone} pages read`;
  return null;
}

export type Mutation = { kind: 'replace'; document: DocumentSummary } | { kind: 'delete'; document: DocumentSummary } | { kind: 'deleteChat'; conversation: Conversation };

export function LibraryPanel({ library, documents, chats, selectedId, nextCursor, busy, user, fileInput, notification, onClose, onUpload, onSelect,
  onNewChat, onMutate, onRetry, onMore, onLogout }: {
  library: Library | null;
  documents: DocumentSummary[];
  chats: Conversation[];
  selectedId: string | null;
  nextCursor: string | null;
  busy: boolean;
  user: { name: string; email: string };
  fileInput: RefObject<HTMLInputElement | null>;
  notification?: ReactNode;
  onClose?: () => void;
  onUpload: (file: File) => void;
  onSelect: (id: string) => void;
  onNewChat: () => void;
  onMutate: (mutation: Mutation) => void;
  onRetry: (id: string) => void;
  onMore: () => void;
  onLogout: () => void;
}) {
  const [dragging, setDragging] = useState(false);
  const [uploadError, setUploadError] = useState('');
  const uploadDisabled = busy || !library || !library.aiConfigured;
  return (
    <>
      <header className="library-header">
        <Brand href="/app/" />
        {onClose && <button className="icon-button" type="button" onClick={onClose} aria-label="Close library"><X size={20} aria-hidden="true" /></button>}
      </header>
      <div className="library-scroll">
        {notification}
        <section aria-labelledby="documents-heading">
          <div className="section-heading">
            <h2 id="documents-heading"><Files size={16} aria-hidden="true" /> Documents</h2>
            {library && <span title="Documents used / account limit">{library.usage.documents} / {library.limits.maxDocumentsPerUser}</span>}
          </div>
          <div className={dragging ? 'upload-zone dragging' : 'upload-zone'}
            onDragOver={(event) => { event.preventDefault(); if (!uploadDisabled) setDragging(true); }}
            onDragLeave={(event) => {
              if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
            }}
            onDrop={(event) => {
              event.preventDefault();
              setDragging(false);
              if (uploadDisabled || !event.dataTransfer.files.length) return;
              if (event.dataTransfer.files.length > 1) {
                setUploadError('Drop one PDF at a time.');
                return;
              }
              setUploadError('');
              onUpload(event.dataTransfer.files[0]);
            }}>
            <input id="upload-pdf" ref={fileInput} className="sr-only" tabIndex={-1} title="Upload PDF" type="file" aria-label="Upload PDF"
              aria-describedby="upload-limits" accept="application/pdf,.pdf" disabled={uploadDisabled}
              onChange={(event) => {
                const file = event.currentTarget.files?.[0];
                event.currentTarget.value = '';
                if (file) { setUploadError(''); onUpload(file); }
              }} />
            <button type="button" className="upload-button" disabled={uploadDisabled} onClick={() => fileInput.current?.click()}>
              <Upload size={16} aria-hidden="true" /> Choose PDF
            </button>
            <p>or drop a PDF here</p>
          </div>
          <p id="upload-limits" className="upload-limits">
            {library && `${formatMiB(library.limits.maxUploadBytes)} and ${library.limits.maxPdfPages} pages per PDF. `}
            {library?.limits.maxOcrPages
              ? `Built-in OCR reads up to ${library.limits.maxOcrPages} clear English scan pages per PDF.`
              : 'Add a text layer to scanned pages before upload.'}
          </p>
          {uploadError && <p role="alert" className="notice danger">{uploadError}</p>}
          {library && !library.aiConfigured && <p className="notice warning">The operator needs to connect Cloudflare Workers AI before indexing or chat can run.</p>}
          {documents.length > 0 && <ul className="document-list" aria-label="Your documents">
            {documents.map((document) => {
              const { job } = document;
              const status = document.status;
              const ongoing = status === 'processing' || status === 'updating';
              const errorCode = job?.errorCode;
              const needsOcr = errorCode === 'NEEDS_OCR';
              const failureMessage = needsOcr
                ? `${document.warnings[0] ?? 'This PDF needs OCR.'} Run OCR locally, check that you can select the text, then use Replace.`
                : (errorCode && jobMessages[errorCode]) || 'This document could not be processed. Try another PDF.';
              return (
                <li className="document-row" key={document.id}>
                  <div className="document-top"><span className="doc-tile"><FileText size={17} aria-hidden="true" /></span>
                    <div className="document-ident">
                      <p className="truncate" title={document.displayName}>{document.displayName}</p>
                      <p className="doc-meta">Version {document.version}{document.pageCount ? ` · ${document.pageCount} ${document.pageCount === 1 ? 'page' : 'pages'}` : ''}</p>
                    </div>
                  </div>
                  <div className="document-status" role="status">
                    <span className={`status-chip ${status}`}><span />{status[0].toUpperCase() + status.slice(1)}</span>
                    {ongoing && job && <p>{progressLabel[job.phase]}{jobProgress(job) && ` · ${jobProgress(job)}`}</p>}
                    {status === 'failed' && <p className="field-error">
                      {!needsOcr && document.warnings[0] && `${document.warnings[0]} `}{failureMessage}
                    </p>}
                    {status !== 'failed' && document.warnings.map((warning) => <p className="doc-warning" key={warning}>{warning}</p>)}
                  </div>
                  <div className="doc-actions">
                    {status === 'failed' && job?.retryable && <button type="button" disabled={uploadDisabled} onClick={() => onRetry(document.id)}><RefreshCw size={13} aria-hidden="true" /> Retry</button>}
                    <button type="button" disabled={uploadDisabled} aria-label={`Replace ${document.displayName}`} onClick={() => onMutate({ kind: 'replace', document })}><RefreshCw size={13} aria-hidden="true" /> Replace</button>
                    <button type="button" disabled={busy} aria-label={`Delete ${document.displayName}`} onClick={() => onMutate({ kind: 'delete', document })}><Trash2 size={13} aria-hidden="true" /> Delete</button>
                  </div>
                </li>
              );
            })}
          </ul>}
        </section>
        <section className="conversation-section" aria-labelledby="conversations-heading">
          <div className="section-heading">
            <h2 id="conversations-heading"><MessageSquare size={16} aria-hidden="true" /> Conversations</h2>
            <button className="icon-button" type="button" aria-label="New conversation" title="New conversation" onClick={onNewChat}><Plus size={18} aria-hidden="true" /></button>
          </div>
          {chats.length ? <ul className="conversation-list">
            {chats.map((conversation) => <li key={conversation.id} data-active={conversation.id === selectedId}>
              <button type="button" className="conversation-link" aria-current={conversation.id === selectedId ? 'true' : undefined}
                title={conversation.title} onClick={() => onSelect(conversation.id)}>{conversation.title}</button>
              <button className="icon-button" type="button" aria-label={`Delete conversation: ${conversation.title}`}
                disabled={busy} title="Delete conversation" onClick={() => onMutate({ kind: 'deleteChat', conversation })}><Trash2 size={15} aria-hidden="true" /></button>
            </li>)}
          </ul> : <p className="quiet-copy">Your chats will appear here.</p>}
          {nextCursor && <button type="button" className="quiet-button" onClick={onMore}>Load more conversations</button>}
        </section>
      </div>
      <footer className="library-footer">
        <Link href="/privacy" className="library-privacy"><ShieldCheck size={15} aria-hidden="true" /> Privacy &amp; data use</Link>
        <div className="account-row">
          <span aria-hidden="true" className="avatar">{Array.from(user.name.trim() || user.email)[0]?.toUpperCase()}</span>
          <div className="min-w-0"><strong className="block truncate">{user.name}</strong><span className="block truncate" title={user.email}>{user.email}</span></div>
          <button className="icon-button" type="button" title="Log out" aria-label="Log out" onClick={onLogout}><LogOut size={17} aria-hidden="true" /></button>
        </div>
      </footer>
    </>
  );
}
