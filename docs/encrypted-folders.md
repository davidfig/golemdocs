# Encrypted documents and folders

Plan agreed 2026-11-22, revised the same day: encryption is turned on for a document or folder you already have, not made as a special
folder. Step 1 is built (see *Status*).

Any document or folder can be encrypted, and decrypted again. An encrypted document syncs like any other, but its file and name are encrypted
in the browser before they are saved or uploaded, with a key the person keeps in their password manager and the server never sees. Everything
in an encrypted folder is encrypted, and so is anything added to it later. Encrypted documents stay locked until the key is entered, and
unlock only for that session.

## What it protects against

**A breach of stored data:** a dump of D1 and R2, a leaked storage token, someone with read access to the buckets. They get blobs, no names
and nothing to guess against.

**Not against someone who can change the code the server sends.** The desktop and iOS apps load the live website, so whoever can deploy it
can ship a page that captures the key when it is pasted. The Cloudflare account and deploy access are the perimeter. Nor does it protect an
unlocked session on a device someone else is using.

What a breach still shows: the name of a folder that was encrypted (the person chose that; the names of what is inside it, subfolders
included, are sealed), which documents are encrypted and roughly how big they are (*Padding*), when each was created, saved and deleted, how
many versions history keeps, and the shape of the folder tree.

**Read, not write.** Someone who can also write to the storage can't read or forge an encrypted document, but can put back an older file
of the same document (a version, or the file as it was), or swap its versions: AES-GCM shows a file was made with the document's key, not
that it is the newest. Telling would need a record of the newest that the server can't change, which the browser doesn't have across
devices. Each document has its own key, so a file can't be passed off as another document's (except what
was made from a document, which has that document's key: below).

**Copies outside the app.** A vault folder in "Desktop & Documents" in iCloud (macOS) is uploaded under an unchanged path, so the check
before decrypting into it can't refuse it (`syncedService`); its question names that setting instead.

## Decisions

- **Encrypt what you have.** A document's menu has Encrypt… (Decrypt… once it is); so has a folder's. There is no special kind of folder to
  make. The File menu has the same for the open document, and Unlock… and Lock for the session.
- **Encrypting a folder** encrypts everything in it, subfolders included: their files, their names and their history. Anything saved,
  imported or moved into it afterwards is encrypted on the way in. The folder's own name stays readable.
- **Encrypting a document** seals its file and name, and reseals every version its history keeps, here and in the account, so no readable
  copy is left in either. Copies made before (downloads, the desktop vault, other devices) are not reached: the person is told.
- **Decrypting** does the same the other way, after asking: the server can read the document again.
- **Moving across the edge, in the app** (dragged, or Move…; `moveAcrossEncryption`, `encryption/ui.ts`): into an encrypted folder, what
  isn't encrypted is encrypted on the way; out of one into an ordinary place, it is decrypted, after asking ("Decrypt and move"), moved
  first and then decrypted (the server decrypts nothing inside an encrypted folder). A subfolder moved out is decrypted with everything in
  it. Cancel leaves it where it was. Moves made in the vault folder never decrypt (nobody is there to ask; see *Decrypted into the vault
  folder*).
- **The key's text is not kept.** Unlocking keeps only a key WebCrypto won't give back and a fingerprint (`PersonalKey.id`); setup
  returns the text once, to show. A script in the page can use an unlocked key, but not carry it off.
- **The key is random and the person keeps it.** A 256-bit **personal key**, generated in the browser, shown once to save in a password
  manager. The server never has it, so there is no passphrase to guess offline. It is never stored on a device either: it is pasted in to
  unlock, held in memory, and gone when the session ends. One key opens everything the person encrypted.
- **Each item carries its own key.** Every encrypted document, and every folder whose name is sealed, has a random **item key**, kept
  wrapped (AES-KW) by the personal key next to it: on the server for an account's, in IndexedDB for a guest's. Items move freely, between
  folders and into the account at sign-in, with nothing to convert. Changing the personal key rewraps item keys and re-encrypts nothing.
- **Lost key, lost documents.** No recovery and no reset. Setup does not finish until the key has been pasted back.
  Once everything a key encrypted is deleted for good, Trash included, encrypting sets up a new key (`knowOnlyKeys`, `session.ts`).
- **One key, never a second by accident.** New item keys are made only with a personal key known to be the person's (`verified`,
  `session.ts`): one made here, or one seen to open something they encrypted. Before a key is set up or first used to encrypt, what they
  have encrypted is asked of the account (`learnEncrypted`, `convert.ts`), not taken from the library as last listed; offline, setup is
  refused rather than risk a second key. A key typed in while nothing encrypted is known unlocks, but encrypts nothing until confirmed.
- **Locked until unlocked.** A locked encrypted document shows in its folder as "Encrypted document" with a padlock, a subfolder of an
  encrypted folder as "Encrypted folder"; opening either asks for the key. Unlocking opens everything that key encrypted. When a folder
  locks (Lock, the idle timer, a reload), the Files sidebar closes it and the folders inside it (`lockedOpen` in `folders.ts`): it would list
  only placeholders.
- **Unlocked only for the session.** A session ends when the page reloads, the tab closes or the app quits; on Lock; after 15 minutes with
  nothing done (to be set in Options). Locking saves the open encrypted document, closes it, and forgets every decrypted thing.
  An encrypted document that was open when the page reloaded asks for the key at once and opens again once unlocked (`openLocal`).
