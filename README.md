# Evergreen Secret Santa — Netlify dynamic setup

The app uses a Netlify Function API and Netlify Database (Postgres). Firebase has been removed from the active app.

## One-time Netlify setup

1. Connect this repository to your Netlify site.
2. In the project folder, install dependencies: `npm install`.
3. Link the Netlify site and initialize the database: `netlify link`, then `netlify database init`. The migration under `netlify/database/migrations` creates the event tables and organizer QR token.
4. In Netlify project environment variables set:
   - `ADMIN_EMAIL`: organizer login email
   - `ADMIN_PASSWORD`: a new private password (do not reuse the demo JSON password)
   - `AUTH_SECRET`: a long random value used to sign admin sessions
5. Deploy. Netlify builds the Vite site and deploys the function. The database migration is applied during deployment.

Build command is `npm run build`, publish directory is `dist`; these are in `netlify.toml`.

## Event flow

1. Sign in at `/admin`, add all ten members, and click **Generate Secret Santa assignments** once.
2. Copy and privately send each employee their personal link. The dashboard QR is common to the event.
3. Each employee opens their own link; the page requests camera access. They scan the organizer QR and see their assigned recipient.
4. The database marks that employee link used atomically. A second scan of the same link is rejected. Other employees' links remain usable.

The app requires HTTPS for camera access. Use your Netlify HTTPS domain for employee links.

## Notes

- Netlify Database is persistent; no manual JSON export/redeploy is needed after a scan.
- The first deployment requires Netlify Database to be available for your account and `netlify database init` to finish successfully.
- Keep `ADMIN_PASSWORD` and `AUTH_SECRET` only in Netlify environment variables. Never put them in frontend code or public JSON.
