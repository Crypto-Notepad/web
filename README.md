# Crypto Notepad Web

Web version of [Crypto Notepad](https://github.com/Crypto-Notepad/Crypto-Notepad) for macOS, Linux and phones. It opens and saves the same encrypted `.cnp` files as the Windows app.

**[Open Crypto Notepad Web](https://crypto-notepad.github.io/web/)**

**This is an alpha version. Keep copies of important notes.**

* Notes, passwords and key files are never sent anywhere: everything is encrypted in the browser, and the page is not allowed to connect to anything.
* Create, open, save and lock notes, with a password and a key file.
* Works offline and can be installed from the browser.
* Light and dark themes, computers and phones.

## Limits

* Only some browsers, like Chrome and Edge, can save changes to the same file. In others every saved note is downloaded as a new file.
* Files saved by versions older than 2.0.0 are not supported. Open and save them in the latest Windows app first.
* Text that is not saved is lost when the page is closed. Phones can close a page by themselves.
* The browser downloads the app from the website, so you have to trust the website and the GitHub account behind it. To avoid that, use your own copy.
* It can't protect an open note from malware and malicious browser extensions, or recover a forgotten password.

## Your own copy

* **One HTML file.** Download it in the settings of the app and open it from the disk.
* **Your website.** Fork the repository and select **GitHub Actions** in Settings → Pages. The copy changes only when you update it, so watch for new versions with security fixes. Any other hosting needs HTTPS and the files from the `dist` folder.

## Development

Node.js 24.7 or newer is needed.

```
npm ci
npm run build          # makes the dist folder
npm test               # the file format
npx playwright install
npm run test:browsers  # the app in Chromium, Firefox and WebKit
```

The file format is described in [docs/file-format.md](docs/file-format.md). It must stay the same as in the Windows app: the tests open files saved by it and compare the encryption with a second implementation.

## Thanks to

* [hash-wasm](https://github.com/Daninet/hash-wasm) for Argon2id, MIT license
* [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons), MIT license
