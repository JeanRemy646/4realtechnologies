# Firebase chat on the Spark plan

The chat uses Firebase Anonymous Authentication for visitors, Firebase email-link sign-in for the admin, and Cloud Firestore for private conversations. It does not require Cloud Functions, SMTP secrets, App Check setup, or a billing account.

## 1. Enable the Firebase sign-in methods

In Firebase Authentication → Sign-in method:

1. Enable **Anonymous** for visitors.
2. Enable **Email/Password**, then enable **Email link (passwordless sign-in)**.
3. Keep `4realtechnologies.vercel.app` in **Authentication → Settings → Authorized domains**.

The admin Authentication account already exists. The admin enters their private email in the chat’s **Admin** sign-in panel and opens the emailed link. If opening it on another device, enter the same email there to finish signing in. The email is not stored in the website source.

## 2. Deploy Firestore rules

From the project directory, sign in to Firebase CLI if needed and deploy the rules:

```powershell
firebase login
firebase deploy --only firestore:rules
```

The rules restrict the inbox to the admin account’s UID, allow visitors to access only their own conversations, and permit cleanup only for conversations inactive for more than 30 days. The admin UID is in the rules and client code; the admin email is not.

## 3. Deploy and test the site

Deploy `index.html` and `firebase-chat.js` to Vercel. Test on `https://4realtechnologies.vercel.app`:

1. Open the chat as a visitor and send a message.
2. Open **Admin**, enter the admin email, and request a sign-in link.
3. Open the email link on the same device and verify that the conversation appears in the inbox.
4. Send a reply and check unread indicators, online status, and browser notifications.

**Cleanup timing:** expired conversations are deleted the next time the admin signs in, not at an exact scheduled time. This is the trade-off for avoiding a billed server-side scheduler.