- **Signed in or not**, the same.
- **Encrypting ends sharing.** Encrypting a document removes its shares and public link (and a folder's, its folder shares and link), ends
  its room (which forgets the edits it kept), and deletes its thumbnail and search index, in the account and in this browser (with its
  memory image and merge base). Decrypting it later gives nobody access back.
- **Never shared, never in a room, never in the vault.** An encrypted document or folder cannot be shared or have a public link, and a share
  of an ordinary folder does not reach the encrypted ones in it. It never joins a room (two of the person's own devices editing it at once
  merge as offline edits do). It is left out of the desktop vault, whose guide for agents says so: a file the vault had for a document
  encrypted since is removed (an edit made to it there is saved into the document first, sealed), and a note, `<name> (encrypted).md`,
  stands in for each encrypted folder.
- **WebCrypto only.** No dependency.

## Decrypted into the vault folder, for a session

For working on an encrypted folder with ai on this computer. An unlocked encrypted folder (the one that was encrypted) has Decrypt into
vault folder… in its menu, in the desktop app only, while it has a vault folder (not a phone, whose vault is in iCloud Drive).

- **Refused where the vault folder syncs.** A vault inside iCloud Drive, Dropbox, OneDrive, Google Drive or Box (`syncedService`,
  `desktop/vaultLocation.ts`, from the path) would upload the readable files; the app says so and does nothing. macOS's Desktop & Documents
  in iCloud syncs `~/Documents` without changing its path, so the warning names that case too.
- **Asked first,** naming the risks: a vault in a synced folder, backups and search indexing (Time Machine, Spotlight) keeping copies while
  the files are there, and the ai app sending what it reads to its own servers.
- **For this session only** (`setDecryptedInVault`, `encryption/session.ts`, in memory). While it lasts, the vault's listing keeps that
  folder's tree with names opened (`withoutEncrypted`'s `shown`, `openNames`), its documents are written opened (`vaultHost.ts`), and what
  comes back is sealed with each document's key: a changed file, a new one (a new key, in the encrypted folder), a new folder (its own key
  and a sealed name), a rename (the name sealed). The server keeps refusing anything readable for these documents, so a bug can't change
  that. No copy is kept in this browser from the vault's side.
- **Moving in and out, in the vault.** An ordinary document moved into the folder is encrypted first, file, name and versions
  (`encryptAccountDocument`, or `encryptDocument` signed out), then moved. One moved out stays encrypted in the account (moving a file never
  decrypts anything on the server); its file stays in the vault where it was put while the folder's session lasts
  (`rememberInVault`/`documentInVault`, session.ts), and goes with the rest when it ends.
- **Taken out when it ends:** Stop decrypting in vault folder, Lock, or the idle timer (`endInVault` in `main.ts`, `desktop/vaultEnding.ts`, before the keys go) sync
  the vault while the folder is still decrypted into it, so a file changed or made just now reaches its document, encrypted; then the folder
  stops and the vault syncs again, which saves any change into its document, sealed, and removes every document's file (the same path as for
  a document encrypted since, `syncVault`).
- **Only what a document holds is ever removed** (`desktop/vaultRemoval.ts`, the one place for this rule; use it for anything else that takes
  readable files out of the vault). `removeSaved` removes a file only if a document is linked to it and it still says what that document was
  last given, read again right before. Every other file may be the only copy, so it stays, readable, and the person is told (`leftIn`):
  - `unsaved`: documents' files whose changes couldn't be saved (offline, refused, too large, still being written) and
    files not made documents yet. `putAway` tries these again.
  - `unsynced`: files the vault doesn't sync: kinds the app doesn't open (a `.zip`), and audio and video over 50 MB
    ([media.md](media.md)), which are not listed in Files until the folder is decrypted into the vault again. The shell doesn't list hidden names, so a
    folder that can't be removed with nothing listed in it is named as one that may hold hidden files; hidden files beside listed ones can't be told of
    (the question before decrypting says they stay).
