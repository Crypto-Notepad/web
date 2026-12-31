# Changelog

## 1.1.2 (2026-12-31)

* Error messages end with a period instead of a colon before the reason
* On a Mac the names of the buttons show the right keys: Cmd instead of Ctrl
* The check for updates and the update stop with a message if there is no answer
* The strength of a new password is shown, and a warning if Caps Lock is on
* One file can be removed from the recent files

## 1.1.1 (2026-12-29)

* New look of the settings: sections with icons, groups and switches, full screen on a phone
* On a phone a swipe to the right goes back in the settings
* Find and replace takes one line on a computer and less place on a phone
* Replace works with the first click, before it only showed the match
* The note stays open after an update, the password is not asked again
* New themes: Paper, Midnight and Black
* Without a selected theme the app is light or dark, as the device, there is no item for it
* Any installed font can be used: Settings > Editor > Font > Other…
* On Android a .cnp file can be opened with Share from another app
* The status bar can be hidden
* The status bar returns to Ready several seconds after saving
* The status bar starts with Ready, then the name of the file
* Open the last note at startup can always be turned on
* Keep the note on this device: one setting instead of two similar ones
* The text is always hidden while the app is in the background, there is no setting for it
* Export, import and reset have their own section, because they are for all settings
* The icon is the same everywhere, without the folded corner
* The version and the links in About are in the center, with the icon of the app
* In a low window only the list of settings is scrolled, not the whole window

## 1.0.0 (2026-12-29)

* The first stable version
* The name of the file is in the status bar, and there is more place for the text
* On a phone a file can be opened with a large icon in the middle of an empty note
* If saving is interrupted, for example on Android, the note can be restored
* More commands for the toolbar: Cut, Copy, Paste, Select All, Word Wrap and others
* Tab width, left padding, and opening links in the text with Ctrl+Click
* The status bar can show Read-Only, Word Wrap and the time until the clipboard is cleared
* The installed app has more hotkeys: Ctrl+N, Ctrl+L, F1 and others
* The last key file can be remembered in Chrome and Edge, off by default
* **Open the last note at startup** is a setting now, off by default
* Commands that are turned off are hidden everywhere, also in the More menu
* On a phone the changes of the status bar are seen at once
* The top strip of an iPhone has the color of the theme
* Clearer icons of the generator, export and date in the Tabler set
* Stronger protection of the page from scripts
* The released HTML file is signed by GitHub, so it can be checked

## 0.9.3-beta (2026-12-28)

* Files saved by versions older than 2.0.0 can be opened
* The installed app opens .cnp files with a double click, in Chrome and Edge on a computer
* Up to three themes with your own colors, and two more sets of icons
* Select the buttons of the toolbar and their order, and the items of the status bar
* Export and import of the settings as a file, to move them to another device
* A list of recent files, off by default. Only names are kept, never the text
* A warning if a note is already open in another window
* Undo and Redo work the same in all browsers and don't lose text

## 0.9.2-beta (2026-12-28)

* The opened note stays after a reload, a restart or an update: it is shown locked
* The note can be saved and the app updated in one step
* A new password is saved to the file at once
* New icon of the app
* Clearer names and explanations in the settings
* The app explains why some browsers save every note as a new file

## 0.9.1-beta (2026-12-28)

* The **More** menu fits in a low window and on a phone in landscape orientation
* Notes can be saved in the app installed with Safari on a Mac

## 0.9.0-beta (2026-12-28)

* Unsaved changes are kept in an encrypted copy if the page is closed
* Auto lock and hiding the text in the background
* Password generator, as in the Windows app
* Search and replace
* Text files can be opened to encrypt them, and a note can be exported
* Settings of the editor: font, size, word wrap, right-to-left reading
* Undo, Redo, Insert Date Time and Read-Only as buttons
* Clearing the clipboard some time after copying
* Checking for new versions, only if you agree
* The app can be installed, and its icon has the commands New note and Open
* About shows the commit from which the app is built
* The settings are in tabs, and Reset to Defaults returns all of them
* The status bar is no longer covered by the keyboard in Brave on iPhone

## 0.1.0-alpha.1 (2026-12-27)

The first version for testing. It opens and saves the same encrypted `.cnp` files as Crypto Notepad for Windows 2.0.0 and later.

* Create, open, save and lock notes, with a password and an optional key file
* Changing the password and the key file
* Saving to the same file in Chrome and Edge on computers, with a warning if another program has changed the file. In other browsers saved notes are downloaded
* Light and dark themes, for computers and phones
* Works offline, can be installed from the browser
* One HTML file with the whole app, that can be opened from the disk
