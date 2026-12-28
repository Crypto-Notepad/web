# Contributing

Thanks for your help! Before starting, look at the [issues](https://github.com/Crypto-Notepad/web/issues?q=is%3Aissue) and the [plans](https://github.com/Crypto-Notepad/web/milestones): maybe your idea is already there.

## Bugs and ideas

* Create an [issue](https://github.com/Crypto-Notepad/web/issues/new/choose). One bug or idea in each.
* Never attach your notes, passwords or key files.
* Problems with security are reported [privately](SECURITY.md).

## Pull requests

* For anything bigger than a small fix, talk about it in an issue first.
* Create a branch from `dev` and select `dev` as the base branch. `main` has only released versions: everything that gets there is published on the website.
* One pull request solves one problem.
* Issues and pull requests are filled in by the templates, they are the same in all repositories of Crypto Notepad.
* If users can notice the change, add a line to the section `## Unreleased` on top of [CHANGELOG.md](CHANGELOG.md). Create the section if there is none.

## Rules of the project

1. **Nothing is sent anywhere.** A connection to the internet is possible only if the user turned it on, and never with any data of the user.
2. **The file format is the same as in the Windows app.** It can't be changed only here. Files in `test/samples` are never replaced: if they can't be opened, users can't open their files.
3. **No new packages in the app** without a very good reason. Now there is only one, for Argon2id. Everything in the page is made of plain TypeScript, HTML and CSS.
4. **Text can't be lost.** After any error the text stays on the page and can be saved in another way.
5. The app has to work in the latest Chromium, Firefox and Safari, on phones, from the disk as one HTML file, and without the internet.
6. Texts are in simple English.

## What will not be in the app

* Accounts, cloud storage and synchronization. Files can be kept in any cloud drive, it's the choice of the user.
* Statistics, advertising and scripts from other websites.
* Formatting, pictures and other things that make a big editor from a simple notepad.
* A choice of encryption algorithms.

## Development

Node.js 24.7 or newer is needed.

```
npm ci
npx playwright install   # browsers for the tests
npm run build            # makes the dist folder
npm test                 # the file format and other parts without a browser
npm run test:browsers    # the app in Chromium, Firefox and WebKit
```

| Folder | |
|---|---|
| `src` | The app. `cnp.ts` is the file format, `old-format.ts` is the one before 2.0.0, `history.ts` is Undo and Redo, `main.ts` is the page |
| `static` | Icons and the description of the app for installing. The icons are made from `src/icon.svg` and `src/icon-maskable.svg` |
| `test` | Tests, and a second implementation of the format to compare with |
| `build.mjs` | Makes `dist`: the website and one HTML file |

To see the app, serve the `dist` folder, for example with `python3 -m http.server -d dist`, and open `http://localhost:8000`.

## Releases

1. In the branch `release/v<version>` from `dev` set the version in `package.json` and `package-lock.json`, and replace `Unreleased` in `CHANGELOG.md` with the version and the date.
2. Merge it into `main` with a pull request. When the tests pass, the website is updated and the release is created on GitHub with the HTML file and its checksum. Versions like `0.9.0-beta` are marked as pre-releases.
