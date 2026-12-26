# Releasing CANTRE

How to put a new version on the [live site](https://orgonag.github.io/cantre-research/), look at
it, record it, and go back if it is wrong.

**Nothing deploys by itself.** Merging to `main` publishes nothing. Every deployment is started by
hand, and each one needs the owner's explicit go-ahead.

Is the live site broken now? Start at [Go back](#go-back).

On a phone, use GitHub's website in the browser, signed in. If a button is missing, ask the browser
for the desktop version of the page. The `gh` commands do the same from a computer.

## Before a release

1. The change is merged to `main`, and the latest
   [CI run on `main`](https://github.com/orgonag/cantre-research/actions/workflows/ci.yml?query=branch%3Amain)
   is green.
2. **Unreleased** in the [changelog](../CHANGELOG.md) says what changes for people who use the
   app.
3. If the rail data change, the work in
   [Refresh the government data](#refresh-the-government-data) is done and merged.
4. If the change raises `SNAPSHOT_FORMAT_VERSION`, or adds a field that the data manifest must
   have, the new app still opens the data that the previous release saved. A phone can start the
   new app out of coverage, with only those data. The test "opens the data that the previous
   release saved, with no connection" in
   [client.test.ts](../packages/data-client/test/client.test.ts) checks this.
5. No library that ships in the app has a known vulnerability
   ([Check the libraries](#check-the-libraries)).
6. You know the way back. Note the number of the run that made the live site. It is the newest
   green one in the
   [list of deployments](https://github.com/orgonag/cantre-research/actions/workflows/deploy.yml),
   unless you have gone back since. [Go back](#go-back) says whether that run can still be
   published again.

## Publish

1. Open
   [Deploy to GitHub Pages](https://github.com/orgonag/cantre-research/actions/workflows/deploy.yml).
   In the repository it is under **Actions**. On a phone, tap **More** first.
2. Tap **Run workflow**. A small form opens. Leave the branch at `main`, because no other branch
   can be published, and tap **Run workflow** in the form.
3. Open the new run at the top of the list. Wait until it is green, about half an hour. A slow
   government server can add 20 minutes, and the wait for a free Mac at GitHub about 10. After 15
   minutes without a Mac GitHub cancels that job ([If the run is red](#if-the-run-is-red)).

```sh
gh workflow run deploy.yml --ref main
gh run watch
```

## What the run checks by itself

Nothing is published until `ci` and `build` are green.

- **`ci`** runs all the automatic tests, as on a pull request. Most browser tests open the app as
  it is published, under `/cantre-research/`.
- **`build`** makes the site. It stops if:
  - a government file is not exactly the recorded one;
  - a data file is missing, empty or wrong, the page looks for its files at another address, or a
    phone could not store the app for use without a connection
    ([check-site.mjs](../scripts/check-site.mjs));
  - the mileage between two neighbouring calibration points does not fit the track between them
    ([check-endpoints.mjs](../scripts/check-endpoints.mjs));
  - the site is too large or lacks its licence notices
    ([check-budget.mjs](../scripts/check-budget.mjs));
  - the rail data changed, but not their dataset version. For this it reads the live site
    ([check-version.mjs](../scripts/check-version.mjs));
  - the finished site does not show a milepost, the position and the main lines on the map in a
    browser, or not when it is opened again without a connection
    ([site.spec.ts](../app/e2e/site.spec.ts)).
- **`deploy`** publishes the site. Then it fetches every live file as a visitor does and compares
  it with the file that was built ([site-files.mjs](../scripts/site-files.mjs)). GitHub can serve
  the previous copy for up to 10 minutes, so the job keeps trying for 12.

A green run does not show that the app works on a real phone, or that a milepost is right in the
field.

## If the run is red

Open the red job and read the last lines of the red step.

- **`ci` or `build` is red.** Nothing was published, and the live site has not changed. Get the
  cause fixed, then start a new run.
  - The job `safari` was cancelled and shows no steps: GitHub had no free Mac for 15 minutes. Nothing
    is wrong with the change. At the top right of the run choose **Re-run jobs**, then **Re-run
    failed jobs**. The jobs that passed are not repeated.
  - For `DOWNLOAD_FAILED`, `TRUNCATED_DOWNLOAD` or `HASH_MISMATCH`, read
    [When a government server is down](#when-a-government-server-is-down-or-a-file-has-changed).
  - `SAME_VERSION`: the rail data differ from the live data, but both have the same version. If
    only the date of a download changed in `pipeline/sources`, get that change undone, as in
    step 2 of [the refresh](#refresh-the-government-data). Otherwise get the pipeline version
    raised ([release rule](../pipeline/README.md#national-output)).
  - A line that begins with `check-endpoints` or `NOT_WHOLE`: the pipeline made wrong or damaged
    data, or the app was built wrongly. A new run gives the same result. Get the cause fixed first.
  - `check-version` got no usable answer from the live site: start a new run later. If the live
    site itself is broken, [go back](#go-back) by way A first, which skips this check.
  - The step "Open the site in a browser" is red: start a new run once, in case the computer was only
    slow. If it is red again, the app does not work with these data. Get the cause fixed first. The
    page of the run keeps a recording of the browser for 7 days (`cantre-site-e2e-trace`).
- **`deploy` is red at "Publish to GitHub Pages".** GitHub did not finish publishing. Repeat the
  job: at the top right of the run choose **Re-run jobs**, then **Re-run failed jobs**.
- **`deploy` is red at a later step.** The new site is already live, but the check did not pass.
  Lines that begin with `WRONG` name each file that is missing, old or different. Repeat the job
  in the same way. If it is red again, [go back](#go-back).

## Look at it on a phone

1. Open the site and let it finish loading. Then close every CANTRE tab and window, wait a few
   seconds and open the site again. This lets the phone
   [change to the new version](QUICK-START.md#updating-a-cached-copy). If the app says that a new
   version is ready, tap **Update**.
2. **Menu → About**: the **App build** is the short commit code near the top of the run's page. The
   app of runs 1 to 11 shows no code. If you do not see what you expect, the phone still has the
   previous version. Wait 10 minutes and do step 1 again.
3. **Menu → Data and sources**: **Government data retrieved** and **Dataset version** are the ones
   you expect. If a newer data set is offered, tap **Update data** and wait until it is installed.
   Below them it says that the app itself is saved on the device.
4. Search for a subdivision. The map shows its tracks.
5. Allow location, outdoors if you can. The counter shows **GPS live**, a route and a milepost.
6. Use the phone for something else for half an hour, then go back to the app. The map still shows
   the tracks and your position.
7. Turn on airplane mode, close the app and open it again. The tracks and the search still work.

## Record it

Do this in a pull request after the deployment. The documents are not part of the site, so it
needs no new deployment.

- [CHANGELOG.md](../CHANGELOG.md): give the text under **Unreleased** a heading and a line of
  links with the dataset version, like the entries below it. Leave an empty **Unreleased** at the
  top.
- [RESEARCH.md](RESEARCH.md): add a dated entry with links to the pull request, the commit, the
  CI run and the deployment run. Add the dataset version, what was checked on which phone, and
  what was not checked. The
  [entry of December 15](RESEARCH.md#map-search-and-cached-rail-data--2026-12-15) is an example.

## Go back

### Way A: publish an earlier site again

Each run keeps its finished site for 30 days. This way publishes that copy again. It builds
nothing and needs no government server.

1. In the
   [list of deployments](https://github.com/orgonag/cantre-research/actions/workflows/deploy.yml),
   open the last good run, not the bad one. It must be less than 30 days old and still list its
   artifacts, `github-pages` and `site-files`. Runs 1 to 11 kept theirs for one day only, so the
   first release after them can be undone only by way B.
2. Open the list of jobs. On a phone, tap **Summary**.
3. Tap the round arrows beside **deploy**, then **Re-run jobs**. If another deployment is still
   running, this one waits for it. Wait until the job is green. That can take 15 minutes.

Do not choose **Re-run all jobs**. That builds everything again, and the stored site can be lost.

```sh
gh run list --workflow deploy.yml
gh run view RUN_ID --json jobs --jq '.jobs[] | {name, databaseId}'
gh run rerun --job JOB_ID
```

`JOB_ID` is the `databaseId` that the second command shows for `deploy`.

The repeated job also checks that the earlier site is really back. The bad change is still in
`main`. Get it fixed or reverted (steps 1 to 3 of way B) before the next deployment.

### Way B: take the change out of `main`

This works for a run of any age, but it is a full release and takes as long.

1. If the release is already [recorded](#record-it), undo that pull request first, as in steps 2
   and 3. Otherwise GitHub cannot revert the release, because both changed the same lines.
2. Open the merged pull request and tap **Revert** near the bottom (`gh pr revert NUMBER`).
   GitHub makes a new pull request that undoes the change.
3. Merge it when its checks are green.
4. [Publish](#publish).

The first release after run 11 brought this guide into the repository. Reverting it takes the guide
out of `main` again, so keep this page open until you are done. The app of run 11 then comes back. It
shows no **App build**, says **Snapshot date** in place of **Government data retrieved**, and does
not say whether the app itself is saved.

If the change was a data refresh, prefer way A. Way B needs the earlier government files, and the
government server may no longer have them.

### After going back

[Look at it on a phone](#look-at-it-on-a-phone) and [record it](#record-it), as for a release. The
app offers a data update whenever its dataset version differs from the one on the site. So phones
that already have the newer data are offered the older data as an update.

## Refresh the government data

The rail data change only when someone does this. It needs a computer with the
[pipeline set up](../pipeline/README.md#run-it), and it ends in a pull request.

1. Download every file again and record what arrives:

   ```sh
   for file in pipeline/sources/*.json; do
     python -m cantre_pipeline acquire --source "$(basename "$file" .json)" --record
   done
   git diff --stat pipeline/sources
   ```

   The address of the Transport Canada inventory names the 2023 file. For a newer one, first
   change the address in [provinces.py](../pipeline/src/cantre_pipeline/provinces.py).
2. Look at each changed record. If its `sha256` is the same, the file is the same, so undo the
   change to that record. If you keep it, the snapshot date can move while the dataset version
   stays, and then the deployment stops with `SAME_VERSION`.
3. If you changed pipeline code and the output changes with it, raise the pipeline version
   ([release rule](../pipeline/README.md#national-output)). A new file or threshold gives a new
   dataset version by itself.
4. Build the data and check the mileposts:

   ```sh
   python -m cantre_pipeline national --out build/national --check-budget
   python pipeline/scripts/lay_out_site_data.py build/national build/site
   npm ci
   npm run build -w @cantre/core
   node scripts/check-endpoints.mjs build/site/data
   ```

5. Compare the counts that `national` prints for each province with those of the previous release.
   They are in the log of that deployment, in the `build` job under "Build the national snapshot".
   GitHub keeps a log for 90 days. Find the reason for every large difference before you go on.
6. If pipeline code or a threshold changed, make the test data again, in this order:

   ```sh
   python pipeline/scripts/make_golden.py
   python pipeline/scripts/make_e2e_fixture.py
   ```

7. Run the [pipeline checks](../pipeline/README.md#development) and the
   [app checks](../README.md#checks). Some tests count Saskatchewan's records, so a new file for
   that province makes them fail. Change those numbers only when you know why they differ.
8. Update the versions, years, dates and hashes in [DATA-LICENSES.md](DATA-LICENSES.md). Compare the
   operator names with the [company table](COMPANIES.md#source-names-and-display-aliases).

## When a government server is down or a file has changed

GitHub keeps a copy of the source files for 7 days after the last deployment that used it, also
when that run failed after the download. A later deployment downloads them again.

- **The server is down or busy.** Each download is tried up to 5 times. Then the run stops with
  `DOWNLOAD_FAILED`, or with `TRUNCATED_DOWNLOAD` if the last try was cut off. Start a new run
  later.
- **A file has moved.** The run stops at once with `DOWNLOAD_FAILED` and `HTTP Error 404`. A new run
  does not help. Put the new address in
  [provinces.py](../pipeline/src/cantre_pipeline/provinces.py) and
  [record the file again](#refresh-the-government-data).
- **A file has changed.** The run stops with `HASH_MISMATCH`, because the file is not the
  recorded one. No release is possible until the new file is recorded and reviewed, as described
  above.

In all these cases nothing is published and the live site stays as it is. Way A of going back still
works.

## Check the libraries

A security advisory can appear for a version that has been in use for months. So look before a
release and about once a month, on a computer, in a copy of the repository:

```sh
npm audit --omit=dev
npm audit
```

- **Urgent: anything that ships.** That is every finding of the first command. npm counts Workbox
  and Vite as development tools, but
  [some of their code ships too](DATA-LICENSES.md#code-and-libraries), and a finding about that
  code is just as urgent. Upgrade the library and release.
- **Also urgent: a package that is itself malicious.** A bad build tool can change what is
  published, so do not build or release until it is gone.
- **Not urgent: everything else.** No visitor receives it. Upgrade it with the next change.

To upgrade, change the version in `package.json` or `app/package.json` if it is named there. Then
run these commands with npm 11.17 or later (`npm -v`), which comes with Node 24.19. An older npm
can ignore the age limit.

```sh
npm install --ignore-scripts --min-release-age=7
npm audit fix --ignore-scripts --min-release-age=7
```

They run no install script and take no version that is less than a week old, so that a hijacked
release has time to be found. If an urgent fix is newer than that, npm leaves it out. Then read
what changed in it, and let that one package through with `--min-release-age-exclude=NAME`.

Afterwards run the [app checks](../README.md#checks) and correct the versions in
[DATA-LICENSES.md](DATA-LICENSES.md#code-and-libraries).

`workbox-build` 7.4.1 still asks for a `glob` with a known vulnerability, so an override in
`package.json` gives it a newer one. Take the override out when a newer `workbox-build` asks for a
safe `glob` itself.

## Not tried yet

- Way A.
- The new parts of the workflow on GitHub itself: the tests as its first job, the milepost check,
  the checks that the site is whole and that changed data have a new version, opening the site in a
  browser, keeping the downloads of a run that fails, the list of files and the check of the live
  site. That last check passed once when run by hand, on 2026-12-24.
- A data refresh with the steps above.
- The buttons on a phone. Their names come from GitHub's help pages.

After the first time, record the date and the run in the [research log](RESEARCH.md) and take the
line out of this list.
