# 🌸 Deploy Petal — Free Live URL

This guide gets your Notion-like workspace online using **GitHub Pages** (free static hosting) and **Supabase** (free database/auth/real-time).

## What you need
- A GitHub account (free)
- A Supabase account (free, no credit card required)
- About 10 minutes

---

## Step 1 — Push your code to GitHub

Open a terminal in the `notion-girly` folder and run:

```bash
# 1. Initialize git (if not already)
git init

# 2. Add all files
git add .

# 3. Commit
git commit -m "Initial commit: Petal Notion clone"

# 4. Create a repository on GitHub (github.com/new)
#    Name it something like "petal-notion"
#    Do NOT check "Initialize with README"

# 5. Connect your local repo to GitHub
git remote add origin https://github.com/YOUR_USERNAME/petal-notion.git

# 6. Push
git branch -M main
git push -u origin main
```

Replace `YOUR_USERNAME` with your actual GitHub username.

---

## Step 2 — Enable GitHub Pages

1. Go to your repository on GitHub
2. Click **Settings** → **Pages** (left sidebar)
3. Under **Build and deployment** → **Source**, select **Deploy from a branch**
4. Under **Branch**, select `main` and folder `/ (root)`
5. Click **Save**

Wait ~1–2 minutes. GitHub will show a live URL like:
```
https://your-username.github.io/petal-notion/
```

That's your website! Open it and you should see the Petal sign-in screen.

---

## Step 3 — Set up Supabase (free database)

1. Go to [supabase.com](https://supabase.com) and sign up (free)
2. Click **New Project**
3. Choose a name (e.g., `petal-notion`)
4. Set a database password (save it somewhere)
5. Wait for the project to be ready (~1 minute)

### Get your API keys
1. In Supabase, go to **Settings → API**
2. Copy **Project URL** and **anon public key**

### Run the database schema
1. In Supabase, go to **SQL Editor**
2. Paste the entire contents of `database.sql` from this project
3. Click **Run**

This creates your `pages`, `blocks`, `profiles`, collaborators table, and storage bucket with security policies.

---

## Step 4 — Connect your app to Supabase

Open `supabase.js` in your project and replace the placeholders:

```js
const SUPABASE_URL = 'https://your-project-ref.supabase.co';
const SUPABASE_ANON_KEY = 'your-anon-public-key';
```

Save the file, commit, and push again:

```bash
git add supabase.js
git commit -m "Add Supabase credentials"
git push
```

GitHub Pages will automatically redeploy. Your live site is now connected to your free Supabase database.

---

## Step 5 — Test it

1. Open your GitHub Pages URL
2. Sign up with an email and password
3. Create a page, type something, upload a cover image
4. Open the same URL in a **different browser** or **incognito window**, sign in with a second account
5. Share the page (use the Share button or manually add a collaborator in Supabase) to see real-time sync

---

## 🔒 Security note

The Supabase **anon key** is meant to be public in client-side apps. Your data is protected by **Row Level Security (RLS)** — the policies in `database.sql` ensure users can only read/write their own pages (or pages they're collaborators on). Never share your **service_role** key.

---

## Optional: Custom domain

1. In GitHub Pages settings, click **Add a domain**
2. Enter your domain (e.g., `petal.yourname.com`)
3. Follow the DNS instructions GitHub gives you
4. Enable **Enforce HTTPS**

---

## Troubleshooting

| Problem | Fix |
|---------|-----|
| Blank white page after deploy | Open browser DevTools (F12) → Console to see errors. Usually means Supabase keys are wrong. |
| Can't sign up | Check that you ran `database.sql` in Supabase SQL Editor. |
| Images don't upload | Make sure you ran the storage bucket creation in `database.sql`. |
| GitHub Pages shows old version | Wait a minute and hard-refresh (`Ctrl + F5`). |

---

## Folder structure

```
notion-girly/
├── index.html        # Main UI + auth overlay
├── style.css         # Girly design
├── app.js            # Editor logic + Supabase integration
├── supabase.js       # Supabase client + helpers
├── database.sql      # Run this in Supabase SQL Editor
└── DEPLOY.md         # This file
```

Your site is now live for free! 🎀