'use client';

import { ArrowUp, ChevronDown, FileSearch, Files, LockKeyhole, MessageSquare, PanelLeft, Plus, Search, Upload } from 'lucide-react';
import Link from 'next/link';
import { useEffect, useRef, type ReactNode } from 'react';
import type { Answer, Conversation, DocumentSummary, Message, Scope } from '../../shared/api';

function AnswerText({ answer, onCitation }: { answer: Answer; onCitation: (id: string) => void }) {
  if (answer.status === 'abstained') return (
    <div className="abstention"><Search aria-hidden="true" size={19} /><div><strong>I couldn’t find enough supported evidence.</strong>
      <p>Try a more specific question or include another relevant PDF in a new conversation.</p></div></div>
  );

  return (
    <>
      {answer.status === 'conflict' && <p className="notice warning">The documents give conflicting information.</p>}
      <ul className="answer-claims">
        {answer.claims.map((claim, claimIndex) => <li key={claimIndex}>
          <p>{claim.text}</p>
          <div className="citation-list">
            {claim.citationIds.map((id) => {
              const index = answer.citations.findIndex((citation) => citation.id === id);
              const citation = answer.citations[index];
              if (!citation) return null;
              return <button key={id} className="citation-button" type="button" onClick={() => onCitation(id)}
                aria-label={`Source ${index + 1}: ${citation.displayName}, page ${citation.page}`}>
                <span className="citation-number">{index + 1}</span><span className="truncate">{citation.displayName}</span><span className="citation-page">p. {citation.page}</span>
              </button>;
            })}
          </div>
        </li>)}
      </ul>
    </>
  );
}

