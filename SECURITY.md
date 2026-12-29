# Security

## Reporting a problem

Please don't create a public issue. [Report it privately](https://github.com/Crypto-Notepad/web/security/advisories/new), and describe how to reproduce the problem. Never send real notes, passwords or key files.

Only the latest version gets fixes.

## What the app protects from

* Someone who has your `.cnp` file, but not the password: the text can't be read, and changes made in the file are noticed.
* Someone who uses the device while the note is locked. The note can be locked by the time, without activity or in the background, and the text is hidden in the list of open apps. The check uses the clock, so it also works after a phone was asleep, and the text is covered before it can be seen.
* Someone who gets the storage of the browser: the copies of unsaved changes are files of the same format, made with the password and the key file of the note. Only their number, size and the time of the first copy can be seen, not the text and not the name of the note. A weak password protects them as little as a file.
* Someone who gets the storage of the browser and looks for the opened note: it is kept as the same encrypted file, to show it locked after a restart. Its name, the times when it was opened and changed, and the place of the cursor are not encrypted. The password and the key file are never kept there. Only when you press **Update** they stay in the memory of the browser until the page is loaded again, for 15 seconds at most, so the note doesn't have to be unlocked.
* Sending your data somewhere. The app connects to the internet only to check for a new version, and only with your consent. The content security policy of the page blocks all addresses except one file with the number of the latest version.

## What it can't protect from

* Malware and malicious browser extensions while a note is open.
* Text files that you open or export. They are not encrypted, and the app can't delete them: do it yourself, when they are not needed.
* Weak passwords. Argon2id makes guessing slow, but not impossible.
* Someone who can change the website. Use the HTML file from the releases or your own copy to avoid it.
* Other pages of the same address. Browsers give one storage to the whole address, for example `name.github.io`, so all pages that are published there can read what the app keeps in the browser: encrypted notes, names and settings. Don't publish pages that you don't trust next to your own copy. The same is about the HTML file: all HTML files that are opened from the disk share one storage.
* Locking that is not done: a note without a password can't be encrypted, so it is only hidden in the background. A browser can stop a page before it finishes locking, for example in the background of a phone.
* Clearing the clipboard that is not done: browsers allow it only for an open page, and the clipboard is read only when you press **Paste**, so the app can't know if something else was copied. It is cleared when you return to the page.
* Copies that stay: the copy of unsaved changes is kept until the note is saved or you delete it, also if the page is closed. A note without a password has no copy. Turn the setting off if you don't want any, it deletes the copies.
* The opened note that stays in the browser: it is there until you start or open another note, and after the window is closed, for up to a week or until the next note is opened. On a computer that is used by several people turn off **Remember the opened note**, it deletes the kept notes.
* The list of recent files, if you turn it on: the names of the last ten notes and the times are not encrypted, and anybody who uses this browser can see them. The text is not there. Turning it off deletes the list.
* The last key file, if you turn it on: its name can be seen by anybody who uses this browser, and the browser keeps the access to it, but not its content. Turning it off deletes it.
* Traces in the memory: browsers don't let an app clear the memory with a password or text reliably.

## How it is checked

* **No scripts from a text.** Trusted Types and the content security policy forbid the page to make HTML or a script from a text, and to load anything from other addresses. The only scripts are the ones of the app.
* **The published file is the source code.** The build gives the same bytes every time, so anybody can compare them:

  ```
  git clone --branch v1.0.0 https://github.com/Crypto-Notepad/web && cd web
  npm ci --ignore-scripts && npm run build
  shasum -a 256 dist/crypto-notepad.html
  ```

  The result must be the same as the SHA-256 next to the file on the page of the release. All files of the website are in `dist` too, and their checksums are in `dist/version.json`.
* **The file is built by GitHub.** Since 1.0.0 every released file has a signed record of the commit and the workflow that made it: `gh attestation verify Crypto.Notepad.html --repo Crypto-Notepad/web`
* **Packages.** The app has one dependency, hash-wasm, the others are only for the build and the tests. Versions are exact, new ones are offered two weeks after they are published, packages can't run their scripts when they are installed, and GitHub actions are pinned to exact commits.
* **Damaged and wrong files.** Tests change every byte of a file, cut it at every length and set dangerous parameters. The Windows app has the same rules and tests.
* **After locking** the text, the password and the keys are not on the page and not in the variables of the app. Only the checksum of the key file stays, so it doesn't have to be selected again. The encryption works in a separate thread that is closed after every use.

The file format is described in [docs/file-format.md](docs/file-format.md).
