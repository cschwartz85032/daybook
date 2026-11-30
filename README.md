# Daybook

Daybook is a self-hosted board workspace for projects, routines, and everyday tasks. Organize items into groups, track subitems and updates, and automate recurring work. It runs on Node.js and SQLite, with no hosted account or paid service required. Its board interface, data model, and logo are independent of monday.com; Daybook is not affiliated with monday.com.

## Features

- Main Table, Kanban, and Calendar update automatically while a shared board is open. Item and subitem comments appear as people post them. If two people edit the same field, Daybook keeps the draft and lets the editor choose which value to save.
- Colored groups and status labels; inline editing; drag-to-reorder groups and items, including moves between groups; board and group menus.
- Owners and editors can choose **Delete group** from a group’s menu. The group and its items move to **Trash**, where **Restore group** brings them back together for 30 days.
- Add a Reactions column from the table’s **+** menu on each board that wants one. Members with View or Edit access can choose one emoji per item using search, categories, skin tones, or their recent choices. Each reaction has a dot in that member’s color.
- Board-specific Text, Numbers, Date, Status, and Reactions columns with editable item values, header menus, and saved column settings.
- Subitems with their own status, assignee, date, updates, and attachments.
- Item and subitem updates with photos and documents (5 MB per file).
- Board automations for status-driven moves, completion dates, update posts, due-date reminders, and monthly item creation. Due-date reminders appear in the automation run log; email and push delivery are not included.
- Search, filters, sorting, favorites, bulk actions, and recurring items.
- **Delete board**, **Delete group**, **Delete item**, **Delete subitem**, and **Delete column** move the selected content to **Trash** for 30 days. Restoring a custom column recovers its saved values on items still on that board. Restoring a subitem returns it to its parent with its updates.
- CSV/JSON import and JSON export, including source-ID deduplication for repeat imports.
- Named board invitations with View or Edit permission, optional sharing, and individual revocation.
- Reopen the last board you visited when you sign in on another device. Direct board, item, and invitation links open their destinations.
- Expiring account sessions, CSRF protection, SQLite persistence, and online backups.

The public repository contains the app and installer. It contains no personal boards, imported Monday data, account credentials, or uploaded attachments.

## Install on a Linux server

Use a Linux server with Docker Engine, Docker Compose V2, `curl`, `getent`, and `ss`. Point a public DNS name at the server and allow inbound TCP ports 80 and 443. Caddy obtains and renews the HTTPS certificate automatically. UDP 443 is optional for HTTP/3.

Clone the repository on the server, or download its ZIP and upload the extracted folder. Then run:

```bash
cd daybook
chmod +x install.sh
./install.sh
```

The installer asks for your domain, optional certificate email, time zone, private loopback port, and owner username/password. It validates the setup, builds the app, creates the owner account through a hidden password prompt, starts Daybook and Caddy, and waits for a successful HTTPS health check. The generated `.env` and `config/Caddyfile` stay out of Git.

To update an existing installation after pulling a new version:

```bash
./install.sh --upgrade
```

The upgrade creates an integrity-checked SQLite backup and retains the previous application image before rebuilding. If an initial installation stops after writing its config, run `./install.sh --resume` to finish it. Use `./install.sh --help` for prerequisites.

