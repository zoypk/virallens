import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft } from 'lucide-react';
import { Brand } from '../brand';

export const metadata: Metadata = { title: 'Privacy and data use' };

export default function PrivacyPage() {
  return (
    <div className="site-shell">
      <header className="site-header page-width"><Brand /><Link className="text-link" href="/"><ArrowLeft size={16} aria-hidden="true" /> Home</Link></header>
      <main id="main-content" tabIndex={-1} className="privacy-content page-width">
        <h1 className="display">Privacy &amp; data use</h1>
        <section><h2>Account and documents</h2><p>Your library and conversations are available to your signed-in account. ViralLens uses your email as a login identifier. This demo omits email verification and password recovery.</p></section>
        <section><h2>AI processing</h2><p>ViralLens reads scanned pages on the app server where OCR is enabled. ViralLens sends extracted text, including OCR transcriptions, to Cloudflare Workers AI to index your PDFs. To answer and verify claims it sends your question and relevant excerpts. The app stores the original PDFs, extracted content, indexes, and conversations in Postgres. In the hosted demo, Render runs the app and database.</p><p><a className="text-link" href="https://developers.cloudflare.com/workers-ai/platform/data-usage/">Cloudflare Workers AI data usage</a></p></section>
        <section><h2>Replacement and deletion</h2><p>Replacing a PDF immediately removes its old version from search. Replacing or deleting a PDF clears all conversations for your account. Application deletion removes stored content and its access paths. Copies already downloaded or sent to an inference provider, as well as database backups and transaction logs, may persist.</p></section>
        <section><h2>Review important answers</h2><p>Extraction and AI answers can miss relevant context. Open citations to check exact wording, values, and units. Use synthetic or non-sensitive documents for this demo.</p></section>
      </main>
    </div>
  );
}
