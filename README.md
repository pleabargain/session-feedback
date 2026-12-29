# Live session feedback

A small web app for training sessions. The instructor asks the room questions and sees answers arrive. Participants join with a code, answer from their phones, and keep private notes.

Each thing a participant writes goes to one of four places: only themselves, the instructor, their group, or everyone. Anything shared can be anonymous or signed.

This is a pilot. Try it with a small group before relying on it.

## Put it online

You need a free Cloudflare account. No command line is needed.

1. In the [Cloudflare dashboard](https://dash.cloudflare.com), open **Workers & Pages**, choose **Create application**, then **GitHub**.
2. Pick this repository. Keep the name `session-feedback`, because it must match `wrangler.jsonc`. Leave the other settings as they are and choose **Save and Deploy**.
3. Open the new Worker's **Settings**, then **Variables and Secrets**. Add a **Secret** named `INSTRUCTOR_KEY` with a long password of your choice, and deploy it. Until this is set, nobody can start a session.
4. On the Worker's **Overview** page, find the `workers.dev` address under **Domains and routes**. If it says **Disabled**, turn it on in the Worker's domain settings, or run the build again.
5. Open that address, choose **Run a session** and enter the key.

Later changes to the `main` branch go live automatically.

## Run a session

1. Choose **Run a session**, give it a title and, if you like, two to eight groups.
2. Choose **Show join screen** and put it on the projector. People scan the QR code or type the six-character code.
3. Ask questions, reply to comments and move through the five steps.
4. Move to **Learn** to open the lessons. The **Lessons** tab shows the material and quiz results, and lets you edit, add, reorder or delete lessons.
5. Remind people to download their notes, then choose **End session**. **Delete session** erases it at once.

**Copy instructor link** lets you run the same session from another device. Anyone who has that link can run it, so keep it private.

## What is stored, and where

| Item | Where it is kept | Who can read it |
|---|---|---|
| Private notes | Only in the participant's browser | Only them |
| Posts to the instructor | Server | Instructor, and the sender |
| Posts to a group | Server | That group. The instructor sees only how many there are |
| Posts to everyone | Server | Everyone in the session |
| Answers | Server | Instructor after three answers, and the room if shared |
| Quiz answers | Server | Instructor, as class totals after three answers |

- **Anonymous means no name is saved.** An anonymous post or answer is stored with nothing that points to its sender. The sender's phone keeps a random receipt, and the server keeps only a hash of it. That receipt is what withdraws the post.
- **Names and sign-in tokens** are stored apart from the posts, and tokens only as hashes.
- **The server does record** which questions and quizzes each person has answered and which posts they tapped "me too" on, so nobody counts twice.
- **Everything is deleted** 30 days after a session starts. Change `KEEP_DAYS` in `wrangler.jsonc` to alter that.

### Limits of the anonymity

- People may recognise someone from what they write, above all in a small group.
- Whoever controls the Cloudflare account could change the code, or restore the storage to earlier points in time and compare them, to work out who wrote something. Cloudflare can also see network addresses. Participants are trusting that person and Cloudflare.
- Request logs are turned off in `wrangler.jsonc`. Leave them off.
- Private notes are lost if the browser's data is cleared. Some browsers clear it by themselves after a period without use, so people should download their notes.

## Lessons

Each session has its own copy of the lessons. A new installation starts with eight short lessons on profit for small business owners, from `src/lessons.ts`. When an instructor saves a change with **Use this in future sessions too** ticked, later sessions start with the edited lessons. Moving or deleting a lesson also applies to later sessions. Sessions that already have lessons keep their own copy.

The lessons are general education, not tax or financial advice.

## Limits

One session holds up to 200 people, 500 posts and 40 questions. The automated test runs a room of 100 people on one computer. It has not been tested with 100 real phones on a venue's Wi-Fi.

Cloudflare's [free plan](https://developers.cloudflare.com/durable-objects/platform/pricing/) has daily limits, including 100,000 requests. If a limit is reached, sessions stop working until midnight UTC.

## How it works

- `engine/` holds the rules: who may do what, and who sees what. It is written in [Blood](https://github.com/anomalyco/blood) and compiled to WebAssembly as `src/session.wasm`. Blood is an early pre-alpha language, so the compiled file is kept in the repository and security functions such as hashing use the platform's own instead.
- `src/` is the Cloudflare Worker. Each session is one Durable Object, which stores the data and keeps every phone up to date over a WebSocket.
- `public/` is the page. It has no build step and loads nothing from other sites.

### Work on it

```sh
npm install
cp .dev.vars.example .dev.vars
npm run dev      # opens a local copy; the instructor key is in .dev.vars
npm run check    # types
npm test         # runs the real Worker locally, including a room of 100
```

To change the rules, edit `engine/`. GitHub tests and recompiles it when you push to `main`. To do that on your own computer, install Blood 0.0.26, then run `npm run engine:test` and `npm run engine:build`.

## Third-party parts

The Onest typeface is under the SIL Open Font License (`public/fonts/OFL.txt`). The QR code generator by Kazuhiko Arase is under the MIT license (`public/vendor/qrcode.mjs`).
