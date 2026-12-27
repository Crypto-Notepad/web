# Changelog

## 0.9.0-beta

* Text files can be opened (also dropped on the page) to encrypt them. The encodings are the same as in the Windows app: UTF-8 and UTF-16 are recognized, and for other files the encoding of the device language is used, with a warning that the text can be wrong. The text opens as a new note that is not saved, and the file is never changed. After the first saving the app reminds that the text file is still not encrypted. Files that are not text are refused
* **Export** in the **More** menu saves the note as a UTF-8 text file, after a warning that it is not encrypted. The note itself doesn't change
* The **More** menu is used on screens up to 900 px wide, because the toolbar has more buttons now
* Password generator, with the same rules, limits and word list as in the Windows app. It is opened from the toolbar (**Ctrl+P**) and from the windows where a password is set, where **Use password** puts the chosen password into both fields. Its settings are remembered, the passwords never are
* On narrow screens the rare commands of the toolbar are in the **More** menu, so the buttons stay big enough for a finger
* Checking for new versions, only if you agree. The app never connects to anything without your consent, and a new version is downloaded only after you press **Update**
* The status bar is no longer covered by the address strip above the keyboard in Brave and other browsers on iPhone
* Install button in the settings, and a short instruction for iPhone. The installed app has **New note** and **Open** in the menu of its icon. There are no banners that offer to install

## 0.1.0-alpha.1 (2026-12-27)

The first version for testing. It opens and saves the same encrypted `.cnp` files as Crypto Notepad for Windows 2.0.0 and later.

* Create, open, save and lock notes, with a password and an optional key file
* Changing the password and the key file
* Saving to the same file in Chrome and Edge on computers, with a warning if another program has changed the file. In other browsers saved notes are downloaded
* Light and dark themes, for computers and phones
* Works offline, can be installed from the browser
* One HTML file with the whole app, that can be opened from the disk
