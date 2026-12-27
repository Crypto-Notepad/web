# Security

## Reporting a problem

Please don't create a public issue. [Report it privately](https://github.com/Crypto-Notepad/web/security/advisories/new), and describe how to reproduce the problem. Never send real notes, passwords or key files.

Only the latest version gets fixes.

## What the app protects from

* Someone who has your `.cnp` file, but not the password: the text can't be read, and changes made in the file are noticed.
* Someone who uses the device while the note is locked.
* Sending your data somewhere. The app connects to the internet only to check for a new version, and only with your consent. The content security policy of the page blocks all addresses except one file with the number of the latest version.

## What it can't protect from

* Malware and malicious browser extensions while a note is open.
* Text files that you open or export. They are not encrypted, and the app can't delete them: do it yourself, when they are not needed.
* Weak passwords. Argon2id makes guessing slow, but not impossible.
* Someone who can change the website. Use the HTML file from the releases or your own copy to avoid it.
* Traces in the memory: browsers don't let an app clear the memory with a password or text reliably.

The file format is described in [docs/file-format.md](docs/file-format.md).
