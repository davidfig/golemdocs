# What’s New in Golem Docs

## 0.72.0 - Unreleased

### Added

- Claude can save files of other kinds in your documents, not only notes: Word, Excel, PowerPoint and PDF files, pictures, CSV files, web pages and more, up to 384 KB each. It can also replace one, and the version before is kept in File › Version History. A web page it saves can’t read your documents until you choose Mark as Mine or allow it.
- The diary’s folder and file name can have the month’s short name: MMM gives Jan, Feb and so on, in English on every device. Diary/YYYY/MMM puts each month’s entries in a folder of their own, and MM-MMM (01-Jan) keeps those folders in order. Change it in Tools › Options.

### Changed

- Find works in a PDF someone shared with you by link, and ⌘P or Ctrl P prints the shared document instead of the web page around it.

### Fixed

- A web page (HTML) that someone else changed stays marked as not yours after you restore it from the trash, bring back an older version of it, or get a “(conflicted copy)” of it. It used to count as your own, so it could read your documents.
- File › Version History is there for web pages (HTML) shown as pages, and for sound and video. It was missing from the menu. An older version of a page that came from elsewhere can’t read your documents until you choose Mark as Mine.
- A web page that was replaced since you last opened it, or while it’s open, shows as it is now within a moment. The old one could stay for about 20 seconds, or until you opened the page again.
- If someone else replaces a web page while you have it open, the new page no longer keeps the access yours had. Mark as Mine now counts only for the page you were looking at, not for one that replaced it since.

## 0.71.3 - 2027-01-01

### Added

- File › Today’s Diary Entry (⌃⌘J on a Mac, Alt+Shift+J elsewhere) opens today’s entry in your diary, and starts a blank one if there is none yet. The first time, it asks for the folder and file name, with parts for the year, month and day, such as `Diary/YYYY` and `YYYY-MM-DD.md`. Change them in Tools › Options, on the Editing tab. You can start typing right after the shortcut: what you type goes at the end of the entry.

### Changed

- An encrypted note, picture or drawing embedded in a note that isn’t encrypted (`![[Note]]`) now shows as a link, even while it’s unlocked. Its contents used to show there, and stayed on screen and in that note’s copy in your account after you locked. The link asks for your key when you follow it. What you wrote in the note doesn’t change, and encrypted notes still show what they embed. A note saved before this keeps the contents in its stored copy until you next open it, and in its earlier versions. A new document made from one, such as a “(conflicted copy)” or an earlier version you open, has the link.
- A live block in a document that isn’t encrypted no longer shows anything from an encrypted one, even while it’s unlocked. It used to copy the encrypted document’s contents into the readable one, and into your account. Lists of a folder leave encrypted notes out, and so do scripts. What a block already showed is replaced with “…” when its source is encrypted, in the document’s thumbnail too, and the block says why. Encrypted documents still show both kinds. Earlier versions of a document, and a live PDF copy made before, keep what they had.
- If you type in a document before the newest version of it has arrived from your account, and the newest version changed the same place, the newest version is kept. Your version, with what you typed, deleted or moved, is in File › Version History. Changes in different paragraphs are both kept, as before.
- The Files sidebar marks a document whose changes couldn’t be saved to your account. Point at it to see why.

### Fixed

- Editing a Markdown note no longer changes the parts you didn’t touch. Typing one letter used to drop the language of code blocks, join lines, show HTML comments as text, and rewrite callouts, lists and tables in the app’s own way. They now stay as you wrote them, in your vault folder and in downloads too. What an earlier version already dropped can’t be brought back.
- In Flow view, the space between two paragraphs is the same all the way through a document. Every few screens, one gap could be much smaller than the others.
- In Flow view, text in a long table row no longer runs over the text below it.
- A note someone shared with you no longer fills with your own documents. If it embedded a note, picture or drawing (`![[Taxes]]`) and you had one of the same name, yours showed there, and the note’s owner got it when you typed. The same happened with a live link pasted in the note. It now shows only what the owner’s note already shows, and a link for the rest. Notes changed this way before still have what was put in them, and so do their earlier versions.
- When you encrypt a document that a shared page (HTML) shows part of, itself or through another note, that part is no longer kept in your account for the page’s readers. The page doesn’t show it to you either, even while the document is unlocked. A script on your page can still read an encrypted document that you’ve unlocked, but then nothing is kept for the page’s readers.
- If an encrypted folder was locked while your vault folder was still syncing, folders you had just made in it could be added to your account without encryption, so their names were readable. They now wait in your vault folder and are encrypted the next time you decrypt the folder into it. If you have a second, unencrypted folder with the same name as an encrypted one that you didn’t make, it came from this: check that it’s empty, then delete it.
- Decrypting a note that shows another encrypted note or picture no longer puts the other one’s contents in the note’s readable copy in your account. It shows as a link there, and in the note’s earlier versions, until you decrypt it too. If the note or one of those versions can’t be read, the note stays encrypted and Golem Docs says which. The rest of its folder is still decrypted, and every document that couldn’t be is named.
- When two people, or two of your devices, change the same line of a document at the same moment, the rest of the line no longer disappears. If you pressed Enter and deleted something just as someone else changed the same words, the text after it could be deleted for everyone, or what you typed could end up on another line. This happened most on a slow connection. In rare cases, the two could go on showing different text.
- Undo no longer takes out the wrong letters when a document you typed in was then changed by another app (or its live content was updated) while someone else was editing it too.
- Text typed in a workbook that had no text yet (a blank one, or one with only numbers) no longer disappears when you open the workbook again, or turns into text typed elsewhere.
- A new Excel, PowerPoint, OpenDocument or PDF file made in a folder is now kept in that folder. It used to go to the top level.
- A document you have opened before shows within about half a second on a slow connection. It used to wait up to 3 seconds to hear whether someone else had it open, and for as long as it took when a newer version was on its way. The newer version now goes in when it arrives. PDFs, pictures, workbooks and text files can’t be changed until then.
- In a workbook, a format put on a whole column, row or sheet (currency, bold, a fill, borders, alignment…) now applies to cells you fill in later, however you fill them. Where a formatted row and column cross, the one you formatted last wins, and it’s all kept when you save and open the workbook again. Clear Formatting on a whole column or row clears it there too, and an outside border goes round the column or row instead of round every cell.
- What you type, delete or move just after opening a document that someone else is editing is no longer lost when the connection is slow. If you both changed the same place, or it’s a text file, their version stays in the document and yours is in File › Version History. In someone else’s document, only their version is kept and you’re told, but your version of a text file becomes a “(conflicted copy)” of your own.
- Text you typed offline no longer disappears from a document when you’re back online and someone else, or another of your devices, has it open and is typing in it. Both sets of changes are kept. If you both changed the same place, or it’s a text file, what they typed stays, and yours is kept as a “(conflicted copy)”, or in File › Version History if it was someone else who had your document open.
- Changes made offline that conflict with someone else’s no longer end up in two “(conflicted copy)” documents when you open the document just as you’re back online.
- When you edit a document someone shared with you, your changes no longer replace what its owner has just saved.
- When someone joins you in a document while your connection is slow, or drops just then, you no longer end up in two different versions of it, and what you typed isn’t lost.
- Coming back to an open document after a minute or more without a connection no longer removes what someone else, or another of your devices, typed in it meanwhile.
- A document that has become a “(conflicted copy)” no longer changes together with the original when someone opens that one.
- With the same document open in two tabs, typing in one no longer replaces what you had just typed in the other. If you changed the same place in both, the version that was replaced is in File › Version History.
- Changes made offline to a document others were editing when you came back online are sent once they’re done, without reloading the page.
- Typing in a document just after opening it no longer makes a “(conflicted copy)” when it was changed on another computer and this one hadn’t heard of it yet.
- When you edit a drawing inside a note or a Word document, the pointer shows the tool you picked (the pen, the pencil, a shape). It used to stay the text cursor. The Select tool shows an arrow, there and in a drawing of its own, and so does the dimmed page around the drawing, where a click finishes editing it.
- Opening an “On this device” version of an encrypted document from File › Version History makes an encrypted document. It used to make one that wasn’t encrypted, and send it to your account that way.
- What you make from an encrypted document is encrypted too: a live PDF copy, a book converted to a document, pages converted to a picture or drawing, audio saved as a FLAC, the captions of a sound, and a picture or drawing put in a Markdown note. These used to be saved, and sent to your account, without encryption. A live PDF copy made before you encrypted its document stays as it was and is no longer updated.
- The message that a version was opened as a new document is no longer red, as if something had gone wrong.
- In the Mac app with the title bar hidden, the bar above the page no longer says “Document .docx” when no document is open.
- When a document you have open is changed outside the app several times (by Claude or another agent, say), every change stays highlighted. A later change to the same paragraph could take the highlight off an earlier one, and a change to a note you had just made or imported, or one that added a picture, wasn’t highlighted at all.
- File › Version History shows the names you gave the versions of an encrypted document, instead of scrambled text. A name whose key you haven’t entered shows as “Encrypted name”.
- When a document and its file in your vault folder both change (you edit it on another computer while Claude changes the file, say), both sets of changes are kept. In different paragraphs, they are put together. If both changed the same words, or the format can’t be merged, the document keeps its text and the file’s goes into a “(conflicted copy)” beside it. The older file used to replace the newer document.
- While encrypted documents are locked, they stay in their folders as you type in another document. “Encrypted document” rows no longer appear at the bottom of the Files sidebar for a moment each time it is saved.
- The real names of encrypted documents no longer show while they’re locked. A document you encrypted on another device could still show its name on this one, because the copy kept here wasn’t encrypted. It now shows as “Encrypted document”, and the copy is encrypted the next time you unlock, with nothing in it lost. Locking now closes encrypted documents and chats in every pane and hides names even while your account can’t be reached. It first saves what is open and takes decrypted files out of your vault folder, which can take a few seconds if a chat is still answering.
- If a document was saved while it was being encrypted or decrypted, what you had just typed in it could be lost, or it could end up as a copy that couldn’t be opened, or go back to how it was. That can’t happen any more, and a copy left that way opens again and is encrypted the next time you unlock.
- Encrypting or decrypting a document that was changed both here and on another device no longer replaces the other device’s changes. Both are kept. Moving a document to Trash while it is being encrypted no longer leaves a readable copy there.
- Links to a document or folder keep working when you drag it to another folder, use Move…, or rename it in the Files sidebar or File › Open. Links that named its old folder or name used to stop finding it. If you rename an encrypted document, links to it in documents that aren’t encrypted stay as they were, so its new name isn’t readable there.
- Edit › Search All Documents finds all your documents even when you open it right after Golem Docs loads. It could miss some or all of them until you closed it and opened it again. The result you picked also stays picked while documents are saved.
- In the Files sidebar, clicking the name of the document that’s already open no longer reloads it, and double-clicking a document’s name lets you rename it.
- When a document takes a while to open, the Overview clears along with the page, instead of still showing the document that was open before. So do the outline, comments, layers and frames, and the page number, word count, zoom and view buttons in the status bar.
- File › Download All works while encrypted documents are locked. It used to fail. It now asks whether to include them, since they aren’t encrypted in the ZIP, and asks for your key if you say yes. Folders inside an encrypted folder keep their own names in the ZIP, instead of scrambled text.
- File › Download All gets the documents that are only in your account too, and the newest version of each. If one can’t be read or downloaded, you still get the rest, and it tells you what was left out. Download All in a shared folder does the same.
- File › Download All shows how far it is, with a Cancel button. A document changed both on this device and in your account goes in twice, this device’s version as a “(conflicted copy)”.
- Locking an encrypted folder that is decrypted into your vault folder no longer deletes files in it that Golem Docs doesn’t sync, such as a .zip. They stay where they are, readable, and Golem Docs tells you which they are. The same goes for Stop decrypting in vault folder, for opening Golem Docs after it quit with the folder unlocked, and for Decrypt folder….
- If Golem Docs quits while an encrypted folder is decrypted into your vault folder, new files it finds there when it next opens are no longer added to your account without encryption. The same goes for files moved out of a folder that you have just encrypted on another device. It asks whether they are ordinary files or belong in the encrypted folder. Choose Later to decide in File › Vault Folder…, which also lists files put where a locked folder goes. Changing the vault folder takes decrypted documents out of the old one first.
- In a workbook, Edit › Cut then Paste moves the cells, with their formulas, formats, merges, notes and links. It used to leave both places empty. The cells stay where they are until you paste, formulas that use them follow them, and one Undo puts everything back.
- In a workbook, a formula that fills several cells (like =UNIQUE or =SORT) no longer turns into #SPILL! when you format those cells, insert or delete rows or columns, undo an edit, sort their rows, or fill from one of them, or when you fill the formula down. Deleting rows or columns it filled no longer cuts its values short. A workbook saved with that #SPILL! shows the values again when you open it, unless they have changed since.
- In a workbook, a value you typed under a formula that used to fill several cells and now gives only one is no longer lost when you save the workbook and open it again.
- A workbook with thousands of formulas that each fill several cells no longer takes seconds after every edit.
- Undoing Merge Cells or Merge and Center in a workbook brings back the values, formulas and formats that merging removed.
- Undoing Delete Sheet in a workbook brings the sheet back in the saved file too, with everything on it. If the workbook had been saved in between, the file used to list the sheet without its contents. Such a file gets the sheet back when you open it, when it’s certain which contents are its own. A chart you delete and bring back is kept in the file the same way.
- In a workbook, two tables made before a save are both kept in the file.
- In a saved workbook, formulas that read another sheet now have their latest results. They used to keep the old ones until you edited their own sheet, so other programs and previews could show old numbers. The values kept with charts are up to date too.
- In a workbook, deleting the last rows or columns of a range updates the totals that use it, on every sheet. They used to keep the old number, on screen and in the file.
- Opening a workbook that an earlier version saved with old results puts them right, and they are saved with your next change. A result that Golem Docs can’t be sure of (one that reads another workbook that isn’t there, say) stays as it was in the file.
- In a workbook, a formula with a function Golem Docs doesn’t know keeps the result it was saved with. It used to turn into #NAME? when a cell it uses changed.
- Text with its own formatting inside a workbook’s cell, as some programs save it, shows and is kept. It used to look like an empty cell.
- Text you delete from a workbook made in Excel, and the text of a sheet you delete, is no longer left behind inside the saved file. Undo still brings it back.
- In a workbook, Bold, Italic, Underline, Strikethrough, Wrap Text and the alignment buttons go by the cell you are on, even when you press them right after moving to it.
- Named cells, print areas and print titles are saved where they are after you insert or delete rows or columns above or beside them.
- Deleting several rows under formulas that were filled down no longer drops a row from some of their ranges. Inserting or deleting rows also keeps filled ranges right where the end that moves has passed a fixed end (like A7:A$5).
- In a workbook, undoing a Delete of several ranges at once updates every formula that uses them, and redoing a formula that filled a table’s column fills the column again.
- Signing out, or File › Clear Local Data, no longer leaves the files of an encrypted folder you decrypted into your vault folder there, readable. They are encrypted and removed first, as when you lock. If some have to stay, Golem Docs names them and asks whether to go on.

## 0.71.2 - 2026-12-27

### Changed

- The encryption key dialogs now say that you have one key for everything you encrypt, not one for each document or folder. Encrypting something while locked says you already have a key, and asks for it.

### Fixed

- What you type straight after File › New goes into the new document. For a moment it could go into the document that was open before.
- When a document takes a moment to open or be made, the loading screen now shows in place of the one that was open, and typing no longer goes into the old one. Whatever you asked for last is what opens: a slow New no longer opens over a document you have gone on to.
- A new document shows in the Files sidebar right away. It used to wait until you paused typing.
- A document moved to one folder and straight away to another, just as it finished uploading, stays in the second folder on your account too.
- Pressing Enter at the end of the last line of a text file moves the caret to the new line, so what you type next goes there. A file that ends in a line break shows that empty last line.
- The save status no longer sometimes stays on “Saving…” after a document has reached your account.
- In Flow view, a new document made while a picture or drawing is open no longer opens zoomed out so far that what you type can’t be seen.
- With an encrypted folder unlocked, the names of its documents no longer turn into scrambled text for a moment in the Files sidebar and on the Open screen each time one is saved.
- After you delete everything you encrypted, in Trash too, encrypting something sets up a new key instead of asking for the old one until the page is reloaded.
- An open encrypted document that was also changed on another device, and so becomes a “(conflicted copy)”, keeps its readable name instead of being renamed to scrambled text.
- The title bar shows a text file’s own extension, such as `.txt`, instead of `.largetext`, and an HTML page’s instead of `.page`. In Chrome, the extension also lines up with the name.
- Renaming an open text file or HTML page in the title bar keeps its extension (`main.py` renamed to “util” is `util.py`, not `util.txt`), unless you type a new one.
- Renaming a text file in the Files sidebar uses the extension you type: `main.py` renamed to `util.js` is `util.js`.
- A name you give a document while it is still opening is kept.
- Clicking another pane, or opening another document, no longer loses changes or saves them over a different document. This includes leaving a presentation or an HTML page while it opens.
- Changes to drawings and pictures shared with you reach the owner.
- Changes from another device are no longer overwritten by a second pane, or by typing while they are being merged.
- A file that can't be opened no longer leaves the loading screen up.
- Edits to a shared document made while it is being created or uploaded are no longer lost.
- Live block updates no longer go into another pane's document.
- With two pictures or documents side by side, each pane, its Overview and its thumbnail show that document’s own pictures. After a reload, one could show a gray box or the other pane’s picture. Converting a document to a picture no longer puts the other pane’s pictures in it.
- A document restored from the trash just as its 30 days ran out comes back whole. Its file could be deleted while it was being restored.
- Text files keep their own name when saved, whatever the extension: `config.env` no longer becomes `config.env.txt`.
- In the desktop folder, a text file whose extension Golem Docs doesn't know has `.txt` added (`config.env.txt`) and keeps its own name in the app.
- Importing a ZIP or a folder includes text files with any extension.
- The title shows a text file's extension once, beside the name, for every extension: `config.env` reads “config” and “.env”.
- Pressing Rename without changing the name keeps a text file's extension, in the title bar, the Files sidebar and on the Open screen: `jquery.min.js` no longer becomes `jquery.min`.
- When two computers share a desktop folder, a document renamed in the app, and another given its old name, no longer swap their texts, and neither goes to Trash. A new document renamed before the other computer synced no longer becomes two, or more at each sync.
- Changing only the capitals in the name of a document or folder (`Notes.txt` to `notes.txt`) no longer sends it to Trash at the next sync of the desktop folder.
- Files that take each other’s names in the desktop folder (`notes.txt` to `old notes.txt`, then `plan.txt` to `notes.txt`) stay the same documents, with their history and shares. The texts used to change places, and one document went to Trash.
- Deleting several documents and giving others their names no longer stops the desktop folder from syncing.
- Converting a document to Plain Text keeps only its words, as it says. Converting it to Word straight afterwards could bring the formatting back.
- Converting a document to Plain Text first keeps it in Version History exactly as it is, named “Before converting to plain text”. In a longer document, the kept version could be missing your latest changes.
- The first sync of a large folder on a new computer no longer starts over every ten minutes without finishing.
- An encrypted document you rename or change while offline keeps its new name, readable, and your changes when it has been decrypted on another device meanwhile. The name could turn into scrambled text on every device, or a second, encrypted copy could appear.
- A file added to the desktop folder while it is syncing shows up within a few seconds. It could take a minute.
- A document edited and renamed in the app now reaches the desktop folder even if the connection drops while it is synced. The folder could keep the old text, and your next edit there replaced the new one.
- A document that arrives in the desktop folder no longer replaces an unsaved change to a locked encrypted document of the same name, or a large video that is only on your computer.
- Before the desktop folder puts one document's text in place of another's, or replaces an edit made in the app, the text that was there is kept in the document's version history.
- The desktop app no longer freezes now and then when you move or resize its window.

## 0.71.1 - 2026-12-24

### Fixed

- A document or folder dragged onto a folder, in the Files sidebar or on the Open screen, no longer sometimes stays where it was because the list refreshed just as you let go.
- A document just imported no longer sometimes shows twice in the Files sidebar and on the Open screen.
- A document moved into a folder just as it finished uploading no longer goes back to where it was after a reload.
- Renaming the open text file (in the Files sidebar, on the Open screen or in its title) no longer goes back to its old name a moment later.

## 0.71.0 - 2026-12-23

### Added

- On a phone, Search All Documents is now a button on the top row, next to Open, so you can search every document without going through the menu.

### Changed

- Share has an icon on the toolbar, so the phone's top row has room for all its buttons.

## 0.70.0 - 2026-12-19

### Added

- Links to a note can now be web addresses, for apps that only let you click web links: golemdocs.com/home/open#vault=…&file=… opens the note in the desktop app. The note's name stays in your browser and is never sent to golemdocs.com.

### Changed

- The status bar always shows the mode you are in (or No Mode); click it to switch to another mode, turn modes off, or make or edit one.

## 0.69.1 - 2026-12-19

### Changed

- An encrypted folder that locks (Lock, or after a while with nothing done) closes in the Files sidebar, rather than listing everything in it as "Encrypted document".

### Fixed

- Encrypting a folder no longer stops with “the document is not here” when one of its documents was just deleted on another device.

## 0.69.0 - 2026-12-18

### Added

- Format › Format Cells (⌘1 in the desktop app, ⌘⇧1 or Ctrl+Shift+1 in a browser, or right-click the cells) sets a spreadsheet's number format: Number with or without a thousands separator, Currency with its symbol, Accounting, Date, Time, Percentage, Fraction, Scientific, Text or a custom code, with the decimal places, how negative numbers look and a sample of the cell.
- Format › Number Format has Number with Commas (1,234.50), and right-clicking cells or a column or row header now offers Format Cells and the number formats.

### Changed

- In a spreadsheet, the Format menu now holds the cells' number formats, borders, alignment and Merge (they were in the Sheet menu), and right-clicking a column or row header selects it first.

### Fixed

