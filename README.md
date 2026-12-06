# ChalaDo (Vercel + Supabase + Meta WhatsApp Cloud API)

100% real, multi-user **WhatsApp Marketing & Lead CRM** with **zero static/fake data** — built specifically for **Vercel** hosting so you can share one live URL with anyone.

## What You Need (All Free Tier)
No MCP is required. You only need **2 free connections**:
1. **Supabase** (Free PostgreSQL database — stores every user's leads, chats, and credentials)
2. **Meta WhatsApp Cloud API** (Official WhatsApp API — each user connects their own number inside the app!)

---

## Step 1: Setup Supabase Database (2 Minutes, One-Time)
1. Go to **https://supabase.com** → **Start your project** → Create a free project.
2. In the left sidebar, click **SQL Editor** → **New query**.
3. Open `supabase_schema.sql` from this zip, copy-paste everything into the SQL Editor, and click **Run**.
4. Go to **Project Settings → API** and copy:
   - **Project URL** (`SUPABASE_URL`)
   - **service_role secret key** (`SUPABASE_SERVICE_ROLE_KEY`)

---

**Updating an existing deployment?** Run the updated `supabase_schema.sql` in the linked Supabase project before redeploying.

Apply `free_beta_schema.sql` after the base schema, followed by `beta_message_quota_schema.sql`. The beta gives each beta workspace an allowance of 500 outgoing messages and counts messages accepted by Meta. ChalaDo reserves a slot before sending and releases it on a definitive rejection. An unconfirmed request holds a slot. Existing non-beta workspaces retain their plan. Product operators can review feedback in the Supabase `beta_feedback` table.

Apply `workspace_preferences_schema.sql` before deploying so existing workspace preferences and account contact details can be read.

Apply `guided_ai_schema.sql` before deploying guided AI setup. New workspace owners answer guided questions during registration. Owners can edit the saved answers or add brochures and offers from **AI Agent**.

Apply `automation_schema.sql` before deploying **Automations**. Owners can describe and revise drafts, test sample WhatsApp messages, approve a version, pause it and review runs. Approved workflows run on eligible inbound WhatsApp text or button replies before the standard AI reply. The first matching rule in the oldest matching automation wins.

Apply `inbox_ai_schema.sql` for Inbox AI drafts, reply language and conversation limits, plus first-message and contact-tag workflow rules. Workspace owners and operators can draft a reply or pause and resume AI from the conversation.

Apply `campaign_analytics_schema.sql` before deploying campaign reports. Bulk sends with the same campaign label share a report. The default ChalaDo marketing label is regular outreach. Older contact labels appear in the sidebar with limited history because historical messages lack campaign attribution.
Apply `campaign_inbox_schema.sql` after it for campaign-scoped Inbox filters.
Apply `campaign_workflow_schema.sql` before deploying campaign workflow cards. Activate a flow, then use it in a campaign to link the opening template's replies. Team handoffs appear in Inbox and can also send the configured carrier SMS alert.

The product landing page is at `/` and the workspace is at `/app`. From **Automations**, owners can draft a WhatsApp reply-button menu, test each choice, and activate the approved version. Button replies are scoped to the active workflow version and the original conversation.

## Step 2: Deploy to Vercel (2 Minutes, One-Time)
1. Upload this folder (`chalado`) to a new GitHub repository.
2. Go to **https://vercel.com** → **Add New → Project** → Import your GitHub repo.
3. Under **Environment Variables**, add the 2 keys from Step 1:
   - `SUPABASE_URL`
   - `SUPABASE_SERVICE_ROLE_KEY`
4. Click **Deploy**. You will get a live link like `https://chalado-inbox.vercel.app`.

---

## Step 3: How YOU or ANY Other User Sets Up Their WhatsApp (Inside the App — 2 Minutes)
Share your Vercel link with anyone! They just do this:
1. Open the Vercel link → Click **Create Account** (Sign Up with email & password).
2. The app automatically opens the **3-Step WhatsApp Setup** popup showing their **personal Webhook URL** (`https://your-app.vercel.app/webhook/<their-user-id>`) and **Verify Token**.
3. In **https://developers.facebook.com** → Your App → **WhatsApp → Configuration → Webhook → Edit**:
   - Paste the **Webhook URL** and **Verify Token** → Click **Verify and Save** → Subscribe to **`messages`**.
4. Copy the **Access Token**, **Phone Number ID**, and **WhatsApp Business Account ID** from Meta. Copy the **App Secret** from the Meta app's settings. Enter them in ChalaDo and click **Save & Verify Connection**.
5. Try a message to an authorized test recipient, then reply from that recipient's WhatsApp. Check that the reply and delivery status appear in Inbox.

The beta does not require an ChalaDo payment method. Meta can charge for messages according to the tester's WhatsApp setup and usage.

Done! Now:
- Incoming WhatsApp replies auto-appear in **Inbox** (auto-tagged `Interested`, `Free text`, `Not interested`, `Opted out`).
- Unreplied bulk CSV contacts stay in **No response** until they reply.
- Replies sent from the app go straight to the customer's WhatsApp.
- **Dashboard** tracks Demos Booked/Done, Follow-ups, and App Sold, and **Download Excel (.xlsx)** exports a real formatted workbook anytime.

## Shared Gemini Setup
Set `GEMINI_API_KEY` in Vercel production environment variables and redeploy. ChalaDo uses the server-side key for every signed-in account. Users can test AI and generate scripts immediately. Each account can enable WhatsApp auto-replies when ready.

## Team Access

Apply the updated supabase_schema.sql before deploying this version. The workspace owner can open Team, enter a teammate's email, choose Viewer or Operator, and share the invite link. The recipient signs in or creates an account using the invited email. Links expire after seven days and can be used once.

Viewers can read the business inbox, dashboard, and leads. Operators can also add or edit leads and send individual WhatsApp replies. The owner manages integrations, team access, bulk sends, exports, and lead deletion. Use the Team workspace selector to return to your own workspace.

## Security Update

Run the updated supabase_schema.sql before deploying. New sessions last up to 30 days in the same browser. Sign out to revoke the current session immediately. Older 24-hour sessions retain their original expiry. Bookmark `/app?view=inbox` to open the Inbox directly. Each workspace owner configures the Meta App Secret for their own WhatsApp connection. Invited teammates use the workspace owner's connection under their assigned role. Teammates who also run their own workspace configure their own WhatsApp connection there. Meta webhook POST deliveries are rejected until the signing secret is configured and the signed phone number matches the connected phone number.

## Outbound media

ChalaDo stores one private copy per workspace and file hash for local PDF and image attachments. WhatsApp media IDs are reused per connected sender for up to 25 days. Campaign jobs store a reference. Temporary voice uploads are removed after use.

Set the server-only environment variables APPX_MONTHLY_WORKSPACES and APPX_YEARLY_WORKSPACES to comma-separated workspace IDs to assign media allowances before billing integration is available. Monthly allows PDF 10 MB and image 3 MB. Yearly allows PDF 25 MB and image 5 MB. Existing unassigned workspaces have PDF 20 MB and image 3 MB. The shared WhatsApp voice limit is 16 MB. The private appx-outbound-media bucket is created on first upload.

## Workspace AI provider

Owners connect a Gemini or OpenAI API key in AI Replies, load available text models, and save their business facts. The server uses those facts for the prompt and keeps the key encrypted. Configure APPX_AI_KEY_ENCRYPTION_SECRET as a stable server-only secret before connecting workspaces if you want encryption independent of the Supabase service key. When unset, the service key is used to derive the encryption key. Changing the effective encryption secret requires affected workspaces to reconnect. Existing workspaces that have not configured or disconnected a provider can continue to use the legacy deployment Gemini connection. New workspaces use their own provider keys.

## Account tools and manual payment proofs

Set APPX_SUPPORT_WHATSAPP to the ChalaDo support number in international format. Checkout uses separate bundled UPI QRs for Monthly (₹699) and Yearly (₹6,999). APPX_MONTHLY_UPI_QR_URL can override the monthly image. A payment submission requires a 12-digit reference and a JPEG or PNG screenshot. The server creates a private appx-private-payment-proofs bucket and saves a single pending record per workspace. The pending record does not activate the plan. Owner review and plan activation are separate work.

## Private admin portal

Deploy the same code to a separate HTTPS hostname and use the same Supabase URL and service-role secret. Configure APPX_ADMIN_ORIGIN (the exact HTTPS origin without a trailing slash), APPX_ADMIN_EMAIL (one admin address), and APPX_ADMIN_PASSWORD_HASH on that deployment only. Open /admin on that hostname. The public ChalaDo deployment responds with 404 for admin requests when those values are unset, and its sidebar has no admin link. Create the password hash with the repository's hashPassword helper in api/_lib.js and enter only the hash in the hosting environment. Do not paste the password into chat, commit it, or reuse an ChalaDo customer password.

The portal reads existing payment submissions from the private payment-proof bucket. Verify actual settlement and UTR before approval. The selected monthly or yearly plan grants 30 or 365 days respectively and applies its attachment limits. Approvals remove the workspace's trial send cap while its subscription is active. If a paid period is already active, the approved duration is added after its expiry. Customer support requests created with Submit support request appear in the Support requests inbox, where the admin can mark them resolved or reopen them.

In Users, open Review payment & grant plan to see the latest payment proof, its UTR, the selected duration, and the grant action for a pending payment. Account access and paid plan approval are independent.

To also email new support requests to chalado.support@gmail.com, configure `CHALADO_RESEND_API_KEY` and `CHALADO_SUPPORT_FROM_EMAIL` on the production Vercel backend that runs `api/auth.js`. Use a sending address from a verified Resend domain and redeploy that backend. The admin inbox displays the email submission status. Support tickets are saved before the email request, and payment proofs stay in the private admin inbox.