The installer assumes it can own ports 80 and 443 on this server. If another reverse proxy already owns those ports, use the [manual deployment](#manual-deployment) path instead. Production requires `PUBLIC_URL` to be HTTPS.

## Manual deployment

Set `PUBLIC_URL=https://your-domain.example`, `APP_TIMEZONE`, and optionally `DAYBOOK_PORT` in `.env` (see `.env.example`). Configure an HTTPS reverse proxy to forward requests to `127.0.0.1:${DAYBOOK_PORT:-8098}` and overwrite `X-Real-IP` with the actual connecting client IP. Set `TRUST_PROXY=1` only for that trusted proxy. Then:

```bash
docker compose build
docker compose run --rm --no-deps daybook node scripts/account.mjs
docker compose up -d
curl -fsS http://127.0.0.1:8098/healthz
```

The account command creates the workspace owner account. Running it again changes the credentials and signs out the owner’s existing sessions. There is no default production password. The base Compose file binds Daybook only to the server's loopback address and keeps SQLite and backup files in named volumes.

## Public signup

Select **Create an account** on the sign-in screen, or open the site with `?signup`. Use an email address or mobile number. Enter the six-digit verification code and choose a password of at least 14 characters. Codes expire after ten minutes. A new member can name a private board, preview its columns, or skip customization. Board invitations for the same contact stay available to accept after signup.

SMS signup and each resend require a fresh opt-in. Daybook stores the normalized number, UTC timestamp, action, and exact disclosure and version in `signup_sms_consents` before requesting a text from Twilio. These records survive code expiration and account creation. Verification terms and privacy are available at `sms/verification-terms` and `sms/verification-privacy` under the site URL. To publish a support email alongside the HELP instructions, put the address on one line in `sms-program/verification-support.txt` beside the database and restart.

Email codes use the same SES sender as invitation emails. For signup texts, configure a Twilio Verify service named Daybook with six-digit codes and set `DAYBOOK_TWILIO_VERIFY_SERVICE_SID`. The Verify client uses `DAYBOOK_TWILIO_ACCOUNT_SID` and `DAYBOOK_TWILIO_AUTH_TOKEN`, or dedicated `DAYBOOK_TWILIO_VERIFY_ACCOUNT_SID` and `DAYBOOK_TWILIO_VERIFY_AUTH_TOKEN` settings. Recreate the container after updating the environment.

## Account settings

Open your avatar in the top bar or the account menu at the bottom of the sidebar and select **Account settings**. **Profile** holds your display name, photo, and private mailing address. People on your boards see your name and photo on assignments and updates. Reactions show your name and person color. Your initials and existing person color appear wherever you have no photo.

In **Sign-in & security**, you can change your username or password and manage your email address and mobile number. New contact details work for sign-in and invitations after you enter a six-digit code delivered by Amazon SES or Twilio Verify. If you replace the email address or number used as your username, your username changes with it. To remove that contact, choose a different username first. Changing your password signs out your other sessions.

**Delete account** lists your personal boards and asks you to choose an active successor or explicitly delete each shared board you own, including boards in Trash. Personal boards are permanently deleted. A transferred board keeps its items, files, and members. If the new owner already has a board with the same name, a numeric suffix distinguishes it. Your assignments are cleared, your reactions are removed, and your comments on surviving boards appear under “Deleted member”. SMS consent records and existing backups follow their separate retention. If the installation owner deletes their account, run `npm run account` on the server to assign the role again.

## Share a board

Open a board and select **Share**. Enter an email address or mobile number, choose **View** or **Edit**, and select **Invite**. Daybook creates a pending account for a new contact and reuses that account on subsequent invitations. Ten-digit mobile numbers default to +1. Include the country code for other numbers. Existing Daybook usernames also work.

When Twilio is configured, selecting **Invite** sends a mobile recipient a text directly from Daybook. For a new account the text contains a board link and a setup code valid for 30 minutes. The recipient enters their number and code, chooses a password, and opens the board. Existing members sign in and accept the invitation. The owner and the member who sent the invitation can check delivery status and resend a pending text. A resend replaces the previous setup code.

Under **People with access**, the owner can select **View** or **Edit**, toggle **Sharing Allowed**, cancel a pending invitation, or remove a member. Each change takes effect immediately.

With Amazon SES configured, **Invite** sends the email immediately. New members receive their board link and a 30-minute setup code together. Existing members receive the link to sign in and accept. The owner or original inviter can select **Resend** on a pending invitation to email the same link with a fresh code when needed. Daybook shows the submission result in the recipient’s row. Set `DAYBOOK_EMAIL_FROM` to an address verified for sending in `DAYBOOK_SES_REGION` and give the application role `ses:SendEmail` permission. Sending to new recipients requires SES production access in that region.

Mobile resends use the configured Twilio sender after the recipient agrees to another text. Installations configured for server-only texting show when delivery is awaiting registration. Self-hosted installations without a mail sender can still open an email draft, and those that allow manual mobile delivery can open a text draft. **Share invitation** and **Copy link** are available beside pending invitations. Accepted boards appear under **Shared with me**.

Accounts may also be provisioned or reset from the installation directory:

```bash
docker compose -p daybook -f compose.yaml -f compose.install.yaml exec daybook node scripts/account.mjs --member
```

For local development use `npm run account -- --member`. Running the member command with an existing member’s username resets that member’s password.

The owner may enable **Sharing Allowed** for either permission. View members with sharing enabled may invite viewers. Edit members with sharing enabled may invite viewers or editors. Under **People with access**, the owner may adjust permissions, cancel a pending invitation, or remove one member. Removing a member preserves other accepted memberships and cancels that member’s outstanding invitations. Only the owner may invite a removed member back.

### Configure invitation texts

Set `DAYBOOK_TWILIO_ACCOUNT_SID` and `DAYBOOK_TWILIO_AUTH_TOKEN` in the installation's private `.env` or secret manager. Set `DAYBOOK_TWILIO_MESSAGING_SERVICE_SID` to the Messaging Service for Daybook, or set `DAYBOOK_TWILIO_FROM_NUMBER` to its SMS-capable number in international format. Setting both selects a specific sender in that service. Recreate the Daybook container after changing these settings.

Each invitation supplies its own delivery callback under `PUBLIC_URL`. The reverse proxy must forward POST requests to that URL. Daybook verifies Twilio's signature before recording a status. Unconfirmed sends can be checked in the Share panel before resending. Setup codes go directly to the recipient.

Before sending or resending an invitation text, the inviter reads the disclosure to the recipient and records their agreement in Share. Daybook records the disclosure, inviter, recipient account, and time for each submission.

For a server-only SMS program, create an `sms-program` directory beside the SQLite database and restart Daybook. While the sender is offline, mobile invitations stay pending for an explicit send when it becomes available. To publish the operator’s program notices, install `terms.html`, `privacy.html`, and `invitations.html` in that directory. Daybook serves them at `sms/terms`, `sms/privacy`, and `sms/invitations` under the workspace URL. A demonstration screenshot named `share.png` can accompany the invitation instructions. Use demonstration accounts for any public screenshot.

The sender and error handling in `lib/twilio` are adapted from LoanServe’s MIT-licensed `server/services/sms-provider-factory.ts`, `server/communications/sms/provider-errors.ts` and `server/webhooks/twilio-request.ts` at revision `70ecf319`.

To identify the registered business in invitation texts, place its name on one line in `sms-program/operator.txt` and restart Daybook. The sender then appears as “Daybook (business name)” in both new-account and existing-account invitations.

## Backups and restore

Create a consistent, integrity-checked SQLite backup:

```bash
docker compose -p daybook -f compose.yaml -f compose.install.yaml exec -T daybook node scripts/backup.mjs
```

The command prints the snapshot path inside the `daybook-backups` volume. Copy backups to storage outside the server, along with `/app/data/upload-assets` from the data volume. JSON exports include attachment metadata but not file bytes or account credentials. Test a restore against a separate volume before replacing a live database. Never copy only the live SQLite file while it is using WAL.

For a manual deployment without Caddy, omit `-f compose.install.yaml` from the backup command.

## Import data

CSV accepts `Title` (or `Name`, `Task`, `Item`), `Status`, `Priority`, `Due date` (`YYYY-MM-DD`), `Notes`, `Category`, `Quantity`, and `ID`. IDs make repeat imports idempotent. Native Daybook JSON is the most complete interchange format. Files in `data/`, `imports/`, and `monday-assets/` are private and intentionally ignored by Git.

Imported Monday update attachments can be served from `/app/data/monday-assets` when copied into the data volume by the owner. They are not bundled with this repository. Daybook is a one-time import destination, not a live Monday synchronization client.

## Develop locally

Requires Node.js 24.8 or newer in the Node 24 line.

```bash
npm ci
npm run account
npm start
```

The development server binds to `127.0.0.1:8098`. `npm test` runs the persistence, import, automation, and authentication tests; `npm run check` checks the JavaScript syntax. Node's built-in SQLite module may print an experimental warning on some Node 24 releases.

With Playwright and Chrome installed, run `node --test test/browser/*.test.mjs` to check public signup, board setup, shared item creation, and person colors in Chrome.

## Scope

Every signed-in member can create a private board using **Add board**. The creator owns the board and manages its invitations, permissions, and Trash. The sidebar lists **My boards** and **Shared with me**. The workspace owner also manages accounts and imports data into their own boards. Monday webhooks, email/push notifications, and time tracking are outside the current scope.
