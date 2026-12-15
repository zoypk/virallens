'use client';

import { FileText, LoaderCircle } from 'lucide-react';
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore, type FormEvent } from 'react';
import { acceptedSchema, answerSchema, conversationDetailSchema, conversationListSchema, conversationResponseSchema,
  deletionSchema, idSchema, librarySchema, type Conversation, type DocumentSummary, type Library, type Message, type Scope } from '../../shared/api';
import { ApiError, auth, errorMessage, formatMiB, json, request } from '../api-client';
import { Brand } from '../brand';
import { Chat } from './chat';
import { LibraryPanel, type Mutation } from './library-panel';
import { Modal } from './modal';
import { SourceViewer } from './source-viewer';

type User = { id: string; name: string; email: string };
type Question = { text: string; requestId: string };
const mobileMedia = '(max-width: 920px)';

function subscribeViewport(notify: () => void) {
  const media = window.matchMedia(mobileMedia);
  media.addEventListener('change', notify);
  return () => media.removeEventListener('change', notify);
}

function setRouteConversation(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('conversation', id);
  else url.searchParams.delete('conversation');
  window.history.replaceState(window.history.state, '', url);
}

export function WorkspaceEntry() {
  const [user, setUser] = useState<User | null>(null);
  const [error, setError] = useState('');
  const [attempt, setAttempt] = useState(0);
  const [sessionRevision, setSessionRevision] = useState(0);

  const logoutRedirect = useCallback(() => {
    setUser(null);
    window.location.replace('/login/');
  }, []);

  useEffect(() => {
    let latest = 0;
    let active = true;
    async function check() {
      const read = ++latest;
      try {
        const { data, error } = await auth.getSession({ fetchOptions: { cache: 'no-store' } });
        if (!active || read !== latest) return;
        if (error) throw new Error();
        if (data?.user) {
          setUser(data.user);
          setSessionRevision((value) => value + 1);
          setError('');
        } else {
          setUser(null);
          logoutRedirect();
        }
      } catch {
        if (active && read === latest) {
          setUser(null);
          setError('Could not check your session. Please try again.');
        }
      }
    }
    void check();
    window.addEventListener('focus', check);
    function visible() { if (document.visibilityState === 'visible') void check(); }
    document.addEventListener('visibilitychange', visible);
    return () => {
      active = false;
      window.removeEventListener('focus', check);
      document.removeEventListener('visibilitychange', visible);
    };
  }, [attempt, logoutRedirect]);

  if (user) return <Workspace key={user.id} user={user} sessionRevision={sessionRevision} onUnauthorized={logoutRedirect} />;
  return <div className="site-shell">
    <header className="site-header page-width"><Brand /><Link href="/login" className="text-link">Log in</Link></header>
    <main id="main-content" tabIndex={-1} className="session-screen">
      {error ? <><p className="notice danger" role="alert">{error}</p><button className="button secondary" type="button" onClick={() => { setError(''); setAttempt((value) => value + 1); }}>Retry</button></>
        : <p role="status"><LoaderCircle size={19} aria-hidden="true" /> Checking your session…</p>}
    </main>
  </div>;
}

