# Task Nest

A to-do list web app with user accounts. You can make lists, give items due dates, star the ones that matter, and tick them off. Your lists are the same on every device you sign in from.

- **Live app:** https://tasknest-kappa-ebon.vercel.app
- **Repository:** https://github.com/Mozzicato/TaskNest
- **Test account:** given with the submission. It comes with three lists and a mix of done, open, overdue and upcoming items.

## What was built

**Accounts**
- Sign up and log in with email and password. Logging out ends the session on the server, not just in the browser.
- Sessions last 7 days and survive page refreshes.
- Signed-out visitors are sent to `/login`, and every data request without a valid session gets `401`.
- Clear messages for empty fields, invalid email, short passwords, duplicate accounts and wrong credentials. Password fields have a show/hide toggle, and sign-up shows a strength hint.

**Lists**
- Create, rename and delete lists. Deleting asks for confirmation first.
- Each list has one of six colours, a count of open items and a progress bar.

**Items**
- Add, edit, tick off, untick and delete items.
- Done items get a robin's-egg "hatched" checkbox, are struck through, and sit in a collapsible *Completed* section.
- Deleted items can be restored with **Undo** for a few seconds.

**Stretch goals and extras**
- **Due dates.** Overdue items are shown in red and items due today are highlighted.
- **Important items.** Mark an item with a star.
- **Smart views** across all lists: *Today* (overdue and due today), *Scheduled* (grouped by Overdue, Today, Tomorrow, This week, Later) and *Important*.
- **Drag to reorder** with a mouse or by touch. Keyboard users can press Alt + ↑/↓ on the drag handle.
- **Filter** a list by All, Open or Done, and **Clear completed**.
- **Dark mode.** It follows the system setting and can be switched by hand.
- **Accessibility.** Labelled controls, native dialogs that manage focus, screen-reader text for dates, and visible focus outlines. Press `N` to start a new item.
- **CI.** The integration tests run on every push using GitHub Actions and Postgres.

## Security

- Passwords are hashed with bcrypt (cost 12) and never stored in plain text.
- Sessions use a random 256-bit token in an `HttpOnly`, `SameSite=Lax` cookie, marked `Secure` in production. The database stores only a SHA-256 hash of the token.
- **Users only ever see their own data.** Every query is filtered by the signed-in user's id. Requests for another user's list or item return `404`, and reordering refuses item ids from other lists. Tests cover each of these cases.
- All SQL is parameterised. API request bodies must be JSON, which blocks cross-site form posts.
- Login and sign-up are rate-limited. Only failed attempts count, so people sharing a network are not locked out. Logging in takes the same time whether or not the email exists, so response timing doesn't reveal accounts.
- Helmet sets a strict Content-Security-Policy, HSTS and other security headers, and plain HTTP is redirected to HTTPS.
- Secrets only come from environment variables, and `.env` is in `.gitignore`.

## Stack and hosting

| Part | Choice |
| --- | --- |
| Server | Node.js 22+, Express 4 |
| Database | PostgreSQL via `pg`. Tables are created and migrated automatically. |
| Frontend | Plain HTML, CSS and JavaScript with self-hosted fonts (Young Serif, Onest). No build step. |
| Tests | `node:test` integration tests against a real Postgres database |
| Hosting | Vercel (serverless function through `api/index.js`) with Neon Postgres. Vercel provides HTTPS. |

## Run it locally

You need Node.js 22.9 or newer, and Docker or any Postgres 14+.

```bash
git clone https://github.com/Mozzicato/TaskNest.git && cd TaskNest
npm install
cp .env.example .env          # the defaults match docker-compose
docker compose up -d          # starts Postgres on localhost:5432
npm run dev                   # http://localhost:3000
```

If you're not using Docker, point `DATABASE_URL` in `.env` at your own Postgres database.

To create a demo account with sample data:

```bash
SEED_EMAIL=demo@example.com SEED_PASSWORD='choose-a-password' npm run seed
```

Re-running the seed resets that account's lists. Due dates are set relative to the day you run it.

To run the tests (the database must be running):

```bash
npm test
```

## Deploy (Vercel)

1. `vercel link`, then add a Postgres database from the Vercel Marketplace (Neon) or set `DATABASE_URL` yourself:
   `vercel env add DATABASE_URL production`
2. `vercel --prod`

`vercel.json` sends every request to the Express app in `api/index.js`. The database tables are created on the first request. To create the test account, run the seed script against the production database:
`DATABASE_URL='<production url>' SEED_EMAIL=... SEED_PASSWORD=... npm run seed`

## Known issues and limitations

- The first request after the app has been idle can take a second or two, because the serverless function and the Neon database both start up from cold.
- There is no password reset or social sign-in, and lists cannot be shared between users.
- Smart views use the date on the visitor's device to decide what is "today".
