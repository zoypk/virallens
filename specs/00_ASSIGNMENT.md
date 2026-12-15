# Original assignment and agreed interpretation

## ViralLens Take-Home: Chat With Your Documents

Build an app where anyone can sign up, upload their own documents and chat with them. Build it from scratch, using retrieval-augmented generation (RAG).

**Stack:** TypeScript throughout: a Next.js and Tailwind CSS frontend, an Express backend. Everything else is your choice.

### The problem

People keep important information in documents: contracts, policies, manuals, reports. Finding one answer means reading through all of them. We want an app where anyone can upload their documents and ask questions in plain language.

What early users told us:

- "I make real decisions based on these answers. A wrong answer is worse than no answer, and I need to see where each answer came from."
- "My documents are private. Nobody else should ever see them, or anything taken from them."
- "I often upload a newer version of a document. I can't have answers coming from the old one."
- "My files are long PDFs full of tables, not neat text."
- "Half my documents were written by other people. I don't always know what's in them."
- "When I delete something, I expect it to be gone."

### What to build

Build the first version you would actually ship. Decide what it includes, how it works, what to leave out, and explain why. Reviewers will sign up, upload their own documents, and ask their own questions. Build for documents you have not seen. AI tools are permitted, but no ready-made chat-with-documents product or template. Keep secrets out of the repository.

### Submission

- Repository with commit history.
- Deployed URL or one command that starts everything.
- README with run instructions, design, decisions/trade-offs, omissions, and biggest risks.
- AI setup (CLAUDE.md, Cursor rules, or main prompts) plus one real AI mistake and how it was caught.
- Short demo video followed by the decision the author would defend hardest.

## Project-specific decisions

This implementation is a demo-scale product with honest production gaps. It must survive the demo and reviewer evaluation, not provide indefinite free hosting. Cold starts are acceptable. Avoid paid services and credit-card requirements. Keep the architecture to one Render app and one Render Postgres database, with Cloudflare used only for its AI REST API.

These constraints do not waive privacy or correctness. Reviewers must not need a pre-created account or supplied fixtures to use the app. A free database expiry is a documented hosting limit; silent document loss on each application restart is unacceptable.

A runnable Docker Compose path is the non-expiring submission fallback, subject to the reviewer providing valid AI credentials for real inference. The README must say that credentials are a prerequisite; no command can create free hosted provider credentials automatically.
