# MITRA

MITRA is a nickname-based text chat: **Meet. Chat. Connect.** It uses HTML, CSS, vanilla JavaScript, Express, Socket.IO, and MongoDB. Chat messages and private-room membership are kept in memory only; reports, blocks, and temporary restrictions are stored in MongoDB.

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

The server intentionally refuses to start without MongoDB and an admin token; it does not silently switch to an in-memory demo database.

## Features

- Nickname-only entry, age-group queues, random text matching, and temporary two-person invite rooms
- Real-time messages, emoji insertion, typing status, online counts, blocking, and reporting
- MongoDB-backed blocks, reports, and one-hour restrictions after a moderator confirms a serious report
- Admin report review at the “Moderation” link; the admin token is sent to the server for each request and is not stored by the page
- Light/dark theme preference and responsive layout
- HTTP rate limiting, per-chat message rate limiting, message size limits, and a basic explicit-content filter
- Reports are automatically removed after six months; invite links expire after ten minutes if unused

## Safety and privacy limits

The age group is self-reported, not verified. MITRA only matches users who selected the same age group; this is not reliable age verification and cannot guarantee that adults and minors are separated. Do not present it as verified age assurance. The application does not collect birthdays, email addresses, or phone numbers.

Text moderation is a small best-effort filter, not comprehensive content detection. Reports are stored for moderator review; users are not automatically restricted just because a report is submitted. A moderator must confirm a serious report to apply the one-hour restriction. Have a real moderation process and safeguarding plan before making the service available to the public, especially to minors.

Chat contents are not saved as chat history. When someone reports a conversation, the report stores the most recent message sent in that room as limited review context. Blocking is stored against a random browser session identifier; clearing local browser storage creates a new identifier and can evade a block. This anonymous setup is not account authentication.

## Deployment

Use a Node.js host with a free tier that supports long-lived WebSocket connections, and provision MongoDB Atlas separately. Configure `MONGODB_URI`, `ADMIN_TOKEN`, `NODE_ENV=production`, and the host-provided `PORT` as server environment variables. Deploy from the repository root with `npm install` and `npm start`; serve the app over HTTPS so browsers can use secure clipboard access and protect admin credentials in transit.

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
