# The CNP2 file format

`.cnp` files saved by Crypto Notepad for Windows 2.0.0 and later and by the web version. Files saved by older versions have another format, it is only read: see `src/old-format.ts`.

A file is text in UTF-8: the signature `CNP2:` and then Base64 of the content. A byte order mark, spaces and line breaks around the text are ignored.

## Content

Numbers are little-endian.

| Offset | Size | |
|---|---|---|
| 0 | 1 | `1` if a key file is needed, otherwise `0`. Other values are not allowed |
| 1 | 4 | Argon2id: memory size in KiB |
| 5 | 4 | Argon2id: iterations |
| 9 | 4 | Argon2id: parallelism |
| 13 | 32 | Salt |
| 45 | 16 | Initialization vector |
| 61 | N | Encrypted text, N is a multiple of 16 |
| 61 + N | 32 | Authentication code |
| 93 + N | 32 | Checksum |

The salt and the initialization vector are random and new every time the file is saved.

The web version also keeps copies of unsaved text in the storage of the browser, as files of this format. They are not files that are saved by the user: while one note is open, all its copies have the same salt, so the key is calculated once (Argon2id takes a second and 64 MB), and every copy has a new random initialization vector. The key and the authentication key are only `CryptoKey` objects that can't be read, they are cleared when the note is locked or replaced. A new vector for every message is what AES-CBC needs, and a key can be used for many messages.

## Keys

1. `key` = Argon2id (version 1.3, 32 bytes) of the password in UTF-8 with the salt and the parameters of the file. If there is a key file, its SHA-512 is the secret value (`K` in RFC 9106). The password is used exactly as it is typed, without Unicode normalization.
2. `encryption key` = HMAC-SHA256(`key`, `"encryption"`)
3. `authentication key` = HMAC-SHA256(`key`, `"authentication"`)

New files are saved with 65536 KiB, 3 iterations and parallelism 4. To protect from files made to hang the app, files with more than 262144 KiB, 20 iterations or parallelism 64, or with less than 8 KiB for each unit of parallelism, are refused.

## Encryption

* Encrypted text: AES-256-CBC with PKCS #7 padding. The text is in UTF-8, lines end with `\n`.
* Authentication code: HMAC-SHA256(`authentication key`, `"CNP2:"` + all bytes before the code). It is checked before the decryption.
* Checksum: SHA-256(`"CNP2:"` + all bytes before the checksum).

The checksum doesn't depend on the password, so the app can tell a damaged file from a wrong password. It doesn't protect from changes made on purpose, the authentication code does.

## Reading a file

1. No signature: not a file of this format. `CNP` with another number: the file was saved by a newer version.
2. Wrong Base64, size, checksum or parameters: the file is damaged.
3. A key file is needed, but it is not selected: ask for it.
4. Wrong authentication code: wrong password or key file.
5. Decrypt the text.

Files for testing are in [test/samples](../test/samples), their password is `test Пароль 1`.
