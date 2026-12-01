# The 12 Days of Runmas

A static site (GitHub Pages) with a Supabase backend. No build step.

```
index.html   page shell
styles.css   styles
app.js       all front-end logic (supabase-js from CDN)
config.js    your Supabase URL + anon key
supabase/runmas.sql   schema, row-level security, game rules
```

## Launch checklist

### 1. Supabase (about 10 minutes)
1. Create a **new project** so Runmas users stay separate from Crew Control's auth users.
2. In the SQL editor, run `supabase/runmas.sql`.
3. Go to **Authentication → Sign In / Providers** and make sure Email is enabled. You can leave "Confirm email" on.
4. Go to **Authentication → SMTP** and point it at Resend, the same setup as Crew Control. The built-in email sender is heavily rate-limited and won't survive a launch.
5. Go to **Authentication → Rate Limits** and raise the email-sending limit for launch day.
6. Go to **Authentication → URL Configuration**:
   - Site URL: `https://12days.crewcontrol.app/`
   - Redirect URLs: `https://12days.crewcontrol.app/**`
7. Go to **Authentication → Email Templates → Magic Link** and add the code so people who open the email in another app can still sign in:
   ```html
   <h2>Your Runmas sign-in 🎄</h2>
   <p><a href="{{ .ConfirmationURL }}">Tap here to sign in</a></p>
   <p>Or enter this code: <strong>{{ .Token }}</strong></p>
   ```
   Do the same for the **Confirm signup** template, which is used for first-time users.
8. Copy the Project URL and the anon public key into `config.js`.

### 2. GitHub Pages
1. Create a new repo in `appen-agency` and push these files.
2. In **Settings → Pages**, choose Deploy from branch, `main`, `/ (root)`.
3. The custom domain `12days.crewcontrol.app` is set by the `CNAME` file. In GoDaddy, add a `CNAME` record pointing `12days` to `appen-agency.github.io`. Then tick **Enforce HTTPS** once the certificate is issued.

### 3. Smoke test
Sign in on your phone, set up a profile, log Day 1 (it works from 1 December), create a flock, open the invite link in another browser, and share your tree.

## Game rules (enforced in `log_day`)
- Day N is your Nth consecutive day, worked out in the player's own timezone.
- Streaks can start between 1 and 20 December and must end by 31 December.
- Yesterday can be logged until 12:00 local time.
- A missed day breaks the streak. The next run starts a new attempt, and the leaderboard keeps your best.
- Gifts: Day N = N(N+1)/2, plus 1 per side quest. A full streak is 364 before bonuses.
- Walking counts, on the same tiers. The wording says "run or walk" throughout.
- Distance bonus: the player can enter how far they went (in their tier's unit). Each whole extra unit beyond the day's target earns +1 gift, up to 12 a day. Anything under the target is rejected.

## Strava images
Each logged day gets a 1080×1350 "Day N" image (📸 buttons). On a phone it opens the share sheet, so players can tap Save Image and then add it to the activity in the Strava app. On desktop it downloads. No Strava API is involved.

## Next season
Change the dates in `runmas_season()` (SQL) and `SEASON` (app.js).
