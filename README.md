# AI Presentation Designer Agent

Seven AI agents that turn a prompt and your notes into a finished, professionally designed PowerPoint file. Every text box, photo and diagram in the file is its own editable element.

## Live Demo

https://ai-presentation-designer-agent.vercel.app/

Sample presentations made by the live app from three different prompts:

| Prompt | Theme | Slides | Deck page | File |
| --- | --- | --- | --- | --- |
| Funding proposal: solar power for rural schools in Karak | Grove | 9 | [Open](https://ai-presentation-designer-agent.vercel.app/decks/7d5c66cd-61c0-4104-a2a7-21a9bc5637db) | [.pptx](https://tarlhsulxrklvqjvvlcs.supabase.co/storage/v1/object/public/decks/7d5c66cd-61c0-4104-a2a7-21a9bc5637db/export/v4/solar-power-for-rural-schools-in-karak.pptx) |
| Monthly project update: warehouse management system rollout | Meridian | 9 | [Open](https://ai-presentation-designer-agent.vercel.app/decks/a2df4cf7-f5d6-4adf-aefb-41f34f1e0ac5) | [.pptx](https://tarlhsulxrklvqjvvlcs.supabase.co/storage/v1/object/public/decks/a2df4cf7-f5d6-4adf-aefb-41f34f1e0ac5/export/v4/warehouse-management-system-rollout-update.pptx) |
| Class lecture: how a neural network learns | Midnight | 9 | [Open](https://ai-presentation-designer-agent.vercel.app/decks/01455555-ef0b-47e2-9af7-0298f1411544) | [.pptx](https://tarlhsulxrklvqjvvlcs.supabase.co/storage/v1/object/public/decks/01455555-ef0b-47e2-9af7-0298f1411544/export/v5/how-neural-networks-learn.pptx) |

Each deck page shows every agent's work: the plan, each draft and review, the diagrams and photos, the quality report and every saved version.

## Tech Stack

- **Frontend:** React 19, Vite, Tailwind CSS
- **Backend:** Node.js, Express 5, deployed as one Vercel serverless function
- **Language models:** Groq (`openai/gpt-oss-120b`), Google Gemini (backup and vision)
- **Rendering:** headless Chromium (`puppeteer-core`, `@sparticuz/chromium`), Mermaid, sharp
- **Export:** pptxgenjs, JSZip
- **Photos:** Pexels API, Unsplash API (optional)
- **Storage:** Supabase Postgres and Supabase Storage

## Getting Started

Requirements: Node.js 22.

```bash
git clone https://github.com/Qasim00760/ai-presentation-designer-agent.git
cd ai-presentation-designer-agent
npm install
cp .env.example .env
```

Add at least `GROQ_API_KEY` or `GEMINI_API_KEY` to `.env`, and `PEXELS_API_KEY` for photos. Without Supabase keys the app stores everything in `.data/` on your computer.

On Windows or macOS, set `CHROME_PATH` in `.env` to your local Chrome, because the bundled Chromium only runs on Linux.

```bash
npm run dev
```

Open http://localhost:5173. The API runs on port 8787.

Make a deck from the command line:

```bash
npm run deck -- "A 10 minute update for our board on the new clinic" notes.txt editorial
```

Run the end to end test (no keys needed; it uses a scripted model and generated photos):

```bash
npm test
```

### Database setup

1. Create a Supabase project.
2. Open **SQL Editor**, paste [`supabase/migrations/001_schema.sql`](supabase/migrations/001_schema.sql) and run it. This creates the tables and the public `decks` storage bucket.
3. Copy the project URL and the secret key into `SUPABASE_URL` and `SUPABASE_SECRET_KEY`.

## Environment Variables

| Name | Required | What it is |
| --- | --- | --- |
| `GROQ_API_KEY` | One of the two | Groq key for the agents |
| `GEMINI_API_KEY` | One of the two | Gemini key, used as backup and to look at photos and slide previews |
| `PEXELS_API_KEY` | For photos | Pexels API key |
| `UNSPLASH_ACCESS_KEY` | No | Second photo source |
| `SUPABASE_URL` | On Vercel | Supabase project URL |
| `SUPABASE_SECRET_KEY` | On Vercel | Supabase secret key, used only on the server |
| `CHROME_PATH` | Local Windows or macOS | Path to a local Chrome |
| `GROQ_MODEL`, `GEMINI_MODEL`, `GEMINI_VISION_MODEL` | No | Model overrides |
| `DAILY_DECKS_PER_VISITOR`, `DAILY_DECKS_TOTAL` | No | Daily limits for the public demo |
| `MAX_REFINEMENT_PASSES`, `MAX_CONTENT_REVISIONS` | No | Loop limits |

## Screenshots

**New presentation:** describe the talk, add notes, pick a theme.

![New presentation](docs/screenshots/new-presentation.png)

**Agents at work:** each agent's status, the slides and the activity log.

![Agents at work](docs/screenshots/agents-at-work.png)

**Slide preview:** a key numbers slide in the Midnight theme.

![Slide preview](docs/screenshots/slide-preview.png)

## How it works

1. **Orchestrator agent** reads the request and the material, plans the deck (audience, key messages, outline, theme) and decides which agent runs next. It reviews every agent's output and sends specific notes back when something is missing or wrong.
2. **Content agent** writes a slide by slide draft in plain words, reviews its own draft to cut or merge slides that add nothing, and revises it from the orchestrator's notes.
3. **Diagram agent** picks the slides that read better as a diagram (a process, a timeline, numbers), writes Mermaid code and renders it to PNG in the deck's colors. It rewrites its own code when Mermaid rejects it or the labels would be too small.
4. **Image agent** picks the slides that need a photo, searches Pexels with words from each slide, looks at the candidates and keeps the one that is relevant, sharp, has room for text and matches the rest of the deck.
5. **Design agent** lays out every slide on one 12 column grid from a small set of layouts and writes a structured description of every element: position, size and content.
6. **Refinement agent** renders the deck in a headless browser, checks every slide against the design standard (text fit, five lines of body text at most, two fonts, three sizes, fixed colors, grid, photo sharpness, contrast, repeated points) and fixes what falls short, pass after pass, until every slide passes.
7. **Export agent** builds the .pptx from the structured description and opens the finished file to confirm every element sits at its exact designed position and size.

The design standard lives in [`server/design/standard.js`](server/design/standard.js) and every agent reads its rules from there. The tools behind each agent are explained in [`docs/tools.md`](docs/tools.md).

## Project Structure

```
api/index.js              Vercel entry point
server/
  agents/                 orchestrator, content, diagram, image, design, refinement, export
  design/                 design standard, layout engine, HTML renderer
  lib/                    models, storage, headless browser, images, text rules
  pipeline.js             runs one step at a time, decided by the orchestrator
  tests/                  end to end test
src/                      React app
supabase/migrations/      database schema
docs/tools.md             tools used for each agent and why
```
