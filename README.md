# Evergreen Secret Santa

A company-based Secret Santa app built with React, Vite, Netlify Functions, and Netlify Blobs.

## Run locally

1. Install dependencies with `npm install`.
2. Copy `.env.example` to `.env` and set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and a long `AUTH_SECRET` for local development.
3. Start the complete local app with `npx netlify-cli dev`.
4. Open the local URL printed in the terminal.

Netlify Dev serves the Vite site and the `/api` functions together. `npm run dev` starts the frontend only.

## Netlify setup and deployment

1. Link the repository to the Netlify project, or link the local folder with `npx netlify-cli link`.
2. In Netlify project environment variables, set `ADMIN_EMAIL`, `ADMIN_PASSWORD`, and `AUTH_SECRET` for the Production context.
3. Build the site with `npm run build`.
4. Create a draft deploy with `npx netlify-cli deploy` and verify it. Publish it with `npx netlify-cli deploy --prod`.

The Netlify Function in `netlify/functions/api.mjs` uses the persistent `secret-santa` Netlify Blobs store. Keep `.env` private; it is excluded from Git.

## Organizer flow

1. Sign in at `/admin` and create a separate dashboard for each company.
2. Set the company headcount and add its employees. Copy each employee’s personal link.
3. Create the organizer QR after the roster is complete. Creating the QR does not assign any gifts.
4. Each employee opens their own link and scans that company’s QR. Their match is created on the first scan and their link expires after revealing it.
5. The dashboard updates scan status automatically. Viewing revealed matches requires the organizer password.

The app supports HTTPS camera access on deployed sites. For local development, use the Netlify Dev URL printed by the CLI.
