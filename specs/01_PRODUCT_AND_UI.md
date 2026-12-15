# Product scope and interface

## Required user journey

A visitor sees a concise explanation of private document chat, supported formats/limits, and the AI-provider disclosure. They can sign up with email and password without email delivery, log in, upload a PDF, see genuine ingestion progress, ask a question, open its source page, replace the PDF, and delete it.

For this demo, email is a login identifier, not a verified identity. Password reset and email verification are not implemented. Do not imply verified ownership of an email address. Do not require a preconfigured reviewer identity.

## Screen layout

Use a polished, restrained light interface: neutral backgrounds, a dark readable type color, one indigo/blue accent, consistent spacing, and functional typography. No stock hero art, unnecessary charts, or decorative gradient overload.

Desktop: left sidebar for documents and conversation selection; central chat panel; source drawer/panel on the right. Mobile: document list and source viewer become accessible sheets with clear close/back controls. Keep the primary composer visible without horizontal overflow.

Required UI elements:

- Signup/login forms, password visibility toggle, field-level errors, logout.
- Document upload dropzone and file picker. Show configured supported format, byte/page caps, and scan limitations before upload.
- Document entries with filename, version, page count, real status, warnings, and explicit Replace/Delete controls.
- Retrieval scope: all ready documents or selected owned documents. Do not quietly search outside a selected scope.
- Chat with sensible empty state, question composer, pending state, answer claims, numbered clickable citations, and retryable operational errors.
- Citation viewer displaying server-resolved document name/version/page and extracted excerpt. Render the actual PDF page using a maintained PDF.js viewer/canvas with annotations/scripts disabled; provide an authenticated download fallback. Do not rely solely on a browser PDF iframe to prove page navigation.
- Processing state with real phase and page/chunk progress where known. Do not invent percentages or use a fake simulated progress bar.
- A clear "I couldn't find enough supported evidence" state distinct from "AI service unavailable" and "This document could not be read reliably."
- Replace/Delete confirmations explaining that existing chat history for that account will be cleared as a deliberate privacy/freshness simplification.

## Status model

Document states: `processing`, `ready`, `failed`, `updating`, and deletion via removal. Job phases: `queued`, `extracting`, `chunking`, `embedding`, `publishing`, `retry_wait`, `failed`, `cancelled`. Store machine codes and display helpful messages; never expose raw provider/parser exceptions.

A file is `ready` only when its eligible extraction and embeddings are fully published. Page-image/scanned content that the text pipeline cannot interpret must produce `needs_ocr` or a documented explicit warning/blocked state. V1 may reject an entire mixed scan/text document rather than answer from hidden partial evidence. Do not silently ignore its unread pages.

## Suggested configurable limits

Start with PDF only, English-first, 20 MiB per file, 200 pages per file, 10 documents per account, 50 MiB of original bytes per account, and bounded chunks per document (for example 1,200). These are proposed limits to test on the target container, not measured capabilities. Reduce only with a documented reason and a visible limit, not to overfit the fixtures.

Keep a conservative global storage reservation/usage limit for the free 1 GB database. Check actual database size before accepting more work and reserve ingestion headroom. Never promise that raw-file size equals final database size. All limits return useful errors and preserve existing user data.

## Non-goals

No team workspaces, sharing links, mobile app, web search, agents, arbitrary tool use, general OCR service, arbitrary multi-column table guarantees, spreadsheet analysis, DOCX support, billing, admin dashboard, or streaming of unvalidated answer text.

Simple text-based tables and multi-page text PDFs are core, not stretch goals. A source viewer, usable error states, and tests are higher priority than animation.

## UX acceptance

Keyboard-operable navigation and dialogs, visible focus, semantic form labels, legible contrast, source navigation by page, useful empty states, no broken controls, and responsive screenshots at desktop and mobile widths. Loading/error screens must not expose another user's old state after logout/login. Clear query caches on identity changes and revalidate on tab focus.