- **The person is told in one dialog** (`showLeftInVault`), `unsaved` first, which is still there for someone who was away when the idle timer
  locked. It waits for any modal dialog to close and for 3 seconds without a key pressed, and holds the focus itself, so typing isn't taken for its
  buttons; it closes itself once nothing is left. The folders
  count as untold (`untold` in the vault's state, `SyncReport.left`) until it is closed (`VaultService.toldLeft`): a quit or a lock that took
  too long doesn't lose it, as each sync reports them again. A folder renamed just before Lock is reported under its old path too, and a
  document's file that can't be put away wherever it is (a folder renamed on disk leaves its documents in an ordinary one). Files left
  in another encrypted folder earlier are not told of again.
- **These syncs leave nothing for later** (`settle`): a file changed a moment ago that its document changed along with is not waited for, but merged or
  kept as an encrypted conflicted copy at once, and one written to meanwhile is tried again. What still can't be put away is
  named to the person (`encryption.vaultLeft`, or `vaultLeftSingle` for one in no folder that was decrypted into the vault; an ordinary sync
  names a file only once it was refused twice in a row, as a passing error goes by itself); when the vault can't sync within a minute, the folder is, as not checked (`encryption.vaultUnchecked`).
  Starting and any conversion sync the vault at once (`VaultService.syncAfterCurrent`).
- **Never a readable document from an encrypted folder's path:** a file under an encrypted folder that isn't decrypted into the vault is
  left out of the plan, so it is never uploaded as an ordinary document; one made there after the last sync is taken in, encrypted, the
  next time the folder is decrypted into the vault.
- **Nor a readable folder.** A sync goes on when `putAway` stops waiting for it, so the folder can be locked, or stopped, in the middle of one. The
  folders of the vault that the account doesn't have are compared with a listing taken at the end of the sync, by which the folder is hidden:
  nothing is made of a folder inside one that is (`mirrorFolders`, `encryptedPaths`). Both hosts' `folderFor` refuse as well: they never make a folder where
  a hidden encrypted one is (`refuseHidden`, `desktop/vaultEncrypted.ts`), and one in an encrypted folder, by the listing or by what the session has
  learned since (`EncryptedFolders`), is encrypted or, without the key, not made. It stays in the vault, and is made the next time the folder is
  decrypted into it. Up to 0.71.2 such folders became ordinary ones in an ordinary folder of the same name beside the encrypted one, their names
  readable in the account. Unlocking doesn't change those, as nothing tells them from folders the person made: they can be deleted (or encrypted) by
  hand. With both there, the vault's files go into the encrypted one (`folderNamed`).
- **Signing out and Clear Local Data** end it first, as Lock does (`vaultBeforeLeaving`, `main.ts`), while the session, the key and the vault's memory are
  still here; only then is the account signed out of. If that fails, the folders are decrypted into the vault again.
  - **Files that must stay** (they couldn't be saved or removed, the vault doesn't sync them, or they are held) are never deleted. They are named
    (`leaveReadable`), and the person cancels or goes on. Which they are is read from the vault's memory and the disk (`VaultService.readable`,
    `readableIn`), so it is known without the account too. If the check couldn't finish, the folder is named as well, as a file may have been moved
    out of it. If the folder can't be reached, those known to have been there are named.
  - **It can't get stuck:** putting away stops after a minute, each look after half a minute, and then the person is asked. Offline, signing out fails as it always
    did, and the folder stays decrypted. After Cancel it doesn't: what could be put away is.
  - **A guest's Clear Local Data** deletes their encrypted documents, so putting the files away would lose them for good. They stay, as every file in
    the vault does. What was typed last is saved and synced into them first (`intoVault`), and they are named as perhaps the only copies. At the next start they are held and asked about.
  - **One at a time** (`oneLeaving`): pressed again it is the same one, and Clear Local Data waits for Sign out, or the other way round.
  - **Nobody is asked anything** with no trace of an encrypted folder in the vault's memory.
  - **When nobody can be asked** (the server ended the sign-in, or the page is left to sign in), nothing is put away, as that takes the account and
    the key: it is as after a quit. A lock then says that it couldn't check the folder. Another account that signs in on this
    computer never gets the files: the vault stays the first one's (`wrongAccount`), by this computer's memory of it or by `.golemdocs/state.json`. A guest's vault goes to the account that signs
    in, with what is held in it (`watchOf`).
- **After a quit or a crash** the files are still there (the shell doesn't let the page finish first). The next start's sync, locked,
  removes the documents' files that were not changed, and tells the person of what stays (`SyncReport.left`, `VaultHooks.leftInVault`); a changed document is kept (not lost, not
  uploaded readable) until the key is entered, then saved and removed, and a document made just before is kept until the folder is
  decrypted into the vault again.
- **Held files** (`desktop/vaultHeld.ts`). While the app is closed after such an end, files can be moved out of the folder, or the folder
  renamed, so what is new in the vault may be the folder's. The next sync sees that the end was unclean, and then:
  - A new file that says the same as an encrypted document's last known file, which is gone from its place, is that document's: it is put
    away as such, without asking (never an empty file, as they all say the same).
  - Every other new file is held: not uploaded, not touched. What the account has readable already (a renamed ordinary document, a copy of
    one) is not. One question (`askAboutHeldUnasked`: it waits like the notice above, and until that one is closed, so never both; no file is in both) names the files as the disk
    shows them: ordinary documents, or encrypted into a folder (with the key; `VaultCloud.createIn`, remembered before the file is
    removed as below; in the copy of a shared folder by that copy's own sync, which remembers it with the held file, `made`), or Later. Later or Escape puts them off until the next start (`later`, the page load), which
    asks once more: nothing stays held without a question. They stay held over restarts, moved or copied, and can be
    answered at any time in File › Vault Folder, to which the save status links with their number. The dialog doesn't say Up to date meanwhile.
    More than a dozen are summed up by their top folder, each opening to its files. One that can't be encrypted stays held, with the reason
    told (`SyncReport.notEncrypted`), and counts as put off.
  - **What a held file says is not sent under another name:** a file with the same bytes as a held one, or as an encrypted document's file, is held
    too, even at an ordinary document's place. That document is then left as it is in the account, and is written to its place again if the
    file turns out to be the encrypted folder's.
  - **A held file that is gone** and is not found saying the same at one new place may have been moved and changed: every new file in that
    sync is held and asked about.
  - **An ordinary document whose file went missing as files came to be held** is not trashed while any that is asked about is (`keptBack`; not for one where a locked folder goes): one of them may be it,
    renamed and changed. Once they are answered, it goes as in any sync.
  - **What is an unclean end:** the vault's state had folders decrypted into it, and either another page load decrypted them (`run`, an id
    each page makes: a quit, a crash, a force quit, a reload, an update; also a state from 0.71.2, which has none), or they ended without the
    two syncs of `vaultEnding.ts` (`settled`: a lock while offline). A folder deleted from the account while it was decrypted here (`openIds`)
    ended well, unless a file of a deleted document is not at its place. The Mac sleeping is the same page load, so nothing is asked. `run` and
    the folders are saved before the first of their files is written.
  - **Encrypted elsewhere:** a folder that another device encrypts while this vault still has its files as ordinary ones is the same case without a
    quit. The first sync after goes by the memory of those files: where they were is guarded, whatever the folder is called by now, and if one
    is nowhere to be found (moved and changed), every new file is held and asked about. With all of them in place, nothing is held up.
