<!-- BEGIN:nextjs-agent-rules -->

## This is NOT the Next.js you know

This version has breaking changes — APIs, conventions, and file structure may all differ from your training data. Read the relevant guide in `node_modules/next/dist/docs/` (resolved from this file's directory; in monorepos the `next` package may not be visible from the repo root) before writing any code. Heed deprecation notices.

This block is written and re-added by `next dev` — verify at `node_modules/next/dist/server/lib/generate-agent-files.js`. Removing it from a diff only re-creates the uncommitted change; committing it with your work keeps the tree clean.

<!-- END:nextjs-agent-rules -->

## Checking the app in a browser

Use the user's own Chrome, through the Claude in Chrome extension (`/chrome` in Claude Code), not a browser that the agent starts itself. The AI features need Firebase App Check, which in development accepts only the debug token of a browser that the user has registered in the Firebase console, see `src/app/builder/page.tsx`. A fresh or isolated browser gets a new token, and every AI call fails with a 403.

- Work in a new tab on `http://localhost:3000/builder`, and close it when done.
- The trees are kept in the browser's localStorage, so they are the user's own. Do not delete or reset them. To try something, duplicate a tree or create a new one, and delete only what you created.
- Every AI call costs money. Generate only what the check needs.
