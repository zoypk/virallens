import { ArrowRight, FileText, Fingerprint, Layers3, ScanLine, Search, ShieldCheck } from 'lucide-react';
import Link from 'next/link';
import { Brand } from './brand';
import { LandingLimits } from './landing-limits';

export default function HomePage() {
  return (
    <div className="site-shell">
      <header className="site-header page-width">
        <Brand />
        <nav aria-label="Main navigation" className="flex items-center gap-3 sm:gap-5">
          <Link href="/privacy" className="site-nav-link hidden sm:inline">Privacy</Link>
          <Link href="/login" className="site-nav-link">Log in</Link>
          <Link href="/signup" className="button secondary nav-cta">Create account <ArrowRight size={15} aria-hidden="true" /></Link>
        </nav>
      </header>

      <main id="main-content" tabIndex={-1} className="page-width">
        <section className="hero" aria-labelledby="hero-title">
          <div className="hero-copy">
            <p className="eyebrow flex items-center gap-2"><ScanLine size={17} aria-hidden="true" /> Private PDF chat</p>
            <h1 id="hero-title" className="display">The answer is in <em>your documents.</em></h1>
            <p className="hero-description">Ask a question across your PDFs and see the exact page behind each answer.</p>
            <div className="hero-actions flex flex-wrap items-center gap-x-5 gap-y-2">
              <Link href="/signup" className="button primary hero-cta">Create an account <ArrowRight size={18} aria-hidden="true" /></Link>
              <Link href="/review" className="text-link min-h-11 text-sm">Try the sample <ArrowRight size={15} aria-hidden="true" /></Link>
            </div>
            <LandingLimits />
          </div>

          <figure className="source-example" aria-label="Illustrative answer with a PDF citation">
            <figcaption><span className="example-dot" /> Example from the fictional sample policy</figcaption>
            <div className="example-paper" aria-hidden="true">
              <div className="example-file"><span className="example-file-icon"><FileText size={19} /></span><span>policy-v1.pdf<small>Page 2 · Travel reimbursement</small></span></div>
              <div className="example-document-copy"><span>02 / TRAVEL</span><strong>Travel reimbursement</strong><div /><div /><div /></div>
            </div>
            <div className="example-response">
              <p className="example-question"><Search size={14} aria-hidden="true" /> What is the hotel reimbursement cap in India?</p>
              <div className="example-answer">
                <span className="example-index" aria-hidden="true">1</span>
                <p>The hotel cap in India is <strong>INR 3,000 per night.</strong></p>
              </div>
              <div className="example-reference"><FileText size={15} aria-hidden="true" /> policy-v1.pdf <span>p. 2</span></div>
            </div>
          </figure>
        </section>

        <section aria-label="How ViralLens works" className="benefits">
          <div><Layers3 aria-hidden="true" /><h2>Search across your PDFs</h2><p>Ask about one file, a selection, or your whole ready library.</p></div>
          <div><FileText aria-hidden="true" /><h2>Read the original page</h2><p>Open a citation to review the excerpt and see it in context.</p></div>
          <div><ShieldCheck aria-hidden="true" /><h2>Control your library</h2><p>Replace old versions, remove documents, and clear related chat history.</p></div>
        </section>
      </main>

      <footer className="site-footer page-width">
        <p><Fingerprint size={16} aria-hidden="true" /> Cloudflare Workers AI processes document text and questions. Image-only and mixed scans require OCR before upload.</p>
        <Link href="/privacy" className="text-link">Privacy &amp; data use <ArrowRight aria-hidden="true" size={15} /></Link>
      </footer>
    </div>
  );
}
