This repository is for a project called "Lara Baby". It is a PWA using React, Vite, TypeScript and Supabase.

**The pieces**

- **Frontend:** React, TypeScript and Vite, with `vite-plugin-pwa` for the app icon and offline loading.
- **Backend:** Supabase for the database, logins, and live updates between phones.
- **Hosting:** Cloudflare Pages, Netlify or Vercel. Their free tiers should be plenty for a family, and you don't need to buy a domain.

**Database**

- `babies`: name and birth date.
- `profiles`: one row per login, with a display name.
- `family_members`: links each login to a baby.
- `events`: baby, type (feeding, diaper, medication), time it happened, who logged it, notes, and type-specific details as JSON.

Turn on **Row Level Security** for every table, so only linked family members can read or write. This matters because anyone can reach a web app's API. Also disable public sign-ups and create the few accounts yourself.

**Build order**

1. Set up Supabase tables and security rules.
2. Add email and password login.
3. Make one-tap logging buttons and a timeline of today's events.
4. Add editing, live updates and "last fed / last dose" summaries.
5. Make it installable, deploy, and add a data export for backups.

**Limitations**

- **iPhone install:** open the site in Safari, tap Share, then "Add to Home Screen."
- **Reminders:** push notifications work on iPhone (iOS 16.4 or later) only after installing, and need some server code to schedule and send them.
- **Offline:** loading the app offline is easy, but saving entries offline and syncing later takes extra work. I'd skip it at first and show a clear "not saved" message.

If you later want a native app, your database and logins carry over unchanged. I can write the SQL for the tables and security rules next if you like.
