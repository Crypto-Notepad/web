# Security

## Reporting a problem

Please don't create a public issue. [Report it privately](https://github.com/Crypto-Notepad/web/security/advisories/new), and describe how to reproduce the problem. Never send real notes, passwords or key files.

Only the latest version gets fixes.

## What the app protects from

* Someone who has your `.cnp` file, but not the password: the text can't be read, and changes made in the file are noticed.
* Someone who uses the device while the note is locked. The note can be locked by the time, without activity or in the background, and the text is hidden in the list of open apps. The check uses the clock, so it also works after a phone was asleep, and the text is covered before it can be seen.
* Someone who gets the storage of the browser: the copies of unsaved changes are files of the same format, made with the password and the key file of the note. Only their number, size and the time of the first copy can be seen, not the text and not the name of the note. A weak password protects them as little as a file.
* Someone who gets the storage of the browser and looks for the opened note: it is kept as the same encrypted file, to show it locked after a restart. Its name, the times when it was opened and changed, and the place of the cursor are not encrypted. The password and the key file are never kept.
* Sending your data somewhere. The app connects to the internet only to check for a new version, and only with your consent. The content security policy of the page blocks all addresses except one file with the number of the latest version.

## What it can't protect from

* Malware and malicious browser extensions while a note is open.
* Text files that you open or export. They are not encrypted, and the app can't delete them: do it yourself, when they are not needed.
* Weak passwords. Argon2id makes guessing slow, but not impossible.
* Someone who can change the website. Use the HTML file from the releases or your own copy to avoid it.
* Locking that is not done: a note without a password can't be encrypted, so it is only hidden in the background. A browser can stop a page before it finishes locking, for example in the background of a phone.
* Clearing the clipboard that is not done: browsers allow it only for an open page, and the clipboard is never read, so the app can't know if something else was copied. It is cleared when you return to the page.
* Copies that stay: the copy of unsaved changes is kept until the note is saved or you delete it, also if the page is closed. A note without a password has no copy. Turn the setting off if you don't want any, it deletes the copies.
* The opened note that stays in the browser: it is there until you start or open another note. On a computer that is used by several people turn off **Remember the opened note**, it deletes the kept notes.
* The list of recent files, if you turn it on: the names of the last ten notes and the times are not encrypted, and anybody who uses this browser can see them. The text is not there. Turning it off deletes the list.
* Traces in the memory: browsers don't let an app clear the memory with a password or text reliably.

The file format is described in [docs/file-format.md](docs/file-format.md).
