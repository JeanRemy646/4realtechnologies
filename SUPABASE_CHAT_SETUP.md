# Supabase chat setup

The chat UI in `index.html` uses Supabase Auth, Postgres, and Realtime. It does not store OTPs or grant admin access in the browser. The admin account is allow-listed by its Supabase user ID, which is not exposed to visitors; Row Level Security limits visitors to their own conversations.

## 1. Create the Supabase project

1. Create a Supabase project and open **SQL Editor**.
2. Run [`supabase/schema.sql`](./supabase/schema.sql).
3. In **Project Settings → API**, copy the Project URL and the `anon`/publishable key. Never put a `service_role` key in the website.
4. In Supabase **Authentication → Providers**, enable Email and Anonymous sign-ins. Create the admin account before using admin OTP; OTP sign-in does not create an account.
5. Add the admin's Supabase user ID to the private allow-list. In SQL Editor, replace the email below with the admin login address, then run:

   ```sql
   insert into public.chat_admin_users (user_id)
   select id from auth.users where email = 'YOUR_ADMIN_EMAIL'
   on conflict do nothing;
   ```

   Confirm it was added with `select count(*) from public.chat_admin_users;`. The email is used only in this one-time setup query and the admin's login form; it is not shown in the public interface or stored in the website config.
6. In **Authentication → URL Configuration**, add the deployed website URL to the allowed redirect URLs.
7. For a numeric code instead of a magic link, update the Supabase **Magic Link** email template to display `{{ .Token }}`. Supabase may require an SMTP provider for reliable production email delivery.

## 2. Add the public project settings

Near the end of `index.html`, immediately before the Supabase chat integration script, add this configuration script and replace the two values with the project URL and `anon`/publishable key:

```html
<script>
    window.CHAT_CONFIG = {
        supabaseUrl: 'https://YOUR-PROJECT.supabase.co',
        supabaseAnonKey: 'YOUR_SUPABASE_ANON_KEY'
    };
</script>
```

The anon/publishable key is intended for browser use; Row Level Security is the security boundary. Do not expose a `service_role` key or email-provider secret.

## 3. Behavior and retention

- Visitors get an anonymous Supabase session and can read/send messages only in their own conversation.
- Only the admin user ID added to the private database allow-list can read the shared inbox and publish admin presence.
- Admin online status is based on a server-stored heartbeat and goes offline after 75 seconds without one.
- Realtime updates refresh open conversations and the inbox. The admin can enable browser desktop notifications from the bell button.
- Conversations and their messages are deleted by the scheduled daily cleanup after 30 days without a new message.

Anonymous sign-ins and email delivery are subject to your Supabase project settings and quotas. Test OTP delivery, RLS, Realtime, and scheduled cleanup in the deployed project before sharing the chat publicly.
