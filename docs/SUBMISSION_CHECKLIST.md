# Submission

- Repository and commit history · [zoypk/virallens](https://github.com/zoypk/virallens)
- Hosted reviewer walkthrough · [Sample PDFs, demo video, and verification steps](https://virallens-l9ss.onrender.com/review/)
- Reproducible startup · Copy `.env.example` to `.env`, add a Workers AI token and authentication secret, and run `docker compose up --build`.
- Demo and defended decision · [83-second video](demo.mp4) and [41-second OCR walkthrough](../public/review/ocr-demo.mp4)
- Architecture, trade-offs, privacy, and limitations · [README](../README.md)
- Build prompts and an observed AI mistake · [AI development notes](AI_USAGE.md)
- Automated and live verification · [test results](TEST_RESULTS.md)
- Reproducible public-document evaluation · [six pinned PDFs, 23 real-model outcomes, and commands](EXTERNAL_EVAL.md)
- OCR · [scan walkthrough](https://virallens-l9ss.onrender.com/review/) and [hosted OCR results and limits](TEST_RESULTS.md)

## Reviewer access

The repository is private. Confirm that the intended reviewer can open the code and commit history before sharing the repository URL. If the submission channel accepts attachments, a Git bundle gives reviewers a cloneable copy and the complete `main` history while the GitHub repository stays private.

```sh
git bundle create ViralLens.bundle main
git bundle verify ViralLens.bundle
git clone --branch main ViralLens.bundle virallens
```

The repository and bundle include the demo video and documentation. The hosted walkthrough also has the video. The running app uses the free Render database, scheduled to expire on January 14, 2027. The Docker Compose path remains available with valid Workers AI credentials.

## Before sending

- Check reviewer access to the repository or bundle and the video.
- Keep the [hosted verification results](TEST_RESULTS.md) and the [per-question public-document results](EXTERNAL_EVAL.md) with the handoff.
- Share the hosted walkthrough and Compose instructions together. If hosting credentials have changed, confirm that a fresh account can still get a cited answer.
