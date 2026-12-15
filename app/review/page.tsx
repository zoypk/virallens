import type { Metadata } from 'next';
import Link from 'next/link';
import { ArrowLeft, ArrowRight, Download } from 'lucide-react';
import { Brand } from '../brand';
import styles from './review.module.css';

export const metadata: Metadata = { title: 'Sample PDF walkthrough' };

export default function ReviewPage() {
  return (
    <div className="site-shell">
      <header className="site-header page-width">
        <Brand />
        <Link className="text-link min-h-11" href="/"><ArrowLeft size={16} aria-hidden="true" /> Home</Link>
      </header>
      <main id="main-content" tabIndex={-1} className={`page-width ${styles.main}`}>
        <section className={styles.intro} aria-labelledby="review-title">
          <div>
            <p className="eyebrow">Sample PDF walkthrough</p>
            <h1 id="review-title" className="display">Follow the answer <em>back to the PDF.</em></h1>
            <p>Use two versions of a fictional employee policy to check a citation, verify a table value, and see what happens when the policy changes.</p>
            <div className={styles.actions}>
              <Link href="/signup" className="button primary">Create an account <ArrowRight size={16} aria-hidden="true" /></Link>
              <Link href="/app" className="text-link min-h-11">Open workspace</Link>
            </div>
          </div>
          <figure className={styles.recording}>
            <video controls playsInline preload="none" width={1440} height={1010} src="/review/demo.mp4"
              poster="/review-poster.webp" aria-label="Recorded ViralLens walkthrough" aria-describedby="recording-caption" />
            <figcaption id="recording-caption">
              <span>Recorded walkthrough · Cloudflare Workers AI</span><time dateTime="PT1M23S">1:23</time>
            </figcaption>
          </figure>
        </section>

        <section aria-labelledby="steps-title">
          <h2 id="steps-title" className={`display ${styles.stepsTitle}`}>Try it yourself</h2>
          <p className={styles.stepsIntro}>Use a fresh account to keep these checks separate from your other PDFs and conversations. Indexing and chat require a working Cloudflare Workers AI connection.</p>
          <ol className={styles.steps}>
            <li>
              <h3>Upload the first policy</h3>
              <p>In an empty workspace, select <strong>Upload sample PDF</strong>, or download version 1 and use <strong>Choose PDF</strong> in the library. Wait for <strong>Ready</strong>. On mobile, open the library to see the document controls.</p>
              <a className="button secondary" href="/samples/policy-v1.pdf" download><Download size={16} aria-hidden="true" /> Download policy-v1.pdf</a>
            </li>
            <li>
              <h3>Ask questions and open the citations</h3>
              <p>Check the expected facts against the original PDF page. Wording may vary.</p>
              <dl className={styles.checks}>
                <div><dt>How much annual leave do full-time employees get?</dt>
                  <dd><strong>18 days per calendar year</strong><small>policy-v1.pdf · version 1 · page 1</small></dd></div>
                <div><dt>What is the hotel reimbursement cap in India?</dt>
                  <dd><strong>INR 3,000 per night</strong><small>policy-v1.pdf · version 1 · page 2</small></dd></div>
                <div><dt>What is the CEO&apos;s personal phone number?</dt>
                  <dd><strong>Insufficient evidence</strong><small>Expect the app to abstain.</small></dd></div>
              </dl>
            </li>
            <li>
              <h3>Replace the policy and ask again</h3>
              <p>Download version 2. Select <strong>Replace</strong> on the existing document and choose the new PDF. Once the replacement is accepted, old evidence leaves search and all account conversations are cleared. Wait for version 2 to show <strong>Ready</strong>, then ask the leave and hotel questions again.</p>
              <p>Expect <strong>24 days per calendar year</strong> from page 1 and <strong>INR 4,500 per night</strong> from page 2. Both citations should name <strong>policy-v2.pdf, version 2</strong>.</p>
              <a className="button secondary" href="/samples/policy-v2.pdf" download><Download size={16} aria-hidden="true" /> Download policy-v2.pdf</a>
            </li>
            <li>
              <h3>Delete the policy</h3>
              <p>Select <strong>Delete</strong> on the document and confirm. The document and its conversations should disappear, and chat in the empty workspace should require a PDF again.</p>
            </li>
            <li>
              <h3>Try a scanned PDF</h3>
              <p>Download the fictional dispatch notice and upload it with <strong>Choose PDF</strong>. Wait for <strong>Ready</strong>, then ask the question below.</p>
              <p>Open the citation and compare the <strong>OCR-transcribed excerpt</strong> with the original scanned page.</p>
              <dl className={styles.checks}>
                <div><dt>What is the courier pickup fee per box?</dt>
                  <dd><strong>26 US dollars per box</strong><small>depot-dispatch-scan.pdf · version 1 · page 1</small></dd></div>
              </dl>
              <a className="button secondary" href="/samples/depot-dispatch-scan.pdf" download><Download size={16} aria-hidden="true" /> Download depot-dispatch-scan.pdf</a>
              <p className="mt-3"><a className="text-link" href="/review/ocr-demo.mp4">Watch the 41-second OCR demo <ArrowRight size={15} aria-hidden="true" /></a></p>
            </li>
          </ol>
        </section>
      </main>
      <footer className="site-footer page-width">
        <p>Upload a PDF of your own to try an unfamiliar document.</p>
        <Link href="/privacy" className="text-link">Privacy &amp; data use <ArrowRight size={15} aria-hidden="true" /></Link>
      </footer>
    </div>
  );
}
