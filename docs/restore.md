# Backups and restore

Two copies protect the data, and both need a person to check them now and then.

| Copy                   | What it covers                                    | How far back                        | Where it lives                      |
| ---------------------- | ------------------------------------------------- | ----------------------------------- | ----------------------------------- |
| Neon's restore window  | The whole database, to any moment in the window   | The plan's window (check it, below) | Inside the Neon project             |
| Nightly encrypted dump | Every table, as a `pg_dump` custom-format archive | 30 days, one archive per night      | GitHub Actions artifacts, encrypted |

The nightly dump is what survives if the Neon project is deleted or the account is lost. Images uploaded in the admin live in Vercel Blob and are in neither copy; see [Vercel Blob images](#vercel-blob-images).

## Neon's own restore window

In the Neon console, open the project, then Settings, and find the restore window (labelled Instant restore, or History retention in older consoles). It is the furthest back Neon can restore. On the Free plan it is a matter of hours, not days; paid plans allow longer. Write the value and the date you checked it in the table at the end of this file.

To use it after a bad change (rows deleted, a migration gone wrong): create a branch from the production branch with its data as of a time before the incident (Branches, Create branch, and choose a past date and time), check the data on that branch, then either point `DATABASE_URL` in Vercel at that branch's pooled connection string and redeploy, or copy the needed rows back into production. Delete the branch when done.

## Nightly encrypted dump

`.github/workflows/db-backup.yml` runs every night at 21:37 UTC (03:07 in India), and from the Actions tab at any time (Database backup, Run workflow). It:

1. dumps the database with `pg_dump` 18 (from the official `postgres:18` image; a `pg_dump` must be at least the server's major version, and 18 covers whichever version the Neon project runs) as a custom-format archive,
2. reads the whole archive back with `pg_restore`, and fails the run if it is unreadable, incomplete, or empty,
3. encrypts it with [age](https://age-encryption.org) to the public key in `BACKUP_AGE_RECIPIENT`, and deletes the plain copy,
4. refuses to upload anything that does not start with the age header, and
5. uploads the encrypted file as the artifact `db-backup-<run id>`, kept for 30 days.

The repository is public, and anyone signed in to GitHub can download the artifacts of a public repository. That is why the dump is encrypted before upload: without the private key the file is useless. Never change the workflow to upload a plain dump.

Until both settings below exist, every run is skipped with a notice ("Database backup skipped") instead of failing.

### One-time setup

**1. A read-only role.** Open the Neon SQL Editor on the production branch and database (`neondb` unless you renamed it), signed in as the owner role (`neondb_owner`), and run the following with a fresh password (`openssl rand -hex 32`, letters and digits only, so it goes into a URL as it is):

```sql
CREATE ROLE backup_reader WITH LOGIN PASSWORD 'paste-a-new-random-password-here';
ALTER ROLE backup_reader SET default_transaction_read_only = on;
GRANT CONNECT ON DATABASE neondb TO backup_reader;
-- "drizzle" holds the record of applied migrations, which a restore needs too.
GRANT USAGE ON SCHEMA public, drizzle TO backup_reader;
GRANT SELECT ON ALL TABLES IN SCHEMA public, drizzle TO backup_reader;
GRANT SELECT ON ALL SEQUENCES IN SCHEMA public, drizzle TO backup_reader;
-- Tables that later migrations create, as long as they run as this same owner role.
ALTER DEFAULT PRIVILEGES IN SCHEMA public, drizzle GRANT SELECT ON TABLES TO backup_reader;
ALTER DEFAULT PRIVILEGES IN SCHEMA public, drizzle GRANT SELECT ON SEQUENCES TO backup_reader;
```

Do not create this role on the Neon Roles page: roles made there can write. The role can read every row (that is the point) but cannot change anything; a write fails with "cannot execute ... in a read-only transaction". If a migration is ever run as a different role, repeat the two `GRANT SELECT ON ALL` lines after it, or the next backup fails with "permission denied" and says which table.

**2. The connection string.** In Neon, Connect, pick the production branch, the `neondb` database, the `backup_reader` role, and turn **Connection pooling off**: `pg_dump` needs a direct connection, so the host must not contain `-pooler`. Store it in a GitHub **environment**, not as a repository secret: this role can read every lead, and a repository secret is open to any workflow on any branch that a collaborator pushes. In Settings, Environments, create the environment `backup` (or open it: the first nightly run after merging creates it, with no rules and no secret, and skips); under **Deployment branches and tags** choose Selected branches and add `main` before you add the secret; add no required reviewers (a nightly run cannot wait for approval); then add the environment secret `BACKUP_DATABASE_URL`. That limit only helps while `main` itself is protected (changes only through reviewed pull requests), which is a separate open item. Each run is listed as a deployment to `backup`. The URL looks like `postgresql://backup_reader:...@ep-....neon.tech/neondb?sslmode=require&channel_binding=require`. If the password has any character other than letters and digits, percent-encode it in the URL (`/` becomes `%2F`, `@` becomes `%40`, `+` becomes `%2B`, and so on): an unencoded one breaks the URL, and Postgres's error message can quote part of the password. For that reason the workflow does not print the error when it cannot connect; try the same URL with `psql` on your computer to see it.

**3. An age key pair.** On your own computer, install age (`winget install FiloSottile.age`, `brew install age`, or a release from [github.com/FiloSottile/age](https://github.com/FiloSottile/age/releases)) and run:

```sh
age-keygen -o getwithus-backup-key.txt
```

It prints the public key (`age1...`; with a current age it is a long post-quantum `age1pq1...` key, which the workflow supports). Add the public key as a **variable** named `BACKUP_AGE_RECIPIENT`, either on the repository (Settings, Secrets and variables, Actions, Variables) or on the `backup` environment. It is not secret, so a variable is fine; a secret with that name works too. To let a second person decrypt, put both public keys in the variable, one per line.

The file `getwithus-backup-key.txt` is the private key, the only way to read any backup. Keep it:

- in the team password manager, as a secure note or attachment, and
- on one offline copy (a USB drive kept somewhere safe),
- never in this repository, in GitHub or Vercel settings, in a chat, or in a synced folder such as OneDrive.

If it is lost, every existing backup is unreadable: make a new pair, replace the variable, and run the workflow. If it leaks, do the same, delete the old artifacts (Actions, each Database backup run, Artifacts), and rotate the `backup_reader` password (`ALTER ROLE backup_reader PASSWORD '...'`, then update the secret in the `backup` environment).

**4. Check it.** Run the workflow by hand (Actions, Database backup, Run workflow). The log shows the `pg_dump` and server versions and the number of objects in the dump, and the run has a `db-backup-<id>` artifact. Then do a test restore (below).

Each run wakes the Neon compute for a minute or two, which counts toward the plan's compute hours.

### Download and decrypt

You need age and the Postgres 18 client tools (`pg_restore`, `psql`); a `pg_restore` older than the `pg_dump` that made the archive cannot read it.

From the Actions tab: Database backup, open a run, Artifacts, `db-backup-<id>`; GitHub downloads it as a zip, so unzip it. Or with the GitHub CLI:

```sh
gh run list --repo GetwithUs/website --workflow db-backup.yml --limit 5
gh run download <run-id> --repo GetwithUs/website --dir backup
```

Then decrypt, outside any synced folder:

```sh
age --decrypt --identity getwithus-backup-key.txt --output getwithus.dump backup/db-backup-<run-id>/getwithus-db-<date>.dump.age
pg_restore --list getwithus.dump | head -20
```

`getwithus.dump`, and `restore.sql` if you use the Postgres 16 path below, are the plain database, with every lead's name, email and message: delete them as soon as the restore is done.

### Restore into a Neon branch

Use this both for a test restore and for a real one; only the last step differs.

1. Check which Postgres version production runs: in the Neon SQL Editor on the production branch, run `SELECT version();` (or `psql "<url>" -XAtc "select version()"`). A branch has the same version as its project. Write it down: step 4 depends on it.
2. In the Neon console, create a branch (Branches, Create branch) from the production branch, named for example `restore-2026-12-23`. In a real disaster where the project is gone, create a new Neon project instead, with the same Postgres version as before or newer, and use its `neondb`.
3. On that branch, add an empty database to restore into: Databases, New database, name `restore_check`, owner `neondb_owner`.
4. Copy the **direct** connection string (pooling off) for `restore_check` with the `neondb_owner` role, and restore. On Postgres 17 or newer:

   ```sh
   pg_restore --no-owner --no-privileges --exit-on-error --dbname "postgresql://neondb_owner:...@ep-....neon.tech/restore_check?sslmode=require" getwithus.dump
   ```

   On Postgres 16 that stops at once: `pg_restore` 18 always starts with `SET transaction_timeout = 0;`, a setting that only exists from 17 (and `pg_restore` 16 cannot read an archive made by 18). Instead, have `pg_restore` write the restore to a SQL file, and only if it read the whole archive, load the file without that one line, with the Postgres 18 `psql`, in a single transaction (in Git Bash or any shell with `grep`):

   ```sh
   pg_restore --no-owner --no-privileges -f restore.sql getwithus.dump && grep -v '^SET transaction_timeout' restore.sql | psql -X -v ON_ERROR_STOP=1 --single-transaction "postgresql://neondb_owner:...@ep-....neon.tech/restore_check?sslmode=require"
   ```

   Do not pipe `pg_restore` straight into `psql`: if the archive is damaged, `pg_restore` stops part way, `psql` commits what arrived, and the command still reports success. With the file, a damaged archive stops at `pg_restore` and nothing is loaded, and any failed statement rolls the whole load back. This path was checked against a real Postgres 16 (16.15: identical tables, row counts and row hashes) and against 18. Delete `restore.sql` afterwards.

5. Compare with production (run on both):

   ```sql
   SELECT
     (SELECT count(*) FROM leads) AS leads,
     (SELECT count(*) FROM blog_posts) AS blog_posts,
     (SELECT count(*) FROM clients) AS clients,
     (SELECT count(*) FROM users) AS users,
     (SELECT max(created_at) FROM drizzle.__drizzle_migrations) AS last_migration;
   ```

   The counts can be a little behind production (the dump is from last night), never ahead.

6. Test restore: delete the branch, delete `getwithus.dump` (and `restore.sql`), and add a line to the table below. Real restore: point `DATABASE_URL` in Vercel (Production) at the restored database's **pooled** connection string, redeploy, and check the admin. If the restore went into a new project, also update the `DATABASE_URL` secret of the `production` GitHub environment (migrations), and repeat the one-time backup setup there (role, then the secret in the `backup` environment).

Test a restore when the backup is first set up and then every three months. Separately, once a month, open Actions, Database backup and check that last night's run is green: artifacts expire after 30 days, and GitHub turns off scheduled workflows in a public repository after 60 days without activity in it (the page then shows a button to turn the workflow back on).

## Vercel Blob images

Blog covers and client logos and covers are uploaded to Vercel Blob; the database stores only their URLs. Neither Neon nor the nightly dump copies the files. They are public images, so a copy needs no encryption, but the token that lists them can also delete them: keep it out of GitHub and do not leave it in your shell.

Back them up monthly and after adding many images. From a checkout of this repository (after `pnpm install`), with the store's read/write token from Vercel (Storage, the Blob store, `.env.local` tab), run:

```sh
BLOB_READ_WRITE_TOKEN='vercel_blob_rw_...' node --input-type=module -e '
import { list } from "@vercel/blob";
import { mkdir, writeFile } from "node:fs/promises";
import { dirname, join } from "node:path";
let cursor;
let count = 0;
do {
  const page = await list({ cursor, limit: 1000 });
  for (const blob of page.blobs) {
    const response = await fetch(blob.url);
    if (!response.ok) throw new Error(`${blob.pathname}: ${response.status}`);
    const file = join("blob-backup", blob.pathname);
    await mkdir(dirname(file), { recursive: true });
    await writeFile(file, Buffer.from(await response.arrayBuffer()));
    count += 1;
  }
  cursor = page.hasMore ? page.cursor : undefined;
} while (cursor);
console.log(`${count} files saved in blob-backup/`);
'
```

`blob-backup/` keeps each file's path (`blog/...`, `clients/...`). Git does not ignore it, so move it out of the repository straight away, zip it, and keep it with the other company files.

To restore into a new Blob store, upload each file under the same path with `put(pathname, file, { access: "public", addRandomSuffix: false })` from `@vercel/blob` and the new store's token. The new store has a different host (`<id>.public.blob.vercel-storage.com`), so update the stored URLs, replacing the old host with the new one in `blog_posts.cover_image_url`, `blog_posts.content_markdown`, `clients.logo_url` and `clients.cover_image_url`, and change `BLOB_STORE_HOST` in `src/config/blob.ts`, which the image optimizer, the Content-Security-Policy and the URL checks for uploaded images all read.

## Record

| Date | What                                                 | Result |
| ---- | ---------------------------------------------------- | ------ |
|      | Neon restore window checked (value)                  |        |
|      | First backup run and test restore into a Neon branch |        |
|      | Blob images copied                                   |        |