- Dragging a folder or document in the Files sidebar shows it under the pointer again (in the desktop app only a file's extension showed, and a folder nothing at all); dragging several says how many.

## 0.68.1 - 2026-12-13

### Added

- The website has a new Ways to work page, with screenshots of Golem Docs set up for notes with a map beside them, Writing mode, a novel full screen in the dark, pages as in Word, two documents side by side and Page Grid, and how to make modes of your own.

### Changed

- The website now shows everything Golem Docs does today: seeing and accepting or rejecting what your ai changed, web pages your ai writes, spreadsheets and slides side by side with your notes, the Files sidebar, Writing mode and live editing of drawings.

### Fixed

- A document saved elsewhere (by an ai agent or on another device) just after you open Golem Docs now shows in the Files sidebar right away, instead of only after the next change.
- The Mac app's menu bar no longer shows two Window menus: Minimize and Zoom are now at the end of the Window menu. Update the app to see it.

## 0.68.0 - 2026-12-13

### Added

- Autocorrect capitalizes a lone "i" as you type, and "i'm", "i've", "i'll" and "i'd" too, and turns "im" and "ive" into "I’m" and "I’ve" (English documents).

### Fixed

- Autocorrect's "dont" → "don’t" and the like now use a curly apostrophe when smart quotes are on, matching the rest of your text.

## 0.67.1 - 2026-12-13

### Fixed

- A line with a math symbol such as ≤, ⌈ or ⌉ no longer opens a wide gap above and below it.
- With the Mac app's title bar hidden, the document's format (".md ▾") on its tab now lines up with the document's name instead of sitting too high.
- On a self-hosted server, a new account's documents and folders no longer sometimes fail to list in its first moments, leaving the Files sidebar empty.

## 0.67.0 - 2026-12-13

### Added

- Change Document Type… in the command palette (⌘⇧P, Ctrl+Shift+P elsewhere) lists the formats to switch the document to, so you can change its type even in full screen, with the menus and toolbars hidden.
- Right-click a document's tab for Convert To.
- Modes: press ⌥⌘W (Ctrl+Alt+W elsewhere) to start writing. Writing mode switches to Flow with medium-length lines, Focus Mode and Typewriter Scrolling, and the same key puts your view back exactly as it was. Anything you change in the view while writing (say, narrower lines) is kept in Writing for next time. View › Modes › New Mode from Current View makes your own modes, and Edit Modes renames them, picks what each one changes (including the toolbars, the status bar and full screen) and deletes them. While a mode is on, the status bar shows its name; click the name to leave the mode. Modes follow your account, but each computer turns them on separately.
- View › Flow Options › Keep the Caret Still: with typewriter scrolling, the caret also stays in the middle of the window from side to side, and the page moves under it as you type, like paper in a typewriter.
- Recent, at the bottom of the Files sidebar above Trash, lists the documents you opened lately, newest first, including ones people shared with you. With sync it follows your account, so a document you open on one computer is at the top on your other computers and your phone. Right-click a document in it for Remove from Recent, or Recent itself for Clear Recent.

### Changed

- With the Mac app's title bar hidden, the document's format (".docx ▾") now sits right after its name on the document's tab, so you can still change its type there.
- File › Open Recent lists the documents you opened lately, the same ones as Recent in the Files sidebar, instead of every document by when it last changed.

### Fixed

- In the desktop app, links open again: Open link on a hyperlink's card, Ctrl+click (⌘+click), links in HTML pages, and Help › Website now open in your browser or mail app. Needs the new desktop app (Help › Check for Updates).

## 0.66.0 - 2026-12-11

### Added

- Markdown documents have highlights: text between `==` and `==` is highlighted, as in Obsidian, and the Highlight button works in them. A Markdown file holds no color, so a highlight of any color reads back as yellow.
- A shortcut for highlighting: ⌘⇧H on a Mac, Ctrl+Shift+H elsewhere (also Format › Character › Highlight). Press it again, or the Highlight button, to take the highlight away.

### Changed

- The Highlight button is beside Strikethrough in the Formatting toolbar, so it shows in narrower windows.

## 0.65.0 - 2026-12-11

### Added

- Turn off the unread marker for a document or a whole folder: right-click it in the Files sidebar or on the Documents screen and choose Don’t Track Updates. Track Updates turns it back on.

## 0.64.0 - 2026-12-08

### Added

- GIFs open as GIFs and play their animation, in a picture and in any document holding one. Crop, turn, resize, adjust and draw on a GIF and every frame changes with it; it saves as a GIF with its timing and looping kept. File › Convert To has GIF for pictures, drawings and documents too.
- An animated GIF opens with its frames in a strip under it (Picture › Frames; once you close it, it stays closed until you open it again). Pick a frame to hold the animation there and draw on it or change its colours alone; copy, delete and drag frames into a new order; and set each frame's time and how often it repeats (Picture › Animation › Frame Timing…).
- Tools › Options › Accessibility › Play animated pictures. It starts off when your system asks for reduced motion; off, an animated GIF shows its first frame.

### Fixed

- Flow view no longer shows a blank gap where a page would have ended: the text runs on evenly from top to bottom.

## 0.63.1 - 2026-12-06

### Fixed

- A document changed in your vault folder while it was open (by an ai app, say) no longer turns into a "(conflicted copy)" the next time the app reloads or updates. The copy held the change a second time, sometimes with text cut short.
- A "(conflicted copy)" made when a document is reopened, or while you type during a merge, now goes in the same folder as the original instead of the top level.

## 0.63.0 - 2026-12-06

### Added

- Right-click the empty part of the Files sidebar to mark everything as read, whenever something is unread.

### Fixed

- An open document now always takes in a save made elsewhere (an agent writing to the vault folder, another device). When the app was busy, a second save could be missed, and the document kept showing the older text until it was opened again.
- Tools › Thesaurus (Shift+F7) pressed straight after moving the caret now looks up the word at the caret, rather than what was selected a moment before.

## 0.62.0 - 2026-12-06

### Added

- Right-click a change in the "What changed" note's document to accept or reject it, or every change at once. Rejecting puts the removed text back, or takes the new text out, and Undo brings it back.

### Changed

- The "What changed" note now says "No text changed." when only formatting, pictures or comments changed, instead of "Changed … but not in its text."
- The "What changed" note's Review Changes… button is now Show Removed Text: it shows removed text struck through in red where it was, in the document itself, which you can keep editing. It used to open a read-only copy in a separate window.

### Fixed

- Opening a document no longer downloads the search index of every document in your account to check the opened one for live blocks. The check now reads only that document, in the background once it is open, so opening stays quick in a large vault, especially on a new computer.

## 0.61.0 - 2026-12-06

### Added

- Double-click a document's name in its pane's title bar (or press F2 on it) to rename the document right there.

### Fixed

- A document's name in its pane's title bar is no longer cut short while there is room to show all of it.
- In the Mac app with the title bar hidden, the close, minimize and zoom buttons now sit in the middle of the bar at the top, with as much room above them as below.

## 0.60.1 - 2026-12-06

### Fixed

- In the Mac app with the title bar hidden, the Mac's own full screen (the green button, or Window › Enter Full Screen) now also shows nothing but your document: the bar with the document's name, the save indicator and your account no longer stays at the top.

## 0.60.0 - 2026-12-05

### Changed

- Words you paste no longer count toward the words you wrote today (this week, month or year) in the status bar and Tools › Word Count, and moving text with Cut and Paste no longer counts as deleting it.

### Fixed

- In the Mac app with the title bar hidden, View › Full Screen once again shows nothing but your document: the bar with the document's name, the save indicator and your account no longer stays at the top.

## 0.59.0 - 2026-12-05

### Added

- File › Go Back and Go Forward move between the documents you have opened, as a web browser does: the first two buttons on the Standard toolbar, or ⌃- and ⌃⇧- on a Mac (Alt+← and Alt+→ on Windows and Linux). Hold a button, or right-click it, to pick a document further back. Each document opens where you left it, and in a browser its own Back button steps through the same list.

### Changed

- In the Mac app, View › Title Bar hides or shows the row with the document's name, as Tools › Options › View does; that option is now called Hide the title bar.
- What changed since you last looked now goes section by section: the note says how many sections changed, and Previous Change and Next Change move between them rather than word by word, reading out what is new and what is gone in each. A small red triangle marks each place where text was removed.
- Review Changes… in that note shows every change in place, in a copy of the document: new text underlined on green, removed text back where it was, struck through in red. It replaces Show Removed Text…, which listed removed words without saying where they were.
- Changes an AI agent or another app makes to a document you have open now stay marked until you close the note, instead of fading after two seconds. A run of saves adds up in one note, which says it is still being changed while they keep coming. Typing in the document no longer takes the marks away: they follow the text, and what you type is never marked.
- Help › What’s New opens in a dialog over your document instead of replacing it, so you no longer lose your place to read it.
- The menus are tidier. Long runs of related commands moved into submenus: the Picture menu's tools, Rotate and Flip, Adjustments and Arrange; the Drawing menu's Tools, Guides, Arrange, Combine Shapes and Masks; Edit › Headings and Tables; Insert › List; a workbook's Insert › Rows and Columns; File › Encryption; and Window › Move Pane. File splits New from Open, and Edit keeps Copy as Live Link apart from Cut, Copy and Paste. View › Flow Options and Tools › Autoformat as You Type no longer show for pictures, recordings and other files that have no use for them.

### Fixed

- A right click on a file or folder in the Files sidebar outlines that row while its menu is open, so you can tell which one the menu is for when it isn't the open document.

## 0.58.0 - 2026-12-05

### Added

- With the Comments pane closed, a speech bubble in the page's margin marks each line that has a comment. Point at it to read the thread over the page; click it to open the thread in the Comments pane.
- The comment you are looking at stands out: its text turns a deeper yellow with a line under it, both for the thread open in the Comments pane and while the pointer is on its speech bubble, and a dashed line joins the open card to its text.
- Links in comments can be followed: a [[Note]] in a comment's text opens that document, and a web address opens in a new tab, in the Comments pane and in the card shown over the page.
- Right-click menus show each command's keyboard shortcut, as the menu bar does, so Comment shows ⌥⌘M (Ctrl+Alt+M on Windows and Linux).
- The Mac app can hide the row with the document's name (Tools › Options › View). The document's name moves to a tab above it, with the save indicator and your account beside it, and a side panel in the window's top left corner keeps clear of its close, minimize and zoom buttons.
- Documents that changed since you last looked are marked as unread: a dot in the Files sidebar (and on the folders they are in), a "New" badge on the Documents screen and in File › Open Recent. A new note an AI agent wrote in your vault folder, or someone else's edit to a shared document shows this way; what you write yourself never does, and moving or renaming a document doesn't either. Opening a document reads it on all your devices; a change that arrives while it is open stays unread until you open it again. Unread, above Trash in the Files sidebar, lists them all, and a right click offers Mark as Read, Mark as Unread, Mark Folder as Read and Mark All as Read. File › Mark as Unread (Shift+Cmd+U, as in Mail) flags the open document to come back to, and marks it read again.
- Comments you haven't seen yet are marked New, with a dot on their speech bubble in the margin, and the Comments pane's title counts them. An AI agent's reply to your comment, or its answer replacing "On it.", shows as New until you look at it, and keeps its document unread until then.
- Select several files in the Files sidebar, as in a file manager: Cmd-click (Ctrl-click on Windows and Linux) adds a file, Shift-click or Shift+arrow keys pick a range, and Cmd+A picks them all. A right click then marks them all read or unread, moves or deletes them, and dragging one moves them all; Delete deletes them and Escape clears the selection. On the Documents screen, the right-click menu of a ticked card acts on every ticked card. Cmd-click in the Files sidebar no longer opens the right-click menu.
- Opening a document that changed since you last looked shows what changed: the new text is highlighted, and a note says how much is gone, with Show Removed Text… to read it and Previous Change and Next Change to go through the highlights from the keyboard (a screen reader reads each one). It works for documents laid out as text (Word, Markdown and the other text formats) that are your own; your account keeps the version you last saw until you have seen a newer one. Typing in the document or closing the note takes the highlights away.

### Changed

- Signed in, the account button at the top right shows your initial when your account has no picture, as you are shown everywhere else, instead of a plain person icon.

### Fixed

- A PDF locked with a password now opens when it is shared with you to view, or by a public link: the page asks for its password, as the app does, instead of saying it needs one.
- Renaming or moving a document in a large vault no longer freezes the app for a few seconds while the links to it are updated.
- In Flow, the map in the Overview pane no longer flashes as you type: it keeps showing the text as it was until you pause, then shows the new version.

## 0.57.0 - 2026-12-04

### Added

- A drawing's Edit menu now has Cut and Paste next to Copy, and they work: the picked shapes go on the clipboard as SVG, so they paste back into a drawing, into another drawing or into any program that reads SVG, and SVG copied elsewhere pastes into a drawing. The Outline Color popup shows the palette in the same columns as every other colour popup, and a picture's Fill popup spreads its swatches across the popup like a drawing's.
- Edit › Find works in PDFs: Find Next, Find Previous and Enter select each match in turn and scroll to it, page after page, and a phrase can run from one line to the next. A PDF's Find dialog no longer offers Replace, and Edit › Replace is gone from its menu, since a PDF's text is not replaced that way.

### Changed

- Typing a table row by row in a sheet: after a run of Tabs, Enter goes to the next row of the column the run began in, as in Excel, instead of further to the right.
- Workbooks and presentations no longer offer View › Print Layout, Flow, Page Grid, Ruler, Hide Space Between Pages and Formatting Marks, or the ¶ button, which did nothing to them. In a presentation, the status bar's Page Grid button opens the Slide Sorter and Print Layout goes back to the slides; a workbook's status bar has no view buttons.
- The Sheet menu fits on a laptop's screen: Insert, Delete, Clear, Hide and Unhide, Freeze, Merge and Alignment are now submenus, and Increase and Decrease Decimal are in Number Format.
- A document's right-click menu now has Font…, Paragraph…, Bullets and Numbering, and Hyperlink… and Comment, as in Word, and offers Synonyms only for a word rather than a whole selection.
- Typing a font that isn't one of the app's fonts into the Font box now says that the text is shown in a similar one (the name is kept for other apps).
- Symbols such as ✔ and ☺ typed without an emoji selector are now drawn as black-and-white text symbols, as in Word; with the emoji form (✔️, ☺️) they are still colour emoji.

### Fixed

- Text in Arabic, Hebrew, Thai, Devanagari and the other Indian scripts, Armenian, Georgian, Ethiopic, Khmer, Lao and Myanmar is now drawn in documents, spreadsheet cells and large text files, where it was a blank gap. Each script's font is fetched only when a document uses it. The letters are drawn one by one for now: Arabic and Hebrew still run left to right, with Arabic letters unjoined.
- Symbols such as ⇒ and the other arrows, maths operators and technical symbols are now drawn.
- Korean in a spreadsheet cell, or in a document when the app is not in Korean, is now drawn, and so is Chinese or Japanese text the app's own language pages lack.
- A character no font has is now drawn as a small box, so you can see something is there, rather than as nothing.
- Left-to-right and right-to-left marks no longer show as stray marks in the text.
- A plain text file, CSV file, workbook or deck someone shares with you as an editor now opens in its own editor, with its content, where it opened as an empty Word page. You can now type in a shared text file together, and a shared workbook or deck is edited by one of you at a time while the other watches.
- Inside a folder someone shared with you, the Documents screen shows only what is in that folder. It also listed your Shared with me documents under it, and did the same in Trash.
- When your computer goes offline in a document in your account, the save indicator says Offline and the status bar says the connection is lost, rather than still counting who is here. Your edits are kept and sent once you are back online.
- File › Share, when you're not signed in, now has a Sign In button next to the message saying to sign in.
- The account button no longer says you don't have a sync subscription when your account syncs without one. Subscribe is still there if you want to.
- A setting you change on one computer (the status bar, the theme, spelling and the rest that follow your account) now shows on your other computers that are already open, when you come back to them, rather than only after they are reloaded.
- A comment's time in the Comments pane now moves on from "Just now" as the minutes pass, even when nothing else changes. Before, a comment someone else added could say "Just now" for ever.
- Tools › Scripts with no scripts no longer offers Run, Insert in Document, Turn Off and Forget Permission, which did nothing.
- Spreadsheets and text files have File › Version History and Trash, and Tools › Options, like every other kind of file, and their File menu is grouped the same way.
- The Window menu no longer ticks Comments and Layers when their panes aren't showing; with no comments, or outside a picture or drawing, they are greyed out instead of doing nothing.
- After a reload with the window split, the document keeps the keyboard rather than the empty pane beside it, so the toolbars and zoom work straight away.
- Insert › Date and Time writes the date and time the way the app's language does, rather than the browser's, and its year-month-day date is today's local date.
- In a Windows contrast theme, the document's name and its format (".docx") no longer overlap in the title bar.
- On a phone, the menu's File section has Import….
- The welcome document no longer underlines its headings as misspelled in German and other languages, and a paragraph of Spanish is no longer checked as Portuguese because the two share many short words.
- Tools › Customize lists each command by its name, as the menus do, with what it does in its tip, and the names line up whether or not the command has an icon.
- Menus leave out what does nothing for the open file: pictures, drawings and text files have no page views, ruler or formatting marks; Insert › Date and Time and Symbol are gone where nothing can be typed; text files have no Next or Previous Table. In a PDF, View › Status Bar sits with Ruler rather than with Fill In Form and Edit PDF.
- The right-click menus in Files and on the Documents screen use the File menu's words (Rename, Import…, Import Folder…, New Folder), and right-clicking an empty part of a page no longer offers Synonyms and Thesaurus for a word nearby.
- Cut and Copy work on a picture or an equation selected on its own: the Edit menu and toolbar buttons were greyed out. A copied equation pastes back as an equation.
- A double click on an equation opens it in Edit Equation every time, and its right-click menu picks it and offers Edit Equation….
- View › Zoom › All Pages on a long document no longer shrinks the pages to specks: it zooms out until a page is about an inch tall, around the page you are reading, and Page Width afterwards comes back to that page.
- Page Setup says which field is wrong (and marks it) when it refuses the values, and the message goes as soon as they are right.
- Insert › Table and Split Cells say what sizes they take (and mark the field) when a number is out of range or missing, instead of doing nothing.
- Messages that only inform (the Full Screen hint, a command that isn't available yet, someone reading elsewhere) appear in the theme's colours; only errors are red.
- On a phone, or zoomed out, a document's pages start at the top of the window instead of floating in the middle with an empty band above them.
- The keys of the Equation dialog have names a screen reader can say ("Fraction", "Square root") rather than their LaTeX.
- The grammar check now catches “he go”, “she don’t” and “I has”, and no longer flags a correct “does he have” or “if she were”.
- Tab at the start of a list item (or with whole items selected) moves it a level in, and Shift+Tab moves it a level out, as the Increase and Decrease Indent buttons do. Tab used to type a tab character after the number.
- Deleting all the text a comment is on now deletes the comment too, as in Word. It used to stay behind, invisible, still counted in the Comments panel's title.
- The button that posts a new comment now says Comment rather than Reply.
- Format › Line Spacing lists 1.0, 2.0 and 3.0 rather than "1.", "2." and "3.".
- The link card says Edit Hyperlink when it opens on a link that is already there.
- Pressing Enter now autocorrects the word before it, as a space does, so a paragraph of one word starts with a capital too.
- A resolved comment's text is no longer marked in the document, unless the caret is in it.
- The status bar's word count catches up as soon as you stop typing, rather than waiting for the spelling check to finish too.
- Typing in Edit › Find selects the first match after the caret and stays on it while it still matches, rather than jumping ahead a match with each letter.
- Word's own styles (Heading 1, Normal and the rest) can no longer be renamed in Format › Styles › Modify, as in Word. Renaming one left both names in the list.
- The Styles dialog's list and preview now fill its width.
- Borders and Shading, Font and the other dialogs with tabs keep their size and place from tab to tab, and the Shading tab no longer shows the border buttons.
- Screen readers now say a different name for every swatch of the Font Color and Highlight palettes (Sea Green, Sky Blue, Lavender…) rather than "Blue" eight times.
- Zooming in or out from the keyboard, the View menu or the zoom box keeps the caret where it is, rather than leaving a blank part of the page on screen.
- Opening the Comments pane (or another pane) beside a page shown at 100% no longer zooms it out.
- Sorting with a whole column selected (click its letter, then Sheet › Sort A to Z or Z to A) sorts the rows of the whole table that column belongs to, so every row keeps its own cells. It used to reorder that column alone.
- Double-clicking a cell right after clicking it no longer opens the editor with the previous cell's text, and text typed into a cell is no longer lost when it matches the cell you just left.
- Sheet › Rename Sheet now turns the sheet's tab into a name field, as the tab's own menu does. It used to do nothing, and what you typed went into a cell.
- The dashed edge around copied cells goes away once you change the sheet (typing, sorting, inserting rows), and is no longer drawn on other sheets. The copy can still be pasted on another sheet.
- A date or long number typed into a column of the standard width now widens the column to fit instead of showing `#######`, and a wider one typed later widens it again (a width you set yourself is left alone), as in Excel. Undo takes back the typing and the widening together. A CSV file's date columns are wide enough for their dates when it opens. `=TODAY()`, `=NOW()` and `=DATE()` show a date and `=TIME()` a time, rather than a serial number, as in Excel.
- A pivot table's columns widen to fit its labels and values when it is refreshed or its fields change, as in Excel, so headings such as "Sum of Amount" are no longer cut off.
- A circular reference (a formula that refers to its own cell, directly or through others) now shows 0 and says so when you enter it, as Excel does. It used to count up by one each time the sheet recalculated.
- A formula that cannot be read, such as `=SUM(` or `=1+`, is no longer entered as text showing `#NAME?`: a message says what is wrong and the cell stays open to put it right. To type text that starts with =, put an apostrophe before it.
- Opening or editing a PowerPoint presentation no longer logs a search-index error.
- Slides: a hidden slide's "(hidden)" mark in Print Layout is no longer cut off; when the margin is too narrow it shows as a tag in the slide's corner.
- Slides: Insert › Text Box followed by Escape (or clicking away) without typing no longer leaves an empty text box behind.
- Slides: the Overview strip shows slides in their new order straight away after adding, duplicating, moving, deleting or undoing, and marks hidden slides "(hidden)", for screen readers too.
- Screen readers now read a dialog's set of choice buttons as a named group of separate options: in Slide › Theme, "Slides" with "Light" and "Dark", where the first button used to be read as "SlidesLightDark".
- Slides: empty placeholders on a slide now say "Click to add title" and "Click to add text" instead of the master's "Click to edit Master title style".
- Spreadsheets and CSV files opened one right after another (importing several in a row, say) are all kept. Before, a workbook was lost if the next file opened within a second of it.
- Deleting from the Files sidebar or File › Open now says that the documents go to the Trash, where they can be restored for 30 days. It used to say they were deleted permanently.
- File › Convert To › Plain Text now asks first, since plain text keeps only the words: formatting, tables, lists and pictures are removed and converting back doesn’t bring them back. It used to say the document kept everything.
- After Convert To, the message says what a downloaded file leaves out: pictures for Markdown, LaTeX, Typst, AsciiDoc, reStructuredText, Org, MediaWiki, Textile, DocBook, JATS, FictionBook and Jupyter; tables, quotes, lists and pictures for OPML; everything but the first table for CSV and TSV; tracked changes, footnotes, headers and footers and text boxes for Rich Text Format; and what a web page leaves out for EPUB, Web Archive and Email Message. It used to say "Nothing was lost."
- New › PNG, JPEG, WebP, SVG or Compressed SVG no longer leaves an empty Word document in your files beside the picture or drawing it makes.
- New no longer gives a document a name already in use: after a reload it went back to Document1, so several documents could share a name.
- Opening a PDF, picture, drawing or book no longer makes New (and the "New Document" button when nothing is open) make one of those next, and New’s list of types no longer starts with picture formats while a picture is open. When nothing is open, the button names the type it makes if that isn’t a Word document (New CSV, say).
- Excel workbooks have the green spreadsheet icon in Files and File › Open, and audio and video files have icons of their own, instead of the Word document's.
- Files and File › Open sort names with numbers by their value, so Document2 comes before Document10.
- A document's right-click menu in Files and File › Open is split into groups: opening and sharing it, then Rename, Move, Encrypt and Delete. File › Rename no longer has an ellipsis, since it renames in place.
- Importing a ZIP or a folder names the files it skipped because they can’t be opened, rather than only counting them.
- A PDF made by Print, Print Preview or Download is titled by the document’s name when the document has no title of its own, rather than by its first line.
- A FictionBook file downloaded and opened again keeps its bulleted and numbered lists, rather than turning them into paragraphs that start with “•” or a number.
- A horizontal rule, paragraph borders and the bullets of a list (such as “–”) are kept when a document is saved as Rich Text Format and opened again.
- A Word 97-2003 (.doc) file dropped on the window with other files, or imported in a folder or ZIP, becomes a Word document, as File › Import makes it, and is searched like one. Before, it stayed a .doc that Search All Documents tried to read again and again.
- Reloading the page while an encrypted document is open asks for the key and opens it again. It used to say the document was no longer saved in this browser.
- In File › Version History, each row’s Open as New Document, Rename and Delete buttons say which version (and whether it is kept on this device or in your account) they are for, so a screen reader can tell the rows apart.
- A file that can’t be read (damaged, empty, or not what its name says) now says so in a dialog, in plain words, and leaves no empty page behind. Before, an empty grey page stayed open under a short technical message.
- A PDF or a picture saved with the wrong extension (a PDF named .docx, a PNG named .pdf) opens as what it is. A picture also takes the extension it really has (a PNG called photo.pdf opens as photo.png), so its saved copy and downloads are named right.
- Typing a Markdown link followed by a full stop, “[a link](https://example.com).”, now makes the link, rather than turning only the address into one and leaving the brackets. “- [x] ” typed on the next item of a task list ticks it.
- File › Convert To › PowerPoint Presentation now makes a deck from the document (a slide for each top-level heading); it only said it wasn’t available yet. A deck made this way, or with New, no longer says it is an Excel workbook.
- The list beside the New button shows the types you made last, then every type in the same groups and order as File › Convert To, so Markdown and the other popular formats are near the top. The New document list in the right-click menus of Files and File › Open is now the same list, in the same groups.
- A Markdown reference link (`[text][1]` with `[1]: address "Title"`) keeps its title.
- A drawing inserted in a document (Insert › Drawing) now shows a bar while you edit it, with Done to keep your changes and Cancel to leave the drawing as it was, where only Escape or a click outside it got you out. Double-clicking the drawing again right after leaving it opens it again.
- Turning, flipping, cropping or resizing a picture now keeps what you drew on it as layers, turned and moved with the picture. Colour effects such as Grayscale still paint the layers into the picture, but Undo now brings them back, along with every drawing step before it.
- A PDF locked with a password now asks for it and opens, where it showed only an error and a blank pane. A wrong password asks again. It stays locked: saved, kept in your account and vault folder, and downloaded, it has the same passwords and permissions as before, and it asks for the password each time it opens; the copy in your vault folder has your highlights and notes written in. The notes and edits you make are kept beside the locked file in your account without the password's protection. Converted to another format, it is no longer protected by the password and opens without it, and the app says so when you convert it. A PDF locked by its owner only, which opens without a password, also keeps its lock.
- In a new drawing, or a document converted to one, clicking or dragging on the blank page no longer picks and moves the white page itself. The page is a locked layer now (Page 1 in Layers), so a drag on it draws a selection band around the shapes.
- Text and Speech Bubble on a picture, and Text in a drawing, no longer lose the first letters typed straight after the click, which left an empty layer and no bubble. Escape now keeps what you typed, as Enter does, instead of throwing it away, and so does picking another tool.
- The floating PDF Tools panel now starts at the top right of the view instead of over the first words of the page, and it is put away while you are only watching a PDF that someone (or another of your devices) is editing.
- A WAV file, or a new recording, no longer reads ".mp3" beside its name in the title bar: the format box shows the file's own extension.
- Recording audio now says it is waiting for the microphone while the browser asks for it, and Record (or R) cancels the wait, where the button only turned grey and stayed that way.
- While you edit audio, the Overview's timeline now shows the sound as edited, after each cut, effect, undo or recording, and a press on it moves the editor's cursor there.
- Screen readers no longer find a stale "laying out…" message left behind once a document has opened.
- A PDF whose text you changed in Edit PDF now converts to Word (or any other format) with the text as you changed it, and text you redacted no longer comes through in the converted document.
- In the Files sidebar, the row under the pointer no longer looks just like the open document's row, which made it seem that two documents were open. The open document's row now also has a bar at its side and bold text.
- A picture's zoom now counts its own pixels, so 100% shows one screen pixel for each pixel of the picture. Very small pictures showed a zoom far below how much they were magnified, and very large ones a zoom above it.
- A small picture magnified a lot now shows its pixels as sharp squares, as picture editors do, rather than smoothed into a blur.
- Insert › Comment on a PDF now asks for the note in a small form over the page, like the link and Alt Text forms, instead of the browser's own prompt. With a note selected, it opens with that note's text to change.
- The Font list when editing a PDF's text, the Blend list in a picture's Layers pane and the Shape list on the Crop bar are now the same drop-downs as the rest of the app, instead of the browser's own.
- Edit › Go To is gone from pictures and drawings, where it had nowhere to go and showed ⌘G, which there is Group.
- Importing a Word 97-2003 (.doc) file into a folder or ZIP that already has a .docx of the same name now asks what to do with it, as for any other file of a name in use, instead of adding a second document with that name.
- Cancelling Convert To › Plain Text in a spreadsheet or presentation now leaves it as it was. It used to be turned into a document anyway.
- When the app's layout engine stops working while a file opens, it says so, rather than saying the file may be damaged.
- New › PNG, JPEG, WebP, SVG or Compressed SVG in a folder (from Files or File › Open) puts the picture or drawing in that folder, and Convert To › a picture or drawing puts it beside the document it was made from. Both used to go at the top level.
- Screen readers no longer meet the dividers in the list beside the New button as items of the list.

## 0.56.0 - 2026-12-03

### Changed

- Every kind of file now has a right-click menu, opened with the mouse, the menu key or Shift+F10, and it starts with Cut, Copy, Paste and Select All. In a document they come before a word's synonyms and a table's commands. Plain text files, PDFs, pictures and drawings, which had no menu unless there was a spelling mistake under the pointer, now get one too, and a drawing's adds Group, Duplicate, Delete and the Bring to Front and Send to Back commands. Right-clicking a shape in a drawing picks it first, so they act on that shape.

### Fixed

- Insert › Comment now works in Markdown documents, where it was greyed out. The comments are kept in the file itself, in the CriticMarkup form other Markdown editors know.

## 0.55.0 - 2026-12-02

### Added

- Two documents side by side. Window › Split Right (or Split Down) on a document opens a second document pane, sharing the room of the first equally, and Open to the Side opens a document beside the one you are in: Alt-click it (Option-click on a Mac) in Files or on the Documents screen, press Alt+Enter on it in Files, or choose Open to the Side from its right-click menu. Each document is edited, saved and spell checked on its own, and keeps its own view (Print Layout or Flow). The window's title, the ruler and the status bar follow the document you are working in; the address bar and Back stay with the first pane. What the other panes have open comes back the next time you open Golem Docs on that computer. A narrow window still shows one pane at a time.
- The pane you are working in is easy to spot: its title bar is tinted and underlined in the accent colour.
- The Overview pane now has something for every kind of file. A text file shows a map of all its lines, like a code editor's minimap. A workbook shows its sheet drawn small, with a box over the cells on screen that you can drag in any direction. Audio shows its whole waveform running down the pane, and a video a strip of its frames, with the play position marked: click anywhere on it to jump there. Zoomed in on a picture or drawing, its thumbnail shows a box over the part on screen: click or drag on the thumbnail to move around it. Each one works from the keyboard too, and a screen reader hears what it is and where you are.

### Fixed

- A workbook that opens as the page loads now starts at its first cell, rather than scrolled down and to the right.
- Dragging a pane onto the line between two other panes now puts it between them, even while you drag along the panes' title bars, rather than adding it as a tab to one of them. The box that shows where it will go sits across that line, over both panes.
- When the window editing a workbook, deck, PDF or picture in your account opens another file or closes that pane, your other window (or the next person) can edit it straight away rather than after half a minute.

## 0.54.1 - 2026-11-30

### Changed

- Files sidebar: New Folder now sits right next to the Files title and Collapse All at the far end of the bar, with a new chevron icon, so the two are no longer pressed by mistake. Collapse All is greyed out when no folder is open, and is also in the right-click menu of a folder and of the list.

## 0.54.0 - 2026-11-29

### Added

- Panes: the document and the panels beside it (Files, Overview, Outline, Comments, Search and Layers) are now panes you can arrange as you like. Drag a pane's tab onto the edge of another pane to put it beside it, or onto another pane's tabs to stack the two as tabs. Drag the line between two panes to resize them; double-click it to make them even. Your layout is kept on each computer. The document shows no tab of its own while it is alone in its place, since the window's title already names it. Showing a pane from the Window menu brings it forward when it is behind another tab. A pane's tab shows a hand when you point at it, since that is where you drag the pane from. While you drag a pane, the box shows it where and as big as it will be. Dropping a pane at the bottom of another (Files, say) puts it underneath; drop it onto the status bar to run it along the bottom of the window.
- A new Window menu shows and hides the panes, and has Split Right, Split Down, Move Pane Left, Right, Up and Down, Move Next To (put a pane beside any other, on the side you choose, or with it as a tab), Swap With (trade places with another pane, such as the one above or below), Next Pane, Previous Pane, Maximize Pane, Even Out Panes and Close Pane, so everything can be done from the keyboard too. Each pane has the same commands in its own menu, from the button at the right of its tab or a right-click on the tab.
- Clicking anywhere in a pane gives it the keyboard, so the arrow keys move through its files or pages straight away. With the keyboard, F6 goes from pane to pane, the arrow keys choose a pane's tab (Delete closes it), and the arrow keys move a focused divider (Enter evens out the two sides). A screen reader hears when a pane opens, closes or moves.
- On a phone or a narrow window one pane shows at a time; choose which from the list at the top.
- The page sidebar is now called Overview (Window › Overview, Alt+P), whatever the view. In Flow view it shows a map of the whole document as it is laid out now, with a box over the part on screen and the headings written large enough to read. Click or drag on it to move through the document, or click a heading to go to it.
- Typewriter Scrolling can keep the line you are writing near the top of the window or a third of the way down, not only in the middle. Choose where from View › Flow Options or Tools › Options › View.
- The list of types New makes (the arrow beside New, and New document in the right-click menus) has a search box at the top: type part of a type's name or extension to find it, and press Enter to make the first one left.

### Changed

- Print Layout or Flow is now remembered for each kind of file, so Markdown can open in Flow while Word documents open in Print Layout. Markdown, plain text, web pages, e-books and other files with no pages of their own start in Flow until you choose otherwise.
- The Overview pane now starts on the right of the document, instead of the left, on a computer that has not arranged its panes yet.
- Files Sidebar, Overview (the page sidebar) and Outline have moved from the View menu to the Window menu.
- Edit › Search All Documents opens in a pane beside the document instead of a dialog, so its results stay in view while you work.
- Comments, the Overview and the Layers panel can be moved and resized like any other pane.
- In Flow view the text starts at the top of the window, with a little space above it, instead of letting you scroll it halfway down the window (typewriter scrolling still can, to keep the first line in the middle).

### Fixed

- The headings in File › Convert To (Documents, Pictures and so on) are lined up with the items below them instead of straddling the gray strip at the left of the menu.
- Spelling no longer marks possessives of correctly spelled English words, such as “yesterday's” and “tomorrow's”.
- Clicking the document's name in the menu bar to rename it no longer moves the name or shows a box much wider than it: the box fits the name and stays centred as you type, growing on both sides, so the name is already where it will be once renamed. Erasing the whole name leaves an empty box to type the new one in.
- Converting a document to an Excel workbook or a PowerPoint deck now says what changed once it has opened, as other conversions do, rather than only that it is ready.
- Pressing Tab in the Overview moves to its next control instead of typing a tab into the document.
- Tools › Options › View shows the toolbars as they are after Customize changes them, and the keyboard goes back to Options when Customize closes.
- In a book read in Flow view, the place you are reading stays where it was on screen when the text flows again (after a window resize, say), instead of jumping to the top.
- When two devices or tabs signed in to the same account save into a folder that doesn't exist yet at the same moment (an AI agent or a script writing to `AI/Conversations`, say), you get one folder holding both documents instead of a folder of the same name for each.

## 0.53.0 - 2026-11-28

### Added

- Flow view can keep the text in a centred column on a wide screen, which is easier to read. Choose how long a line may get (Narrow, Medium, Wide or Full Width) from View › Flow Options or Tools › Options › View. Full Width, as before, is the default.
- Flow view shows a faint dashed line where a page or section break falls, so you can still see where printed pages will split. Turn it off with View › Flow Options › Show Page Breaks.
- Focus Mode (View › Flow Options) fades everything but the paragraph you are writing, and Typewriter Scrolling keeps the line you are writing in the middle of the window.
- The Standard and Formatting toolbars now share a single row, leaving more room for the document. Buttons that don’t fit go behind a “…” button at the end of the row. To have two rows again, turn off View › Toolbars › Show on One Row.
- Tools › Options › View has the toolbar settings too: which toolbars show, Show on One Row and Customize.
- View › Outline shows the document's headings in a panel beside it. Click one to go there; the heading you are in is marked. With the keyboard, F6 reaches the panel, the arrow keys move between headings, Enter goes to one and Escape goes back to the document.

### Changed

- Tools › Options has a View tab, which holds the status bar, scrolling and full screen settings (from General) and the new Flow settings. In a browser the dialog opens on View, as General only holds the desktop app's update settings.
- Tools › Options keeps the Live Blocks setting on a tab of its own, at the end.
- Flow view leaves more room above the start of the document, and the whole window is the page's colour: no gray shows above the start or past the end of the text.
- In Flow view a short document starts at the top of the window instead of in the middle, so it no longer moves up as you type. Scroll up at the start to bring the text down to where you like to write, as far as the middle of the window; Typewriter Scrolling now keeps the first lines in the middle too.
- Zooming in Flow view is smooth: the text just grows or shrinks, and only flows again once the window is too narrow for the line length. When it does flow again (at Full Width, or when you resize the window), the line you are writing, or the middle of the window, stays where it was.

### Fixed

- A document opening in Flow view no longer jumps a moment after it appears.

## 0.52.0 - 2026-11-28

### Changed

- Tools › Options is tidier: its settings are on four tabs (General, Editing, Drawing and Accessibility) instead of one long list, and it opens on the tab you last used.
- Update messages are now a small dark toast at the bottom of the window. A new version says it is ready, with Restart to update (or Reload in a browser); after an update a green toast says "Updated to Golem Docs" with its version and a What's new link, and goes away by itself. Close the toast to put an update off for later. With the keyboard, F6 reaches the toast and Tab moves between its buttons.

### Fixed

- Web pages saved as `.mht` files (the name Internet Explorer and Word gave them) now open, like `.mhtml` ones, instead of Golem Docs saying it doesn't open that kind of file.

## 0.51.0 - 2026-11-27

### Added

- Help › Download the Desktop App opens the website's download page, so you can install Golem Docs on your computer. It shows only when you use Golem Docs in a browser.
- The desktop app can update itself: in Tools › Options, choose Update automatically and how long the app should sit unused first. It waits until everything is saved and synced, installs the update or loads the new version, and opens your document where you left it.

### Changed

- The desktop app now looks for a new version of itself every 10 minutes, together with the website, and tells you in the same note at the bottom (Update and Restart) instead of a separate window, so you never get two update messages. Later puts a new version off for four hours; Help › Check for Updates still checks at once.
- A calmer top bar: the document's format is a small chip after its name (.docx, click it to convert to another format), the save indicator sits beside it and stays quiet while everything is saved, showing words only when something needs you (offline, not saved, signed out). The buttons at the right are flat, like the menus.
- When you're not signed in, the top right shows a Sign in button instead of a person icon, and it opens the sign-in dialog in one click. On a phone it stays an icon.
- View › Hide Space Between Pages now hides only the space where pages meet: the first page keeps its top margin and the last page its bottom one, so a one-page document looks like a normal page instead of having its text against the edge of the paper.

### Fixed

- File › Convert To and the format list listed Email Message and Jupyter Notebook under a second Popular heading at the end; they are now with the other documents.
- In the desktop app, when Golem Docs is updated while it is open, the vault folder no longer stops syncing with “the convert worker failed”: it says to reload, and the Reload note appears.
- Starting a new paragraph no longer flags its first few English words as misspelled for a moment: a sentence such as “Make a list…” was briefly taken for Portuguese and checked against the wrong dictionary.
- SVG drawings: text keeps its letter and word spacing, on screen and in PDFs, and fonts the file embeds show the features it asks for, such as lining numbers (`font-feature-settings`, `font-variant-numeric`).

## 0.50.0 - 2026-11-27

### Added

- New folders are easier to make in the Files sidebar: a New Folder button at the top of the sidebar and File › New Folder (in the desktop app, ⇧⌘N on a Mac and Ctrl+Shift+N on Windows and Linux) make one inside the folder you last picked, ready to name, and the right-click menus now list New Folder with the new documents.
- The Documents screen has a List view, the default on a phone: each document gets a row with its whole name, its date and size, and a ⋯ button for its commands. Switch between Grid and List at the top of the screen.

### Changed

- The Documents screen on a phone: the heading fits on one row, the actions scroll sideways instead of taking two rows, the folder path stays at the top as you scroll, and the phone's Back gesture (or the new Up button) goes up a folder before it closes the screen.
- The phone's menu shows File, Edit, Insert, View, Tools and Help as buttons at the top to jump between, marks the one you're in, opens where you left it, and closes with a swipe to the left. Its rows are a little shorter, so more fit on the screen.
- On a phone the Files sidebar opens over the document instead of squeezing it, and closes when you open a document from it.

### Fixed

- Opening Trash in the Files sidebar from the keyboard sometimes left the keyboard on the Back button instead of the document just deleted.

## 0.49.0 - 2026-11-26

### Added

- Code is in color in the text editor: HTML (with its CSS and JavaScript), CSS, Sass, JavaScript, TypeScript, JSON, YAML, XML, Python, Go, Java, Rust, C, C++, PHP and a Markdown note's source.
- Shared documents and folders can be printed from the viewer's toolbar, and shown full screen with nothing but the document.
- View › Files Sidebar has a keyboard shortcut: ⌃⌘S on a Mac, Ctrl+Shift+L elsewhere.
- Slides can be restyled: Slide › Background sets a color, gradient or picture behind the slide or every slide, Slide › Theme swaps the deck's colors and fonts (from a built-in list or another presentation) and makes slides dark or light, and Slide › Edit Master opens the slide master and its layouts, where a change to a title or text style reaches every slide that uses them.
- HTML pages: an HTML file with a script opens as the page it makes, right in Golem Docs, so an ai agent can write you a dashboard or a report as a file in your vault instead of hosting it somewhere else. A page can show parts of your other documents with `<golem-embed>` (a sheet's totals, a note's section, a chart) and read and change your notes from its scripts, and it keeps up as those documents change. View › HTML as Page, HTML as Document and HTML Source switch between the page, editing it as a document, and its HTML.
- Spreadsheets: Insert › Hyperlink (⌘K, Ctrl+K on Windows and Linux) links a cell to a web page, an email address, a note in your vault, or another cell of the workbook (#Sheet2!A1). Resting the pointer on a linked cell shows the link, and Ctrl+click (⌘-click on a Mac) follows it. Links already in Excel files now work too, and are kept when you save, and so do cells with a HYPERLINK formula.
- Spreadsheets: Insert › Function (⇧F3) finds any of Excel's functions by name, by category or by what it does, shows what it does and the arguments it takes, and starts typing it. While you type a formula, a hint under it shows the function's arguments with the one you're on in bold. The help is in every language Golem Docs speaks.
- Spreadsheets: pictures, shapes and text boxes in Excel files are shown over the cells, and you can pick, move, size, turn and delete them, type in their text with bold, italics and colours, and change their fill and outline. Insert › Picture, Shapes and Text Box add new ones at the selected cell. They are printed and in the PDF and the file's thumbnail, and stay in place with frozen panes; text boxes and lines follow Dark Pages and high contrast, as the cells do. Everything is kept when you save, beside the file's charts.
- Pages run walled off from your account. A page that came from somewhere else (a download, an email, someone else's change) can't read your documents until you allow it, and then runs none of its scripts, so nothing it shows can leave your computer. Mark as Mine trusts a page you wrote yourself.
- A shared page shows the people you share it with what it last showed you, and File › Share lists the documents it shows parts of.
- Tools › Word Count shows your progress: the words you wrote in the document today, this week, this month and this year, and a chart (or a table) of the words written each day or month. Days before you started are filled in from the document's version history. The status bar can count the words written today, this week, this month or this year instead of the whole document: choose it in Word Count or Tools › Options. A shared document keeps one history that everyone writing in it adds to.
- Audio: sound files can be edited. Audio › Edit Audio shows the waveform to select, cut, copy, paste, delete, trim or silence, with zoom, undo and playing the selection. WAV and FLAC files are saved as you edit, with the same rate, sample format and tags. An MP3 is saved as an MP3 when you choose Save, and other kinds as a new FLAC beside the original; until then your edits are kept on this device.
- Audio: Audio › Effects has Change Volume, Normalize, fades, Reverse, Speed and Pitch, Equalizer, Compressor and Reduce Noise, with a preview; Audio › Generate adds silence or a tone.
- Audio: record from the microphone with Audio › Record, or start with File › New Audio Recording.
- Audio: label parts of a sound with Audio › Label. Labels are kept as captions in a .vtt file beside it.
- Audio: Audio › Spectrogram shows the pitches in a sound.

### Changed

- Website: the home page now leads with what Golem Docs is for: one editor for every file, kept as plain files that any ai can work on, and open source all the way through. Its sections follow that order, with every format Golem Docs opens after the ai demo. The Formats page now lists PowerPoint, and audio and video.
- Shared documents and folders look like Golem Docs: the app's toolbar, icons, font and Files panel, your own color scheme, and a header with Golem Docs' name, the file you're looking at, and who shared it with you. A public link doesn't show the owner's name.
- Help › Keyboard Shortcuts lists every command, by menu, with a search box, so you can give a key to any of them, not only to the ones that already have one. Your shortcuts follow your account to your other computers.
- Format › Subscript is now ⇧⌘, (Ctrl+Shift+, on Windows and Linux), so ⌘, (Ctrl+,) opens Tools › Options as it always meant to. Subscript had been taking that key from it.
- The Files sidebar comes back as you left it after a reload: scrolled to the same place, and still showing Trash if Trash was open.
- The Files sidebar no longer opens with a tip about dropping files in. While it is empty, it says you can drop files or folders there.
- Spreadsheets: the Insert menu lists everything a sheet can insert: rows, columns and a new sheet, Table (moved from the Sheet menu), PivotTable, Chart, Sparklines, a note and a page break. Ctrl+T makes a table, as in Excel (on a Mac, and on Windows and Linux in the desktop app; a browser there keeps Ctrl+T for a new tab).
- Spreadsheets: filter buttons and list arrows grow and shrink with the zoom like the cells around them, rather than staying one size. They stay easy to click when you zoom far out, their arrows are smooth at any zoom, and the buttons on filter, table and pivot table headers sit level with the header's text, wherever that text is in the cell.
- Slides: Insert › Shape shows a picture of each shape, in groups, with the same shapes and names as the drawing tools' Shapes list, and adds a 4- and 6-point star, a plus, a moon, a cloud, a lightning bolt and a speech bubble.

### Fixed

- The Saved button at the top right keeps its size while a change is saving, rather than growing and shrinking with every save.
- Shared spreadsheets, CSV files, presentations, audio and video open as themselves in a shared link: in the spreadsheet, slides and media views, read-only, instead of being turned into a document. HTML pages in a shared folder show as the page they make.
- Desktop app: a folder moved or renamed in the vault folder (in Finder or with `mv`) is moved in your account as a whole, at once, and stays the same folder, still shared with the same people and by the same links. Before, each of its files was moved one by one into a new folder, the folder list showed the old place until that was done, and the old folder's sharing was lost with it. Copies of the same file in several moved folders also keep their history now, instead of being made again.
- Slides: on a high-resolution screen, the round handle above a selected shape turns it when you grab the handle itself, not a spot beside it.
- Slides: Shift+Tab with nothing selected selects the slide's last shape, rather than the one before it.
- A link to a section of a note, such as [[Note#Budget]] or [text](#budget), goes to that heading, in another document or the one that is open.

## 0.48.0 - 2026-11-25

### Added

- Shared folders: a folder shared view-only, or by its public link, has a Download All button beside its name that saves every file in it as one ZIP, in its folders. People a folder or document is shared with view-only can also download the file they are looking at.

### Fixed

- Dragging a selection to an edge of the window, or past it, now scrolls the view and keeps selecting, faster the further you go: text in documents and the document viewer, cells in spreadsheets, text and selection boxes in slides, and selection boxes in drawings and pictures.
- SVG drawings: text is drawn in the fonts the file embeds, instead of a stand-in.
- PDFs: text and logos over a solid panel that covers part of a picture are no longer hidden by the panel, gradients and fades in PDFs made by Chrome are drawn, and pictures no longer show past the edge of the page or of the box they are cut to.

## 0.47.0 - 2026-11-25

### Added

- Presentations: PowerPoint decks (`.pptx`) open in a slides editor. Slides are drawn as PowerPoint draws them (layouts, masters, themes, shapes, pictures, tables, charts and SmartArt), down the page or in Slide Sorter (View › Slide Sorter), with the slides beside them to click, drag into order or delete. Type in any text box or placeholder, format text from the toolbar, move, size and turn shapes, and add slides, text boxes, shapes, pictures and tables from the Slide and Insert menus. View › Notes shows a slide's speaker notes. Slide › Present from Beginning (F5) shows the deck full screen, with click-by-click builds, fades between slides and a Presenter View. Decks save back as `.pptx`, print a page per slide, and can be made from a document's headings with File › Convert To; File › New › PowerPoint Presentation starts one.
- Audio and video: MP4, MOV, WebM, MKV, MP3, M4A, WAV, Ogg, Opus and FLAC files open in a player, with a waveform for audio, a Playback menu and keys (Space or K, J and L, the arrows, M, C, F). Captions come from a .vtt or .srt file of the same name beside it. Edit › Copy Link to This Moment copies a link such as [[talk.mp4#t=12:30]] that opens the file at that time.
- Audio and video over 50 MB play from where they are, without being copied into Golem Docs or your account; in the desktop app, such files in the vault folder show in Files as on this computer only.
- Spreadsheets: ⌘; (Ctrl+; on Windows and Linux) inserts today's date.

### Changed

- Spreadsheets: the box you type in is the size of its cell while the text fits, then grows as you type to the full width of the window, and then taller.

### Fixed

- Spreadsheets: a cell being edited keeps its own font, size, style, colors and alignment.
- Desktop app: a link to a file just added to the vault folder opens it, instead of sometimes saying it isn’t there.

## 0.46.2 - 2026-11-23

### Fixed

- PDFs: text drawn over other text in a different font keeps the order the PDF painted it in, so a caption over its outline (as a browser writes outlined lettering in a PDF) shows as the caption with its outline round it, not the outline over the caption.
- PDFs: outlined text (stroked rather than filled) is drawn as an outline instead of as solid letters.
- Editing a document of more than a few pages no longer makes the text of the page on view blink out for a moment now and then.

## 0.46.1 - 2026-11-23

### Fixed

- Drawings saved as PDF (and as PNG) now keep an outline drawn behind its fill (`paint-order: stroke`), as on outlined lettering, instead of drawing it over the fill; outlined text in a drawing also keeps its outline in a PDF.

## 0.46.0 - 2026-11-23

### Changed

- A document, picture or folder shared “Can view” or by public link now follows the owner's edits: the page shows each save a few seconds after it is made, instead of checking every half minute (or every two minutes for a public link).
- Encrypting a folder now tells you when documents deleted from it earlier are still in Trash, readable, and offers to delete them for good.

### Fixed

- Encryption: an earlier version of an encrypted document that was never encrypted can no longer be restored as an encrypted document the server could read, and the server checks that a large encrypted document sent in parts is the size of an encrypted file.
- While a document or folder is being encrypted or decrypted, its dialog now says what it is doing (“Encrypting “Family””) rather than repeating the question, shows a progress bar, and no longer has a focus ring around it.
- A picture shared “Can view” or by public link now shows the owner's changes instead of the first version it opened.

## 0.45.0 - 2026-11-22

### Added

- Desktop app: Decrypt into vault folder… on an unlocked encrypted folder puts its documents in your vault folder, readable, for this session, so ai apps and other programs can work on them. What they change, add, rename or delete is encrypted before it reaches your account (a document moved into the folder is encrypted, and one moved out stays encrypted), and the files are removed, along with anything else left in the folder, when you lock, after 15 minutes idle, or when you choose Stop decrypting (if the app quits first, the next start removes them). It asks first, saying where copies can still end up, and isn't offered for a vault folder inside iCloud Drive, Dropbox, OneDrive, Google Drive or Box.
- Encryption: choose Encrypt… on any document or folder (in its right-click menu in the Files pane or File › Open, or File › Encrypt document… for the one that is open), and its contents, its name and its earlier versions are encrypted on your device with a key only you keep, so the server can’t read them. Encrypting a folder encrypts everything in it and anything you add later; the folder’s own name stays readable. The first time, you save the key in your password manager. Encrypted documents stay locked until you enter the key, and lock again when you reload, choose Lock encrypted documents, or leave the app alone for 15 minutes. Decrypt… turns any of it back. Dragging a document or folder into an encrypted folder encrypts it; dragging one out asks, then decrypts it. Encrypting a document or folder ends its shares and public link (decrypting it later doesn’t bring them back) and removes its thumbnail and search index, and if encrypting a folder is interrupted, the rest is encrypted the next time you unlock. Encrypted documents can’t be shared or edited together, and aren’t copied to the desktop app’s vault folder: a file it already had is removed (an edit made to it there is kept, encrypted), and a note stands in for each encrypted folder.
- Public links: a link you send or post now previews with the document’s name and a picture of its first page (in Messages, Slack, social sites and other apps that show link previews), instead of only “Golem Docs”. A public folder link shows the folder’s name.

### Changed

- Files sidebar: Trash is pinned at the bottom, so it is always in view to drag onto, however many documents you have. Opening it shows what you deleted in place of your documents, with Empty Trash below and a back arrow (or Escape) to return.

### Fixed

- Pasting text you copied or cut in Golem Docs no longer turns a space at its start or end, or the second of two spaces, into a non-breaking space.
- Spelling: the suggestions that appear on hover now show only while the pointer is over the misspelled word itself, not anywhere to its right on the same line.

## 0.44.0 - 2026-11-22

### Changed

- Trash is now a folder rather than a dialog: it is the last entry of the Files sidebar, and File › Open's Trash button opens it like any folder. Open a deleted document to read it before you bring it back, then Restore it or Delete Forever. Drag a document or folder onto Trash to delete it. File › Trash goes to Trash wherever you are.
- Trash: Empty Trash shows its progress in a card, counting the documents off as they go, with a Cancel button, and each one leaves the trash as it is deleted.

### Fixed

- PDFs: shapes filled with a gradient, a pattern or a picture now show (such as the swooshes and banners of a flyer exported from a browser), and curves and slanted lines are drawn smoothly rather than in thin strips.
- PDFs: text colored with a gradient shows in its colors instead of black, and text in Type 3 fonts (such as the bold a browser makes for a font that has none) shows in its own letterforms.
- File › Close now empties the status bar, instead of leaving the closed document's page, word count and zoom on it.
- Trash: deleting a document for good removes all of its version history, even if a first attempt is interrupted, and emptying a trash of more than 100 documents works. Before, an interrupted delete could leave its named versions counting against your storage.
- File › Open: inside a folder someone shared with you, the buttons that don't apply there (Import folder and Trash, and New and Import if you can only view) are hidden, as they were meant to be.

## 0.43.1 - 2026-11-21

### Fixed

- PDFs: text in fonts with very thin strokes, such as Didot and Bodoni, now shows in its own font when large, instead of with broken, patchy hairlines.

## 0.43.0 - 2026-11-21

### Added

- Share a whole folder: Share on a folder (its button or right-click menu in File › Open, or its right-click menu in the Files pane) shares everything in it, and everything added later, by email (to view or edit) or by a public link anyone can read. Links between its files work; links to anything outside it don’t. People you share it with find it under Shared with me. Editors change every file and add new files and folders, and can rename or delete only what they added. Someone who can view browses the folder’s files beside the document, and each file has its own address.
- Desktop app: folders shared with you are kept in your vault folder too, under Shared, by the owner’s name, so ai apps and other programs can work on them. As an editor, changes you make there reach the owner; as a viewer, they are put back. In my vault… on the folder’s card in File › Open removes the copy and keeps the share, or chooses which of its folders to keep: a folder left out stays in the app, and the vault gets a file in its place listing what is in it. A very large shared folder keeps only its top level until you choose more.
- File › Open: right-click a document or folder (or press Shift+F10) for the same commands as in the Files pane: Open, Share, Rename, Move and Delete, and for a folder also New, Import and New folder in it.
- Desktop app: Show in Finder (Show in File Explorer on Windows, Show in Files on Linux) selects a document's file, or a folder, in your vault folder. It is in the File menu for the open document, and in the right-click menu of documents and folders in the Files pane and File › Open.

### Changed

- Shared and public documents and folders open in a viewer that works more like the editor: a loading screen while a file comes, and the status bar with the page, word count and zoom (click it for the list of sizes), and Print Layout, Flow and Page Grid. It starts in the view you use in the editor.
- View › Hide Space Between Pages (or a double-click between two pages) now also hides each page's top and bottom margins, with their headers and footers, as Word does, so the text runs on from page to page with just a line between. Between two pages the pointer turns into arrows showing what a double-click does.
- Page Grid: a long document now shows its whole grid while it is still being laid out, with blank pages standing in for the ones not ready yet, so the pages you are looking at no longer move as the rest arrive.

### Fixed

- Very long documents take far less memory, so a book of 50,000 pages no longer runs out of memory and closes while it opens.
- The Page Sidebar no longer freezes the window for minutes on a very long document.
- Comments no longer disappear from beside the page after the page is reloaded; before, they came back only after an edit.

## 0.42.1 - 2026-11-21

### Fixed

- The desktop app's vault folder no longer stops syncing after the computer sleeps or changes networks: a request to the server that never gets an answer now gives up and is tried again, and a sync stuck for ten minutes is started over, instead of new and changed files going unnoticed until the app is restarted.

## 0.42.0 - 2026-11-20

### Added

- View › Markdown Source (⌘/, Ctrl+/ on Windows and Linux) shows a Markdown document's file as text. Edit it, switch back, and the changes go into the document as one step you can undo, while alignment, colours, fonts and anything else Markdown can't hold stay wherever you didn't edit.

### Changed

- When an AI agent or another app edits a Markdown file in your vault folder, its changes are merged into the document instead of replacing it, so formatting Markdown can't hold is kept wherever the edit didn't reach.

## 0.41.0 - 2026-11-18

### Changed

- Clear Formatting now also turns headings, quotes, code blocks and lists back into plain paragraphs, so it works in Markdown notes too. Links keep their look, and horizontal rules stay.
- On the website, Clear Formatting's shortcut is ⌘\ (Ctrl+\ on Windows and Linux), because ⌘Space opens Spotlight before the page sees it. The desktop app keeps ⌘Space.

### Fixed

- A bulleted or numbered list started right after a heading has its items as close together as any other list, rather than spaced apart like separate paragraphs.

## 0.40.0 - 2026-11-15

### Changed

- Menus are easier to scan: related commands are grouped with dividers (Help, Edit, Insert, Tools, Sheet, Picture and Drawing especially), and no command sits alone between two dividers, whatever kind of document is open. This covers right-click menus too.

## 0.39.0 - 2026-11-15

### Added

- Desktop app (Mac): `golemdocs://` links open a note of your vault folder from other apps, such as a chat, a terminal, another notes app or a browser, at a heading or line if the link names one. The app comes to the front, or starts first if it isn't running. File › Copy Link to Note copies such a link to the open note, at the heading the cursor is under.
- Desktop app (Mac): GolemDocs is offered in Open With for Markdown files. A file in your vault folder opens as its document; any other opens as a new one.
- Desktop app: ai apps that work in your vault folder (Claude, ChatGPT, Codex, Cursor) can learn how Golem Docs keeps it: how it syncs, what happens to each kind of file, and how to show you a note. File › Vault Folder adds a line to your AGENTS.md or CLAUDE.md that points them to it, or creates an AGENTS.md if the folder has none.
- Website: a new page, Our ai philosophy (Your ai › Our ai philosophy), on why Golem Docs keeps your notes and your ai's memory in plain files on your computer, so any ai can work on them and you are never locked into one.

### Changed

- Website: the home page is reorganized so you can tell what Golem Docs is at a glance: four short promises under the title (it opens everything, plain files you own, works with any ai, free and open source), each leading to its own section. Your ai is a menu of its own again, next to Features.
- Website: the spreadsheet clip on the home page zooms out around one spot, out to the workbook's full width and back, instead of from the top-left corner.

### Fixed

- Spreadsheets: with Dark Pages, the column letters and row numbers turn dark along with the cells, instead of staying light grey.
- Large text files: Escape closes the find bar when the keyboard is on one of its buttons (after clicking Replace all, say), not only in its boxes.

## 0.38.1 - 2026-11-15

### Changed

- Comments sit right beside the page when the window has room for them, instead of against the window's right edge.

### Fixed

- Comments stay beside their text as you scroll. Comments on text you had scrolled past used to pile up at the top of the column and push the rest away from their text, off the bottom.
- Desktop app: when a document you had edited and saved changed in your vault folder (a Markdown note above all), the whole page flashed as it opened again. Only what changed is updated and highlighted now, as for a document you hadn't edited.

## 0.38.0 - 2026-11-14

### Added

- Live blocks: show a spreadsheet's table, range or cell, a CSV file, a picture or a drawing inside a Word, ODT, Markdown or HTML document, and it stays up to date when the source changes. In a Markdown note, write `![[Budget.xlsx#Expenses]]` and the table appears.
- Edit › Copy as Live Link in a spreadsheet copies the selected cells, table or named range so that pasting it into a document makes a live block.
- A live block can also show part of another document: a section under a heading, a bookmark, a table by its title (`![[Report.docx#table:Costs]]`), or a field of a note's front matter (`![[Chapter 3.md#field:status]]`). Edit › Copy as Live Link in a document copies the part the caret is in.
- A live block can show a spreadsheet's chart as a picture (`![[Budget.xlsx#chart:Spending]]`, by the chart's title), redrawn when its numbers change. Pick a chart and use Edit › Copy as Live Link to copy it.
- Spreadsheets can hold live blocks too: paste a live link (or `![[Meals.csv]]`) into a cell, and the table fills the cells from there down and across, kept up to date like any other live block. Formulas can use its numbers; typing over its cells says where they come from.
- Insert › Live Block adds a block worked out from a folder of notes: a list of its notes with front matter fields as columns (a character list, a reading list), a count of words or notes with an optional goal ("41,200 / 50,000"), or a timeline of notes by a date in their front matter. Each stays up to date as the notes change, and can also be typed into a note (`![[@list:Characters?columns=role]]`).
- A live block of a CSV file or spreadsheet table can show just the rows you want: in Insert › Live Block › Table, or in its address, keep rows that meet conditions, sort them, pick columns and set a limit (`![[Meals.csv?where=Calories>2000&sort=-Calories]]`).
- PDF forms work with live blocks: paste a live link into a form field and it is filled from that source and kept up to date, so the downloaded PDF always has the current numbers. The field stays live even after the PDF is saved in another app, such as Preview. A field can be a source too: click in it and use Edit › Copy as Live Link (`![[Return.pdf#field:Total]]`).
- Drawings can show live blocks: paste a live link into a drawing and its value, table or chart appears as a group you can move and scale, kept up to date like any other live block.
- A live block can show a page of a PDF as a picture (`![[Contract.pdf#page:3]]`), drawn again when the PDF changes. In a PDF, Edit › Copy as Live Link copies the page in view when you aren't in a form field.
- Paste a live link into a PDF to add a text box or a picture that stays up to date: a picture for a picture, chart or PDF page, a text box for a value or a table. It can be moved, and typing in it says where it comes from.
- File › Live PDF Copy saves a PDF of your document beside it, and writes it again whenever the document changes, so the PDF in your vault folder is never out of date.
- Scripts: a TypeScript or JavaScript file in your vault's Scripts folder can fill a live block (`![[Scripts/reading-list.ts]]`) or change notes for you, by hand (Tools › Run Script), from a button in a note (`![[@run:Scripts/daily-note.ts]]`), when a note in a folder changes, or every day or week. A script runs walled off from the network and the rest of the app, asks before its first run, and can only read and change the folders it names. Tools › Scripts shows each script's permissions and last runs, turns scripts off, and undoes a run.
- A script that changes notes can fetch from websites it names (`network: ['api.example.com']`): it asks for each site before its first run, and can reach no other.
- `pnpm golem run Scripts/x.ts --vault <folder>` runs a vault's script from the command line, for testing scripts and for ai agents.
- When a note changes while a script is changing it (you typed in it, or it synced from another device), the script runs once more on the new note instead of failing.
- Scripts can `import type { ActionApi } from '@golemdocs/script'` for the full list of what a script can call, with notes on each.
- Formulas that read another workbook (`=[Bank.xlsx]Sheet1!A1`) now keep working when the sheet recalculates, and pick up the other workbook's new numbers when it changes in your vault.
- A live block whose source shows the document it is in, directly or through other documents, says so and keeps what it last showed.
- A live block can't be edited by mistake: typing in it says which file it comes from, so you can change it there.
- Put the caret in a live block to see where it comes from, with Update Now and Open Source.
- Live blocks stay up to date when someone else changes their source, or you change it on another device: whichever of your devices is open next (the web app, a phone or a computer) updates them in the background while you aren't typing. A document too large for a phone is left for a computer, or updated when you open it; Tools › Options › Live Blocks sets how large a document each device updates in the background. Updates run apart from the editor, so typing never waits for them, and the memory they use is given back as soon as they finish.
- In a document someone shared with you, a live block's card says that the owner's devices keep it up to date.
- Live blocks also stay up to date in a document you're editing together with other people: one of the owner's open apps updates them, and everyone sees the change.
- Stop Updating, on a live block's card or in its right-click menu, turns the block into ordinary text, cells or shapes holding what it last showed, so you can change it there. Edit › Undo makes it live again.
- File › Share warns when a document has live blocks: people with its public link see what the blocks showed when they were last updated on one of your devices.
- The website has a new Live blocks page, with a demo of a spreadsheet's table in a Word document following the spreadsheet as it changes, and the home page points to it.
- Screen Reader Mode (Tools › Screen Reader Mode, or Ctrl+Alt+Z; ⌘⌥Z on a Mac) lets screen readers such as NVDA, JAWS, VoiceOver and Narrator read your document. They read the text as you move the caret and select, echo what you type, and go through its headings, lists, tables, links and pictures. They also hear when bold or italic is turned on, when you move into a heading or onto another page, and when someone joins or leaves.
- Alt Text (Format › Alt Text…, or right-click a picture) describes a picture for people who can’t see it. Word and Markdown files keep it.
- F6 and Shift+F6 move between the menu bar, the toolbars, the document, the side panels and the status bar. In a toolbar, the arrow keys move between buttons, Enter presses one and Escape goes back to the document. A “Skip to the document” link comes first when you press Tab.
- A High Contrast color scheme, and a new Accessibility section in Tools › Options for the caret’s width and whether it blinks. The caret no longer blinks if your system asks for reduced motion.
- Windows contrast themes now color the document, its page thumbnails and plain text files too, not just the menus and toolbars.
- Edit › Next Heading and Previous Heading (Ctrl+Alt+Page Down and Page Up; ⌘⌥ on a Mac) jump between headings, and Next Table and Previous Table (add Shift) between tables.
- In Screen Reader Mode, a spelling or grammar mistake is read out when the caret moves onto it, Find says the words around what it found, and plain text files are read line by line too.
- The layers panel of drawings and pictures can be used from the keyboard: the arrow keys move through it, Enter picks, F2 renames and Shift+F10 opens a layer’s menu. F6 reaches it.
- In drawings, and in shapes drawn on a picture, Alt and an arrow key resize what is picked (Alt+Shift by 10), as the arrow keys already move it. In Screen Reader Mode, each press says where it is and how big.
- Screen readers name a PDF form’s fields by the description the PDF gives them, rather than by their name in the file, and say which ones must be filled in.
- Documents saved as PDF are now tagged PDFs: screen readers read them in order and know their headings, lists, tables and pictures (with their alt text), skip headers and footers, and know what language they are in. A PDF with no title of its own is titled by its first heading. It meets the PDF/UA accessibility standard, and says so, unless a picture has no alt text or a font has to be stood in for (Chinese, Japanese or Korean text, or a bold or italic its font lacks).
- Double-click between two pages to hide the space between them, like Word; double-click again to bring it back. View › Hide Space Between Pages does the same, and the choice follows you to your other computers.
- Screen Reader Mode reads spreadsheets: moving the active cell says its address, value and formula (and a note, list, filter, merge or lock on it), and selecting a range, switching sheets and picking a chart are announced.
- In spreadsheets, F6 reaches the formula bar, the cells and the sheet tabs; the arrow keys switch sheets on the tabs; Alt+Down opens a filter, Shift+F2 a cell’s note, Shift+F10 or the menu key the cell’s or chart’s menu, and Ctrl+Alt+5 (⌘⌥5 on a Mac) picks the charts in turn.
- Screen Reader Mode reads EPUB books: turning a page says which page you’re on and how far through the book you are, and the screen reader reads on from the top of the new page. In the mode the arrow keys move through the text; Page Down, Page Up and Space turn pages.
- Documents shared as “Can view” and public links can be read with a screen reader: press Ctrl+Alt+Z (⌘⌥Z on a Mac), or the Screen Reader Mode button that Tab reaches first. It is on already if you turned on Screen Reader Mode in the app. Find says where it found the text, the page’s controls are named and reachable with the arrow keys, and Windows contrast themes and High Contrast apply to its pages.

### Changed

- The website's menu bar is now four drop-down menus (Features, Pricing, Open source, About) with Download as a button, and works from the keyboard like the app's menus. The Journal is now called Changelog.
- The website's Formats page now says how to ask for a file type it doesn't open yet.
- Menus opened from the keyboard (F10 or Alt) are now read by screen readers item by item, and drop-down lists and color palettes can be used with the arrow keys, Enter and Escape.
- Screen readers name the colors in a palette (“Dark red”) instead of reading their codes, and say which one is in use. Choices such as Solid, Linear and Radial fill are read as options you pick one of, and the arrow keys move between them.
- Screen readers no longer read the status bar’s word count after every key you type.
- The saving indicator no longer pulses when your system asks for reduced motion.
- Escape now closes the link form even when it opened because the pointer rested on a link.
- Grammar mistakes are underlined with a dashed double line, so they can be told apart from spelling mistakes without relying on color.
- The website’s home page now says Golem Docs opens Excel files, and plays a recording of the app zooming out over a workbook of a million rows and back; the Formats page lists .xlsx.
- In dark mode, the website’s home page plays its workbook and War and Peace clips in the app’s dark theme too, instead of bright white pages.
- A new install of the desktop app keeps your documents in a GolemDocs folder in your home folder from the start, on Mac, Windows and Linux. File › Vault Folder can change it.
- Undo and Redo keep working after a reload, a closed tab or the next day: each document's undo steps are kept on this device with its saved copy (not uploaded). Edits brought back after a reload undo as one step.
- Until March 2027, signed-in apps send one anonymous daily total: how often live blocks were out of date when a document opened. It never says who or which document, and the pricing page now says so.
- Right-click menus (the document’s, with synonyms and spelling suggestions, the Files sidebar’s and the layers panel’s) open with Shift+F10 or the menu key and work with the arrow keys, Enter and Escape.
- Tabs in dialogs and the Bullets and Numbering galleries move with the arrow keys, and screen readers read them as tabs and choices.
- Screen readers read the choice a drop-down list in a dialog shows, the color a color button is set to, the style picked in Styles, and the key each shortcut has in Keyboard Shortcuts.
- The command palette is read as a search box with a list and says how many results it found; the Thesaurus says how many meanings it found.
- Notes at the bottom of the window (a new version, reload, sign-in expired) are read out when they appear and can be reached with F6.
- In File › Share, each person’s access and Remove buttons say whose they are.
- Spreadsheets follow Windows contrast themes: the cells, gridlines and selection are drawn in the system’s colors.

### Fixed

- A PDF form filled in and saved in Preview showed no form fields. Its fields now open and can be filled in again.
- A Word document with a live table, saved in LibreOffice, keeps the table live. The next update used to put the whole table in its first cell.
- An SVG file imported from a ZIP or a dropped folder now opens as a drawing. It used to be renamed to a PNG.
- The Down arrow on the line above a table goes into the table's first row, and Up from below it into the last row. It used to jump over the whole table.
- A folder deleted in your vault folder no longer stays behind, empty, in Golem Docs. Folders now match on both sides, empty ones too: an empty folder made in the app appears in the vault folder, and one made in the vault folder appears in the app. Empty folders the vault had already lost are removed on the next sync. The desktop app needs its latest update for this.
- Files in your vault folder show when the document was made, the same on every computer, instead of the moment that computer last copied them. Renaming or moving a document on another computer no longer changes its modified date here; only a change to its content does. Creation dates need the latest app on a Mac or Windows; Linux can't set them.
- Linking a vault folder that already holds your documents (signing in after using it signed out, or pointing another computer at it) no longer uploads every file again and adds a copy of each to its version history. Files that already match their document are just linked; only ones that differ are uploaded.
- The spreadsheet filter card gives the keyboard back to the cells when it closes, and the Scenario Manager and Solver lists can be used from the keyboard.
- In High Contrast’s dark form, the chosen bullet or number in Bullets and Numbering was invisible; it now shows, also in Windows contrast themes.
- In Windows contrast themes, Screen Reader Mode’s hidden text no longer shows over the pages.
- The Delete and Move dialogs (from Trash, Version History, the Files sidebar and the Documents screen) now look like every other dialog, with the same title bar and buttons. Move lists folders in a list box: pick one, then press Move (or double-click it).

## 0.37.2 - 2026-11-11

### Fixed

- Undo or Redo pressed right after typing, on a busy computer, sometimes did nothing. It now always takes effect.
- The Mac app keeps your vault folder in sync while its window is hidden, the display is off or the screen is locked, as long as the Mac is awake. Before, syncing stopped a few minutes after the display turned off and only started again when you reopened the app.

## 0.37.1 - 2026-11-11

### Fixed

- A "(conflicted copy)" now goes in the same folder as the original, even when the original was moved on another computer or in your vault folder. It used to land at the top level.

## 0.37.0 - 2026-11-10

### Added

- EPUB books open where you left off, on every device: read a few chapters on your phone and your computer picks up at the same place (signed in, with sync). Going back to reread on one device moves the others back too.
- Turn a book's pages with Page Down and Page Up, Space and Shift+Space, or the arrow keys. The status bar shows how much of the book you've read.
- On a phone or tablet, tap the right or left side of a book's page, or swipe sideways, to turn the page. Tapping a book no longer brings up the keyboard.
- A long book you were partway through opens straight at your page, instead of showing its first page and then jumping.

### Changed

- EPUB books open read-only, like a book: they can't be changed by accident or saved over. To edit one, use Convert To, which now makes a new document next to the book and leaves the book as it was.

## 0.36.1 - 2026-11-08

### Changed

- The home page's "Or run your own server on Cloudflare" now links to the Self-hosting page.

## 0.36.0 - 2026-11-08

### Added

- Run Golem Docs on your own server: put it on your own Cloudflare account to get sync, sharing and live editing with your files in your own storage. A new Self-hosting page on the website explains how it works and walks through setting it up.
- A server of your own can be open only to the people you choose, and can point Help › Website, Privacy Policy, Terms of Service and the welcome document's links at its own pages.

## 0.35.0 - 2026-11-07

### Added

- The command palette now also finds your documents by title: type part of a name and press Enter to open it.
- Format › Font: set the font, style, size, color, underline, strikethrough, superscript, small caps and spacing between characters in one place, with a preview.
- Format › Bullets and Numbering: choose from galleries of bullets and numbers, outline numbers too, and set the label, the starting number and the indents.
- Format › Borders and Shading: put a box, or a line on any side, around paragraphs, in single or double lines of any width and color, and a color behind them. Neighboring paragraphs with the same borders share one box, as in Word, including in documents you open.
- Format › Tabs: set tab stops with their alignment and dot, dash or line leaders.
- Format › Styles: see every style, apply it, make your own and change or delete them.
- Insert › Page Numbers: number the pages at the top or bottom, left, center or right, in numbers, letters or Roman numerals, from any starting number and with or without the first page.
- Insert › Bookmark: name a place in a document and go back to it.

### Changed

- The File › Share dialog is tidier: people’s names and email addresses show in full, the explanations are quieter and come after the controls, and it fits a phone’s screen better.
- Dialogs are more consistent: the same close button everywhere, Close no longer looks like the main action, and each dialog starts in its first useful field.
- Background and Canvas Size show only the settings the chosen fill uses.
- When your sign-in expires, a note now says which account it was, that your documents are safe, and offers to sign in again, instead of your documents just disappearing from view.
- You stay signed in as long as you use Golem Docs at least once every 90 days. Before, you were signed out 30 days after signing in, however often you used it.
- The lists in Page Setup, Paragraph, Columns, Options, Customize Toolbars, Background, Canvas Size and Go To look and work like the rest of the app’s.

### Fixed

- View › Toolbars › Customize: the lists for choosing a toolbar and a category of commands were invisible, and long command names were cut off without a tooltip.
- Trash: Close stays on the right when there is nothing to empty.
- Keyboard Shortcuts: Restore Defaults no longer spills out of its button.
- Resize Picture and Canvas Size: “pixels” now sits beside its field instead of below it.
- Insert Equation: the vector button shows an arrow instead of an empty box.
- On a phone, Find and Replace, Spelling and Grammar and Thesaurus are no longer cut off at the left edge, and PivotTable Fields shows its labels in full.
- The desktop app now reopens its window at the size and position you left it, including on which monitor and whether it was maximized or full screen.

## 0.34.3 - 2026-11-06

### Changed

- Open Sample is now in the Help menu, and the Admin menu no longer appears for people who aren’t admins.

### Fixed

- A document that can’t open because Golem Docs was updated while it was running now says to reload or update the app, instead of showing a technical error.

## 0.34.2 - 2026-11-06

### Fixed

- File › Download All now gives real files. A `.docx` in the ZIP opens in Word, a `.md` is Markdown, and a PDF has its annotations written in, where before most files could only be opened again in Golem Docs.

## 0.34.1 - 2026-11-05

### Fixed

- Signed in, the app no longer loads twice when you open it after your settings changed on another computer. Settings from your account now apply straight away, and the note about a new release stays. A language chosen on another computer shows the next time you open the app.

## 0.34.0 - 2026-11-05

### Added

- CSV and TSV files remember their column widths, row heights, hidden columns and frozen rows. The file itself stays exactly as it was, so other programs see no difference.

### Fixed

- What you typed just before reloading, closing a tab or a tab crashing is no longer lost: it is there when the document opens again. This covers documents such as Word and Markdown, not yet text files, spreadsheets, PDFs or pictures.
- A new document could show twice in the Files Sidebar and on the Documents screen for a moment while it was being uploaded. It now shows once.
- Search All Documents finds the text of PDFs added to your account from outside the app, such as from a vault folder.

## 0.33.2 - 2026-11-05

### Changed

- The Windows installers are now digitally signed, so Windows can show who published them.

### Fixed

- Public links, embedded documents and documents shared with you to view open a moment sooner: their address no longer goes through a redirect first.
- File › Share works on a document you have just opened: it saves and uploads it first, instead of asking you to make a change or try again later.
- Print and Print Preview in the Mac app did nothing. After updating the app, they open the document in Preview, ready to print; until then the PDF is saved to Downloads for you to print.
- Print on a phone or tablet now gives you every page: it opens the system share sheet with the PDF, where you can print it. It used to print only the first page.
- Download on a phone no longer fails silently when the file takes a while to make: it asks for one more tap to save it. Download on a public link's page works on a phone too.
- In a PDF, Edit › Copy and Select All are available, and the menu on a phone has Copy, so you can copy text you selected.
- Insert › Comment and the command palette now keep the keyboard, so what you type goes into them and not into the document.
- OK now works in Page Setup with A3, A4 or A5 paper, in Paragraph with line spacing such as 1.08, and in Columns with spacing such as 0.33.
- In a PDF, a shape that came with the file can be moved: the move used to be lost when the file was saved.
- Text typed right before or after a link no longer becomes part of the link.
- Word Count counts the words either side of a page break as two words.
- In the desktop app, documents and folders can be dragged again: into folders on the Files sidebar and the Open screen, and files from your computer into the window. This needs the app's next update.
- In Safari and the desktop app, documents and folders on the Open screen can be dragged by their pictures and names.
- A document moved to a folder while it is still uploading stays there, instead of jumping back when the upload finishes.
- Naming a folder and moving it straight away keeps both changes.

## 0.33.1 - 2026-11-03

### Fixed

- A document opened from a view-only share or a public link no longer slides sideways when its page already fits the width of the window.
- Dragging a document into a folder on the Open screen no longer sometimes does nothing. If the list refreshed while you were dragging, the drag was cancelled.
- The first thing you typed after closing a window with Escape (Search All Documents, say) was sometimes lost. It now always reaches the document.

## 0.33.0 - 2026-11-03

### Added

- File › Share can turn on a public link: anyone with it can read the document and download it without signing in, and Copy Embed Code puts it on another website. Reset Link makes a new address and turning it off stops it working.

### Fixed

- In the desktop app, a document changed in the vault folder while the app was closed no longer opens, disappears and opens again at launch: the change goes into it once it has opened.
- The Can edit / Can view choice in File › Share now matches the email box and buttons beside it.

## 0.32.0 - 2026-11-03

### Added

- Excel workbooks (.xlsx) open in a new spreadsheet editor: type into cells, insert and delete rows and columns, resize them, freeze panes, merge cells, add and rename sheets, copy and paste with other apps, find, and undo. Large workbooks of a million rows open, scroll and zoom smoothly, out to 0.1%, and open again in a moment from this browser. Zoomed out, text too small to read shows as grey lines just where it sits, so a sheet still looks like itself. Files save back as .xlsx that Excel opens as they were.
- Formulas in workbooks calculate as you type, as Excel calculates them: hundreds of Excel's functions, dynamic arrays that spill into the cells below, and references that follow rows and columns as they are inserted and deleted.
- Workbook cells can be formatted: bold, italic, underline, fonts and sizes, text and fill colours and alignment from the Format menu and the toolbar, and number formats, decimal places, borders and wrapped text from the Sheet menu. A Sheet toolbar shows while a workbook is open, with buttons for currency, percent, decimal places, borders, merging, wrapping, alignment, sorting and filtering.
- Workbooks can be sorted (Sheet › Sort A to Z, Sort Z to A), Edit › Replace replaces text in cells, and double-clicking the edge of a column header fits the column to its contents.
- Drag the corner of a workbook selection to fill cells: numbers, dates, months, days and numbered text carry on as a series, and formulas are copied with their references moved.
- Sheet › Filter adds filter buttons to a workbook's header row: pick the values to show, or sort by the column.
- Sheet › Insert Table turns a block of cells into a table, with filter buttons on its header row. A formula typed into an empty column of a table fills the whole column, and rows inserted into the table get it too.
- Tables in workbooks show in their styles, and formulas can use structured references such as Sales[Amount] and [@Price].
- Cells with a drop-down list of choices in a workbook show an arrow to pick from (or Alt+Down), and a value a cell's rules don't allow is turned away with the rule's message.
- Notes in workbooks show as a red mark in the cell's corner, and rest the pointer on the cell to read them; they stay with their cells as rows and columns are inserted and deleted.
- Sheet › Protection protects a workbook sheet, with a password if you like: its locked cells can't be changed until Unprotect Sheet, and Lock Cells and Unlock Cells choose which cells stay open. Sheets protected in Excel stay protected, and their passwords work in both.
- Sheet › New Note adds a note to a workbook cell (or changes the one it has) in a card beside the cell, and Sheet › Delete Note takes it away.
- Cells copied within a workbook paste with their formulas and formatting, and Sheet › Paste Special pastes only values, formulas or formatting, or rows and columns swapped.
- Charts in workbooks show over their cells: column and bar, line, area, pie, doughnut and scatter charts, with their titles, legends and axes. They change as their data does, and move with their cells when rows and columns are inserted or deleted. Insert › Chart makes a chart of the selected cells; click a chart to pick it, drag it to move it or its corners to resize it, press Delete to remove it, or right-click it to change its type, legend or title, or its series and categories with Select Data. A chart changed this way keeps the formatting it had in Excel.
- Sparklines in workbooks show in their cells: lines, columns and win/loss, with their high, low and negative points marked, and they move with their cells. Insert › Sparklines adds them to the selected rows, and Clear Sparklines takes them away.
- Insert › PivotTable makes a pivot table of the selected cells on a new sheet: choose its rows, columns, values (sum, count, average and more) and filters in the field list. Right-click a pivot table to change its fields or refresh it from its data. Pivot tables are laid out as Excel lays them out. They are drawn in their pivot style (shaded headers and grand totals, bold outer items, indented inner ones), as in Excel. The field list sets a pivot table's layout (compact, outline or tabular), where its subtotals go and which grand totals it shows, and a pivot table's Row Labels and Column Labels buttons sort a field or choose which of its items to show.
- CSV and TSV files open in the spreadsheet grid at every size, and are saved back as the same files: unchanged rows stay exactly as they were. A file of millions of rows shows its first rows at once and fills in as the rest is read.
- File › Convert To › Excel Workbook turns a document's first table into a workbook, and a workbook converts to and from CSV and TSV without leaving the grid.
- A workbook's card in File › Open shows the top of its sheet.
- A workbook in your account is edited on one device at a time: open it on another computer or share it, and the others see it read-only, updated each time it is saved, and can take it over.
- Sheet › What-If Analysis › Goal Seek finds the value of a cell that brings a formula to the value you want.
- Sheet › What-If Analysis › Data Table shows a formula's results for a row and a column of inputs, and data tables in Excel workbooks now update as you edit.
- Sheet › What-If Analysis › Scenario Manager keeps named sets of input values: show one, add, edit or delete them, and make a summary sheet of what each gives. Excel's scenarios are kept.
- Sheet › What-If Analysis › Solver makes a formula as large or small as it can be, or brings it to a value, by changing cells within constraints, with the Simplex LP and GRG Nonlinear methods and whole-number cells. Solver models saved in Excel open here, and the other way round.
- File › Print and Print Preview print a workbook's sheet as Excel does: its paper, margins, scale or fit to pages, print area, title rows and columns repeated on each page, page breaks, gridlines, headings, header and footer. The workbook stays open in the grid. Charts and sparklines print too. File › Page Setup sets them, Sheet › Print Area sets the selection as the print area, and Sheet › Page Breaks adds or removes page breaks.
- Conditional formatting in workbooks shows as in Excel: highlighted cells, colour scales, data bars and icon sets, recalculated as the values change.
- Sheet › Group groups rows or columns in a workbook: collapse and expand them from the outline beside the headers, or show a level with its numbered buttons. Groups made in Excel show the same way.
- Emoji show in color everywhere: documents of every format, text files, workbook cells and charts, and PDF, picture and SVG downloads and printed sheets. Families, flags, keycaps and skin tones each show as one emoji, and the caret, selection and Backspace treat each as one character. The emoji images load only when a document uses one.
- On a phone or tablet, a long press selects the word under your finger, and a double tap does too; keep your finger down and drag to select more. Dragging near the top or bottom of the screen scrolls the document as you select.
- On a phone or tablet, a selection has a handle at each end: drag one to change where the selection starts or ends.
- The website’s footer has a Sponsor link, for anyone who wants to support Golem Docs through GitHub Sponsors.

### Changed

- On a phone or tablet, tapping inside a word puts the cursor at the end of the word, so you don't have to aim between two letters, and a double tap no longer needs to land on exactly the same spot.
- Someone you share a document with as “Can view” (File › Share) now opens it in a simple read-only viewer: pages, zoom, find, and select and copy, with nothing to edit. They see the latest saved version, and it catches up by itself while you keep working; once you stop sharing it with them (or they leave it), it disappears from their screen. Choosing between “Can edit” and “Can view” in the Share dialog is now a pair of buttons.

### Fixed

- Workbooks saved by programs that don't calculate formulas showed empty cells where the formulas were; they are now calculated when opened.
- An Excel workbook synced from the desktop folder opened as a document holding only its first sheet's table; it now opens as the workbook.
- Pasting a hundred thousand rows or more into a sheet failed.
- View › Full Screen works on phones, where the browser has no full screen of its own: the menus and toolbars go away, and a button in the corner brings them back. It is also in the phone's menu.
- Copying and pasting into another app keeps paragraph indents that come from a paragraph’s style, and copying a long document (Edit › Select All) keeps its formatting.
- In the desktop app, files that changed in your vault folder no longer download again when you open them. The app keeps the copy it just synced, so they open straight away.

## 0.31.0 - 2026-11-02

### Added

- Tools › Thesaurus (Shift+F7): look up words of the same meaning as the selected word, or the word at the caret, and replace it with one. Double-click a word in the list to look that one up in turn; Previous goes back. The thesaurus is in English.
- Right-click a word for its synonyms: pick one to put it in place of the word, or choose Thesaurus… to see them all.

## 0.30.1 - 2026-10-31

### Changed

- The website’s About page now says Golem Docs is open source, and that you can ask for a feature or send the code for it on GitHub.

### Fixed

- Taking over a PDF or picture someone else was editing could leave you with the copy from before their last change, so the next save would lose it. You now always get what they had.

## 0.30.0 - 2026-10-31

### Added

- Golem Docs is open source. A new Open source page on the website explains why, and how you can use the app, run your own copy, or build on the code. The home page now leads with the editor and shows how to keep a second brain in plain files, with links between notes.

### Changed

- Menus, toolbars, dialogs and the rest of the app now use Atkinson Hyperlegible Next, a font designed so letters that look alike (I, l and 1; O and 0) are easy to tell apart. It looks the same on every computer and phone. Russian, Japanese, Korean and Chinese still use your system’s font.

### Fixed

- Saving a Markdown file no longer drops the titles of links and pictures (`![alt](picture.png "title")`) or rewrites their addresses: an address is saved the way it was written, with or without `<` `>`. Titles also become the link’s tooltip in Word.
- A folder deleted or renamed in your vault folder (by another program, or from the command line) now disappears from your documents too, once nothing is left in it, instead of staying behind empty.

## 0.29.0 - 2026-10-31

### Added

- Right-clicking in the documents view or the Files sidebar now offers the last three types of document you used (New Markdown, say) straight away, so you need not open the New document list. The full list is still there below them.

### Changed

- The toolbar’s New button, and New in the documents view, now show the icon of the type of document they make (the one you used last), and their tooltip names it.

### Fixed

- On a phone or tablet, opening the documents view no longer puts the cursor in the search box, so the keyboard stays closed until you tap it.

## 0.28.0 - 2026-10-26

### Added

- The website’s ai and Pricing pages now explain how to use your documents on several computers for free: put your Golem Docs folder in iCloud Drive, Dropbox, OneDrive or Google Drive and choose it on each computer.

### Changed

- When a document was changed in two places before they could catch up (offline on a laptop, say, while an ai app edited it in your vault folder on another computer), the changes are now merged if they are in different paragraphs, instead of being kept as a conflicted copy. Changes to the same paragraph are still kept apart, and Version History has each side as it was.
- A document you have open shows a change saved from your vault folder on another computer (by an ai app working there, say) as soon as it is saved, highlighted for a moment, and your next edit builds on it instead of being kept as a conflicted copy.

### Fixed

- A vault folder kept in iCloud Drive, Dropbox or a similar cloud drive and opened in Golem Docs on a second computer no longer has its files deleted. Each computer now keeps its own record of the folder. If a sync would delete most of the folder’s files, it now waits for you to confirm, as it already did when most files were missing.

## 0.27.0 - 2026-10-24

### Added

- In the desktop app, Cmd+W (Ctrl+W on Windows) closes the open document, like File › Close.

### Changed

- The website has a new look, in every language: separate pages for using Golem Docs with your ai, every format it opens, pricing, a journal of what changed, and downloads, with a home page that shows the editor and an ai at work instead of describing them.
- The Files sidebar is now open when you start, on a screen wide enough for it. Close it, or choose View › Files Sidebar, and it stays the way you left it.

## 0.26.0 - 2026-10-24

### Changed

- PDFs are shown in the fonts they were made with, the ones embedded in the file, instead of a stand-in such as Arial or Times New Roman, so a LaTeX paper looks as it does printed, sharp at any zoom.
- Desktop app: when a document's file changes in your vault folder while it is open, only what changed is updated, in place, without the page flickering. The new text is highlighted for a moment, and the caret and what you were looking at stay where they were.

### Fixed

- PDF Fill In and Edit PDF: a mark, shape or text box placed right after putting another one down is no longer lost.
- Text in a PDF that doesn't embed its fonts is shown in a serif font, bold or monospaced as the font's name says, for LaTeX's own fonts too, instead of all in Arial.

## 0.25.0 - 2026-10-24

### Added

- File › Close puts the open document away, leaving no document open, with buttons to start a new one or open another. The app stays that way the next time you come back.

### Changed

- Deleting the document you have open now leaves no document open, instead of opening the Welcome document, and so does going back to a document that is no longer there (instead of an empty new one). Welcome is only shown on your first visit.

## 0.24.0 - 2026-10-23

### Changed

- Desktop and iPhone apps: your vault folder now holds every document as a real file, including PDFs (with your annotations, form fields and edits written in), pictures (with their layers drawn in), drawings, EPUB and MHTML. A file changed in the folder replaces the document, and your account keeps the earlier version.
- The built-in AI assistant is gone. To use AI with your documents, point an AI agent such as Claude Code, Codex or Cursor at your documents folder in the desktop app; what it changes syncs back like any other edit.
- The subscription is now $3 a month, and includes 25 GB of storage, version history included. History uses whatever space your documents leave: when the account fills up, the oldest automatic versions make room first. Versions you name are kept. The home page and the welcome document say so.
- When your account is full, a save that would add to it is kept on your device and the sync button says how to make room: delete documents or empty the trash. Edits that don’t make a document bigger always save.

### Fixed

- Desktop app: large files sync to and from your folder much faster (after you update the app).

## 0.23.3 - 2026-10-23

### Added

- Documents can be renamed from their card on the Documents screen and from their menu in the Files sidebar, not only while they are open.
- In the Files sidebar on a touch screen, holding a finger on a document or folder opens its menu.

### Fixed

- On a phone, a document can now be renamed: the menu shows its name at the top (tap it to rename it), and File › Rename is in the menu.
- The buttons under a document's card on the Documents screen are now all the same width.

## 0.23.2 - 2026-10-23

### Fixed

- Desktop app: documents uploaded as Markdown, text or other non-Word files sync to your folder again, instead of stopping with “not a ZIP file”.

## 0.23.1 - 2026-10-22

### Fixed

- The home page and its translations no longer redirect to an address ending in a slash, so search engines can index them.

## 0.23.0 - 2026-10-18

### Added

- Right-clicking in a table now opens a menu to insert rows above or below, insert columns to the left or right, and delete rows, columns or the whole table.

### Fixed

- After the computer woke from sleep, a document in your account could stop taking any typing until it was reopened.

## 0.22.2 - 2026-10-15

### Changed

- The Vault Folder dialog now shows what a sync is doing (reading the account, comparing, copying file 3 of 12), how many files and documents it found, and every file that failed with its reason, instead of only "Syncing…".

### Fixed

- The desktop app's vault no longer refuses every file with "expected the file's bytes" when the web view sends data the slow way.
- A vault sync no longer starts over every few seconds after it hit errors, and a document the account has no file for is reported instead of counted as a failure.
- A vault sync now stops after five files in a row fail, and shows the reason, instead of working through every file.
- A vault sync that got stuck (a file conversion that never finished, or uploads that never completed) now reports the problem instead of saying "Syncing…" for ever.
- Clicking a task list's check box no longer selects the line (or lines) around it.
- In Flow view, a document no longer lays out twice when it opens (the text re-wrapped a moment after appearing).
- Text in the default font no longer pops in a moment after a document opens: its fonts now start loading as the app starts.

## 0.22.1 - 2026-10-14

### Fixed
- The Windows installer builds again (0.22.0 had none: a check of the new phone file-opening code failed there). Nothing else changed.

## 0.22.0 - 2026-10-14

### Added
- On a phone or tablet, files opened in Golem Docs from Files, Mail or another app (Open in…, Share) open as documents, and several at once are imported.
- Tools › Options › View › “Allow scrolling half a screen past the end of the document” lets you scroll the last page up to the middle of the screen so you can keep typing there. It is on by default and never scrolls for you.

### Fixed
- On Android, the keyboard no longer opens when you tap the menu button or when a document opens (it opens when you tap the document), and the menu stays open when the window changes height.
- The web (Flow) view no longer shows page breaks: page and section breaks are ignored and the text runs on without gaps. Page breaks only show in the print view.
- The assistant moves up out of the way of messages and progress cards at the bottom of the screen.

## 0.21.1 - 2026-10-14

### Fixed
- In the desktop app, an update of the app is announced once: while a newer version of the app is on offer, the note about a new version of the site is not shown as well. A site that is newer than the installed app no longer reports the vault folder as unusable, and Show in Finder and Open Privacy Settings say to update the app instead of failing.

## 0.21.0 - 2026-10-14

### Added
- Options open with ⌘, (Ctrl+, elsewhere); in the Mac desktop app they are also in the app menu.
- Desktop app on a Mac: Tools › Options can also show the menus in the window, alongside the system menu bar (off by default).
- A Requests section on the home page: there is no plugin store, missing features are built into the app, and it says how to ask for one. The feature cards are fewer, and the smaller extras have their own section.

### Changed
- On a phone or tablet, File › Download and Download All (ZIP) open the system share sheet (Save to Files, AirDrop, Mail and other apps) instead of a browser download.
- In the desktop app, the save indicator at the top right shows the folder that keeps your documents as files, with a link to show it in Finder (or File Explorer), or to choose one.
- The home page now says that a file type Golem Docs doesn’t support, or a missing feature, will be added.
- The home page says that Golem Docs is free in the desktop app and, when they arrive, the mobile apps, not only in the browser.

### Fixed
- Renaming a document from the title at the top: the box is now just a little wider than the name, and grows as you type, instead of filling the whole bar.
- Pinching on a trackpad zooms the document in the Mac desktop app (and in Safari).
- The desktop app now checks that it may use the vault folder before every sync, which makes macOS ask for permission. If the folder can’t be read or written, it says so (in a notice, in Vault Folder and in the save indicator) and offers Try Again and, on a Mac, a button to open Privacy settings. Before, a folder it couldn’t read failed silently.
- In the Mac desktop app, the window’s close, minimize and zoom buttons no longer cover the Documents heading.
- On the home page, no two neighboring sections share a background color any more.
- On a phone, tapping the document puts the caret down and opens the keyboard on the first tap (iOS closed it again a moment later), and tapping the AI assistant opens it on the first tap instead of the second.
- On a phone, the menu bar and status bar are no longer hidden by the notch, the rounded corners or the home indicator, and the assistant no longer sits on top of the status bar or the typing bar.
- On a touch screen, the delete button on a page in the page sidebar is always shown, so a tap on a page no longer needs a second tap.

## 0.20.0 - 2026-10-13

### Added
- The desktop app now updates itself: it looks for a new version when it opens and every few hours, asks before installing, and Help › Check for Updates looks right away.
- A Download section on the home page (golemdocs.com/download) with the desktop app's installers for Mac, Windows and Linux, the one for your computer first.

## 0.19.1 - 2026-10-12

### Fixed
- www.golemdocs.com now opens golemdocs.com instead of failing to load.

### Changed
- On a phone, the Open view starts with smaller cards (three across), and the buttons under each document or folder are one even row that no longer wraps or changes size with the icons.

## 0.19.0 - 2026-10-12

### Added
- A page left open now notices when Golem Docs has been updated and offers to reload into the new version, saving what is open first.

## 0.18.0 - 2026-10-12

### Added
- A desktop app for Mac, Windows and Linux. File › Vault Folder keeps a copy of your documents as ordinary files in a folder on your computer (Markdown, text, Word and the other text formats stay in their own format) and sends changes you make to those files back to your account. If a document changed in both places, the file in your folder wins, and your account keeps the earlier version in its history. Files you delete from the folder go to your account's trash for 30 days. PDFs, pictures and drawings stay in your account. You do not need an account: signed out, the folder is kept in step with the documents saved on this computer in the same way (deleted files go to the trash there), and when you sign in later the folder carries on with your account. A document open in the editor is reloaded when its file is changed in the folder (unless you have unsaved edits in it). The first time you open the desktop app, it opens the Vault Folder dialog so you can choose the folder (or skip it and choose later).
- In the Mac desktop app the menus are in the menu bar at the top of the screen, where Mac users expect them, and the menu bar inside the window is gone. The document name and the controls that were on the right now share the window's title bar, which also drags the window.

### Fixed
- Renaming a document by clicking its name now selects the whole name in the desktop app and in Safari, as in Chrome, so typing replaces it. Select All, Undo and Redo work in the name box and in dialog text boxes in the Mac desktop app.

## 0.17.2 - 2026-10-12

### Fixed
- Reopening a document now puts the caret and any selected text back exactly where they were, even in a window of another size or another view, and remembers where you left it however you opened it (from the Documents screen, the Files Sidebar or its address). The scroll position is kept too when you moved it by typing or with the keyboard, not only by scrolling.
- The status bar no longer shows the Wrap Long Lines button for documents, or the Print Layout, Flow and Page Grid buttons for plain text files, where they did nothing.

## 0.17.1 - 2026-10-09

### Fixed
- The Down and Up arrow keys no longer skip short or empty lines when the caret is near the right end of a long line.

## 0.17.0 - 2026-10-09

### Added
- Resting the pointer on a link in a document opens a small form over it with the link's text and address, to change them (OK), take the link off (Remove Link) or open it. Insert › Hyperlink (Ctrl/Cmd+K) opens the same form at the caret, instead of a separate dialog.
- New guides on the website for converting a PDF to Word, converting Markdown to Word and back, redacting a PDF, and opening Word files without Word.

### Changed
- A fresher look for dialogs, buttons and text fields: flat surfaces with a slim accent line along the top of each dialog, a plain title and close button, and the main action (OK, Save, Apply) filled with the theme's color. The menu bar and toolbars are flatter too.
- Pinching or Ctrl/Cmd+scrolling over the toolbars and panels no longer zooms the whole page, which broke the layout; it still zooms the document over the page itself.
- The buttons and search box on the Documents screen now look like the ones in dialogs.
- Markdown documents are edited as formatted text again: Tools › Show Markdown at the Caret is gone. Autoformat as You Type stays, and now works on every line, so `* ` starts a bullet list and `*word*` and `**word**` make italic and bold as you type.
- Large documents opened from your account appear as soon as they have downloaded, instead of waiting for the copy kept in this browser to be written first, and the status bar shows how much of the download has arrived.
- Large documents get to their first page a little sooner: the default fonts load while the document downloads, and the check for which characters a document needs is faster.
- Links to Golem Docs shared in chat apps and social networks now show a large preview card.

### Fixed
- On a phone or tablet, a document or folder on the Documents screen opens with one tap instead of two.
- Very long documents no longer sit behind the loading screen until every page is laid out: the first pages appear as soon as they are ready, and the rest fill in behind them. Opening a long document is also about twice as fast, because the page sidebar and spelling underlines no longer redo all their work after every batch of pages.
- Copying or cutting text now keeps its formatting (bold, italics, links, headings, lists) when pasted into other apps.
- Clicking a task-list check box in a Markdown document checks or unchecks it again, even when its Markdown is shown, and no longer moves the cursor.
- In a large text file, the “Replaced n matches” message after Replace All stays on screen instead of being replaced by “No matches” a moment later.

## 0.16.0 - 2026-10-08

### Added
- Pictures in a document can be picked with a click: a frame with handles appears, Delete removes the picture, a drag moves it (in line with the text, or to a new place on the page for a floating one), the corner handles resize it, and a double click opens it in the image editor (Done puts the changed picture back in the document, Cancel leaves it as it was). Right-clicking a picture offers Cut, Copy (the picture itself goes on the clipboard), Delete and Edit Picture. The assistant can do the same with its new text_pictures tool.
- HEIC and HEIF photos (the iPhone's picture format) open, can be inserted into documents (Insert › Picture, drag and drop, the assistant's picture button) and are shown to the assistant. They are kept as high-quality JPEGs. Safari reads them itself; other browsers load a decoder the first time you use one, so nothing extra is downloaded otherwise.

### Changed
- Error and warning messages that pop up at the bottom of the window are now bold white text on a red background in every theme, so they are easier to notice.

### Fixed
- A "(conflicted copy)" is only made when the two versions really differ; if both are the same (a blank document, say), nothing extra is created.
- Dragging a picture from your computer onto a Markdown note (it is embedded as a file of its own) or a PDF page (it is placed where you drop it) now offers to insert it, as it does in Word documents.
- Dragging a picture from the Files panel onto a document asks whether to insert the picture or a link to it (a PDF takes the picture), instead of always making a link.
- Converting a PDF to Word keeps the text where the PDF had it: a page whose text starts far down the page no longer starts at the top (over the pictures), headings keep their bold and the text its color, and a page's last line is not pushed onto a new page.
- Converting a PDF to Word keeps the running header and footer text (dates, titles, web addresses, page numbers, which are now page fields) as the document's header and footer instead of dropping it.
- Pictures made of vector shapes (QR codes, logos) are drawn sharply in the converted document, not blurred.
- Drawings in a document (such as the vector art from a converted PDF) are drawn from their SVG, so they stay sharp however far you zoom in, and zooming stays smooth. Tiling patterns in an SVG are drawn too.
- A double letter such as the “ll” in “All” is no longer taken for bold text when converting a PDF.

## 0.15.0 - 2026-10-08

### Fixed
- Converting a PDF to Word keeps vector drawings (logos, charts, line art, QR codes and barcodes) as pictures, drawn as SVG so they stay sharp, with their gradients, patterns, clipping, dashes and line joins. They used to be left out. A PDF with no text on it also keeps its pictures now.
- Converting a PDF to Word keeps pictures that are turned or mirrored (including mirrored JPEGs), and small ones. They used to be dropped or shown the wrong way round.
- PDFs with black-and-white fax (CCITT) scans now show and convert those images.

### Changed
- On a phone, drop-downs (New, font, size, colors, the “…” buttons and more) open as sheets from the bottom of the screen, above the keyboard, instead of small pop-ups, and New is one button that lists the document types.
- On a phone, the top toolbar is for files (New, Open, Undo, Redo, Find, Share, and “…” for the rest), and while you type, a formatting bar (Bold, Italic, Underline, lists, Link, Image, Comment, and “…” for the rest) sits right above the keyboard.

## 0.14.0 - 2026-10-06

### Added
- File › Version History keeps the earlier versions of every document as you edit it, so you can look back at how it was. They are kept in this browser, and in your account too if you have a subscription. Opening a version makes a new document and leaves the one you are in as it is, so nothing is ever overwritten. You can also save the document as it is now under a name (a named version is kept longer), rename a version and delete it. Anyone who can edit a shared document can open its versions. The assistant can look at the history, keep a version and open one.
- File › Trash (and a Trash button on the Documents screen): documents you delete are kept for 30 days, whether they were in your account or only in this browser (a document you made while signed out, say), and you can bring one back (one from your account returns unshared) or delete it for good. The assistant can list the trash and restore from it.

### Changed
- Deleting a document now moves it to the trash instead of deleting it for good. Signing out, or Clear Local Data, still deletes what is kept in this browser.

## 0.13.0 - 2026-10-06

### Added
- Autocorrect as you type, as in Word and Google Docs: straight quotes become smart quotes (in the language of the paragraph), `--` an em dash, ` - ` an en dash, `...` an ellipsis, `(c)`, `(r)`, `(tm)`, `1/2` and `->` become ©, ®, ™, ½ and →, `1st` gets a raised suffix, the first letter of a sentence is capitalized, `TWo` becomes `Two`, and a web address followed by a space becomes a link. Backspace right after a correction gives back what you typed. Common English typing mistakes (`teh`, `recieve`, `dont`) are corrected when you finish the word, and Tools › Options › Autocorrect as You Type › Edit List… holds your own replacements (`omw` becomes `on my way`), kept on this device and in your account when you are signed in. Each rule can be turned off in Tools › Options › Autocorrect as You Type.
- View › Full Screen now also hides the menu bar, toolbars, ruler and status bar, leaving only the document, and a short message reminds you that Esc leaves full screen and brings them back. Tools › Options › View can keep the menu bar showing in full screen.
- Rest the pointer on a red or blue squiggle for a moment and its menu opens (suggestions, Ignore, Add to Dictionary), with no right click needed. It does not move the caret or select the word, so you can keep typing; typing, scrolling or moving away closes it.
- After a new version is released, a note centered at the bottom of the window offers a button to What’s New. Close it to hide it until the next release, or choose Don’t show again to turn it off.

### Changed
- Red and blue squiggles are calmer while you type: the word you have just finished is underlined after a short pause instead of the moment you press space.

### Fixed
- The assistant no longer says some documents are “still being prepared for searching” when they are PDFs or pictures, which can never be searched by meaning.
- A web address now also becomes a link when you press Enter after it, or right away when you paste it on its own (it already did when you pressed space), if the links autocorrect is on.
- Ignore All and Ignore Rule in the spelling and grammar menu and dialog now stay ignored in that document after you reload or reopen it (and on your other devices when you are signed in), instead of the squiggle coming back. They no longer carry over to other documents.
- Typing no longer stops working after you right-click (or Control-click on a Mac) a word with a squiggle and close the menu.

## 0.12.0 - 2026-10-06

### Added
- View › Toolbars › Show Toolbars hides or shows all the toolbars under the menu bar at once, for more room to write. The choice is kept, and each toolbar keeps its own setting for when they come back. The assistant can do it too.

### Changed
- PDFs and pictures in your account are now edited by one person at a time, whether it is someone you shared with or you on another device. Whoever opened it first edits it with every tool, including moving, deleting and rotating PDF pages, adding large pictures to a PDF, and cropping, resizing, rotating and changing the colours of a picture, none of which worked before while others had it open. Everyone else sees it update each time it is saved, and can choose Take over to edit it themselves. If you come back to one with changes that never reached your account while someone else is editing it, your changes are kept as a separate “(conflicted copy)” rather than lost or saved over theirs. Documents, text files and drawings are still edited by everyone at once. The assistant can say who is editing and take over when you ask.

### Fixed
- Opening a document in your account no longer waits on the editing-together connection when it is slow: the document opens after a few seconds at most and connects in the background.
- Losing the connection while you are alone in a document (on a plane, say) no longer stops you editing it: it is saved as usual, and connects again for editing together the next time it saves.
- Changing a drawing or a picture in your account no longer drops it out of editing together for a moment, so someone opening it at that moment (or your other device) no longer ends up with a separate copy.

## 0.11.0 - 2026-10-04

### Changed
- File › Share no longer has Get Link. The link only worked between tabs of the same browser, so it could not be sent to anyone else. To edit together, share the document with people by email (they edit or view it live), or open it in your account on another device. Old `?room=` links open your last document instead.

## 0.10.1 - 2026-10-04

### Fixed
- Converting a document to plain text (File › Convert To) says again what the text file leaves out, instead of only “ready”.

## 0.10.0 - 2026-10-04

### Added
- Drawing tablets (Wacom and other pens, or a stylus): in pictures, the Pen and Highlighter draw a thicker line the harder you press, and turning the pen over to its eraser end erases what it passes over, whatever tool is picked. In drawings, a Pencil line drawn with a pen follows how hard you press too (it becomes the Pen Pressure stroke; a closed loop stays an even line), and the Pen Pressure stroke follows the pen instead of its ready-made swell. Tools › Options › Drawing can turn pen pressure off. Fast strokes keep every point the pen reports, so they come out smooth rather than angular.
- Large text files in your account can now be edited together, like documents: everyone sees the others' typing and carets as it happens, and Ctrl/Cmd+Z only takes back your own changes. Files up to 16 MB can be shared; while others are editing, Replace All handles up to 20,000 matches, and the shared file is kept as UTF-8.
- Plain text files (.txt) open in the large text editor are spell checked as you type: misspelled words are underlined, and right-clicking one offers suggestions, Ignore All and Add to Dictionary, as in documents, and Tools › Spelling and Grammar (F7) steps through the problems of a text file. Logs, code and data files are not checked as you type.
- Find and Replace in documents has Whole word and Regular expression options (with `$1` in the replacement), as the large text editor already did.
- Large text files (8 MB or more, such as logs) can now be edited, not only looked at: click to put the caret in a line, type, select with the mouse or keyboard (Shift, Ctrl/Cmd and Alt as usual), cut, copy and paste, and undo and redo (Ctrl/Cmd+Z). Edit › Replace replaces one match at a time or everywhere in the file in one step (with regular expressions and `$1`), and File › Open Selection as Document opens the selected lines as an ordinary document you can format and convert. An edited file saves itself in this browser (and in your account, up to 50 MB) like any document, keeps its encoding (UTF-8, or UTF-16; a Windows-1252 file is saved as UTF-8), and Download gives it back with your changes. While showing only matching lines you can change text within a line but not add or remove lines. The assistant can read, search, replace in, and edit the lines of a large text file, and undo.
- The picture editor is much closer to a full drawing program: its toolbar lists (line style, thickness, opacity) now look like the drawing editor’s, and a shape’s fill type and gradient are in its Fill Color popup, as in drawings. There is no Undo/Done bar any more: undo with Ctrl/Cmd+Z, and press Enter or Escape to put the tools down. The pointer now shows the tool you picked (a pencil, highlighter, eraser, eyedropper, paint bucket, or a crosshair), the Pen and Highlighter show a circle the size of the line, and the keys are Photoshop’s and can be changed in Help › Keyboard Shortcuts, in a new Picture Tools section: V Move, B Pen, Shift+B Highlighter, E Eraser, L Line, Shift+L Arrow, U Rectangle, Shift+U Ellipse, Alt+U Shapes, T Text, Shift+T Bubble, Shift+I Numbered Marker, R Redact, I Eyedropper, G Paint Bucket, C Crop, [ and ] for a thinner or thicker line, Ctrl/Cmd+A, D, J, G and [ ] to select all, deselect, duplicate, group and reorder, and F7 for Layers.
- Pictures have a Layers panel (Picture › Layers, F7), like the vector editor’s: everything you draw is a layer, with an eye to hide it, a padlock to lock it, double-click to rename, drag to reorder or to put it inside a group, New Layer (new shapes go into the layer you picked), Group and Ungroup, Duplicate and Delete, and each layer’s opacity and blend mode (Multiply, Screen, Overlay and more; on a group it applies to everything inside). The picture itself is the Background row at the bottom. Each tool you pick gets a layer of its own at once (so you can select, hide or rename it before drawing; one nothing was drawn on goes away again), named for the tool (Pen 1, Rectangle 2…) and shown closed so the list stays short; the same tool keeps drawing into it, and picking a layer first draws into that one. A layer opens and closes with its arrow. Click a layer to pick it, Shift+click to pick every layer from the last one clicked, and Ctrl/Cmd+click to add or remove one. The layers panel is now the same one in drawings and pictures.
- The Move tool picks shapes and layers (click, Shift+click to add, or drag a box around them), moves them, resizes them by their handles (Shift keeps the proportions, Alt resizes from the middle), nudges them with the arrow keys (Shift for ten pixels) and deletes them with Delete. Drawing with Alt starts a rectangle, ellipse or line from its middle.
- New Draw tools: Shapes (the vector editor’s ready-made shapes: stars, hearts, arrows, polygons and more), an Eyedropper that picks a colour from the picture and what is drawn on it (Alt-click sets the fill colour), and a Paint Bucket that floods an area of the picture with a colour or gradient (with a tolerance, and an option to fill only the connected area). A fill is a layer like any shape: it finds its area in what you see under it (the picture and the layers below it, so it stops at the edges of shapes drawn before it, but not of ones drawn after) and does not change the picture’s pixels, so it can be hidden, moved, erased or undone, is shared with others editing the picture, and the picture does not reload.
- Drawn shapes have a separate fill colour, a solid, linear or radial gradient fill, opacity, and the same line styles as drawings (dashes, and brushes such as tapered, calligraphic, dry brush, chalk, dots and stars), and can be filled without an outline. Picked shapes can be rotated by the knob above their box (Shift turns in 15° steps), and each shape tool has its own pointer.
- New blending brushes for pictures, as in a paint program: Smudge (R) drags colours along as if with a finger, the Mixer Brush (Alt+B) paints with the colour you picked and mixes it into the colours it passes over like wet paint, the Blur Brush (Shift+R) and Sharpen Brush (Alt+R) soften or sharpen where you paint, and Dodge (O) and Burn (Shift+O) lighten or darken. A Strength setting says how strongly they work, the line thickness sets the size of the brush, and the Redact tool is now X. Each stroke is a layer like any other: it works on what is under it (the picture and the layers below), so it can be hidden, moved, erased, undone and shared, and the picture’s pixels are not changed until you flatten it.
- Picture › Background lays a colour or gradient behind the picture, showing wherever the picture is see-through, and Picture › Canvas Size makes the canvas bigger or smaller around the picture, anywhere you like (nine anchor positions), filling the new area with a colour or gradient.
- The assistant can use all of these on pictures: ready-made shapes with fills, gradients, opacity and dashes, layers (group, rename, hide, lock, reorder, copy, opacity and blend), the paint bucket, the background and the canvas size.
- In the Documents view, drag a box across the background to select every file and folder it touches (hold Ctrl, Cmd or Shift to add to what is selected); the list scrolls when you drag near its top or bottom edge.
- New documents are made in the type of the last document you used, and a drop-down arrow beside New in the toolbar lets you pick another type (Word, Markdown, plain text, HTML, LaTeX and more), listing the types you used most recently first. The assistant can choose the type too.
- The assistant can use the new drawing and editing-together features: it can insert a drawing in a Word or Markdown document, open a drawing in the text to draw in it with its drawing tools and put it back, say who is editing a document. It draws on pictures as layers (list, move and erase them, or put them into the picture), and is told, rather than failing silently, when others are editing and a change isn’t possible (a picture’s own pixels, a PDF’s pages, a drawing someone else holds). Starting to share a document is still yours to do, in File › Share.
- Pictures can now be drawn on together: share a picture and everyone sees the lines, shapes, text and markers the others draw, as they draw them, and can draw at the same time. What you draw is a layer over the picture, not part of its pixels: it stays where it is until you move, erase or undo it (undo takes back only your own), it is saved with the picture, and it is put into the picture when you save it as a picture or change the picture itself (crop, rotate, resize, colours). While others are editing a picture those changes to the picture itself aren’t available.
- PDFs can now be marked up together: share a PDF and everyone sees the highlights, notes, shapes, form entries and edits the others make as they make them. Undo takes back only your own changes. Moving, deleting, rotating or adding pages isn’t available while others are in the PDF yet.
- Vector drawings can now be edited together: share a drawing and everyone sees each change as it is made. Everyone edits at once, with no waiting: changes are merged shape by shape, so two people can draw, move and delete different shapes together. (If two people change the very same shape at the same moment, the later change wins.) Drawings in a shared Word document work as before.
- Pictures and drawings now work while a document is being edited together: add one and everyone in the document sees it, and a drawing can be edited in place by anyone. Pictures are kept with the document’s room as it is edited and are in the saved file once it ends. (A drawing embedded in a shared Markdown note can’t be added or edited yet.)
- Live editing together now works for every document you edit as text, not only Word: share a Markdown, HTML, OpenDocument, RTF, plain text or CSV document and the people who join edit it as that format, with its front matter and settings. Pictures, drawings and PDF pages still can’t be shared live.
- Vector drawings in Markdown notes: Insert › Drawing stores a new drawing of its own and embeds it (`![[Drawing.svg]]`). An embedded drawing, new or one you already have, can be double-clicked to edit it in place with the full vector tools; the changes are saved into the drawing, and the note keeps only the embed.
- Vector drawings in Word documents: Insert › Drawing puts a blank drawing in the text, and an SVG file inserted as a picture comes in as a drawing too. Double-click a drawing to edit it in place: the drawing is lit, the rest of the page is dimmed and the whole Drawing toolbar and menu are there. Click outside it, or press Escape with nothing picked, to put it back in the text (one Undo takes the whole edit back). The drawing is saved in the .docx as an SVG beside its picture, the way Word keeps SVG pictures.
- The vector editor has a Canvas tool (C): drag a corner or side of the page to make it bigger or smaller. The shapes stay where they are, a size shows as you drag, Shift keeps the proportions of a corner and Alt grows the page around its centre. The assistant already does this with Canvas Size.
- In the vector editor, the drawing’s size in the status bar is a button: click it to open Drawing › Canvas Size.
- The vector editor has Illustrator’s keys: V selects, M draws a rectangle, L an ellipse, \\ a line, P uses the pen, N the pencil, B the nudge brush and T adds text; Ctrl/Cmd+G groups (with Shift, ungroups), Ctrl/Cmd+[ and ] move a shape back and forward (with Shift, to the back and front), Ctrl/Cmd+7 makes a clipping mask, Ctrl/Cmd+U toggles snapping and F7 shows the layers. Help › Keyboard Shortcuts lists them in their own Vector Editor section, where each can be changed to a single letter, digit or symbol key.
- Edit › Search All Documents (Ctrl/Cmd+Shift+F) finds words and #tags in every document you have: this browser’s copies, your account’s and what others shared. Every word must be in the document, a partly typed word counts, and choosing a result opens the document at the paragraph that matched. Put a phrase in quotes (`"exact words"`) to find it in one paragraph, and `-word` or `-#tag` to leave out documents that have it. PDFs are searched by their text too. The Documents screen’s search box now looks inside documents too, and the assistant searches the same way. The first search of a large library prepares each document once; with sync, the account keeps that work so your other computers don’t repeat it.
- Tags: type `#project` and then a space, comma, Enter or other punctuation (not a full stop), in any document, and it becomes a tag, drawn in its own colour: a link (Ctrl/Cmd+click) that opens a search of every document with that tag. In Markdown a tag is saved as plain `#project`; `#work` also finds `#work/plans`. With nothing typed, the search lists your tags to pick from. The assistant can find tagged documents and tag text.
- Your settings now follow your account: appearance and dark pages, language, keyboard shortcuts, autoformat, Markdown at the caret, spelling and grammar options, your personal dictionary, the view, formatting marks, the ruler and the status bar are the same on every computer you sign in on. A phone or tablet keeps settings of its own. Toolbar layout, panel sizes and what each document remembers stay on the device. Needs sync.
- View › Ruler shows a ruler above and beside the page in view, in inches (centimetres in other languages), with the margins marked; the assistant can turn it on and off. Drag a margin’s edge on either ruler, or the indent markers on the top one (first line, hanging, left, right), to change them.
- Obsidian-style links in Markdown: `[[Note]]`, `[[Note#Heading]]` and `[[Note|label]]` link to the stored document of that name, are made as you type them in Markdown (the space after `]]` turns one into a link), and are written back the same way. Links follow folders like Obsidian’s: `[[Notes/Plan]]` finds Plan in a folder called Notes, `[[/Notes/Plan]]` from the top level, and `[[../Plan]]` relative to the note’s own folder; a plain `[[Plan]]` prefers the note beside it. Following a link to a note that doesn’t exist yet makes its folders too.
- Renaming a document, or renaming or moving a folder or document, now updates the links to it in your other documents (`[[Plan]]`, `[[Notes/Plan]]`, `[[./Plan]]`, embeds and links to a heading), so they keep working. A link keeps its style and its own label, and a note someone else is editing live is left alone and reported. Search indexes are rebuilt once to record each document’s links.
- Drag a document from the Files sidebar onto the open document to make a link to it where you drop it (`[[Note]]` in Markdown). It works in any format that can hold links, and uses the folder path when the name alone would be ambiguous.
- Obsidian embeds in Markdown: `![[map.png]]` shows the picture in place (`![[map.png|300]]` sets its width), `![[Note]]` shows that note’s text, and `![[Note#Heading]]` shows the part under a heading. They are looked up from your documents each time the note opens, and saved back as `![[ ]]`, never as copies.
- Two new pages on the website: how to import files, folders, and ZIP archives, and how to import an Obsidian vault.
- File › Import Folder, and an Import folder button on the Documents screen, import a folder from your computer (with its subfolders) the way a ZIP is imported.
- The welcome document ends with a short note about the developer and what Golem Docs is for.
- Importing files, folders or a ZIP whose names match documents you already have now asks what to do: overwrite, keep both or skip, with a checkbox to answer once for all the rest. A file identical to the document already there is skipped without asking, which makes syncing a folder again quick. Documents that are only in your account are compared too (downloaded only when their size matches).
- SVG and compressed SVG (.svgz) files open as vector drawings of their own kind, staying sharp at any zoom, listed under Vector rather than Images in Convert To. Convert any document to SVG and its text stays text; convert a drawing to PDF and it stays vector; to PNG, JPEG, WebP or Word and it becomes a picture at full resolution.
- Vector drawings can be edited: a Drawing menu and toolbar select, move, resize and rotate shapes, draw rectangles, ellipses, lines, pen paths and text, edit a path's points (double-click it), set fill and outline, group, reorder, duplicate and delete, with undo and redo.
- The Pencil tool shows the selected brush as you draw, not only once you let go.
- The Rectangle, Ellipse and Line tools show the shape filled and outlined with your chosen colours as you drag, not only a thin outline.
- Drawing › Shape adds a Shapes tool with 23 ready-made shapes (rounded rectangle, triangles, polygons, stars, heart, arrows, plus, moon, cloud, speech bubble, lightning bolt): pick one from the list beside the tool on the Drawing toolbar and drag it out. The assistant can add them too.
- Drawing strokes beyond a plain line: dashes, tapered and swelling width profiles, calligraphic pens, dry brush, chalk, dry and frayed ink, charcoal, patterns along the path, scattered shapes, and arrowheads, chosen from the Stroke Style list; a stroke keeps its path, so the path can still be reshaped.
- In the vector editor, Unite, Intersect, Subtract and Exclude combine shapes into one; Make Clipping Mask cuts shapes to the one on top; and fills can be linear or radial gradients, with points and stops you drag on the drawing.
- Vector drawings have a Layers panel to hide, lock, rename, select and drag shapes into a new order or into groups, and shapes snap to each other and the page with guide lines (Drawing › Snap to Objects).
- Clip, the assistant, can read and change vector drawings, and a drawing's gradients stay gradients when it is converted to PDF.
- Vector drawings can have opacity masks (the topmost shape's brightness shows or hides the rest) and guides you add from the Drawing menu, drag into place, and double-click to remove; guides are kept in the file and shapes snap to them.
- Drawing › Canvas Size sets a vector drawing's page size (in proportion or not), lets the shapes stay or scale with it, adds a background color, and fits the page to the artwork.
- In the vector editor, Ctrl or Cmd plus a click picks a shape inside a group, double-clicking a group goes into it so that clicks and rubber bands pick its children (Escape comes back out), and the layers list can pick anything.
- In the vector editor, Ctrl+Alt+click picks the shape underneath the one picked, and again for the next one down, round to the top. In the layers list, hidden shapes show a red eye and locked ones an orange padlock, so they stand out.
- The vector editor has a Pencil for free drawing: draw with the pointer and it turns the stroke into a smooth path with just a few points, keeps corners sharp, and closes a loop you finish where you began.
- The vector editor has a Nudge tool: drag it across a drawing and the lines under the round brush bend and move with the pointer, the most at the middle and none at the edge; locked and hidden shapes stay put.
- The Nudge tool has a tool-options strip at the top of the drawing with Size and Strength sliders (strength is how much of your drag reaches the lines, from 10% to 100%); `[` and `]` make the brush smaller and larger. Both settings follow your account, and the assistant’s `nudge_lines` takes a strength too.
- The layers list has New Layer and New Group buttons (also in the Drawing menu and toolbar). A layer is a top-level group that Inkscape also reads as a layer, and new shapes are drawn onto the layer you picked or made last; New Group adds an empty group, or groups what is picked.
- Tools › Options has a Drawing section with options for the vector editor: whether a finished pencil stroke is selected (also under Drawing › Select After Pencil), whether the Select tool comes back after you draw a shape or pen path, and how much the pencil smooths a stroke. They follow your account, and the assistant can change them.
- Drawing › Show Guides hides the guides in a vector drawing without removing them (shapes then stop snapping to them), and Drawing › Lock Guides stops them being dragged or removed by accident. Adding a guide shows them again. Both are also in Tools › Options, and the assistant can set them.
- The import progress card shows an estimate of the time left.
- The website has a new section showing War and Peace, all 1,006 pages, zooming in Page Grid.

### Changed
- Plain text files (.txt) now open in the text editor at every size, as large ones already did: they open fast, show line numbers, are spell checked, can be edited together, and keep their encoding. Print and Convert To first open the file as a document (files up to 5 MB). Switching a Word document to Plain Text is now final: the formatting is not kept for switching back. Library and assistant search read text files line by line, and the Insert menu's Date and Time and Symbol work in them.
- The large text editor's status line is now the status bar documents have (View › Status Bar): line count and size, the line in view, indexing progress, the zoom list, and a button to wrap long lines. Typing, input methods, Backspace and Enter from a phone's keyboard, copy, cut and paste now work the same in documents and in the large text editor, and so do the word keys (Ctrl+arrows on Windows, Option+arrows on a Mac).
- Moving by word (Ctrl/Alt+arrows, double-click) in large text files now follows the rules of documents: a word keeps its apostrophes, Chinese and Japanese words are found, and moving right lands on the start of the next word.
- Saving a big document (2 MB or more) is much faster, here and in your account: it is saved and uploaded in pieces, and only the pieces you changed are written and sent, so a small edit to a 50 MB file sends a few megabytes instead of all of it. Smaller documents, and downloads, work as before.
- JetBrains Mono, a new font in the font list, is now the monospace font for plain text documents, Markdown code and code blocks, in place of Courier New (a document that names Courier New keeps it). Its lines are a little taller.
- Large text files are drawn like documents: in JetBrains Mono, on the same canvas, so they zoom smoothly (Ctrl/Cmd+wheel, pinch, the zoom menu and box) and pan the same way as a document. Lines wrap at the width of the window at 100% zoom, so zooming never rewraps them.
- The home page no longer says “too” in two cards in a row, and its picture card now lists what the picture editor does beyond cropping and resizing: rotating, color adjustments, drawing, text and numbered markers.
- The vector editor’s Nudge brush now pushes only the selected shapes when something is selected; with nothing selected it still pushes every line it touches.
- In the vector editor, the Fill Color popup now holds the whole fill: choose Solid, Linear or Radial at its top, and a gradient shows a bar of its colors with a marker for each stop. Click a marker to pick it, drag it to move it (the end stops too, even past their neighbors), click the bar to add a stop, type its position, Delete Stop (any stop, as long as two are left), or Reverse the gradient; the palette colors the picked stop and the popup stays open. With nothing selected, it sets up the gradient the next shapes you draw are filled with. The separate Fill Type list is gone from the toolbar, and No Fill and No Stroke now show a crossed-out swatch.
- Tools › Show Markdown at the Caret is now on by default, alongside Autoformat as You Type; both can be turned off in the Tools menu.
- The website and the welcome document now speak in the developer's own voice, and the pricing explains that the subscription covers server and AI costs.
- File › Clear Local Data now signs you out too (warning first about changes not yet in your account), so the next person on a shared computer isn’t signed in as you.

### Fixed
- Text files no longer open with empty space above the first line: a short file starts at the top of the window instead of in the middle, and scrolling stops at the first line.
- Edit › Copy was off in the large text viewer even with lines selected; it now copies them.
- Pictures and drawings can be inserted into a document in your account again: when you were signed in with sync, Insert › Picture did nothing even with nobody else in the document.
- A document shared with you that its owner saved in the app’s own format (and any Markdown or other non-Word document) now opens in its own format, and your edits to it keep it. Before, it failed to open or became plain Word.
- Sharing a document live no longer turns the account’s copy of a Markdown (or other non-Word) document into plain Word: it keeps its format, front matter and settings, and a copy already damaged this way opens as Word instead of as garbled text.
- The assistant’s search by meaning in your account’s documents could not read documents the app had saved, so it never found them; it reads them now.
- Ctrl/Cmd+click on a link now follows it when Show Markdown at the Caret is on, instead of only putting the caret in the link's Markdown.
- Following a link to a document that doesn't exist asks in the app's own dialog, not the browser's, whether to create it.
- Color pop-ups (font color, highlight, fill, outline) no longer have a wide empty strip beside the swatches, and the vector Fill pop-up now lets you pick solid, linear or radial and explains how to edit a gradient.
- Importing a ZIP no longer starts with the progress bar a quarter full; it fills steadily and never moves back.
- The delete and ZIP import progress cards now fill to the end and stay a moment before closing, instead of vanishing part way.
- Moving, resizing or drawing on a picture or drawing while someone else edits it no longer undoes their changes when you let go.
- Changes to a drawing inside a document are no longer lost when you open another document while still editing it.
- Select All in a drawing no longer picks shapes on locked or hidden layers, shapes in a locked layer can't be picked from the Layers panel, and new shapes no longer land in a locked or hidden layer of a drawing or picture.
- Keys pressed in a dialog no longer reach the document behind it: Delete in Keyboard Shortcuts no longer deletes the selected shape, and Enter on a comment or a dialog button no longer adds a paragraph.
- The assistant no longer changes a document you switched to while it was working on another, and it finds shapes inside layers of a drawing.
- A conflicted copy of a conflicted copy keeps the name "(conflicted copy)" instead of adding another.
- Shapes drawn on a picture are saved: before, a picture whose only change was what you drew on it could lose it when you closed or reloaded the page.
- Page thumbnails, in the Pages panel and on the Documents screen, show the shapes drawn on a picture and a drawing as you edit it, instead of a blank or old page.
- Clip stays over the document instead of covering the bottom of the Layers panel.
- Dark mode: toolbar, menu and file icons are drawn in light ink so they can be seen; comment cards, the comments bar, the math dialog, the Documents search box and folder names, search results and highlights no longer show light text on a light background.
- Selections, handles, focus rings and drop markers follow the theme's color (orange in Golem) instead of always being blue.
- Selection handles look the same when moving shapes in a drawing or picture, cropping, and editing a PDF; menus, option bars, toasts and notices share one corner and shadow, and the crop shape list matches the other boxes.

## 0.9.0 - 2026-10-03

### Added
- Admin › Analytics shows how many unique people use Golem Docs, how many are new or signed in recently, how many of them pay, and how the number grew month by month.
- A Collapse All button at the top of the Files sidebar closes every folder at once.
- Buttons at the right end of the status bar switch between Print Layout, Flow and Page Grid, the one in use shown pressed.
- In the status bar, clicking the page opens Go To, the word count opens Word Count, and the zoom opens the list of zoom sizes.

### Changed
- The status bar is shown from the start; View › Status Bar still hides it, and that choice is remembered.
- Page Grid is now a view of its own beside Print Layout and Flow (View › Page Grid, or Alt+G to go back to the view before it), and Normal view is renamed Flow.
- On a PDF, the Page Sidebar lets you drag pages into a new order and delete them in Fill In too, without switching to Edit PDF.
- The close buttons of the sidebars and of every dialog look the same and line up.

### Fixed
- Print, Print Preview and PDF downloads use the document's own fonts (Calibri, Arial, Times New Roman and the rest) instead of plain Helvetica, Times or Courier, and keep characters such as curly quotes, dashes and accented letters.
- Clip, the assistant, sits above the status bar instead of covering it.
- Typing, a picture or a save made the moment a document opens is no longer lost or refused.
- The Documents screen and the Files sidebar always show the same documents and folders, and a save or upload no longer makes the app ask the account for its list several times over.

## 0.8.0 - 2026-10-02

### Added
- Dropping several files, or a folder, from your computer imports them all, each in the folder it was in (a ZIP among them goes in a folder of its own name). One file still opens as before.
- The Files sidebar can be reached with Tab, and Left Arrow on a document moves to the folder it is in.
- A collaborative document whose connection was lost rejoins by itself once you are back online.
- The AI assistant can open one of your documents, start a new blank one (in a folder, with a name), and download all your documents as a ZIP.
- Dark Pages (View › Color Scheme) turns the pages, and their thumbnails in the Page Sidebar and on the Documents screen, dark with light letters along with the rest of the app; pictures in the open document keep their colors.

### Fixed
- Opening a document no longer flashes a lighter background before its pages appear, and the loading box only shows when a document takes a moment to open.
- The Page Sidebar stays open, emptied, while another document opens, instead of closing and opening again.
- Two devices saving the same document at the same moment no longer lose one of the saves, and a save that arrives just after the document was deleted no longer leaves its file behind.
- A document deleted with its folder can no longer be downloaded afterwards, by you or by the people it was shared with.
- Moving many documents, or importing a ZIP with many folders, no longer pauses your account (and others) for minutes on the server's request limit.
- Renaming a document while editing it with others now reaches your account.
- A ZIP with one password-protected, damaged or unusually compressed file now imports everything else instead of failing; names made by Windows' own ZIP folders keep their accents.
- A large text file imported in a ZIP opens in the large-file viewer instead of freezing the tab.
- One part of a ZIP import that the server refuses no longer sends the rest of the import the slow way.
- The name you are typing for a new folder (in the Files sidebar or on the Documents screen) is no longer reset when the list refreshes.
- Moving ticked items while searching no longer pulls folders and documents out of a ticked folder they are in.
- Opening one document and then quickly another no longer lets the first replace the second when it finishes loading, and Download names the file after the document it came from.
- The assistant no longer carries on editing a different document if you open one while it works: it stops and says so.
- An editing error in the layout engine is now reported instead of the pages silently no longer updating.
- A document deleted from your account on another device is no longer removed here if you edited it while the list was loading.
- Documents shown before your account's list loads now include ones you just uploaded, and a shared document you left no longer reappears.
- Signing in with a different account no longer mixes in links to the previous account's documents.
- A change made on the Documents screen now shows in the Files sidebar too, and the other way round.
- A move or rename made while your document list was loading is no longer undone in the list shown the next time the app starts.
- Signed in without a subscription, a document no longer tries to join a shared editing session it can't be part of.
- Two rare error messages are now in your language instead of English.
- The Files sidebar stays quick after importing thousands of documents.
- Importing a ZIP into your account no longer makes some documents twice when you switch to another tab, go back online or edit while it runs.
- Editing a document someone shared with you no longer renames their copy (to the name of the next document you open, or with a .docx ending).
- Renaming a folder in one place and moving it in another (the Files sidebar and the Documents screen) no longer undoes the first change.
- Deleting the open document while offline no longer leaves it to be saved again later as a second copy.
- The documents in a folder you just deleted no longer come back at the top level of your lists.
- Going back to a document you just left no longer opens it without your last few edits.
- Signing out now removes the list of your account's documents and folders kept in the browser, and signs out the app's other open tabs too.
- A new document, import or dropped file no longer lands in a folder you chose earlier for something else (after cancelling Import, say).
- In a ZIP, a file with a very long name is no longer skipped as unsupported, an accented name made on a Mac no longer makes a second folder beside the one you have, and a GIF, BMP or SVG no longer gets the same name as a PNG beside it.
- A document in your account now joins its collaboration room even when it takes a while to open, so edits made at the same time as others aren't saved as a separate copy.
- A collaborative document you return to with Back or Forward rejoins its room instead of quietly no longer sharing your edits.
- A malformed edit sent to a shared document can no longer stop the document from ever saving again.
- Your account no longer becomes unusable when an update to its storage is interrupted part way.

## 0.7.1 - 2026-10-02

### Added
- Opening a document now shows it in the Files sidebar, with the folders it is in opened and scrolled into view.

### Changed
- File › New started from inside a document now puts the new document in the same folder as the one you are in.

### Fixed
- Renaming a document from the name in the menu bar now updates the Files sidebar and document list right away, and the new name is kept for the next visit (also for documents shared with you).

## 0.7.0 - 2026-10-02

### Added
- Deleting a large number of documents or a big folder shows a progress card.
- Tools › Show Markdown at the Caret (on by default; turn it off in the Tools menu): in a Markdown document, the line the caret is in shows its Markdown prefix (`## `, `- [ ] `), and the bold, italic, strikethrough, code or link text the caret is in shows its `**`, `*`, `~~`, `` ` `` or `[](url)` in gray, while the rest stays formatted. Edit the Markdown, then move the caret away to see it formatted. Showing and hiding the Markdown is not an edit, so Undo only sees what you changed.

### Fixed
- Deleting a folder with thousands of documents is far faster and no longer stalls with no progress.
- Deleting or moving a very large folder (more than 500 items) no longer fails with an error about too many ids.
- While a ZIP is importing, documents no longer show at the top level before jumping into their folders.
- Importing a ZIP that contains empty files no longer leaves them failing to upload to your account.
- Importing a large ZIP into your account no longer fails part way with server errors: documents are sent in batches, the lists refresh less often while it runs, and if the server asks for a pause the import waits and carries on.
- Moving a folder or document, or making a folder, in the sidebar no longer flickers back to how it was before showing the change.
- Saving a Word document no longer rewrites its comments when they haven't changed, so Word's own comment details are kept exactly as they were.

## 0.6.0 - 2026-10-02

### Added
- Format as you type: typing `# `, `- `, `1. `, `> `, `[ ] ` at the start of a line makes a heading, list, quote or check box list; `**bold**`, `*italic*`, `` `code` ``, `~~strike~~` and `[text](url)` followed by a space become formatted text; `---` or three backticks then Enter make a line or a code block. Backspace right after takes it back. Turn it off under Tools › Autoformat as You Type.
- Markdown task lists (`- [ ]` and `- [x]`) show a check box in place of the bullet, and are saved back the same way. Click a box to check or uncheck it. Check box lists are on the toolbar and in the Insert menu.
- Each kind of file (Word, Markdown, PDF, HTML, spreadsheet, image and more) has its own small icon before its name on the Documents screen and in the Files Sidebar.
- Reopening a document puts you back where you left off: the same scroll position, zoom and caret, remembered on this computer.
- The Documents screen now opens in the folder of the document you have open, instead of at the top level.
- Drop a file from your computer on a folder in the Files Sidebar or on the Documents screen to open it and file it in that folder. Dropped on a document in the sidebar, it goes in that document's folder; dropped elsewhere on the Documents screen, in the folder you are looking at.
- View › Files Sidebar pulls out a tree of your folders and documents beside the editor, so you can switch documents without the Documents screen. Click a folder to open or close it, and a document to open it; the one you are editing is marked. It stays closed until you choose it, and the choice is remembered.
- Both the Page Sidebar and the Files Sidebar can be resized by dragging their right edge (or with the arrow keys once it is focused; double-click resets it). The page thumbnails grow and shrink with the Page Sidebar. Widths are remembered.
- File › Import (or dropping a file on the window) accepts a ZIP: its documents go in the same folders as in the ZIP, making the folders that are missing and reusing the ones you already have. Nothing is overwritten; a document whose name is taken in its folder gets (2), (3) and so on. Imported from inside a folder on the Documents screen, the ZIP's contents go in that folder.
- Importing a ZIP shows its progress in a card at the bottom right, with a progress bar and a Cancel button. Signed in, the bar counts each document's upload to your account too, and the documents appear on the Documents screen and in the Files Sidebar as they are added. It doesn't block the window, and cancelling keeps what was already imported.
- The Documents screen has an icon-size slider at the top right. The document icons now start smaller, with less space between rows, and the size you choose is remembered. It now covers the whole window, so the menu bar and toolbars are hidden while it is open.
- The action buttons on files and folders in the Documents screen (Share, Move, Rename, Delete, Leave) are now icons; point at one to see its name.
- The Documents screen no longer shows your account name or the Sign in, Sign out and Subscribe buttons; they are in the menus.
- Clip can now organize your files: list your documents and folders, make and rename folders, move documents and folders, and delete them, many at a time in a single step.
- The Edit PDF and Fill In panel has a minimize button (a chevron) that rolls it up to just its drag handle and the button; click it again to open it. It stays the way you left it.
- The AI assistant can now look through all your other documents (the ones in your account, saved in this browser, or shared with you): it can find the ones about a topic, read them, and copy paragraphs from them into the document you are working on, with their headings and lists.
- The AI assistant can now look at pictures. Drop a picture on its bubble, paste one, or use the ＋ button to attach up to four, then ask about it. It can also look at a picture in the document you have open, or one saved in your library (“what is in the second picture?”). Pictures are scaled down before they are sent.
- The browser's Back and Forward buttons now move between the documents you opened and the Documents screen, instead of leaving the app.

### Changed
- Documents on the Documents screen that have no picture yet show the Golem face's page text in place of grey lines.
- Deleting, moving or renaming a document or folder on the Documents screen or in the Files Sidebar shows at once instead of after it is saved; if saving fails, it comes back with the reason.
- Moving or deleting many documents and folders at once is now one request to your account instead of one per item, so it is much faster.
- Opening a document from your account is faster, especially with many files: the server no longer looks the document up over the network on every open, a document starts downloading as soon as you rest the pointer on it, and the lists refresh after it appears instead of before.
- Your list of documents and folders in the account loads much faster: the server keeps a copy of it instead of querying your storage each time, and the document, shared and folder lists are now fetched together.
- Deleting a folder now deletes every file and folder inside it too, and a confirmation dialog lists everything that will be deleted, in a scrollable box. The same dialog now asks before any document or folder is deleted, on the Documents screen and in the Files Sidebar.
- Deleting the document you have open now switches to the Welcome document, instead of leaving the deleted one on screen.
- File › Download All keeps your folders: documents are zipped inside the same folder structure.

### Fixed
- Right-clicking in the Files Sidebar and choosing New folder now leaves the new folder's name ready to type. It used to lose the name box straight away, as the list refreshed.
- Deleting several ticked folders or documents on the Documents screen now deletes them, instead of them coming back a moment later.
- Deleted folders and documents no longer pop back into the Documents screen or Files Sidebar for a while before disappearing, and a document that was uploading as you deleted it is no longer brought back as a new one.

## 0.5.1 - 2026-10-01

### Fixed
- Deleting a folder that has no documents in it (only subfolders) no longer fails with "The number of keys in the request must be between 1 and 1000".
- The Files Sidebar now shows your saved folders and documents the moment the app opens, instead of only this browser's files until the account has answered.
- A document name that fits in the menu bar is no longer cut short with “…”.

## 0.5.0 - 2026-10-01

### Added
- View › Status Bar (off until you turn it on) shows a strip under the document with facts about it, which depend on the kind of document: the page and word count of a text document (and how many words are selected), the rows and columns of a CSV or TSV file, the page of a PDF, the size in pixels of a picture, and the zoom. The AI assistant can turn it on and off too.
- The Documents screen's New document, Import and New folder are now buttons in its header, and Esc closes it from anywhere.
- Select several documents and folders on the Documents screen (tick boxes, Ctrl/Cmd-click, Shift-click for a range, or Ctrl/Cmd+A) to move or delete them all at once.
- Folders: organize your documents in nested folders on the Documents screen. Make a folder, rename it, and move documents and folders into it by dragging or with Move…. Deleting a folder keeps what was in it. Folders sync with your account, and a document you start from inside a folder is saved there.
- A folder's icon now shows small thumbnails of the first documents inside it.
- The form and PDF editing tools panel can be dragged by its top edge to move it out of the way.
- Pressing Enter on an empty bullet or numbered item now ends the list instead of adding another empty item.
- Open, edit and save five more formats: Typst (.typ), DocBook (.dbk), JATS journal articles (.nxml), FictionBook e-books (.fb2) and OPML outlines (.opml). DocBook and JATS files saved as plain .xml are recognized too. FictionBook has no lists or code blocks, so on the way out those become paragraphs, and an OPML file opens as a nested list. The AI assistant can convert to them as well.

### Fixed
- Holding Cmd while a flick-scroll coasts into the edge of the document no longer starts zooming.
- Hovering over a toolbar button no longer makes its outline flicker.

## 0.4.0 - 2026-10-01

### Added
- Spell checking now works in German, Spanish, French, Italian, Portuguese and Russian as well as English. Each paragraph is checked in the language it is marked as, or else the one its words are in; text in Chinese, Japanese, Korean or another language without a dictionary isn't checked. Grammar checking is still English only.
- The welcome document no longer shows spelling errors under format names such as OpenDocument and LaTeX, or under key names such as Ctrl and Cmd.
- You can now rename a document: its name is shown in the middle of the menu bar, and clicking it lets you type a new one (Enter to keep it, Esc to cancel). File › Rename does the same. On a narrow window the name is shortened with “…”, or left out when there is no room. The AI assistant can rename the document too.
- View › Page Sidebar (Alt+P) pulls out a column of page thumbnails beside the document, which you can keep open while you edit. It opens by itself when the window is wide enough (not on a phone), until you close it. Click a page to go to it. On a PDF in Edit PDF mode you can also drag pages into a new order and delete them (the × on a page, or the Delete key); undo brings a deleted page back. Thumbnails fill in once the document's fonts and pictures have loaded, instead of staying blank.
- The Cloudflare Billing panel (admins) now lists the previous five months too, each expandable to its charges by service.
- Profile pictures: signing in with Google or GitHub now keeps your picture, shown on the account button, beside your name on your mouse pointer when you edit a document together with others, and next to the people a document is shared with. Microsoft and Apple don't provide one, so those show a plain initial where a picture would go. Sign in again to pick yours up.
- When other people are editing the same document, their pictures now appear beside the document's name in the menu bar (a plain initial for anyone without one, and “…” when there isn't room for them all). Hover them to see who is there.
- The Golem Docs home page is now available in all 11 languages (for example golemdocs.com/home/de). It opens in your language automatically, and there are language links in its footer.

- View › AI Assistant shows or hides the AI assistant (it used to be under Help). Once you hide it with its × button, it stays hidden until you bring it back.
- The AI assistant can merge table cells too.
- The AI assistant can now do nearly everything you can: change fonts, sizes, colors and highlights, set alignment, spacing, bullets and indents, add links, equations, page breaks, tables and columns, set page size, orientation and margins, work with comments and document properties, edit pictures, change the view, download or print, and convert the document to another format (Word, PDF, Markdown and so on). On a PDF it can read pages, highlight and add notes, edit and add text and shapes, change pages and fill in forms.

### Fixed
- Characters that Calibri, Cambria, Arial, Times New Roman, Courier New and Georgia have but the app did not draw (more Latin, Greek and Cyrillic letters, symbols and arrows) now show. They download only for documents that use them.

## 0.3.1 - 2026-10-01

### Changed
- The assistant no longer has a name: it is now just “AI” everywhere, including Help › AI Assistant.

### Fixed
- Subscribing now unlocks syncing, sharing and the AI assistant. Payment notices from Polar were being refused, so a new subscription was never recorded.
- The AI assistant's picture is now even: the left side of the clip no longer sits farther from the ring than the right.

## 0.3.0 - 2026-10-01

### Changed
- The save indicator (a coloured dot, and when the document was last saved) is now its own button, and signing in, your subscription and signing out moved to a new person icon beside it. Signed out, the indicator explains that documents are saved in this browser on this computer only. The offer of a free first month is gone.
- Comments in OpenDocument files now stay on the right text when you edit around them, and show in the comments panel where you can edit them.
- Syncing documents to your account, sharing them and editing together now need a subscription. Golem Docs works fully without one, saving your documents in this browser, and you can still open documents that a subscriber shares with you. If a subscription ends, your documents stay in this browser.
- The website and the welcome document now say clearly that syncing, sharing and the AI assistant need a subscription, and list the price.
- The Terms of Service and Privacy Policy now cover the subscription: what it includes and its limits, that Polar sells and bills it, how the AI assistant handles your text, and what happens when you cancel.

### Added
- Comments now have replies and a Resolve button. Each comment sits beside its text, the open one shows its whole thread and a box to reply in, and there are Previous and Next buttons and a Show resolved switch. Writing or changing a comment happens in the panel instead of a pop-up box.
- Comments are kept in more formats: OpenDocument (.odt), RTF and PDF (as notes) can now be opened and saved with their comments, old Word (.doc) files show their comments when opened, and Markdown (as CriticMarkup), HTML, EPUB and web archives keep them too. Comments carry over when you convert between formats.
- File › Subscribe… takes you to checkout to pay for sync, signing you in first if you are not. Once you subscribe, File › Manage Subscription… opens the page where you change your card, see invoices or cancel. The same buttons are in the panel behind the Saved button at the top right.

### Fixed
- Changing someone's access to a shared document (viewer or editor) now takes effect right away, even if they have it open.
- A new subscription is no longer ended by news that an older one of yours has ended.
- Capitalizing each word with Change Case now works on the words after an emoji.
- In large text files with Windows line endings, a regular-expression search ending in `$` now finds the lines it should.
- A large text file opened after searching another no longer shows the old search's highlights.
- The AI assistant no longer fails partway through a request that reads a lot of a long document, and after saying it is unavailable, it offers the chat box again once it is back.
- Editing together recovers from a patchy connection instead of going offline for good, and on a Wi-Fi network that asks you to log in first you stay signed in.
- Opening a file that can't be read now says so instead of leaving the loading screen up, and new documents are named in your language.
- LaTeX, AsciiDoc, Org, Textile and MediaWiki files keep more of their text when opened and saved: LaTeX comment lines no longer split paragraphs and double hyphens stay hyphens; line breaks in list items and numbered lists that start past 1 are kept; tables without a header row stay without one; and text that only looks like markup (plus signs, "Mr." in a table cell, a line like ":note:") is no longer changed or lost.
- CSV files with an unclosed quote, pictures in web pages given as plain (not base64) data, and emails with damaged attachments now open, and text that starts with "BM" is no longer taken for a bitmap picture.
- PDFs whose drawings repeat themselves over and over (or are built to) no longer freeze the page when opened.
- Redacting PDF text shown in a damaged or missing font now takes that text out of the file instead of only covering it. Since which of its letters are under the black box can't be told, the whole line of that text is removed.
- Password-protected PDFs that keep their contents in compressed object streams, and PDFs with a very large number of objects, now open; damaged or hostile PDFs that expand to huge sizes or nest too deeply are read as far as they go instead of freezing or crashing the page.
- Pasting text and a table into the middle of a line no longer leaves an empty paragraph after the table, and deleting table columns next to merged cells keeps those cells the right width.
- Japanese and Chinese RTF files now show their text instead of garbled characters. Web pages, Markdown, RTF and old Word (.doc) files built to be slow or huge (unfinished tags, unclosed comment marks, deep nesting, damaged sector tables) now open quickly or are refused instead of freezing the page. In Markdown tables, links and pictures whose address has a "|" no longer break the table, and email attachments with a quote in their name keep their whole name.
- OpenDocument (.odt) files with tables that repeat rows and columns huge numbers of times, or deeply nested comments, now open instead of freezing the page; languages written with a script (such as Serbian in Latin letters) keep it when saved as .odt; and .odt files are saved valid even when two paragraphs share an id.
- Word documents saved with pasted control characters, or with new properties added to a file from another app, now open in Word; tabs and line breaks in an edited comment are kept; and damaged or oversized .docx files are refused instead of freezing the page.
- Typing in a comment box, a form field of several lines or the Share and Sign In dialogs no longer also acts on the document behind (Backspace deleting its text, Ctrl+Z undoing it, Enter or Esc finishing a crop or drawing); menus no longer open behind a dialog with Alt or F10; a comment with a damaged date no longer says "Invalid Date"; and the email, large-text and picture format names are translated.
- Deleting the open document from the dashboard no longer brings it back at the next autosave, and a half-written comment no longer carries over into the next document you open.
- With formatting marks shown, the dots for spaces now sit on the right characters next to hidden text and page number fields; changing a table style now updates its tables right away; bold italic Greek symbol variants (such as ϵ and ϖ) in equations are drawn bold italic; and undoing a new table row or cell that starts with a nested table removes the right one.

## 0.2.0 - 2026-09-30

### Added
- Clip, a big black binder clip with a face in the bottom right corner, is an assistant for subscribers. Ask it in the speech bubble to read your document, rewrite or add paragraphs, replace text, change styles, format text or leave comments, and Undo takes its changes back. Help › Clip Assistant shows or hides it.
- A command palette button at the top right lists every command, with the ones you used recently first, and lets you search and run them. Press Ctrl+Shift+P (⌘⇧P on Mac) to open it.
- The welcome document now links to the Golem Docs website.

### Changed
- The first-visit welcome box is gone; the Golem Docs website now introduces the app.

### Fixed
- Bulleted and numbered lists in PDFs now keep the PDF's own spacing between the marker and the text, and how far each item is indented, instead of fixed steps.
- Editing a PDF line that starts with a bullet or number no longer squeezes the space between the marker and the text.
- Fixed the welcome page showing a gray box instead of the Golem Docs icon in Safari, including on iPhone and iPad.
- Flicking the page with one finger on a touch screen now keeps scrolling and slows to a stop, instead of halting the moment you lift your finger.
- The can edit / can view dropdown in the Share dialog now looks like the other dropdown menus in the app.

## 0.1.0 - 2026-09-30

### Added
- golemdocs.com/home is a new home page that shows what Golem Docs does, with pages that explain converting formats, editing PDFs and pictures, Word documents, working together, themes, and large text files.
- The plain Privacy Policy and Terms of Service pages are now at golemdocs.com/home/privacy and golemdocs.com/home/terms, and the old addresses redirect there.
- Help › Golem Docs Website opens the new home page.
- Help › What’s New shows this changelog.
- File › Download All (ZIP) downloads every saved document as one ZIP file.
- The home page now says you can download all your saved documents as one ZIP.

### Changed
- File › Convert To now lists formats under the same group headings, in the same order, as the format box.
- On phones and other narrow screens, documents now open in Normal view instead of Print layout, unless you have chosen a view before.
