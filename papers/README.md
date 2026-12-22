# NCETA-2027 paper system

Site: https://vadlashiva.github.io/nceta2027/papers/

GitHub Pages shows the pages. A private Google Sheet and Drive folder keep the
papers, reviews and email addresses, because this repository is public and
GitHub Pages cannot receive files or send emails. Everything is free.

**Never put papers, reviews, the reviewer list or the chair link in this repository.**

## Set up the Google service (about 10 minutes, once)

Use the Google account that owns the paper submission form. If you are signed in
to several accounts, use an Incognito window with only that one.

1. Open [sheets.new](https://sheets.new) and name the sheet `NCETA-2027 Papers`.
2. Choose **Extensions > Apps Script**. Replace the content of `Code.gs` with
   [google-service/Code.gs](google-service/Code.gs).
3. Click the gear and tick **Show "appsscript.json" manifest file in editor**.
   Replace that file's content with
   [google-service/appsscript.json](google-service/appsscript.json). Save both.
4. Reload the sheet. Choose **Conference > 1. Set up** and allow access.
   Google warns that the app is not verified because it is your own script:
   choose **Advanced > Go to project > Allow**. If no new tabs appear, run it again.
5. In Apps Script choose **Deploy > New deployment > Web app**.
   Execute as: **Me**. Who has access: **Anyone**. Deploy and copy the address
   that ends in `/exec`.
6. Put that address in [config.js](config.js) and commit.
7. In the sheet choose **Conference > 2. Show my chair link**. Keep it private.

**If Extensions > Apps Script shows "Page not found"** (this happens when several
Google accounts are signed in): open [script.google.com](https://script.google.com)
in the right account, choose **New project**, do steps 2 and 3 there, and put the
sheet's ID in `SHEET_ID` at the top of `Code.gs`. Then choose **setup** in the
function list and click **Run**. Run **showChairLink** to get the chair link by email.

## Run the conference

1. **Settings:** fill in Organiser Emails and Reply To. Leave Email Mode on Test.
2. **Import:** paste the link of the form's response sheet, preview, import.
3. **Reviewers:** paste your list.
4. **Papers:** assign reviewers automatically, then check the result.
5. **Emails:** send a test to yourself, switch Email Mode to Live, send invitations.
6. **Papers:** enter similarity %, read reviews, record decisions.
7. **Emails:** send the decisions.

A free Gmail account can email about 100 people a day; a university Workspace
account about 1,500. Unsent emails stay waiting.

If you change `Code.gs` later: **Deploy > Manage deployments > pencil > New version**.
The address stays the same.
