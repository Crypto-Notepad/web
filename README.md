[![SWUbanner](https://raw.githubusercontent.com/vshymanskyy/StandWithUkraine/main/banner-direct-single.svg)](https://stand-with-ukraine.pp.ua/)

# Crypto Notepad Web

[![build](https://github.com/Crypto-Notepad/web/actions/workflows/build.yml/badge.svg?branch=main)](https://github.com/Crypto-Notepad/web/actions/workflows/build.yml)
[![release](https://badgen.net/github/tag/Crypto-Notepad/web?label=release)](https://github.com/Crypto-Notepad/web/releases)
[![license](https://badgen.net/badge/license/MIT/6DAAAE)](https://github.com/Crypto-Notepad/web/blob/main/LICENSE)
[![documentation](https://badgen.net/badge/documentation/wiki/F09C29)](https://github.com/Crypto-Notepad/web/wiki/Documentation)

A simple notepad that keeps your notes encrypted. It works in the browser on any device, also offline, and your notes never leave it. The files are the same as in the [app for Windows](https://github.com/Crypto-Notepad/Crypto-Notepad).

### [Open the app](https://crypto-notepad.github.io/web/)

[![screenshot](docs/screenshot.png)](https://crypto-notepad.github.io/web/)

## Features

* AES-256 encryption with Argon2id password hashing
* Optional key file in addition to the password
* Built-in password generator
* Auto lock and clipboard auto-clear
* Unsaved changes can be restored
* Light, dark and your own themes
* Works offline and can be installed as an app
* Notes never leave your device, and nothing is requested without your consent

## Ways to use it

* **Website**: [open the app](https://crypto-notepad.github.io/web/), or install it from its settings
* **One HTML file**: download it from the [releases](https://github.com/Crypto-Notepad/web/releases) and open it from the disk
* **Your own copy**: [fork](https://github.com/Crypto-Notepad/web/fork) the repository and publish it on GitHub Pages, or on your own server. To update a fork, press **Sync fork**

How to do it, what to be careful about and what browsers can't do is in the [wiki](https://github.com/Crypto-Notepad/web/wiki/Ways-to-use-the-app).

## Contributing

Found a bug or have an idea? Create an [issue](https://github.com/Crypto-Notepad/web/issues/new/choose). See also how to [build the app](CONTRIBUTING.md), the [file format](docs/file-format.md) and the [security](SECURITY.md).

## Thanks to

* [hash-wasm](https://github.com/Daninet/hash-wasm) for Argon2id
* [EFF](https://www.eff.org/dice) for the word list of the passphrases
* [Fluent UI System Icons](https://github.com/microsoft/fluentui-system-icons) and [Tabler Icons](https://github.com/tabler/tabler-icons)
