# Rooikat Watch

A data explorer for caracal (rooikat) sightings on the Cape Peninsula, South Africa. The sightings are reported by the public to the [Urban Caracal Project](https://www.urbancaracal.org/report-sightings-roadkill), which studies how caracals survive in and around Cape Town.

It maps every report, follows individual ear-tagged cats over time, and charts when and how people see them. There is a desktop page and a lighter mobile page. Phones are sent to the mobile page automatically.

## Where things live

| What | Address |
|---|---|
| **Data updater** (staff only) | **https://lone-wolfgang.github.io/caracal/update.html** |
| The map | https://lone-wolfgang.github.io/caracal/caracal.html |

**Bookmark the data updater.** It is not on the organization's website, and shouldn't be put there.

The organization's website only *embeds* the map: it shows `caracal.html` from the address above inside a frame. So when the data is refreshed here, the website shows the new data on its own, within a few minutes. **Nothing ever needs changing on the website for a data refresh.**

## Updating the data

You need a web browser and a GitHub account with access to this repository. No other software.

1. **Open the data updater** from your bookmark (the address is above). Not the organization's website: that only shows the map.
2. **Drop in the new `sightings.xlsx` export.** The page reads it on your own computer. Nothing is uploaded: the page is not allowed to connect to the internet at all. It removes reporters' names and emails, fixes the known problems in the data, and shows what it found.
3. **Read the summary and warnings, then click Download.** This saves one file, `sightings.json`. Warnings never stop you downloading. See below for what each one means.
4. **Upload `sightings.json` on GitHub.** Open this repository on GitHub, go into the `data` folder, click **Add file → Upload files**, drag in `sightings.json`, and click **Commit changes** (leave "Commit directly to the `master` branch" selected). It replaces the old file.
   - The file must be called exactly `sightings.json`. If your browser saved it as `sightings (1).json`, rename it on your computer first.
   - **Never upload the `.xlsx` spreadsheet.** It contains reporters' names and emails, and this repository is public.
5. **Wait a few minutes.** GitHub rebuilds the map and publishes it automatically. Watch progress in the repository's **Actions** tab: a green tick means the new data is live, on the map and on the organization's website.

### What the warnings on the update page mean

| Warning | What it means | What to do |
|---|---|---|
| **Activity values not recognised** | An Activity in the spreadsheet isn't on the list of known activities (for example a new typo like "Walkng"). It will show on the map as its own category. | If it's a typo or a variant of an existing activity, ask for it to be added to the list (see [DEVELOPING.md](DEVELOPING.md); Claude can do it). If it's a genuinely new activity, it's fine as it is. You can publish meanwhile. |
| **Coordinates that could not be placed** | A row has coordinates, but they don't fall anywhere in South Africa in any reading. The sighting is left off the map. | Check the Latitude and Longitude cells of that row (the page gives the Excel row number) and correct them in the next export. |
| **Location fixes, some not applied** | A known typo fix couldn't find its row (or found more than one). The fix is skipped. | If the typo was corrected in the spreadsheet itself, the fix can be removed. Otherwise the row changed; ask for the fix to be updated (see DEVELOPING.md). |
| Missing coordinates / Missing date | Rows without coordinates or a date. They are kept in the counts but can't go on the map or the date charts. | Nothing, unless you can fill them in the spreadsheet. |
| Coordinate collisions | Rows sharing a latitude or longitude with an unrelated sighting, almost always a copy-paste slip. Shown as recorded and described in the map's Data notes. | If you can tell which row is wrong, fix it in the spreadsheet. |
| Dropped: dated before 2015 | Sightings dated before the project began. They are left out. | Check that none is a mistyped year. |

**Errors that stop the page** (nothing is produced until they're fixed):

- **Some columns are missing.** The page lists which. The first sheet must have all 18 columns with their usual headings in the first row. Re-export the full sheet.
- **An email address, or a reporter's name or email, would be published.** Names and emails in comments are normally hidden automatically, but this one is somewhere that isn't covered (for example a one-word name, or an email typed into Location). The page says which row and column. Edit that cell in the spreadsheet, save, and drop the file in again.
- **This browser can't run the updater here.** Open the updater from its web address (not a saved copy of the page), in an up-to-date Chrome, Edge, Firefox or Safari.

## If the build fails

1. Open the repository on GitHub and click the **Actions** tab.
2. Click the run at the top with a red ✗. Its summary page shows the error in a red box. If it doesn't, click the **build** job and open the step with the red ✗ (usually "Bundle pages").
3. The message says what went wrong and what to do. The usual cases:
   - **"Uploaded file has the wrong name"**: the browser renamed the download (for example `sightings (1).json`). Delete that file on GitHub (open it, **⋯** menu → **Delete file**, commit), rename the file on your computer to `sightings.json`, and upload it again.
   - **"A spreadsheet was uploaded to the repository"**: see the next section, now.
   - **"data/sightings.json is not in the expected shape" / "damaged" / "old format"**: the uploaded file didn't come straight from the update page, or was edited. Make a new one with the update page and upload it without opening it.
4. While a build is failing, the website keeps showing the last good version, so nothing breaks for visitors. Once you've fixed the problem, the next commit triggers a new build.

## If the spreadsheet was uploaded by mistake

The spreadsheet holds reporters' names and emails, and this repository is public. Act straight away:

1. **Delete it on GitHub:** open the file, click the **⋯** menu (top right) → **Delete file** → **Commit changes**. The build will now work again.
2. **Remove it from the history.** Deleting isn't enough: anyone can still open old versions. Either contact Wolfgang the same day, or, if you're comfortable with git, follow GitHub's guide [Removing sensitive data from a repository](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository) and then ask GitHub Support to clear cached views.

## After the repository moves to another GitHub account

The map's address contains the account name (`<account>.github.io/caracal/…`), so moving the repository changes it. Until step 1 below is done, the organization's website keeps showing the **old** account's copy of the map, which no longer updates.

1. **Website:** in the page that embeds the map, replace the iframe's `src` with the new address:
   ```html
   <iframe src="https://NEW-ACCOUNT.github.io/caracal/caracal.html"
           title="Rooikat Watch" style="width:100%; height:800px; border:0"></iframe>
   ```
   (Keep the other attributes the website already uses; only the `src` changes.)
2. **This README:** update both addresses under [Where things live](#where-things-live) (the only place they are written), and tell staff to update their bookmark for the data updater.
3. **Check:** open the website and confirm the map loads and shows the latest data (Data notes → date range).

Also check, under the new repository's **Settings → Pages**, that the source is set to **GitHub Actions**.

## For developers

How the build works, how to run the tests, and how to change the cleaning rules (activity names, tag colours, location fixes) are in [DEVELOPING.md](DEVELOPING.md).
