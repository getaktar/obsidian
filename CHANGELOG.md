# Changelog

## Unreleased

### Changed

- **Large files are faster:** three parts of a file go up at the same time (two on phones and tablets). When one fails for good, nothing new starts and the upload is given up only after the parts on their way are done.
- **Publishing a note** sends three of its files at once.
- **Delete all unused** deletes six files at once. If one can't be deleted, nothing new starts and the message says how many are gone.
- **Large vaults:** after an edit only the changed note is read again to see which files are used, not the whole vault. Before unused files are deleted, every note is still read again.
- Files with the same name moved or pasted together no longer risk getting the same name in the bucket.

## 0.2.8

### Changed

- **Faster in large vaults:** looking up which notes link to a file, for the library and for moving files, goes through the vault once for a whole batch instead of once per file.
- **Files kept on this device:** opening a note with many pictures no longer reads and rewrites the kept files just to note when they were used. Pictures shown only in the library aren't kept anymore, so the space goes to the ones in your notes. Files kept by earlier versions stay.

## 0.2.7

### Added

- **A token of its own:** newer Aktar apps can give each plugin its own token, which can be revoked without touching the others. The plugin now takes those tokens (`akt_...`) and names its token by its id when it checks that the app is Aktar, so an app with several tokens proves itself with this one. Older apps ignore the id and work as before.

## 0.2.6

### Added

- **More destinations through the Aktar app** (Mac 0.28.0 / Windows and Linux 0.22.0): FTP and FTPS, SCP, Nextcloud, GitHub, Immich, pCloud, a folder on the computer and Imgur work for pasting, dropping and moving files, and settings name them as such.
- **What a destination can do comes from the app:** newer apps say it for each destination (temporary links, listing, deleting, whether a key makes the link), and the plugin offers only that. Older apps don't, and the kind decides as before; a kind the plugin doesn't know is treated like a custom uploader.

### Changed

- A destination whose links aren't its public base URL plus the file's key (pCloud, Nextcloud share links, a folder without a public URL, Immich) is used like a custom uploader: the link the app gives back goes into the note and is remembered, never built from the key.
- SCP destinations aren't listed (the bucket view says so, backups aren't kept there, uploads don't look for the file first), and one that runs no commands doesn't offer Delete from bucket.

## 0.2.5

### Added

- **Custom uploaders through the Aktar app:** a destination of the apps' new "Custom Uploader" kind (a ShareX-style HTTP uploader) works for pasting, dropping and moving files, and the link its server gives back goes into the note. Settings show it as "Custom Uploader". What needs the file's name in a bucket says so instead of failing: the bucket view, publishing, vault backups and deleting.
- **Custom uploader links are recognized:** the plugin remembers the links a custom uploader gave back for its own uploads (the newest 2000, in the plugin's data), so those links can be brought back into the vault (downloaded from the link) and, while the Aktar app is running, deleted from the context menu through the app when the server gave a deletion link. The library's "In notes" counts them too.

### Fixed

- WebDAV and SFTP destinations through the app no longer ask for temporary links, which only S3 can make: a private one's media show their plain link, and bringing a file into the vault downloads it from its link. Settings name them "WebDAV" or "SFTP" instead of "Other S3-compatible".

## 0.2.4

### Fixed

- Text attachments (`.txt`, `.md`, `.csv`) are uploaded as UTF-8, so a browser shows accented and non-Latin characters correctly instead of guessing another encoding. The same as the Aktar apps.

## 0.2.3

### Changed

- **Settings in Obsidian's search:** from Obsidian 1.13 on, Aktar's settings are found by settings search. Older versions keep the same settings tab, so the plugin still works from 1.11.4.
- Buttons that remove something use Obsidian 1.13's destructive style.
- Destinations added from the command palette show up in an open settings tab right away.

## 0.2.2

### Changed

- **Signed release files:** `main.js`, `manifest.json` and `styles.css` come with a GitHub artifact attestation, so anyone can check they were built from this repository: `gh attestation verify main.js -R getaktar/obsidian`.
- The README says why the plugin lists the vault's files and when it uses the clipboard.

### Fixed

- The backup setting names the vault's own configuration folder, not always `.obsidian`.
- Changes from the Obsidian directory's review: element checks that hold across Obsidian's windows (`instanceOf`), window timers, typed values from storage and front matter, and no control characters or needless escapes in regular expressions.

## 0.2.1

### Fixed

- **Uploads that lost the connection go up on their own:** once the quick retries run out, they're tried again when Obsidian starts and every 15 minutes, not only when the device comes back online. A Wi-Fi without internet or a provider that was down no longer leaves a placeholder until you retry by hand. Uploads stopped by keys or permissions still wait for you.
- When an upload that failed goes up later, a notice says so, and the failure is only reported once.

## 0.2.0

### Added

- **Aktar app on desktop:** connect to Aktar for Mac or Windows in one click (or with the CLI's connection, or a pasted token). Uploads then go through the app: its destinations and keys (Obsidian never sees them), its history, hooks and image settings. When the app isn't running, destinations with keys on the device go straight to the bucket. The app proves it has the token before anything is sent.
- **Offline images:** images from the bucket are kept on each device (IndexedDB, size limit, least recently used go first), so notes show them without a connection.
- **Smaller photos:** convert to WebP and scale down to a longest side before upload. Devices that can't encode WebP (iPhone, iPad) make JPEG; PNGs stay PNG. Moved files keep keys made from the original, so devices that encode differently still agree.
- **Players in live preview:** audio and video embedded from the bucket play in live preview and hover previews too, not only in reading view.
- **Publish a note:** turns a note into a web page in the bucket and copies the link; permanent, or 7 days for private buckets. The page can run no script (Content Security Policy) and asks not to be indexed. Publishing again updates the same page; it can be taken down.
- **Vault backup:** a daily or weekly zip of the vault into the bucket from the devices it's turned on for, under names nobody can guess, keeping the newest few. The settings folder is left out unless chosen.
- `obsidian://aktar-import?link=…` opens the import with the link filled in (Aktar for iOS and Android's Open in Obsidian).
- Release workflow, CI with a real MinIO server, and a check that the code shared with the other Aktar apps hasn't drifted.

## 0.1.0

First version: paste and drop uploads with a persistent queue, moving attachments with undo, bringing files back, automatic moves, private buckets, the library, link menus, removing photo locations, setup with an Aktar transfer code, English and Turkish.