function Workspace({ user, sessionRevision, onUnauthorized }: { user: User; sessionRevision: number; onUnauthorized: () => void }) {
  const [initialId] = useState(() => {
    if (typeof window === 'undefined') return null;
    const result = idSchema.safeParse(new URL(window.location.href).searchParams.get('conversation'));
    return result.success ? result.data : null;
  });
  const [library, setLibrary] = useState<Library | null>(null);
  const [chats, setChats] = useState<Conversation[]>([]);
  const [cursor, setCursor] = useState<string | null>(null);
  const [conversation, setConversation] = useState<Conversation | null>(null);
  const [messages, setMessages] = useState<Message[]>([]);
  const [selectedId, setSelectedId] = useState<string | null>(initialId);
  const [source, setSource] = useState<string | null>(null);
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [mutation, setMutation] = useState<Mutation | null>(null);
  const [mutationError, setMutationError] = useState('');
  const [busy, setBusy] = useState(false);
  const [loggingOut, setLoggingOut] = useState(false);
  const [banner, setBanner] = useState<{ message: string; error?: boolean } | null>(null);
  const [loadError, setLoadError] = useState('');
  const [chatError, setChatError] = useState('');
  const [failed, setFailed] = useState<Question | null>(null);
  const [loadingChat, setLoadingChat] = useState(!!initialId);
  const [pending, setPending] = useState<string | null>(null);
  const [draft, setDraft] = useState('');
  const [scope, setScope] = useState<Scope>('all');
  const mobile = useSyncExternalStore(subscribeViewport, () => window.matchMedia(mobileMedia).matches, () => false);
  const fileInput = useRef<HTMLInputElement>(null);
  const sourceTrigger = useRef<HTMLElement | null>(null);
  const currentId = useRef<string | null>(initialId);
  const selection = useRef(0);
  const libraryRead = useRef(0);
  const chatListRead = useRef(0);
  const currentLibrary = useRef<Library | null>(null);
  const sending = useRef(false);
  const mutating = useRef(false);

  const handleFailure = useCallback((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) onUnauthorized();
    return errorMessage(error);
  }, [onUnauthorized]);

  const resetChat = useCallback((id: string | null = null) => {
    selection.current++;
    sending.current = false;
    currentId.current = id;
    setRouteConversation(id);
    setSelectedId(id);
    setConversation(null);
    setMessages([]);
    setSource(null);
    setPending(null);
    setLoadingChat(false);
    setChatError('');
    setFailed(null);
    setDraft('');
    setScope('all');
  }, []);

  const refreshLibrary = useCallback(async () => {
    const read = ++libraryRead.current;
    const entry = await request('/api/library', librarySchema);
    if (read !== libraryRead.current) return;
    const previous = currentLibrary.current;
    const destructiveChange = previous?.documents.some((doc) => !entry.documents.some(({ id, version }) => id === doc.id && version === doc.version));
    currentLibrary.current = entry;
    setLibrary(entry);
    setLoadError('');
    if (destructiveChange) {
      resetChat();
      setChats([]);
      setCursor(null);
      setBanner({ message: 'The document library changed and chat history was cleared.' });
    }
  }, [resetChat]);

  const refreshChats = useCallback(async (after?: string) => {
    const read = ++chatListRead.current;
    const query = after ? `?cursor=${encodeURIComponent(after)}` : '';
    const result = await request(`/api/conversations${query}`, conversationListSchema);
    if (read !== chatListRead.current) return;
    setChats((previous) => after ? [...previous, ...result.conversations.filter(({ id }) => !previous.some((chat) => chat.id === id))] : result.conversations);
    setCursor(result.nextCursor);
  }, []);

  const refreshHistory = useCallback(async (id: string, force = false) => {
    const read = selection.current;
    try {
      const detail = await request(`/api/conversations/${id}`, conversationDetailSchema);
      if (selection.current !== read || currentId.current !== id || (sending.current && !force)) return;
      setConversation(detail.conversation);
      setMessages(detail.messages);
      if (force) setChatError('');
    } catch (error) {
      if (selection.current !== read || currentId.current !== id) return;
      if (error instanceof ApiError && error.status === 404) {
        resetChat();
        setBanner({ message: 'That conversation is no longer available.', error: true });
      } else if (force) {
        throw error;
      } else {
        setChatError(handleFailure(error));
      }
    } finally {
      if (selection.current === read) setLoadingChat(false);
    }
  }, [handleFailure, resetChat]);

  const reload = useCallback(async () => {
    try {
      await refreshLibrary();
      await refreshChats();
      const id = currentId.current;
      if (id && !sending.current) await refreshHistory(id);
    } catch (error) {
      setLoadError(handleFailure(error));
    }
  }, [handleFailure, refreshLibrary, refreshChats, refreshHistory]);

  useEffect(() => {
    void reload();
  }, [reload, sessionRevision]);

  const documents = library?.documents ?? [];
  const processing = documents.some(({ status }) => status === 'processing' || status === 'updating');
  useEffect(() => {
    if (!processing) return;
    const timer = window.setInterval(() => {
      if (document.visibilityState === 'visible' && !mutating.current) void refreshLibrary().catch((error: unknown) => setLoadError(handleFailure(error)));
    }, 2000);
    return () => window.clearInterval(timer);
  }, [processing, handleFailure, refreshLibrary]);

  function selectChat(id: string) {
    setLibraryOpen(false);
    if (id === currentId.current) return;
    resetChat(id);
    setLoadingChat(true);
    void refreshHistory(id);
  }

  function newChat() {
    setLibraryOpen(false);
    resetChat();
    document.getElementById('question')?.focus();
  }

  async function logout() {
    setLoggingOut(true);
    try {
      const { error } = await auth.signOut();
      if (error) throw new Error();
      onUnauthorized();
    } catch {
      setBanner({ message: 'Could not log out. Check your connection and try again.', error: true });
      setLoggingOut(false);
    }
  }

  async function finishDocumentChange(document: DocumentSummary | null, revision: string, clearHistoryId?: string) {
    libraryRead.current++;
    const previous = currentLibrary.current;
    if (previous) {
      const filtered = previous.documents.filter(({ id }) => id !== clearHistoryId && id !== document?.id);
      const entry = { ...previous, documents: document ? [document, ...filtered] : filtered, revision };
      currentLibrary.current = entry;
      setLibrary(entry);
    }
    if (clearHistoryId) {
      chatListRead.current++;
      resetChat();
      setChats([]);
      setCursor(null);
      setBanner({ message: 'All conversations were cleared.' });
    }
    await reload();
  }

  function uploadBody(file: File) {
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') throw new ApiError('Choose a PDF file.', 400, 'INVALID_PDF', false);
    if (library && file.size > library.limits.maxUploadBytes) throw new ApiError(`Choose a PDF no larger than ${formatMiB(library.limits.maxUploadBytes)}.`, 413, 'FILE_TOO_LARGE', false);
    const body = new FormData();
    body.set('file', file);
    body.set('displayName', file.name);
    return { method: 'POST', body };
  }

  async function upload(source: File | 'sample') {
    if (mutating.current) return;
    mutating.current = true;
    setBusy(true);
    setBanner(null);
    try {
      let file: File;
      if (source === 'sample') {
        const response = await fetch('/samples/policy-v1.pdf');
        if (!response.ok) throw new ApiError('Could not download the sample PDF. Try again or choose your own PDF.', 503, 'SAMPLE_UNAVAILABLE', true);
        file = new File([await response.blob()], 'policy-v1.pdf', { type: 'application/pdf' });
      } else {
        file = source;
      }
      const result = await request('/api/documents', acceptedSchema, uploadBody(file));
      await finishDocumentChange(result.document, result.libraryRevision);
    } catch (error) {
      setBanner({ message: handleFailure(error), error: true });
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  }

  async function retryDocument(id: string) {
    if (mutating.current) return;
    mutating.current = true;
    setBusy(true);
    setBanner(null);
    try {
      const result = await request(`/api/documents/${id}/retry`, acceptedSchema, { method: 'POST' });
      await finishDocumentChange(result.document, result.libraryRevision);
    } catch (error) {
      setBanner({ message: handleFailure(error), error: true });
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  }

  async function confirm(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!mutation || mutating.current) return;
    const file = new FormData(event.currentTarget).get('replacement');
    mutating.current = true;
    setBusy(true);
    setMutationError('');
    try {
      if (mutation.kind === 'deleteChat') {
        const { id } = mutation.conversation;
        const response = await fetch(`/api/conversations/${id}`, { method: 'DELETE', cache: 'no-store' });
        if (!response.ok) throw new ApiError('Could not delete the conversation.', response.status, 'REQUEST_FAILED', true);
        if (id === currentId.current) resetChat();
        setChats((previous) => previous.filter((chat) => chat.id !== id));
        setMutation(null);
        await reload();
      } else if (mutation.kind === 'replace') {
        if (!(file instanceof File) || !file.name) throw new ApiError('Choose the replacement PDF.', 400, 'INVALID_PDF', false);
        const result = await request(`/api/documents/${mutation.document.id}/replace`, acceptedSchema, uploadBody(file));
        setMutation(null);
        await finishDocumentChange(result.document, result.libraryRevision, mutation.document.id);
      } else {
        const result = await request(`/api/documents/${mutation.document.id}`, deletionSchema, { method: 'DELETE' });
        setMutation(null);
        await finishDocumentChange(null, result.libraryRevision, mutation.document.id);
      }
    } catch (error) {
      setMutationError(handleFailure(error));
    } finally {
      mutating.current = false;
      setBusy(false);
    }
  }

  const ready = documents.filter(({ status }) => status === 'ready');
  const activeScope = conversation?.scope ?? scope;
  const scopeReady = activeScope === 'all' ? ready.length > 0 : activeScope.length > 0 && activeScope.every((id) => ready.some((document) => document.id === id));
  const canAsk = scopeReady && !!library?.aiConfigured && !pending && !loadingChat && !busy;

  async function send(question: Question) {
    if (!canAsk || sending.current || !question.text) return;
    const read = selection.current;
    sending.current = true;
    setDraft('');
    setPending(question.text);
    setChatError('');
    setFailed(null);
    try {
      let id = currentId.current;
      if (!id) {
        const { conversation } = await request('/api/conversations', conversationResponseSchema, json({ scope }));
        if (selection.current !== read) return;
        id = conversation.id;
        currentId.current = id;
        setRouteConversation(id);
        setSelectedId(id);
        setConversation(conversation);
        setChats((previous) => [conversation, ...previous.filter((chat) => chat.id !== id)]);
      }
      await request(`/api/conversations/${id}/messages`, answerSchema, json({ question: question.text, clientRequestId: question.requestId }));
      if (selection.current !== read) return;
      await refreshLibrary();
      if (selection.current !== read) return;
      await refreshHistory(id, true);
      if (selection.current === read) void refreshChats().catch((error: unknown) => setLoadError(handleFailure(error)));
    } catch (error) {
      if (selection.current !== read) return;
      if (error instanceof ApiError && (error.code === 'DOCUMENT_SET_CHANGED' || error.status === 404)) {
        await reload();
        if (selection.current !== read) return;
      }
      setChatError(handleFailure(error));
      if (!(error instanceof ApiError) || error.retryable) setFailed(question);
      else setDraft(question.text);
    } finally {
      if (selection.current === read) {
        sending.current = false;
        setPending(null);
      }
    }
  }

  function closeSource() {
    setSource(null);
    requestAnimationFrame(() => sourceTrigger.current?.focus());
  }

  if (loggingOut) return <main id="main-content" className="session-screen"><p role="status">Logging out…</p></main>;

  const notification = (loadError || banner) && <div className={`workspace-notice notice ${loadError || banner?.error ? 'danger' : 'success'}`} role={loadError || banner?.error ? 'alert' : 'status'}>
    {loadError || banner?.message}
    {loadError ? <button type="button" className="quiet-button" onClick={() => void reload()}>Retry</button>
      : <button type="button" className="quiet-button" onClick={() => setBanner(null)}>Dismiss</button>}
  </div>;
  const sidebar = <LibraryPanel library={library} documents={documents} chats={chats} selectedId={selectedId} nextCursor={cursor} busy={busy} user={user}
    notification={mobile && libraryOpen ? notification : undefined}
    fileInput={fileInput} onClose={mobile ? () => setLibraryOpen(false) : undefined} onUpload={(file) => void upload(file)} onSelect={selectChat}
    onNewChat={newChat} onMutate={(value) => { setMutationError(''); setMutation(value); }} onRetry={(id) => void retryDocument(id)}
    onMore={() => { if (cursor) void refreshChats(cursor).catch((error: unknown) => setLoadError(handleFailure(error))); }} onLogout={() => void logout()} />;
  const sourceViewer = source ? <SourceViewer key={source} citationId={source} onClose={closeSource} /> : null;
  const mutationTitle = mutation?.kind === 'replace' ? 'Replace document' : mutation?.kind === 'deleteChat' ? 'Delete conversation' : 'Delete document';

  return <div className="workspace-shell" data-source={!!source}>
    {mobile ? libraryOpen && <Modal labelId="documents-heading" className="library-sheet" onDismiss={() => setLibraryOpen(false)}>{sidebar}</Modal>
      : <aside className="library-panel" aria-label="Document library">{sidebar}</aside>}
    <div className="work-column">
      {(!mobile || !libraryOpen) && notification}
      <Chat documents={documents} conversation={conversation} messages={messages} pending={pending} loadingChat={loadingChat}
        draft={draft} scope={scope} canAsk={canAsk} uploadBusy={busy} error={chatError}
        onRetry={failed && canAsk ? () => void send(failed) : undefined} onDraft={setDraft} onScope={setScope}
        onSend={() => void send({ text: draft.trim(), requestId: crypto.randomUUID() })} onNewChat={newChat}
        onUpload={library?.aiConfigured ? () => { if (mobile) setLibraryOpen(true); else fileInput.current?.click(); } : undefined}
        onSample={library?.aiConfigured ? () => void upload('sample') : undefined}
        onLibrary={() => setLibraryOpen(true)} onCitation={(id) => {
          sourceTrigger.current = document.activeElement instanceof HTMLElement ? document.activeElement : null;
          setSource(id);
        }} />
    </div>
    {sourceViewer && (mobile ? <Modal labelId="source-heading" className="source-sheet" onDismiss={closeSource}>{sourceViewer}</Modal>
      : <aside className="source-panel" aria-labelledby="source-heading" onKeyDown={(event) => { if (event.key === 'Escape') closeSource(); }}>{sourceViewer}</aside>)}
    {mutation && <Modal labelId="mutation-heading" className="confirm-dialog" onDismiss={() => { if (!busy) setMutation(null); }}>
      <form onSubmit={(event) => void confirm(event)}>
        <span className="doc-tile"><FileText size={19} aria-hidden="true" /></span>
        <h2 id="mutation-heading">{mutationTitle}</h2>
        {mutation.kind === 'replace' ? <>
          <p><strong>{mutation.document.displayName}</strong> will leave search as soon as the replacement is accepted. This clears all conversations for your account. If indexing fails, the previous version stays out of search.</p>
          <div className="field"><label htmlFor="replacement-pdf">New PDF</label><input id="replacement-pdf" name="replacement" type="file" accept="application/pdf,.pdf" required /></div>
        </> : mutation.kind === 'delete' ? <p>Delete <strong>{mutation.document.displayName}</strong>, its index, and all conversations for your account?</p>
          : <p>Delete <strong>{mutation.conversation.title}</strong> and its messages?</p>}
        {mutationError && <p role="alert" className="notice danger">{mutationError}</p>}
        <div className="dialog-actions">
          <button className="button secondary" type="button" disabled={busy} onClick={() => setMutation(null)}>Cancel</button>
          <button className={`button ${mutation.kind === 'replace' ? 'primary' : 'destructive'}`} type="submit" disabled={busy}>{busy ? 'Please wait…' : mutationTitle}</button>
        </div>
      </form>
    </Modal>}
  </div>;
}
