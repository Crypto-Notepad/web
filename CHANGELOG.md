# Changelog

## 0.9.0-beta

* Changes that are not saved are kept if the page is closed, for example when a phone closes it after you switch to another app. A note with a password gets an encrypted copy in the storage of the browser, in the same format as the files, made with the password and the key file of the note. Nothing readable is stored, also not the name of the file. The copy is made after a pause in typing and at once when the page goes to the background, and the key is calculated once for a note. After the app is opened, it offers to restore the note: enter the password, as for a file. The copy is deleted after the note is saved, or after you choose **Delete** and confirm. Pages that are open at the same time don't touch the copies of each other. A new note without a password can't be kept: the app tells it once, when the text is long, and offers to save it with a password. **Keep unsaved changes** in the settings turns it off and deletes the copy. It is not available where the browser has no storage, for example in some private windows
* Auto lock, off by default: after some time without activity, and when the page goes to the background (at once or after some time). The time is checked again when the page is shown, because timers stop on phones, and the text is not visible even for a moment. Changes that are not saved stay in the locked note. Open windows are closed and the generated passwords and the search are cleared. The text is hidden while the page is in the background, so it is not in the list of open apps (on by default). A note without a password can't be locked, the app tells it. Choosing a file or sharing does not lock the note
* The clipboard can be cleared some seconds after copying from the app (off by default). Browsers allow it only for a page that is open, so in the background it waits until you return, and the clipboard is never read. A newer copy replaces the older one
* **Reset to Defaults** at the end of the settings returns all settings, after a question. Notes are not touched
* Settings of the editor, as in the Windows app: font (system, sans serif, serif or monospaced, only fonts that every device has), text size, **Word Wrap**, **Right-to-Left Reading**. They are remembered on the device and used for every note. **Undo**, **Redo**, **Insert Date Time** and **Read-Only** are in the **More** menu, so they are available on phones too. Read-Only belongs to the window, it is not remembered and doesn't stop saving and locking. Search follows the font, the size, word wrap and the direction of the text, and scrolls to the side when a line is not wrapped
* The settings are shorter and in groups, and the title shows the whole version. A note about downloaded files is shown once after the first download, instead of the settings
* Search and replace, as in the Windows app: **Ctrl+F** (**Cmd+F** on a Mac) and the **Find** button open the panel, **F3** and **Shift+F3** go to the next and the previous match, **Ctrl+H** (**Cmd+Option+F** on a Mac) adds replacing of one match or all, and it can be undone. It can match case and whole words in any alphabet, shows the number of matches, and the found text can be seen while the keyboard of a phone is open. What you type in the panel is never kept: it is cleared when the note is locked, closed or replaced
* Text files can be opened (also dropped on the page) to encrypt them. The encodings are the same as in the Windows app: UTF-8 and UTF-16 are recognized, and for other files the encoding of the device language is used, with a warning that the text can be wrong. The text opens as a new note that is not saved, and the file is never changed. After the first saving the app reminds that the text file is still not encrypted. Files that are not text are refused
* **Export** in the **More** menu saves the note as a UTF-8 text file, after a warning that it is not encrypted. The note itself doesn't change
* Password generator, with the same rules, limits and word list as in the Windows app. It is opened from the toolbar (**Ctrl+P**) and from the windows where a password is set, where **Use password** puts the chosen password into both fields. Its settings are remembered, the passwords never are
* On screens up to 960 px wide the rare commands of the toolbar are in the **More** menu, so the buttons stay big enough for a finger
* Checking for new versions, only if you agree. The app never connects to anything without your consent, and a new version is downloaded only after you press **Update**
* The status bar is no longer covered by the address strip above the keyboard in Brave and other browsers on iPhone
* Install button in the settings, and a short instruction for iPhone. The installed app has **New note** and **Open** in the menu of its icon. There are no banners that offer to install
* Buttons of the password and key file fields are inside the fields, and the buttons under them fill the whole width of the window

## 0.1.0-alpha.1 (2026-12-27)

The first version for testing. It opens and saves the same encrypted `.cnp` files as Crypto Notepad for Windows 2.0.0 and later.

* Create, open, save and lock notes, with a password and an optional key file
* Changing the password and the key file
* Saving to the same file in Chrome and Edge on computers, with a warning if another program has changed the file. In other browsers saved notes are downloaded
* Light and dark themes, for computers and phones
* Works offline, can be installed from the browser
* One HTML file with the whole app, that can be opened from the disk
