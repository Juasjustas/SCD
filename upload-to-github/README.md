# Spektras

A spectrum-style live poll for a presentation: each participant picks a little human and moves it
between 7 lanes as the talk goes on. Every move is saved with its time; the results page shows
everyone, their earlier positions, a timeline and the full log.

Question: **Ar savižudiškumas visada yra patologiškas?**

- `index.html` — participant page (phones)
- `results.html` — results page (projector). Add `?raktas=YOUR_KEY` to get the "Kitas etapas" button.
- `config.js` — question, lane names, and the Google Sheet link
- `avatar.js` — drawing of the little humans
- `apps-script/Code.gs` — the Google Sheet backend (where moves are stored)
- `server.py` — optional local test server (`python server.py`), no Google needed

## 1. Connect the Google Sheet (stores the moves)

GitHub Pages only hosts the pages; the moves are saved in a Google Sheet.

1. Create a new Google Sheet (sheets.new).
2. **Extensions → Apps Script**. Delete what's there and paste all of `apps-script/Code.gs`.
3. In `Code.gs`, change `ADMIN_KEY = "pakeisk-mane"` to your own secret word.
4. Pick `setup` in the function dropdown and press **Run**. Allow the permissions it asks for
   (it only touches this sheet). Three tabs appear: *Judesiai*, *Dalyviai*, *Etapai*.
5. **Deploy → New deployment** → type **Web app** → *Execute as:* **Me**,
   *Who has access:* **Anyone** → **Deploy**. Copy the Web app URL (ends with `/exec`).
6. Paste that URL into `config.js` as `SCRIPT_URL`.

If you change `Code.gs` later: **Deploy → Manage deployments → edit → Version: New version**,
so the same URL keeps working.

## 2. Publish on GitHub Pages

1. Create a new **public** repository on github.com.
2. **Add file → Upload files**, drag in all the files and the `apps-script` folder, **Commit**.
3. **Settings → Pages** → *Source:* **Deploy from a branch** → branch **main**, folder **/ (root)** → **Save**.
4. After a minute the site is at `https://<your-username>.github.io/<repo-name>/`
   - Participants: `.../` (make a QR code of this link for your slides)
   - Results: `.../results.html?raktas=YOUR_KEY`

## Before the real presentation

Clear the test rows in the *Judesiai* and *Dalyviai* tabs (keep the header row).
To download the data: in the sheet, **File → Download → Microsoft Excel**, or use the CSV button on the results page.

Participants' progress is kept on their phone too: if they close the page and come back
(same phone and browser), their little human is where they left it, and any moves made
without internet are sent when the connection returns.