- **Places an encrypted folder has, or had** (`guarded` in the vault's state), are remembered until nothing is left there: a folder left behind
  when the account's was renamed, or renamed on disk while the app was closed. No file in one is uploaded, and no folder made for it. Paths
  are compared as the disk compares them (accents in either Unicode form; case, unless the disk tells it apart). Files put there later are held
  and asked about. Those where a locked folder goes are only listed in the Vault Folder dialog, as they are taken in when the folder is
  next decrypted into the vault. A place is free again when the folder is decrypted for good, the account has an ordinary folder there, or a
  file in it is said to be an ordinary one. A new folder is not guarded only because a held file is in it.
- **Another vault folder, or none** (Change Folder…, Stop Syncing): folders decrypted into the old one are put away first, as at Lock. While
  a document of theirs is still readable there, the vault folder is not changed, and the person is told, each time they try. Offline, that goes by which of the files
  known of are still there; when the folder itself can't be reached, they are told so and may go on anyway (`leaveUnreachable`, which names those known of). When no other
  folder is picked, they are decrypted into it again.
- **Limits of holding:** text of an encrypted document that was changed first and then written over an ordinary document's file, with no copy of it held or in its
  place, is uploaded, as any edit of that file (a held file that takes an ordinary one's place and is changed, all while the app is closed, too); so is text pasted into one. A held file that leaves the vault folder and comes back changed after a sync is a new file. A copy
  of an encrypted document's file is asked about, not removed. The encrypted folder's subfolders are not made again for files encrypted into
  it from the question. A file held in the copy of a shared folder and then moved out of that copy is not known again. A folder
  encrypted and renamed on another device while this vault had none of its documents isn't recognised, so a file just put in it here is uploaded.
- **Limits:** a document encrypted on its own (not in an encrypted folder) is never decrypted into the vault; the folder scan doesn't see
  names starting with a dot, so a file named so in the folder is left on disk (the agent guide says to put none there). The page can't move or lock a file against
  other programs, so one written in the instant between the last read of a document's file and its removal is lost.

## Keys and formats (`@golemdocs/ops` `sealed.ts`, `client/src/encryption/crypto.ts`)

- **Personal key:** 32 random bytes, shown as `golem-key-1-` and Crockford base32 in groups of four, with a two-group checksum.
- **Item key:** 32 random bytes and a random 16-byte **key id**. Stored as `wrappedKey`: base64url of the key id followed by the AES-KW
  wrapping of the key (16 + 40 bytes, 75 characters). The wrong personal key fails AES-KW's integrity check: that is how a wrong key is told.
- **Subkeys** by HKDF (the key id as salt): one seals files, one seals names.
- **Envelope:** `GDE1`, the key id, a 12-byte nonce, then the AES-GCM ciphertext and tag; the magic and key id are the additional data. A
  sealed file or name says which key opens it, so the browser opens what it has without knowing where it came from.
- **Names:** `gde1.` and the envelope in base64url, padded to 32-byte steps.
- **Padding:** a file is padded to 4 KiB, then to the next of 16 steps per doubling.

## The server (`server/src/sealed.ts`)

- **Schema** (user database): `documents.encrypted` and `documents.wrapped_key`; `folders.encrypted` (its contents are encrypted) and
  `folders.wrapped_key` (its own name is sealed); the trash row keeps both of a document's; `versions.sealed` marks a version kept sealed.
- **What it checks:** an encrypted document's saves, names and versions must be sealed, a whole file with the document's own key (the key id
  in its header), and only its owner saves it; an ordinary document left in an encrypted folder (its folder's encryption cut short) takes
  no readable save, only `?encrypt=`; anything created in or moved into an encrypted
  folder must be encrypted (a document with its key; a folder with a sealed name and key). It never reads either.
- **Converting** a document is a save with `?encrypt=<wrappedKey>` (sealed bytes and name) or `?decrypt=1` (readable ones), and no
  checkpoint of what it replaces (that would keep a readable copy). Each kept version is replaced in place, sealed or opened
  (`PUT /api/documents/:id/versions/:version`), which keeps its number and name; `sealed` says which are done. The document goes first and
  its versions after. An encryption cut short is finished the next time the document is opened unlocked (`finishVersions`). A decryption cut
  short is not: the document is an ordinary one by then and its key is gone from the account, so the versions it didn't reach stay sealed for
  good, and can't be opened. Before the document is converted a failure changes nothing.
- **Converting** a folder is `PUT /api/folders/:id { encrypted }`; the browser then converts what is in it, from the page's listing. A
  document in that listing that is gone by then (deleted on another device or through the account before the listing caught up: no copy
  here and a 404 from the account) is left out (`DocumentGone` in `encryption/convert.ts`); any other failure stops the conversion.
- **The connector for AI apps** ([mcp-server.md](mcp-server.md)) leaves encrypted documents and folders out, and encrypting one deletes the text it keeps for searching.
- **It refuses** for encrypted documents and folders: shares, public links, folder shares, rooms, the search index, thumbnails.
- **Sizes:** a whole file, or a file sent in chunks (where only the first chunk shows the envelope), must be the size of a sealed file
  (`isSealedSize`, ops): the header and tag around a padded file, so readable bytes added after a sealed start are refused.
- **Restoring a version** makes a document of its document's kind only: a version not converted yet (a conversion cut short) is refused,
  sealed one for an ordinary document, readable one for an encrypted one.

## The browser

- **Storage** (`storage/local.ts`): an encrypted document's copy here is the sealed file and name, as in the account; `getSaved` opens it
  (or throws `LockedError`), `getSaved(id, { sealed: true })` reads it as stored, to upload. A save into an encrypted folder makes the
  document's key. Its local history is kept sealed. No thumbnail, undo steps, search index or edit journal is kept for it.
- **The cloud client** sends every name of an encrypted document or folder sealed, and a new one's `wrappedKey`.
- **The library** (`encryption/present.ts`) shows names opened while unlocked, placeholders with a padlock while locked. A listing opens them
  (`presentSealed`); a change shown at once between listings (a save, an upload that answered) goes through `presentNow`, which knows every
  name sealed or shown here already, so a stored (sealed) name never reaches the list.
- **Trash:** documents deleted from a folder before it was encrypted stay readable in the trash until they are deleted for good. After
  encrypting a folder, the app lists them (`readableTrashIn`, from each trashed document's `folderId`) and offers to delete them for good
  (`offerToPurgeTrash`, `ui.ts`).
- **Conversion** (`encryption/convert.ts`): a document's file, name and every version, here and in the account; a folder's subfolders and
  documents, one at a time, with progress. Conversions run one at a time (`exclusive`). A folder's encryption cut short is finished while
  unlocked, a moment after the library lists it (`finishEncrypting`, from `main.ts`); until then, uploads of what is left readable in it wait
  in this browser (`sendToCloud`, `library.ts`). What is open of it, in any pane, is saved and closed first and opened again after (`before`,
  `setEncryptionHost` in `main.ts`). Converting in the account takes seconds, and the copy here can still be saved or renamed meanwhile (another tab, or
  a conversion the page finishes by itself), so the converted copy is only written over the one it was made from (`store`). Otherwise the newer copy is
  turned as it is and stays to be sent, over the converted version rather than beside it (`basedOnConverted`). The copy is noted as encrypted as soon
  as the account's is, so one left behind (locked meanwhile, say) is sealed at the next unlock; one moved to this browser's trash is sealed there (`sealDeleted`).
- **Changed here and in the account:** a conversion says which version its text is based on, so the account refuses it (`ChangedElsewhere`), the rest of a
  folder goes on, and it can be converted once its upload has put the two together. In an encrypted folder the account takes no such upload, so there the
  account's own text is encrypted, and the copy here goes beside it as an encrypted conflicted copy.
- **Sealing checks, not shapes:** `sealFileWith` and `sealNameWith` keep something as it is only if it is sealed with that item's key and
  opens with it (while locked, if it names the key); a readable file starting `GDE1`, or a name starting `gde1.`, is sealed like any other.
- **A copy here from before a document was encrypted elsewhere** is still readable. The first list that says the document is encrypted marks the copy
  with the document's wrapped key (`SavedInfo.encryptedThere`, `noteEncryptedThere` in `local.ts`) and drops its thumbnail and search index. A marked
  copy is treated as encrypted everywhere: shown as locked, not opened, searched or uploaded while its key isn't open. At the next unlock it is sealed
  with that key, versions too (`sealAllLeft`, `library.ts`, called by `sealCopies`, `main.ts`), and stays as much in step with the account as it was. The
  mark goes last, so sealing that was cut short goes on at the next unlock. Nothing is deleted. Changes in it that the account hasn't got then go as an
  encrypted conflicted copy, or as a new encrypted document if the account's was deleted (its trash says that it was encrypted). Decrypted elsewhere
  before that, the copy is an ordinary one again.
- **Embeds** (`![[Note]]`, `client/src/encryption/embeds.ts`). What an embed shows is content of the note it is in: it is in that note's file and versions,
  thumbnail, search index, exports and room. So in a note that is not encrypted, an embed of an encrypted document (a note, a part of one, a picture,
  a drawing) is only its link, locked or unlocked, and its Markdown stays as written. In an encrypted note it is shown, and is sealed and closed with it.
  - The layout worker says which document asks (`embed`, `protocol.ts`) and the page decides (`worker.embeds`, `EmbedAccess`). A title that isn't found
    while names are hidden may be a hidden one, in a note of the person's own: the link says what was written, never more.
  - What counts is what is **in** the open note, not what it was given: the text can also come from its file, from the room (an older page seeded
    it) or from Undo. `OpenDocument.hideEmbeds` (`layoutWorker.ts`) looks at the resolved embeds in the document, and asks about each, when what is
    encrypted or locked changes (`guardEmbeds`), as it opens, after others' edits, after Undo and Redo, and before every save. Nothing is asked while
    nothing is encrypted, or in a note without embeds.
  - One that may not be shown becomes its link **as edits** (`nextEmbedSwap`, `formats/embedSwap.ts`): the wrapper or picture goes, the link comes. They
    are sent to the room like any others, and disturb neither the caret nor what is typed meanwhile. Several devices may do it at the same moment: the one
    whose edit comes second finds nothing to remove, and adds no link (`swap`, `CollabClient.commit`), however slow the line, and with edits of its own still on their way. Undo doesn't take it back, and drops the steps
    that were made inside the note that went (`History.bound`, set by `bindEmbeds` as a room is joined, before each change from it, and as blocks go in). A viewer's page does it for its own copy only.
  - A note whose file showed it is then saved, and its new thumbnail sent, at once (`embedsHidden`, `main.ts`). One whose file never did is not marked as edited.
  - An embedded note's own embeds are links, except the pictures its file kept: those are asked about too, from that note's folder (`within`), as is a
    stored note made into a PDF (`exportCopy`'s `guarded`).
  - A note that is decrypted while something it shows stays encrypted: what is uploaded, and kept here, has the link (`readableCopies.clean`, `withheldCopy`).
    Decrypting a folder does the same for what isn't decrypted yet at that moment. Its earlier versions are cleaned the same way, here and in the account
    (`withoutHidden`, `library.ts`). The account's are made ready before anything is changed: if the note or one of them can't be read (`Unreadable`:
    its sealed bytes don't open with its key, or what is in them is damaged), it says which and all of it stays encrypted, and the rest of a folder is
    decrypted all the same, with every one that couldn't be named at the end (`convertEach`). A failure that says nothing about the file (a version from a newer app, the
    worker's own error: `NotConverted`) keeps it encrypted too, and the rest goes on, but it is told as it is; one that isn't about the document (no connection, locked)
    stops the folder there, still naming those before it: only a damaged version is to be deleted (`DamagedFile`). A version kept here that can't be read stays
    sealed. Only a Markdown note is looked into (`wdocLens`): a damaged file of another kind keeps nothing back.
  - **A stored file may still show what is encrypted by now**, so nothing readable is made or sent from one as it is. Every upload of an ordinary copy
    (`sendable`, `library.ts`), what the vault sync sends (`vaultHost.ts`), a live update of a document that isn't open, and an account version opened as a new document go
    through `readableCopies.toSend`: the links go in, or, when that can't be done, the copy stays here unsent and is said to be (`encryption/cleaning.ts`: `Unsendable`, which `UploadQueue` keeps in `failures`,
    for the button and the lists of files). One that may only have been unlucky (the worker failed, or took minutes: `inGoodTime`) is tried again by itself; a damaged one with the next save
    or Try Again. It goes as it is only if nothing is encrypted, by a list the account just gave. A slow one steps aside after a few seconds, so the other uploads go on
    (`UploadQueue.stepAside`). A copy that has waited to be sent
    (`LATE_MS`), or that the account refused, may be from before something was encrypted elsewhere, so the account's list is asked for first, if the note shows any embed.
    The note's thumbnail shows the same, so when something was taken out it isn't sent, the one kept here goes, and the account's is replaced by a blank page
    (`blankThumbnail`: the server can replace a thumbnail, not delete one) until the note is next opened. What was sent, not the copy here, is what is compared with the account's file when an answer was lost.
    New copies kept here ("(conflicted copy)", an opened version) are cleaned as they are made too, as far as is known then (`withoutWithheld`, `main.ts`).
  - **Hiding is not an edit.** Files of one note are compared to merge them (`mergeStored`, `mergeSince`), and one may show an embed that another has as its link:
    the same embeds are hidden in all of them first (`hiddenAlike`, `readableCopies.alike`, `collapseAlike`), or both sides would seem to have changed the same place.
  - Decrypted, a document is shown again in a note the next time that note is opened from its file. A note opened from a shared room has what the room has,
    which is the link, until the room ends (half a minute after the last person left).
  - **What stays until later.** Another device learns that something was encrypted when its list of documents next refreshes, which an idle one doesn't do by
    itself: until then a note open there shows it. A note that isn't open keeps what its file and thumbnail held until it is next opened.
    The earlier versions of a note that was never encrypted, here and in the account, keep it too, and undo steps kept on this device ([undo-history.md](undo-history.md)) may.
  - Following the link of an embed that isn't found while locked asks for the key first (`openDocumentLink`). Any other link offers to make the document.
  - **Someone else's note** shared with the person takes nothing from their own documents, encrypted or not: the text would go to its owner with the next
    edit. The page opens it as `theirs` (`protocol.ts`), so its embeds aren't looked up (`showEmbeds`): what its owner's file shows stays, any other is a
    link, and nothing of it is hidden for what the person has encrypted. `EmbedAccess.ask` answers nothing for one either, live links pasted in it included.
- **Live blocks** ([live-blocks.md](live-blocks.md)). A block's result is content of its document too, so one in a document that isn't encrypted takes nothing
  from an encrypted one, locked or unlocked, open or closed: no part, value, picture, PDF, name in a list, or formula's value from another workbook. A block in an
  encrypted document may show either kind.
  - The keeper refuses (`lookup`, `live/keeper.ts`): an encrypted source is handed out only as `encrypted`, without its name or bytes. The block's problem is
    `live.error.encrypted`, which doesn't name it. A folder's list, count or timeline leaves encrypted notes out; a script reads folders without them, and
    has no result when it asks for one of them (`RunOptions.encrypted`).
  - What the block held goes at that update: `…` takes its place, with the stamp `withheld`, so it is written once and filled again after decryption
    (a picture in a drawing or a PDF keeps its box, a workbook's cells and formula values from another workbook become `…` and `#REF!`).
  - **When something is newly encrypted**, here or on another device, `TakeOut` (`encryption/takeOut.ts`, told of every listing by the library subscriber in
    `main.ts`) has it taken out once on each device: `LiveKeeper.hide` updates every ordinary document that shows it, directly or through others, each after
    those it shows, and deletes their thumbnails here and in the account first (a new one is sent once the document is next opened). What couldn't be done (offline, a document being typed in) is tried again,
    and at the next start. What was done is remembered (hashes of ids, `golem.encrypted` in browser storage, for one account and deleted at sign-out), so listing, locking and unlocking ask for nothing.
    Signing out or changing account ends it (`TakeOut.end`, `still`): nothing more is read or written for the account before. A document others are editing together
    can't be written meanwhile (the server refuses), so it is tried again for as long as they do, up to half an hour apart.
  - **Someone a note is shared with** who has it open alone keeps what is on screen there, and each save there sends the whole document, so the text goes back into the account. The owner's app
    takes it out again as it hears of that save (`LiveKeeper.savedByOthers`, for documents the account lists as last saved by someone else), and keeps what they wrote. While they go on typing,
    each save puts it back moments later, so it is in the account most of that time; it is gone for good once they stop and one of the owner's devices has seen the last save. While no device of the owner's is open, it stays until one is.
  - **Not knowing never counts as nothing to take out.** Documents the search index can't tell about (over 6 MB, or their index is missing, failed or out of
    date: `SearchLibrary.unlistedLive`) are read themselves, if their name is of a kind that can hold a live block (`live/hosts.ts`, a list of what can't: pictures, sound, slides, archives and the like; an ending that isn't known, as in “Notes for J.Smith”, counts as one that can).
    They are read one after another, after the documents the index knows of and without holding anything else up, each once for each version of it on a device.
    So a device's first look downloads every such text document, workbook, drawing and PDF over 6 MB once, if anything is encrypted. One that can't be read as what it is (a damaged file)
    holds up no other: it is read at most three times, and again at the next start; its own text isn't sent meanwhile. A document saved a moment ago is looked at like any other. A list of the folder something was
    moved out of is looked at for its name.
  - **A block that names it by where it was** (`Work/Secret.md`, once it was dragged into an encrypted folder: it is encrypted first, then moved) is known to mean it
    by `TakeOut.named`, which keeps the names and places (hashes) a document had, locked or unlocked. A block naming a folder no such document was in means another, which is gone, and keeps its text.
    Links and blocks follow a move as always (`linkRename.ts`), but an encrypted folder's name is never written in a readable document: a link there becomes the plain name if that finds the document,
    else it stays as it was. Nor is an encrypted document's new name: renamed, links to it in readable documents stay as they were. (Links *in* encrypted documents follow no move or rename: they aren't in the search index,
    which is how a document's links are known.) What is to be taken out just
    after a move waits for the links to be written, 20 seconds at most (`blocks` in `main.ts`).
  - Copies on their way to the account go through `readableCopies.toSend`, as for embeds: `LiveKeeper.withoutEncrypted` takes out what their blocks hold, by looking at the
    bytes being sent, a new file from the vault too. Nothing else in them is brought up to date (`LiveOptions.sending`), and only something taken out blanks the
    thumbnail. So does an ordinary document read as a source, which may not have been updated yet.
  - **While the source is locked** its name isn't shown, but a title this device knew it by is still recognized (`TakeOut.named`: hashes, of titles ordinary
    documents name across loads, of every other only while the page is open), so the text is taken out there too. A title that says a folder (`/Old trips/Secret.md`) is of that document only
    if it was known there: another document of the name, gone from there, isn't it. A title it never knew is treated as one whose document was deleted: the block
    keeps its last result, a pasted one too, until a device that knows better sees it, since that text may be all there is of it. A live PDF copy made before its document was encrypted stays as it was. Earlier versions keep what they had.
  - **Pages.** What an ordinary page shows by an embed, a formula or a script's result is made for it as for an ordinary document: nothing of an encrypted one, directly or through a note
    that shows or embeds it (`produce` with `ordinary`, `readFor`). A script on it that reads an encrypted document by name still can, on the owner's own screen, and then nothing is kept for readers.
    When something is newly encrypted, the results kept for readers of each page that showed it are deleted (`clearPageResults`), through any mix of live blocks and plain embeds between them
    (`LiveKeeper.embedsLeadTo` reads the notes, since the index doesn't list embeds), and a page that is open is shown again and kept as it is then. Results made before the encryption
    are looked at the same way before they are sent (`TakeOut.turn`), and never sent if a note can't be read. What a page without scripts shows is told from its source in the search index
    (`addressesIn`, `pages/trust.ts`); only one with scripts costs a request, once for each time something is newly encrypted.
  - **What isn't covered.** Ordinary documents that show each other in a circle with an encrypted one among them keep “…” in those blocks, even for the ordinary parts, until the circle is broken or the document is
    decrypted: none can be made clean before the others are. A closed note that *embeds* the document (not a live block) keeps its text in its file until it is opened (*Embeds*, above), and so does a Word or other document
    showing that note live.
- **What can't be told yet** (`untold`, `present.ts`): with no list kept from before, a copy that came from the account shows a neutral name until the
  account answers (and isn't offered to be renamed). If the account is out of reach, or hasn't answered in 10 seconds (`ASKING_MS`, `libraryStore.ts`), it shows as locked, but only for someone known here to encrypt anything; anyone else sees
  their documents. A document encrypted elsewhere since the list this browser last saw can't be known until the next list.
- **Locking** first does what needs the keys (`onBeforeLock`: saving what is open, ending folders' time in the vault, and up to 5 seconds for a chat's
  reply to stop); names still show until that is done. Then the keys go, and everything hides at once (`onSessionChange`, `main.ts`), without waiting for the account: `LibraryStore.lock` shows the documents and folders it has
  as locked (a folder keeps its stored name in `Folder.sealedName`), the trash too, and the names Go Back kept are forgotten. Every encrypted document
  open in any pane is saved before the keys go, then closed; one that couldn't be saved stays open rather than lose its text. An encrypted chat's
  reply still coming is stopped and saved, and the chat put away. A document whose room ends (as encrypting it elsewhere does) asks for the list right away.
- **A write is only good for the form the copy had when it was made ready.** Sealing takes a while, so a copy can be sealed, opened or given another
  key while a save of it is on its way, and `updatedAt` doesn't tell (sealing keeps it). `sealed` (`local.ts`) says which form it saw, and `commit`
  writes nothing over a copy in another: the save is made ready again from what it was given. `rebaseSaved`, a kept version, its name, a synced base
  and a search index check the same. Before 0.71.3 such a save left a copy marked encrypted with a readable file and name, which nothing could
  open: `isTorn` knows it by its name (`mayBeTorn`, once it was renamed, by its size, which no sealed file has). It opens as it is once its key is open, is sealed again at the next unlock, and is never sent as it is.
- **Edits kept for the next start** ([edit-journal.md](edit-journal.md)) are readable text. An encrypted document keeps none. One open here when it turns out to be encrypted
  is saved until all of it is, then its journal goes and, while locked, it closes (`endJournal`, `main.ts`). One left by a page that went away is sealed at
  the next unlock with the document's key (`sealJournals`, `editJournal.ts`), and goes back in when the document is opened.
- **This browser's trash**: a marked or damaged (`isTorn`) copy in it is sealed there at the next unlock (`sealTrashed`, `local.ts`).
- **A readable copy of a document encrypted elsewhere** that has changes of its own (another device, offline) is encrypted here with a key
  of its own and sent as an encrypted conflicted copy (`keepEncrypted`, `library.ts`); while locked it stays here, unsent.
- **A document made from a version** of an encrypted one is encrypted too, with the same item key and in the same folder, whether the account
  makes it (`restore`, `documents.ts`) or this browser does (`openVersion` and `besideEncrypted`, `main.ts`, which looks at the account's list first; one
  encrypted on another device is not known to be while the account can't be reached).
- **A file made from an open encrypted document** is encrypted the same way, beside it (`besideOpen`, `main.ts`): its live PDF copy, the document
  made from a book, the picture or drawing made from its pages (`OpenDocument.newKey` until its first save), a sound saved as a FLAC and its
  captions, a picture or drawing put in a note. Anything new that saves a file made from the open document must do so too. A live PDF copy made
  while the document was still readable stays readable, and is no longer updated (`exportPdf`).
- **Download All** (`downloadAll`, `main.ts`) puts encrypted documents in the ZIP as readable files, so it asks first whenever there are any, locked or
  not (a readable document still in an encrypted folder counts as one: its folders' names are hidden), then asks for the key once if some are locked. Those left out, or still locked, are counted, never named (`storage/archiveGather.ts`). (Download of
  the one open document doesn't ask: that is what was asked for.)
- **An older version never replaces a newer copy** (`notOlder`, `local.ts`, checked in the transaction that writes): a download that was on its
  way while the document was encrypted here would put a readable copy back over the sealed one.
- **An encrypted copy of a document decrypted elsewhere** becomes an ordinary one when the account's version comes in (`turnedThere`,
  `library.ts`), with the versions kept here opened too (`versionsFollow`, which seals them the other way round), or its next save would go to the account sealed. A name given here that the account
  hasn't got (`nameUnsent`) stays, sealed or opened to go with the version (`unsentName`, `local.ts`), either way round. While
  locked, the encrypted copy stays as it is until its key is open: its versions could not be opened later, with nothing keeping the key. With only
  a newer personal key open, the account's version is taken, and each version kept here that the copy's own key sealed keeps that key, wrapped
  (`LocalVersion.wrappedKey`, written in the same transaction as the copy): Version History asks for the earlier key to open one. Such a key
  doesn't count as something the person has encrypted (`versionKeys`, `session.ts`), so nobody is asked for a retired key to go on, and
  entering it there opens those versions only (`unlockVersions`): the session is not unlocked by it, and nothing new is sealed with it. A name given
  here under the earlier key is lost: the account's stays. A page that has not heard of the decryption and sends a sealed name is refused
  (409, `sealed`) and sends it readable (`renameCloudDocument`). Changes made here meanwhile go into the ordinary document: the refused
  upload makes the copy an ordinary one (`followDecrypted`) and merges from the last version both had, which an encrypted copy keeps sealed.

## Status

**Step 1, built 2026-11-22** (branch `worktree-encrypted-folders`): everything above, signed in or not, except what follows.

- Code: `client/src/encryption/` (`crypto.ts`, `session.ts`, `present.ts`, `convert.ts`, `ui.ts`), `storage/local.ts`, `cloud.ts`,
  `library.ts`, `folderOps.ts`, the Files pane and File › Open; `server/src/sealed.ts`, `documents.ts`, `folders.ts`, `versions.ts`.
- Tests: `client/test/encryption.test.ts`, `client/test/encryptedFolders.test.ts`, `client/test/encryptionKeys.test.ts`, `client/test/lockedNames.test.ts`, `client/test/sealingRaces.test.ts`, `client/test/vaultEncrypted.test.ts`, `client/test/vaultLocked.test.ts`, `client/test/embedAccess.test.ts`, `client/test/layoutWorker.embeds.test.ts`, `client/test/embedSwap.test.ts`, `client/test/vaultLocation.test.ts`, `server/test/encryption.test.ts`, `e2e/shell/vault-decrypt.spec.ts`, `e2e/shell/vault-sign-out.spec.ts`,
  `e2e/collab/encrypted-folders.spec.ts`, `e2e/collab/locked-names.spec.ts`, `e2e/collab/encrypted-embeds.spec.ts`, `e2e/shell/locked-media.spec.ts`, `e2e/accessibility/encrypted-folders.spec.ts`.

**Not done yet:** large documents are sealed whole and then chunked, so every save sends every chunk (deterministic encrypted chunks
fix this); the idle time is not in Options;
the faster autosave; search of unlocked documents in memory; changing the personal key; an interrupted decryption leaves the versions it
didn't reach sealed in the account with no key to open them (see *Converting*); links
between documents and live blocks are not rewritten inside encrypted documents. Whether a password manager offers to save the key from the
setup dialog's hidden field needs checking by hand.
