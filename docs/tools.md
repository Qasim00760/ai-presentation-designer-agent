# Tools used by each agent

This note lists the tool behind each agent and why it was chosen. Every tool has a free tier or is open source.

| Agent | Tools | Why |
| --- | --- | --- |
| Orchestrator | Groq `openai/gpt-oss-120b` with high reasoning effort, Gemini as backup | The orchestrator makes the most decisions, so it gets the strongest reasoning model on a free tier. It plans the deck, reviews every draft and decides what runs next. Gemini takes over if Groq is down or rate limited. |
| Content | Groq `openai/gpt-oss-120b`, rule checks in `server/lib/text.js` | Writes the draft, then reviews it in a second call and cuts or merges slides that add nothing. Banned words, dashes, placeholders and repeated points are caught by code as well as by the prompt, so the orchestrator can send exact notes back. |
| Diagram | Mermaid 12 rendered in headless Chromium (`puppeteer-core` with `@sparticuz/chromium`) | Mermaid is plain text the model can write. It is rendered the same way mermaid-cli does it, in a headless browser, but with the deck's colors and body font injected into the Mermaid theme. Parse errors and labels that would be too small are sent back to the agent to fix. |
| Image | Pexels API (Unsplash optional), Gemini vision, `sharp` | Pexels has a free API with large photos. Candidates are filtered by size, measured with sharp (calm space for text, detail, brightness, warmth), and judged by Gemini looking at the thumbnails. The deck's average look is tracked so later photos match earlier ones. |
| Design | Own layout engine (`server/design/layout.js`) on a 12 column grid, HTML and CSS | The model never places pixels. It picks from a small set of layouts that share one grid, and the engine measures text with the real fonts before placing it. The same structured description drives the HTML preview and the .pptx file. |
| Refinement | Headless Chromium for previews and measurement, `sharp` for contrast, Groq for rewrites, Gemini vision for a visual pass | Each pass renders the deck, reads back what the browser drew (overflow, line counts, fonts, sizes, colors, positions), checks photo sharpness and text contrast over photos, fixes what it can in code, asks the model to rewrite text that falls short, and lays the deck out again. It stops when every check passes and a final read of the whole deck approves it. |
| Export | `pptxgenjs`, `jszip` | pptxgenjs writes real text boxes, pictures and shapes at exact positions. It runs in the same Node process as the rest of the system, so one serverless function does everything. After writing, the agent unzips the file and checks every element's position, size and text against the description. |

## Supporting tools

- **Fonts:** previews use open fonts with the same measurements as Office fonts (Arimo for Arial, Carlito for Calibri, Gelasio for Georgia). The .pptx names the Office font, so text wraps the same way in PowerPoint as in the preview.
- **Storage:** Supabase Postgres keeps each deck and a copy of the slide description for every version; Supabase Storage keeps previews, photos, diagrams and the exported files.
- **Hosting:** Vercel runs the React frontend and the Express API as one serverless function. The browser asks the orchestrator to take one step at a time, so no single request runs longer than the function limit.

## Why pptxgenjs and not python-pptx

The project brief suggests python-pptx. Both libraries write the same Office Open XML elements. pptxgenjs was chosen because every other part of the system (the agents, Mermaid rendering, the headless browser) runs in Node, and keeping export in the same runtime means one deployment, one set of dependencies and no second service to keep awake.
