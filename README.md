# MITRA

MITRA is a nickname-based text chat: **Meet. Chat. Connect.** It uses HTML, CSS, vanilla JavaScript, Express, Socket.IO, and MongoDB. Chat messages and room membership are kept in memory only; reports, blocks, and temporary restrictions are stored in MongoDB.

## Requirements

- Node.js 20 or newer
- A MongoDB Atlas cluster (the Atlas M0 free tier is sufficient for development; availability and quotas can change)

## Run locally

1. Copy `.env.example` to `.env`.
2. Replace `MONGODB_URI` with your Atlas connection string. In Atlas, create a database user, allow your development IP address in Network Access, and copy the Node.js connection string. Do not commit `.env`.
3. Replace `ADMIN_TOKEN` with a private random string of at least 32 characters. Keep it out of source control and share it only with trusted moderators.
4. Install and start:

   ```sh
   npm install
   npm test
   npm start
   ```

5. Open `http://localhost:3000`.
6. Open `http://localhost:3000/admin/` and sign in with the same `ADMIN_TOKEN`.

The server intentionally refuses to start without MongoDB and an admin token; it does not silently switch to an in-memory demo database.

## Features

- Nickname, age-group, and gender-choice entry followed by a choice of one-to-one matching or public group chats; gender is displayed in chats, not used for matching
- Public group directory with create/join actions, selected-age-group filtering, an eight-member cap, and automatic removal when empty
- Age-group queues, random text matching, and temporary two-person invite rooms
- Real-time messages, emoji insertion, six curated built-in stickers, limited member photo sharing, typing status, online counts, blocking, and reporting
- Group members can select a specific person to report or block; blocking leaves the group and prevents joining groups together
- MongoDB-backed blocks, reports, and one-hour restrictions after a moderator confirms a serious report
- Same-origin moderator dashboard at `/admin/` for reports, restrictions, and blocks; the token is kept only for the current browser tab
- Light/dark theme preference and responsive layout
- HTTP rate limiting, per-chat message rate limiting, message size limits, and a basic explicit-content filter
- Reports are automatically removed after six months; invite links expire after ten minutes if unused

## Safety and privacy limits

The age group and gender choice are self-selected, not verified. The chosen gender label is shared beside a user's nickname in private and group chats, kept only in active server memory, and not used for matching or stored as a profile. MITRA only matches users who selected the same age group; this is not reliable age verification and cannot guarantee that adults and minors are separated. Do not present it as verified age assurance. The application does not collect birthdays, email addresses, or phone numbers.

Text moderation is a small best-effort filter, not comprehensive content detection. Reports are stored for moderator review; users are not automatically restricted just because a report is submitted. A moderator must confirm a serious report to apply the one-hour restriction. Have a real moderation process and safeguarding plan before making the service available to the public, especially to minors.

Sticker sharing is limited to the six MITRA-provided illustrations. Members may also send one JPEG, PNG, or WebP photo at a time (up to 2 MB and 16 megapixels). The server re-encodes photos to WebP, removes embedded metadata, limits the delivered image to 1280 pixels and 400 KB, and relays it only to the current chat partner. Images are processed in memory and are not saved by MITRA. Animated images and external image links are not supported.

Photo uploads are not automatically scanned for explicit or abusive content. The send prompt prohibits sexual or explicit images and reminds users that recipients can save or screenshot photos. A report of a photo records only a `[Photo shared; image not stored]` marker; moderators cannot review the actual image. Since age groups are self-reported and not verified, these safeguards are not sufficient age assurance or image moderation. Do not treat photo sharing as safe for a public service or for minors without adding effective image moderation and safeguarding processes.

Chat contents and public group membership are not saved as chat history; active rooms live only in the current server process and disappear when empty or when the process restarts. When someone reports a conversation, the report stores the most recent message or a photo-sharing marker from that room as limited review context. Blocking is stored against a random browser session identifier; clearing local browser storage creates a new identifier and can evade a block. This anonymous setup is not account authentication.

## Deployment

Use a Node.js host with a free tier that supports long-lived WebSocket connections, and provision MongoDB Atlas separately. Configure `MONGODB_URI`, `ADMIN_TOKEN`, `NODE_ENV=production`, and the host-provided `PORT` as server environment variables. The admin dashboard is served by this same backend at `/admin/`, so it does not need a separate frontend service or API URL. Deploy from the repository root with `npm install` and `npm start`; serve the app over HTTPS so browsers can use secure clipboard access and protect admin credentials in transit.

Free hosting plans may sleep when idle, restrict concurrent connections or monthly runtime, and change their quotas. MongoDB Atlas free-tier storage and throughput are also limited and may change. Socket.IO chat sessions and private rooms are held in a single server process, so this version is not horizontally scalable; use a compatible shared Socket.IO adapter and revisit rate limits before running multiple server instances.

## GitHub and hosting

1. Create an empty repository on GitHub. From the project folder, initialize Git, add the files, and push the first branch:

   ```sh
   git init
   git add .
   git commit -m "Build MITRA chat app"
   git branch -M main
   git remote add origin https://github.com/YOUR-USERNAME/YOUR-REPOSITORY.git
   git push -u origin main
   ```

2. Connect that repository to a free-tier Node.js host that supports WebSockets. Set its build/install command to `npm install` and start command to `npm start`.
3. Add `MONGODB_URI`, a strong `ADMIN_TOKEN`, `NODE_ENV=production`, and the host's `PORT` as host-side environment variables. Never add real secrets to GitHub.
4. Open the deployed HTTPS URL and verify health, signup, matching, invites, and admin reports. A host that sleeps can delay the first connection; free limits and policies change, so check the provider's current quotas before launch.
"# MITRA-meet.chat.connect" 
