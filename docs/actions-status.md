# Toolbar and file actions: status

What the menus and toolbars can do, and what is still to hook up. Actions are defined in
`client/src/ui/actions.ts`, commands in `ui/commands.ts` / `ui/chrome.ts`, and the app's side is
`client/src/chromeHost.ts` (`SUPPORTED`, `perform`). Unimplemented actions are disabled (shown in
dev builds, where they say "isn't available yet"). Update this list as actions are hooked up.

## Implemented

**File**
- Open (the documents dashboard), New, Import (file picker), Open Sample, Open Recent (the documents opened lately, on any device, as Recent in the Files sidebar lists them: see [recent.md](recent.md))
- Go Back and Go Forward (File menu and the Standard toolbar's first two buttons; ⌃- and ⌃⇧- on a Mac, Alt+← and Alt+→ elsewhere): the documents opened before and after this one in the tab, stepping over the Documents screen's own steps. Holding a button (or a right click, a long press, Shift+F10) lists them to jump to one (`historyButton` in `ui/toolbar.ts`). They are the browser's history (`navHistory.ts`), so the browser's own Back button walks the same list, and each document comes back where it was left (`rememberView`)
- Today's Diary Entry (`openToday`; ⌃⌘J on a Mac, Alt+Shift+J elsewhere): opens the entry of the device's current date, and makes a blank one where there is none (`diary.ts`, `ui/diaryDialog.ts`; see [storage-and-sync.md](architecture/storage-and-sync.md#reconciliation-and-offline-behavior)). Where entries go is asked the first time and changed in Tools › Options › Editing
- Close: the open document is put away and nothing is open (`?doc=none`, remembered as the last document): the editor shows the No Document screen (`ui/nothingOpen.ts`) over an empty built-in document, and only the actions that need no document (`WITHOUT_DOCUMENT` in `chromeHost.ts`) are enabled. Deleting the open document does the same
- Download (in the document's own format)
- Rename (File ▸ Rename, or click the name centred in the menu bar; on a phone, tap the name at the top of the menu, which asks in a dialog). Not for built-in pages or documents shared by someone else. Any document in the library can be renamed from its card on the Documents screen or its menu in the Files sidebar (`renameEntry` in `folderOps.ts`, or the editor for the open one)
- Convert To (Word, ODT, HTML, PDF, Markdown, text)
- Print, Print Preview (exports a PDF: Print from a hidden frame, Preview in a new tab; on a phone or tablet both go to the system share sheet, whose Print has every page; in the Mac app both open the PDF in Preview)
- Share: sharing a cloud document with people by email, and its public link (view, download, embed); Sync Now
- Mark as Read / Mark as Unread (File menu, Shift+Cmd/Ctrl+U; right click in the Files sidebar and on the Documents screen), Mark Folder as Read, Mark All as Read: see [Unread documents](unread.md)
- Sign In, Sign Out, Clear Local Data
- Version History (File ▸ Version History: this browser's and the account's earlier versions of the open document; save a named version, rename, delete, open one as a new document) and Trash (File ▸ Trash, Trash pinned at the bottom of the Files sidebar, and a button on the Documents screen, each a folder of what was deleted in the last 30 days, from this browser and from the account: open one read-only, restore it, delete it for good, or empty the trash). See [history.md](history.md)

**Edit**
- Undo, Redo, Cut, Copy, Paste (formatted HTML, or plain text for formats without marks), Paste Special (HTML or text, with preview), Select All. A PDF's own pages have Copy and Select All; on a phone Copy is in the menu
- Insert Comment (Mod+Alt+M): written and edited in the comments panel (`ui/commentsPanel.ts`); while that pane is closed, a marker beside each commented line shows its thread on hover and opens it in the pane on click (`ui/commentMarkers.ts`); the thread being looked at (open in the pane, under the pointer, or holding the caret) is drawn stronger on the page (`commentMarkRects`), and a dashed line joins the open card to its text (`ui/commentConnector.ts`); [[wikilinks]] and web addresses in a comment's text are links (`ui/commentLinks.ts`), followed as a document's links are; comments not seen yet show "New", a count in the pane's title and a dot on their marker, and Next/Previous visit them first; a thread counts as seen after a second open in the pane or under the pointer (`ui/commentUnread.ts`; the record behind it is the account's, see [unread.md](unread.md), and nothing is unread until it is wired in); on a PDF it is a note, whose text is written in a form over the page (`ui/textPopover.ts`), the selected note's to change it, with replies and Resolve. Comments are in the document model (`WordDocument.comments` plus range markers) and carried by DOCX (incl. `commentsExtended`), ODT, RTF, PDF export/import, legacy DOC (read only), Markdown (CriticMarkup) and HTML/EPUB/MHTML; not LaTeX, Org, MediaWiki, AsciiDoc, RST or Textile
- Insert › Live Block: a dialog for a folder list, a count or a timeline (`showLiveBlockDialog` in `ui/formatDialogs/liveBlockDialog.ts`); the block goes in as a pasted one and is filled by the keeper (`showLiveBlockDialog` host in `main.ts`, `live/builtins.ts`)
- File › Live PDF Copy: a PDF of the open document saved beside it, marked as a live export (`extensions.pdf.export`) and written again by the keeper when the document changes; asked again, it updates the copy already there (`makeLivePdf` in `main.ts`, `live/pdfLive.ts`, the worker's `exportCopy`)
- Tools › Run Script and Tools › Scripts: run a vault script by hand; list scripts with their permissions, state and last runs, turn them off, forget a permission, insert one in the document (a producer's block or an action's button), Undo This Run (`runScriptByHand` and `showScripts` in `main.ts`, `scripts/app.ts`, `ui/scriptDialogs.ts`)
- Copy as Live Link: in a text document, the part at the caret (a titled table as `#table:Title`, else the bookmark, else the heading's section; `live/partAddress.ts`, `copyDocumentLiveLink` in `main.ts`); in a spreadsheet with a chart picked, `#chart:Title` (`copyChartLiveLink` in `sheet/view.ts`); otherwise in a spreadsheet, copies the selection's address (a table, a defined name, or `Sheet!A1:B2`) as `![[Book.xlsx#…]]` text and as HTML with `data-golem-live`, so pasting it into a document makes a live block (`sheet/view.ts` `copyLiveLink`, `live/sheetAddress.ts`; see [live-blocks.md](live-blocks.md))
- File › Encrypt document…, Decrypt document…, Unlock encrypted documents… and Lock encrypted documents (`file.encryptDocument`, `file.decryptDocument`, `file.unlockEncrypted`, `file.lockEncrypted` in `ui/chrome.ts`); Encrypt…/Decrypt… and Encrypt folder…/Decrypt folder… in the right-click menus of the Files pane and File › Open (`documentItems`, `folderItems` in `encryption/ui.ts`), and, in the desktop app, Decrypt into vault folder…/Stop decrypting in vault folder on an unlocked encrypted folder (`decryptIntoVault`, `stopInVault`); see [encrypted-folders.md](encrypted-folders.md)
- File › Show in Finder (desktop app; Show in File Explorer, Show in Files): the open document's file selected in the system file manager, also in the right-click menus of the Files pane and File › Open (`showInVault` in `main.ts`, `revealPath` in `desktop/vaultLink.ts`, the shell's `vault_reveal_item`; see [desktop.md](architecture/desktop.md))
- File › Copy Link to Note (desktop app): a `golemdocs://open?vault=…&file=…&heading=…` link to the open note at the heading the caret is under, which opens it from other apps (`copyNoteLink` in `main.ts`, the worker's `getHeading`, `desktop/vaultLink.ts`; see [desktop.md](architecture/desktop.md#links-into-the-vault))
- Find, Replace and Go To: one dialog with a tab for each, as in Word 2003 (`ui/findDialog.ts`)
  - Find/Replace: next/previous, match case, replace one, replace all; the search is in `@golemdocs/editor`
  - Go To: Page and Comment, by number or relative (`+3`, `-1`), with Previous and Next

**View**
- HTML as Page, HTML as Document, HTML Source (an HTML file only; also the Page / Source switch in page view's bar): the page it makes in a sandboxed frame, the file edited as a document, or its HTML in the text editor. Remembered per file on this device (`setHtmlView` in `main.ts`, `pages/`; see [html-pages.md](html-pages.md))
- Zoom (box, In, Out, Actual Size, Page Width, Whole Page, All Pages)
- Overview (Window › Overview, Alt+P; the pane kind `pages`, titled Overview in every view; open by default in a window at least 900px wide until the user chooses): thumbnails of every page left of the document, drawn lazily with the editor's own renderer, the page in view marked. A click goes to the page. For a PDF's pages (in Fill In and Edit PDF alike) they can also be dragged into order and deleted (the same page operations as the Edit PDF palette, as `pdfPageOp`, with `move` to an index). Reflowed documents (Word and the rest) are view-and-navigate only: a page there is only where the layout breaks, so there is nothing sound to delete or reorder. In Flow view it shows the map instead (`ui/flowMap.ts`): the whole document as one shrunken column of the pieces Flow laid out, a box over the part in view and the headings written over it; a press or drag scrolls the document, a heading's label goes to it, the wheel over it scrolls the document, and it is a scroll bar for the keyboard and screen readers (arrows, Page Up/Down, Home, End; Escape returns). A picture or drawing zoomed in has a box on its thumbnail over the part in view, and a press or drag on the thumbnail moves the view there (`PagesPanel.setViewBox`, `PagesPanelHost.pan`; seen only: the view is moved from the keyboard in the picture). What has no pages shows a map of its own in the same place, each a scroll bar named for what it shows: a text file's (`textEditor/textMap.ts`, "File overview": every character a mark in its colour, blocks of rows as the view wraps them), a workbook's (`sheet/view.ts` map methods and `sheet/mapColors.ts`, "Sheet overview": the sheet drawn small by its worker's `mapPicture` in square bands, the box also as wide as the columns in view, moved both ways by a drag and the arrows), and an audio or video file's (`media/mediaMap.ts`, "Timeline overview": its time down the panel as a waveform fitted to the pane's height, a ruler of minutes for a file too long to decode, or a strip of frames; a press seeks, the arrows move 5 seconds, and a screen reader hears the play position as a time)
- Panes (Window menu, [panes.md](panes.md)): show and hide Files, Overview, Outline, Comments, Search, Layers and Frames (an animated GIF's, below it; see [Frames](architecture/formats.md)); Split Right and Down, Move Pane Left, Right, Up and Down, Move Next To (any other pane › a side, or as a tab), Swap With (any other pane), Next and Previous Pane, Maximize Pane, Even Out Panes, Close Pane, all acting on the active pane; each pane's ⋯ menu has the same for that pane. Split Right and Down on a document make another document pane; Open to the Side (Files and the Documents screen: Alt-click, Alt+Enter in Files, or a document's menu) opens a document in a new pane beside the active one. Dragging a tab splits or stacks; dividers resize
- Outline (Window › Outline, Tools › Options › View; in any view of a document of paragraphs): the document's headings beside it (`ui/outlinePanel.ts`, from the worker's `headings` request, asked again 400 ms after the document settles), indented by level, the heading the caret is under marked (`aria-current`). A click or Enter puts the caret at the heading and places it near the top of the window; arrows, Home and End move, Escape returns to the document, F6 reaches it
- Formatting Marks (¶ button, Cmd/Ctrl+Shift+8): a ¶ at each paragraph end (also in table cells and headers/footers), a dot for each space, an arrow for each tab and a ¬ for each line break, drawn in the text's font in a blue-gray. Nothing moves; the choice is kept in this browser. Turning it on or off lays the pages out again
- Views, one of three (View menu, or the buttons at the right of the status bar): Print Layout, Flow and Page Grid. Flow (Word's Web Layout) lays the text out to the window's width (and zoom) as a centred column no longer than the chosen line length, no headers or footers, one column, and no page edges, and reflows as the window or zoom changes; not for a PDF's own pages or a picture. Print Layout or Flow is kept in this browser (and the account) for each kind of file (`ui/viewMode.ts`): kinds with no pages of their own (Markdown, text, HTML, e-books...) start in Flow, the others in the single view saved before views were kept per kind, or Print Layout. Page Grid (Alt+G, which toggles back to the view before it) lays every page side by side to fill the window, for any document; it lasts until another document opens. Flow's options (View › Flow Options, Tools › Options › View): line length (Narrow 60, Medium 75, Wide 95 characters, or Full Width, the default), page break rules, Focus Mode and Typewriter Scrolling, with where it keeps the line (near the top, a third down, or the middle, the default), and Keep the Caret Still (typewriter scrolling holds the caret at the middle across too, moving the column sideways). Modes (View › Modes, `ui/modes.ts`, `ui/modesDialog.ts`): a mode is a named layer over the view's choices (the view, Flow's options, the toolbars, the status bar, full screen), turned on and off by its command (Writing, built in: ⌥⌘W / Ctrl+Alt+W; others get a key in Help › Keyboard Shortcuts); New Mode from Current View, Edit Modes, None, and the status bar's mode (the mode that is on, or No Mode), which lists the modes, None, New Mode and Edit Modes to switch between (`Chrome.showModeList`, drawn by `ui/optionList.ts` as the zoom's list is). There is no separate Web view
- Markdown Source (Cmd/Ctrl+/, Markdown documents only): shows the `.md` file as text in the text editor; switching back merges the edited text into the document (`mergeMarkdown`, see [Formats](architecture/formats.md)) as one undo step, so formatting Markdown cannot hold stays wherever the edit did not reach. Print, Convert To, Share and the view modes switch back first. Not offered while the document is edited together, and someone joining while it shows switches back at once; if the document changed under the source meanwhile, the text is merged into it as it is now
- Fill In Form / Edit Form (PDF)
- Toolbars on/off, Customize Toolbars, themes, Dark Mode, Full Screen, Debug (chrome only)
- Keyboard Shortcuts, About (chrome only)

**Format** (not on a PDF's own pages)
- Format ▸ Paragraph: two tabs like Word 2003. Indents and Spacing (alignment, left/right indent, first line or hanging, space before/after in points, line spacing single/1.5/double/at least/exactly/multiple) and Line and Page Breaks (widow/orphan, keep with next, keep lines together, page break before). Shows what the selected paragraphs share (a blank field where they differ, left as it is); one undo step. Inches, centimetres outside English
- Bold, Italic, Underline, Strikethrough, Superscript, Subscript, Code
- Font, Font Size, Grow/Shrink Font, Font Color, Highlight (Cmd/Ctrl+Shift+H; a toggle; also in Markdown, as `==text==`, and markup on a PDF)
- Format ▸ Font (Cmd/Ctrl+D): font, style, size, color, underline and its color, strikethrough, super/subscript, small and all caps, hidden; Character Spacing tab (spacing, position); a preview. Blank where the selection mixes, and blank stays as it is
- Format ▸ Bullets and Numbering: galleries of bullets and numbers, an outline list, none; character or number style, label, start, indents; restart numbering (takes the rest of the list along). Paragraphs in one list change that list's level, as in Word
- Format ▸ Borders and Shading: None, Box or a side at a time; single or double, width, color, distance from the text; a fill. On paragraphs. Neighbouring paragraphs with the same borders and indents share one box, as in Word
- Format ▸ Tabs: position, alignment, leader; set, clear, clear all
- Format ▸ Styles: lists the document's styles and the style box's; apply, new, modify (through the Font, Paragraph, Borders and Shading and Tabs dialogs), delete your own (what used it falls back to what it was based on)
- Format ▸ Format Cells (a workbook; ⌘1 in the desktop app, ⌘⇧1 in a browser, and the cells' and headers' right-click menus): the number format by category (Number, Currency, Accounting, Date, Time, Percentage, Fraction, Scientific, Text, Custom) with decimals, thousands separator, symbol, negatives and a sample (`sheet/formatCellsDialog.ts`, `sheet/format/formatCode.ts`). Format ▸ Number Format, Borders, Alignment and Merge are the workbook's presets
- Change Case, Clear Formatting, Style
- Format Painter: copies the look of the selection (and its paragraph style, alignment, spacing and indent when a whole paragraph is selected), then paints the next selection made with the mouse. One use; Esc cancels. Paints as two undo steps (text, then paragraph)
- Alignment, Line Spacing, Bullets, Numbering, Indent/Outdent
- Columns (Format ▸ Columns… and the toolbar button): a dialog with One/Two/Three presets, number of columns, spacing, a line between, and Apply to (this section, the whole document, or this point forward, which puts a continuous section break at the caret). Text flows down each column and on to the next, then the next page; Column Break (Insert ▸ Break) moves to the next column; autofit tables narrow to the column. Clicking and Up/Down work across columns

**Insert**
- Line, Page and Column Break; text
- Page Numbers: top or bottom of the page, alignment, number format, start, whether the first page shows it, remove. Makes the header or footer if there isn't one, keeps what else it holds
- Bookmark: add over the selection, go to, delete, sorted by name or place; Word's hidden ones (`_Toc`) aren't listed
- Hyperlink (Cmd/Ctrl+K): links the selection (keeping its formatting) or inserts a link, edits the link the caret is in, Remove Link. Cmd/Ctrl+click opens a link in a new tab. Addresses get `https://` or `mailto:` added; only http, https, mailto, tel and ftp are allowed
- Table: the toolbar's grid picker, or Insert ▸ Table… (number of columns and rows). It goes after the paragraph with the caret (splitting it if the caret is mid-text; above it if the caret is at its start), with a paragraph after it where one is needed, and the caret lands in the first cell. Undoes in one step
- Table menu (enabled with the caret in a table): Insert Rows Above/Below and Columns Left/Right (as many as are selected; a column that would push the table past the margins narrows them all), Delete Rows/Columns/Table (deleting every row or column deletes the table), Select Table. Each undoes in one step
- Merge Cells (over the selected cells, growing to whole cells; their text is kept, one cell's paragraphs after another's) and Split Cells (a dialog for the number of columns and rows: a merged cell splits back along its merges, a plain cell makes room by adding grid columns and rows). Done by swapping in a rebuilt table, so each is one undo step
- Tab / Shift+Tab move between cells (selecting each cell's text); Tab in the last cell adds a row. Outside a table Tab types a tab

**Tools**
- Properties (File menu): Summary (Title, Subject, Author, Manager, Company, Category, Keywords, Comments) and Statistics (created, modified, last saved by, and the document's counts). Kept in the document's `docProps` (core and app parts, changed only when edited), undoable, and saved with the document; a new document records when it was created, and one changed since opening records when it was modified
- Page Setup (File menu): margins (top, bottom, left, right, gutter), header and footer distances, orientation, paper size (Letter, Legal, Executive, A3, A4, A5 or custom), and Apply to (this section, the whole document, or this point forward, which starts a new page). Sizes are in inches in English and centimetres in other languages
- Word Count: Pages, Words, Characters (with and without spaces), Paragraphs and Lines, of the selected text if there is a selection (with a note saying so), else of the whole document; and Progress: the words written today, this week, this month and this year, a chart or table of them by day or month (Week, Month, Year, All), and what the status bar's word count shows (the document's words, or those written in one of those periods)
- Spelling and Grammar (F7 / the toolbar button): a dialog like Word 2003's that steps through problems from the caret on. Ignore Once / All (Rule, for grammar), Add to Dictionary (kept in this browser), Change, Change All, Check Again, and a Check grammar switch. Drag it by its title bar
  - Spelling: Hunspell dictionaries for English (SCOWL en_US), German, Spanish, French, Italian, Portuguese (Brazil) and Russian (`client/public/dictionaries`, with their licences), read in the layout worker the first time a paragraph in that language is checked. Each paragraph is checked in its own language: the one it declares, else guessed from its words (`client/src/spelling/languages.ts`). Chinese, Japanese and Korean are not checked. Ignores numbers, ALL-CAPS words and addresses
  - Grammar: hand-coded, conservative rules (`client/src/spelling/grammar.ts`): repeated words, a/an, sentence and pronoun "I" capitals, extra spaces, and common mix-ups (should of, your/you're, its/it's, their/there, then/than, subject–verb)
- Thesaurus (Shift+F7, Tools menu): a dialog like Word 2003's showing the meanings of the selected word (or the word at the caret, which it selects) and the words for each; Replace, Look Up, Previous, and a double click to look up a synonym. A right click on a correctly spelled word offers up to ten synonyms and Thesaurus…. English only: WordNet, from the LibreOffice dictionaries, packed by `scripts/thesaurus.ts` into `client/public/dictionaries/th_en_US.txt` and read by `client/src/spelling/thesaurus.ts` in the layout worker the first time a word is looked up (the right-click menu opens at once and fills its Synonyms submenu in when they arrive). Inflected words are looked up by a guessed base form ("ran" is not, "cats" is)

**Format**
- Alt Text (`altText`): the selected picture's description for screen readers, in a form over the document (`ui/textPopover.ts`); also on the picture's right-click menu

**Edit**
- Next / Previous Heading and Next / Previous Table (`jump`): the caret goes to the start of the next one, in the layout worker

**Tools**
- Screen Reader Mode (Mod+Alt+Z): see [Accessibility](architecture/accessibility.md)

**Slides** (a `.pptx` open in the slides editor; [slides.md](slides.md))
- Slide menu (`slides`): New, Duplicate, Delete and Hide Slide, Move Slide Up/Down, Layout (a list of the master's layouts), Reset Slide, Background… (solid, gradient or picture, for the slide or all), Theme… (colors, fonts, light or dark, built in or from another deck), Edit Master (also in View; master view, where the slide commands are disabled), Duplicate and Delete Shape, Arrange (front, forward, backward, back), Present from Beginning / Current Slide
- Insert: Text Box, Shape (a list of presets), Picture (a file), Table (a list of sizes), on the slide in hand
- View: Slide Sorter, Notes
- Undo, Redo, Cut, Copy, Paste, Select All; the toolbar's character and paragraph formatting (bold, italic, underline, strikethrough, font, size, colour, highlight, alignment, bullets, numbering, indent, line spacing) on the text being edited or all the text of the selected shapes
- Print and Download: a page per slide as a vector PDF, and the `.pptx`

**Playback** (audio or video open in the player; [Audio and video](architecture/media.md))
- Playback menu (`media`): Play/Pause, Back, Forward, Start, Mute, Slower, Faster, Normal Speed, Captions, Full Screen
- Edit › Copy Link to This Moment (`copyMomentLink`)
- File › New Audio Recording (`newRecording`)
- File › New Chat (`newChat`): a conversation with an AI model, in the chat panel, in the desktop app (docs/ai-chat.md)
- Window › Chat (`toggleChat`, ⌘⇧K): shows or hides the chat pane last used, in the desktop app (docs/ai-chat.md)
- Window › Chats (`toggleChats`): shows or hides the list of chats, in the desktop app
- Window › New Chat Pane (`newChatPane`): a new chat in a pane of its own, beside the chat pane last used, in the desktop app
- File › New Folder (`newFolder`, ⇧⌘N in the desktop app): a folder in the Files sidebar, in the folder of the row last picked
- File › New Project (`newProject`; also in the Files sidebar's right-click menus): as New Folder, with a Project.md in it from `AI/Project Template.md` or the built-in one, in the desktop app (docs/ai-chat.md, Projects)
- Audio menu (`audio`; a kept audio file): Edit Audio, Save (MP3 and other lossy files), Record, Delete, Trim to and Silence Selection, Label, Generate (Silence, Tone), Effects (Change Volume, Normalize, Fade In, Fade Out, Reverse, Speed and Pitch, Equalizer, Compressor, Take Noise Sample, Reduce Noise), Zoom In, Out, to Selection and to Whole File, Spectrogram; Undo, Redo, Cut, Copy, Paste and Select All while editing ([audio-editing.md](audio-editing.md))

## Still needs work

**Standard toolbar buttons that are disabled today**
- Picture (`insertImage`)

**File**
- Print is a PDF export: no page range or copies of our own, and it relies on the browser's PDF viewer

**Edit**
- Go To: only Page and Comment. Word's Section, Line, Bookmark, Footnote, Table, Graphic and Heading need the editor to know about them. Going to a page scrolls; it doesn't move the caret
- Find/Replace: no whole-word or regex options, no match count, and it searches body text only (not headers, footers, footnotes)
- Paste: only the HTML clipboard form (no RTF, no images); tables pasted into a cell are dropped

**View**
- Formatting Marks: no page-break or section-break line ("Page Break" between dots), no hidden-text or object-anchor marks, and no separate choice per kind (Word's Options ▸ View)
- Flow view: page and section breaks show as a dashed rule (or nothing, if turned off) rather than starting a new piece; headers, footers, columns and page numbers are hidden rather than shown as Word's draft view would
- Ruler

**Insert**
- Hyperlink: a link can't span paragraphs; no "Place in this document" (bookmarks), e-mail or new-document targets; no tooltip or hover cursor
- Section Breaks (next page, continuous), Footnote, Text Box
- Page Numbers: no inside or outside alignment, no chapter numbers, and the same number format throughout. Bookmark: not on Edit ▸ Go To's list, and a hyperlink can't point at one yet
- Horizontal Line, Code Block
- Date and Time

**Properties**
- Only Word documents (and the app's own saved copy) carry them: Download as ODT, HTML, Markdown, PDF or RTF leaves them out, and opening those doesn't read theirs
- No General or Contents tabs, no custom properties, and "Last saved by" isn't filled in yet

**Page Setup**
- No Layout tab (vertical alignment, different first page or odd/even headers, line numbers), no mirror margins or book fold, and no printer paper source or custom paper names

**Columns**
- Equal widths only (no Left/Right presets, no different widths or spacing per column)
- No balancing: a two-column section that ends part way down a page (before a continuous section) fills its first column to the bottom first, where Word evens the columns out
- Inserting a table always gives it the full page width; it narrows to fit a column when laid out, but its saved widths stay those of the page
- "Selected text" isn't an Apply to choice; "This point forward" is

**Format**
- Font: no underline styles beyond single and double (the pages draw only those), no outline, shadow, emboss or character scale, no East Asian font of its own
- Borders and Shading: on paragraphs only, not selected text, table cells or the page; single and double lines only (the pages draw only those); a shading has no pattern
- Tabs: no bar tabs (the pages don't draw them); the default stop can be read but not changed
- Bullets and Numbering: no picture bullets or a bullet's own font, level-by-level editing of an outline list
- Styles: no table or list styles, no "Automatically update", Modify doesn't offer a list
- Paragraph: no outline level, no tab stops button, no preview pane; the four Word "line and page breaks" extras (suppress line numbers, don't hyphenate) are missing
- Format Painter: no double-click to keep it on, and it paints only after a mouse selection (not shift+arrows)

**Table**
- Table Properties (disabled)
- Selecting cells by dragging highlights the text between them, not a rectangle of cells (Merge, and the row/column commands, still use the rectangle)
- Insert and delete rows/columns don't yet adjust vertically merged cells; Merge/Split refuse a table with no column grid or with rows that don't add up to it, and a column can't be inserted in a table that has no column grid
- Insert Table: not inside a table (it does nothing there, without saying why); no AutoFit options or header-row choice

**Tools**
- Track Changes, Options

**Spelling and Grammar**
- Check-as-you-type: red squiggles under misspelled words and green under grammar mistakes on the pages shown (the word being typed is marked once the caret leaves it). Right click a mark for suggestions, Ignore All / Ignore Rule and Add to Dictionary. "Check spelling as you type" and "Check grammar" in the dialog turn it off (kept in this browser). Not there: a status-bar spelling indicator, and marks in a PDF shown as pages
- No UK/CA/AU English variants, and no way to set a document's or selection's language by hand (the release has both); Korean has a dictionary but it is too heavily inflected to read here. Grammar is English only
- Grammar covers a short list of mistakes; it doesn't understand sentence structure (agreement beyond pronouns, tense, commas, passive voice)
- Options (Ignore ALL CAPS words, Ignore addresses, custom dictionary editing) and AutoCorrect aren't there; Word's Undo button isn't either
- Only the body is checked (including tables), not headers, footers or footnotes

**Other**
- Copy/Cut write the plain-text clipboard only, so copying inside the app loses formatting