export function Chat({ documents, conversation, messages, pending, loadingChat, draft, scope, canAsk, uploadBusy, error, onRetry, onDraft, onScope,
  onSend, onNewChat, onUpload, onSample, onLibrary, onCitation }: {
  documents: DocumentSummary[];
  conversation: Conversation | null;
  messages: Message[];
  pending: string | null;
  loadingChat: boolean;
  draft: string;
  scope: Scope;
  canAsk: boolean;
  uploadBusy: boolean;
  error: ReactNode;
  onRetry?: () => void;
  onDraft: (draft: string) => void;
  onScope: (scope: Scope) => void;
  onSend: () => void;
  onNewChat: () => void;
  onUpload?: () => void;
  onSample?: () => void;
  onLibrary: () => void;
  onCitation: (id: string) => void;
}) {
  const scroller = useRef<HTMLDivElement>(null);
  const ready = documents.filter(({ status }) => status === 'ready');
  const activeScope = conversation?.scope ?? scope;
  const scopedDocuments = activeScope === 'all' ? documents : documents.filter(({ id }) => activeScope.includes(id));
  const scopeIndexing = scopedDocuments.some(({ status }) => status === 'processing' || status === 'updating');
  const scopeHasWarnings = scopedDocuments.some(({ status, warnings }) => status === 'ready' && warnings.length > 0);
  const scopeTitle = activeScope === 'all' ? 'All ready documents' : `${activeScope.length} selected ${activeScope.length === 1 ? 'PDF' : 'PDFs'}`;
  const hasChatContent = !!(messages.length || pending || loadingChat || error);

  useEffect(() => {
    if (scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [messages, pending]);

  return (
    <main className="chat-main" id="main-content" tabIndex={-1}>
      <header className="workspace-header">
        <div className="min-w-0 flex items-center gap-3">
          <button type="button" className="icon-button mobile-library-trigger" aria-label="Open library" onClick={onLibrary}><PanelLeft size={21} aria-hidden="true" /></button>
          <div className="workspace-heading min-w-0"><span className="workspace-section">Workspace</span><span aria-hidden="true">/</span><strong className="truncate">Document chat</strong></div>
        </div>
        <button type="button" className="button secondary header-new" onClick={onNewChat}><Plus size={17} aria-hidden="true" /> New chat</button>
      </header>

      <div className="chat-scroll" ref={scroller}>
        <div className="chat-inner">
          {!hasChatContent ? <div className="welcome">
            <div className="welcome-icon" aria-hidden="true"><FileSearch size={29} strokeWidth={1.6} /></div>
            <h1 className="display">{ready.length ? 'Ask your documents.' : 'Answers start with a PDF.'}</h1>
            <p>{ready.length ? 'Find a detail, compare documents, or check an answer against the original page.'
              : 'Add a PDF to your library, then ask a question and follow the answer back to its source.'}</p>
            {ready.length === 0 && onUpload && <div className="mt-5 flex flex-wrap justify-center gap-2">
              <button className="button primary" type="button" disabled={uploadBusy} onClick={onUpload}><Upload size={16} aria-hidden="true" /> Add a PDF</button>
              {documents.length === 0 && onSample && <button className="button secondary" type="button" disabled={uploadBusy} onClick={onSample}>Upload sample PDF</button>}
            </div>}
            {documents.length === 0 && <p><Link href="/review" className="text-link min-h-11">Review guide and downloads</Link></p>}
            {ready.length > 0 && !conversation && <div className="starter-questions" aria-label="Example questions">
              {['What are the key findings?', 'What dates or deadlines are mentioned?'].map((text) => (
                <button key={text} className="button secondary" type="button" onClick={() => onDraft(text)}><MessageSquare size={15} aria-hidden="true" />{text}</button>
              ))}
            </div>}
          </div> : <div className="transcript" role="log" aria-label="Conversation" aria-live="polite">
            {conversation && <h1 className="chat-title" title={conversation.title}>{conversation.title}</h1>}
            {loadingChat && <p className="muted" role="status">Loading conversation…</p>}
            {messages.map((message) => message.role === 'user'
              ? <div key={message.id} className="question" aria-label="Your question">{message.text}</div>
              : <div key={message.id} className="answer"><p className="answer-author"><FileSearch size={17} aria-hidden="true" /> ViralLens</p>
                <AnswerText answer={message.answer} onCitation={onCitation} /></div>)}
            {pending && <><div className="question" aria-label="Your question">{pending}</div>
              <p className="answer-author pending" role="status"><Search size={17} aria-hidden="true" /> Checking the documents…</p></>}
            {error && <div className="notice danger" role="alert">{error}
              {onRetry && <button type="button" className="button secondary retry-question" onClick={onRetry}>Retry question</button>}
            </div>}
          </div>}
        </div>
      </div>

      <div className="composer-area">
        <div className="chat-inner">
          <div role="status" aria-atomic="true">
            {(scopeIndexing || scopeHasWarnings) && <div className="notice warning mb-2">
              {scopeIndexing && <p>{activeScope === 'all'
                ? 'Only ready PDFs are searched while other PDFs in this scope are indexing.'
                : 'Wait for the selected PDFs to finish indexing before asking.'}</p>}
              {scopeHasWarnings && <p>Extraction warnings in this scope mean some content may be missing.</p>}
              <p>Check the document library for details.</p>
            </div>}
          </div>
          <form className="composer" onSubmit={(event) => { event.preventDefault(); if (canAsk && draft.trim()) onSend(); }}>
            <label htmlFor="question" className="sr-only">Ask a question</label>
            <textarea id="question" rows={2} maxLength={1000} placeholder="Ask a question about your documents…" value={draft}
              onChange={(event) => onDraft(event.currentTarget.value)} onKeyDown={(event) => {
                if (event.key !== 'Enter' || event.shiftKey || event.nativeEvent.isComposing) return;
                event.preventDefault();
                if (canAsk && draft.trim()) onSend();
              }} />
            <div className="composer-controls">
              {conversation ? <span className="scope-label" title="This conversation’s scope is fixed"><Files size={15} aria-hidden="true" /> {scopeTitle}</span>
                : <details className="scope-menu">
                  <summary><Files size={15} aria-hidden="true" /> {scopeTitle} <ChevronDown size={14} aria-hidden="true" /></summary>
                  <fieldset>
                    <legend>Search these documents</legend>
                    <label><input type="radio" name="scope" checked={scope === 'all'} onChange={() => onScope('all')} /> All ready documents</label>
                    <label><input type="radio" name="scope" checked={scope !== 'all'} onChange={() => onScope([])} /> Select documents</label>
                    {scope !== 'all' && (ready.length ? <div className="scope-checkboxes">
                      {ready.map((document) => <label key={document.id}><input type="checkbox" checked={scope.includes(document.id)}
                        onChange={(event) => onScope(event.target.checked ? [...scope, document.id] : scope.filter((id) => id !== document.id))} /> {document.displayName}</label>)}
                    </div> : <p>No ready documents yet.</p>)}
                  </fieldset>
                </details>}
              <button type="submit" className="button primary send-question" aria-label="Send question" title="Send question" disabled={!canAsk || !draft.trim()}><ArrowUp size={21} aria-hidden="true" /></button>
            </div>
          </form>
          <p className="composer-help"><LockKeyhole size={13} aria-hidden="true" /> Your questions and relevant excerpts are processed by Cloudflare Workers AI.</p>
        </div>
      </div>
    </main>
  );
}
