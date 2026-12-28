[![SWUbanner](https://raw.githubusercontent.com/vshymanskyy/StandWithUkraine/main/banner-direct-single.svg)](https://stand-with-ukraine.pp.ua/)

# Crypto Notepad Web

[![build](https://github.com/Crypto-Notepad/web/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/Crypto-Notepad/web/actions/workflows/build.yml)
[![release](https://badgen.net/github/tag/Crypto-Notepad/web?label=release)](https://github.com/Crypto-Notepad/web/releases)
[![license](https://badgen.net/badge/license/MIT/6DAAAE)](https://github.com/Crypto-Notepad/web/blob/main/LICENSE)
[![documentation](https://badgen.net/badge/documentation/wiki/F09C29)](https://github.com/Crypto-Notepad/web/wiki/Documentation)

[Crypto Notepad](https://github.com/Crypto-Notepad/Crypto-Notepad) in your browser, on any device. It opens and saves the same encrypted `.cnp` files as the Windows app.

### [Open the app](https://crypto-notepad.github.io/web/)

[![screenshot](https://raw.githubusercontent.com/wiki/Crypto-Notepad/web/images/main.png)](https://crypto-notepad.github.io/web/)

> This is a beta version. Keep copies of important notes.

## Features

* AES-256 encryption with Argon2id password hashing
* Optional key file in addition to the password. The last one can be remembered in Chrome and Edge on a computer (off by default)
* Unsaved changes of a note with a password are kept encrypted if the page is closed, and can be restored
* The opened note stays after a reload or an update: it is shown locked. It can also be opened at startup (off by default)
* Locking of the opened note, also after some time without activity or in the background, and clearing the clipboard (off by default)
* Search and replace
* Password generator: random passwords and passphrases, the same as in the Windows app
* Opens files of all versions of the Windows app, and saves them in the current format
* Opens text files to encrypt them, and exports a note to a text file (not encrypted, after a warning)
* Your notes are never sent anywhere, and the app doesn't connect to anything without your consent
* Works offline and can be installed as an app from the settings, with **New note** and **Open** in the menu of its icon
* In Chrome and Edge on a computer the installed app opens `.cnp` files with a double click, and there is a list of recent files (off by default)
* Light and dark themes, or up to three with your own colors, and three sets of icons. You select the buttons of the toolbar, their order, and the items of the status bar. The settings can be moved to another device with a file. Computers and phones
* Settings of the editor: font, text size, tab width, padding, opening links, word wrap, right-to-left reading. Undo, Redo, Insert Date Time and Read-Only for phones too

What is next: [plans](https://github.com/Crypto-Notepad/web/milestones).

## Ways to use it

Everything about them, with the warnings, is in the [wiki](https://github.com/Crypto-Notepad/web/wiki/Ways-to-use-the-app).

* **Website.** [Open the app](https://crypto-notepad.github.io/web/), nothing has to be installed.
* **One HTML file.** Download it from the [releases](https://github.com/Crypto-Notepad/web/releases) and open it from the disk.
* **Your own copy.** [Fork](https://github.com/Crypto-Notepad/web/fork) the repository, and it will be published on your GitHub Pages:
  1. Open **Actions** and enable the workflows.
  2. Open **Settings > Pages** and select **GitHub Actions** as the source.
  3. Open **Actions > Build** and press **Run workflow**.

  Your copy changes only when you press **Sync fork**. Do it from time to time, new versions can have security fixes.
* **Your own server.** Build the app and publish the `dist` folder through HTTPS.

### Updates

At the first start the app asks whether to check for new versions once a day. If the answer is no, it never does it, and you can check in the settings when you want. Only the number of the latest version is requested, and nothing is downloaded until you press **Update**. To remove this function from your own copy, make `originalAddress` in `build.mjs` empty.

## Limits

* Only some browsers, like Chrome and Edge on computers, can save changes to the same file. In others every saved note is downloaded as a new file. Brave can do it too, if `brave://flags/#file-system-access-api` is turned on.
* Chrome and Edge open notes with tens of thousands of lines slowly: 40 thousand lines take about 6 seconds, and much longer notes can stop the page. Firefox and Safari open them in a few seconds. Files larger than 50 MB are refused.
* It can't protect an open note from malware and malicious browser extensions, or recover a forgotten password. More about it in [SECURITY.md](SECURITY.md).

## Contributing

Found a bug or have an idea? Create an [issue](https://github.com/Crypto-Notepad/web/issues/new/choose). How to build the app and send changes is described in [CONTRIBUTING.md](CONTRIBUTING.md), and the file format in [docs/file-format.md](docs/file-format.md).

## Thanks to

* [hash-wasm](https://github.com/Daninet/hash-wasm) for Argon2id
* [EFF](https://www.eff.org/dice) for the word list of the passphrases
* [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons) and [Tabler Icons](https://github.com/tabler/tabler-icons)
