# Mechanical Team Task Tracker

A shared workspace for fabrication, CAD, testing, and 3D-printing requests for the UIU Mars Rover Team's Mechanical Team. The Request Form opens first. Describe the job in **Task Description**, then manage it in the Kanban board or request register. The hosted app stores requests and reports in Vercel Private Blob.

## Deploy on Vercel

1. Commit the files in this directory to a Git repository, then import it into Vercel. Select **Other** as the framework preset and use this directory as the project root. The included `vercel.json` serves the `public` directory and configures the Node.js API and monthly schedule.
2. In the project’s **Storage** tab, create and connect a **Private Blob** store for Production. Use the default OIDC connection. Keep the same store connected across deployments so they open the same workspace. [Vercel Private Blob](https://vercel.com/docs/vercel-blob/private-storage)
3. In **Settings → Environment Variables**, save `TRACKER_ADMIN_KEY` and `TRACKER_ACCESS_KEY` as **Secrets** for **Production**. Use two different random passphrases with at least 16 characters each. An existing `TRACKER_ACCESS_KEY` becomes the Team Member key. Keep the Admin key with the people who manage assignments and backups. Enter the appropriate key on the same sign-in screen.
4. Deploy or redeploy after saving both keys. In separate browser sessions, sign in with the Team Member key and submit a request, then sign in with the Admin key and assign it. Refresh the Member board to check the assignment. In the project's **Schedules** tab, check that **monthly-report** is enabled. [Vercel Schedules](https://vercel.com/changelog/vercel-schedules-is-now-in-public-beta)

| Role and key | Access |
| --- | --- |
| Admin · `TRACKER_ADMIN_KEY` | Submit, assign, edit, and delete requests. Open all tracker views, export and print reports, and import or export workspace backups. |
| Team Member · `TRACKER_ACCESS_KEY` | Submit requests and view the Kanban Board, request details, and monthly reports. New requests enter Pending as Unassigned. |

When upgrading an existing deployment, keep its Private Blob store connected and sign in again after redeploying.

## Run on your computer in VS Code

Open this directory in VS Code with Node.js 24 installed. Run the following in the terminal and open the URL it prints.

```sh
npm start
```

The local server listens on `127.0.0.1:4173` by default. It stores data in `.local-data/workspace.json` and works offline without installing packages after Node.js is available. The default local workspace opens with Admin access. To test both sign-ins locally, save the two keys in a local `.env.local` file and start with `node --env-file=.env.local server/local.mjs`. The local file and the production Blob workspace use separate storage. As Admin, use **Workspace → Export Backup** and **Import Backup** to move requests between them. Backups from the earlier tracker are supported.

## Monthly reports

**Monthly Reports** lists the current month and the archived months in Dhaka time. Each report covers requests submitted within that calendar month. It displays received, completed, open, and overdue requests and shows breakdowns by status, category, and assignee. Deleted requests remain accounted for internally so the received total stays historically accurate, but the Removed metric is not displayed. Breakdown tables show the requests present at report time.

The schedule closes the previous month at 00:10 on the first day of the new month in Dhaka. The next workspace read or write also closes any outstanding months. Saved months stay fixed after closing. An old backup can fill missing historical months with the statuses in that backup. A report built from imported data uses the available backup values for its historical totals.

Admins can use **Export CSV** for a spreadsheet or **Print Report** to save a PDF from the browser's print dialog. **Export Backup** includes the request data and saved monthly reports. Importing merges requests and fills missing archived months.

## Files

| File | Purpose |
| --- | --- |
| `public/index.html`, `public/styles.css`, `public/app.js` | Tracker interface |
| `public/uiu-mars-rover-team.webp` | Rover badge used in the header and browser tab |
| `public/config.js` | Teams, members, categories, priorities, and time zone |
| `api/tracker.js`, `api/month-close.js` | Vercel API and scheduled report closure |
| `server/workspace.mjs`, `server/monthly.mjs` | Request handling and report calculations |
| `server/blob.mjs`, `server/http.mjs` | Private storage, role-based sign-in, and API handling |
| `server/local.mjs` | Local server and file storage |
| `vercel.json` | Deployment and schedule settings |

Use **1–5** for the navigation tabs, **N** for a new request, and **/** to search the board or register. The theme and pulse preferences are saved on each browser.
