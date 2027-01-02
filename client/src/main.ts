import './style.css';
import { clock, followPageTasks, pageTask, pageTasksWithin } from './pageTasks.ts';
import { installAutomation } from './automation.ts';
import warAndPeaceUrl from '../../scripts/war-and-peace.txt?url';
import { replacementFor } from '@golemdocs/editor/pattern';
import { deskColor, onThemeChange, pagesDark, rereadTheme } from './ui/theme.ts';
import { OpenClock, openTimes } from './openTimes.ts';
import { FrameMonitor, debugFlags, onDebugFlagsChange } from './debug.ts';
import { currentUser, forgetLapsedAccount, lapsedAccount, remembered, signOut as signOutOfCloud, type User } from './auth.ts';
import { createChromeHost } from './chromeHost.ts';
import { CloudError, createInSharedFolder, deleteDocuments, downloadCloudVersion, downloadDocument, downloadIndex, folderViewUrl, giveDocument, listCloudVersions, listDocuments, listFolders, listShared, listSharedFolders, listTrash, downloadTrashed, nameCloudVersion, purgeTrash, restoreFromTrash, saveChunked, saveCloudVersion, saveDocument, sharedFolderTree, uploadThumbnail, type CloudDocument, type SharedFolder, type SharedFolderDocument } from './cloud.ts';
import { CHUNK_MIN_FILE, chunkBytes } from './storage/chunker.ts';
import { archiveFiles, zipDocuments, type ArchiveDoc } from './storage/archive.ts';
import { gatherDocuments, isEncryptedEntry as isEncryptedInArchive, keptFolderNames, whileWanted, type Gathered, type GatheredDocument } from './storage/archiveGather.ts';
import { ConvertWorker, startConvertWorker } from './desktop/convertClient.ts';
import { EditJournal, hasJournal, holdPage, journalDocuments, journalsSupported, letPageGo, otherPages, pageId, planRecovery, readJournals, readSealedJournals, removeJournal, removeJournals, sealJournals, type RecoveryPlan } from './storage/editJournal.ts';
import { droppedFromFiles, pickedFolder, takeDropped, type Dropped } from './storage/droppedFiles.ts';
import { incomingBridge, watchIncoming } from './desktop/incoming.ts';
import { importFiles, readZipFiles, sameBytes, type ZipContents } from './storage/zipImport.ts';
import { changesKept, changesKeptSince } from './formats/changesKept.ts';
import { isCfb } from './formats/cfb.ts';
import { showProgress, showProgressLate } from './ui/progressToast.ts';
import { nameList } from './ui/nameList.ts';
import { SEAM_HIDE_CURSOR, SEAM_SHOW_CURSOR } from './ui/cursors.ts';
import { edgeSpeed, scrollDragsAtEdges } from './ui/edgeScroll.ts';
import { blankSource, lastNewKind, rememberOpenedKind } from './ui/newKinds.ts';
import { navGo, navTargets } from './navHistory.ts';
import { addressDoc, builtInPageAt, lastDoc, noteAddressDoc, paneDoc, rememberLastDoc, rememberPaneDoc, setUrl, wantedDoc } from './address.ts';
import { DiaryOpener, diaryPattern, findDiaryEntry, earlyEntries, isDiaryFile, keepEarlyEntries, keepUnfiled, unfiledEntries, waitsWhereMade, type DiaryTurn, type Early } from './diary.ts';
import { askDiaryPattern, showHeldText } from './ui/diaryDialog.ts';
import { adoptGuestFolders, createFolder, folderAtPath, moveEntries, removeFolderTree, renameEntry, setLinkKeeper, updateFolder } from './folderOps.ts';
import { blocksCleaned, cleanedToSend, inGoodTime } from './encryption/cleaning.ts';
import { TakeOut } from './encryption/takeOut.ts';
import { titleHash } from './live/hiddenTitles.ts';
import { encryptedDocumentKey, foldersInVault, isEncryptedFolder, isSealedCopy, isUnlocked, knowKey, LockedError, onBeforeLock, onSessionChange, onVaultChange, opens, openSealedFile, openSealedName, setDecryptedInVault, touch as touchEncryption, knowVersionKey, openSealedText, sealTextWith } from './encryption/session.ts';
import { isSealed, isSealedName, isSealedSize } from '@golemdocs/ops';
import { crossesEncryption, ensureKey, setEncryptionHost, showUnlock, showUnlockVersion, askAboutHeld, askAboutHeldUnasked, type HeldFiles, leaveReadable, leaveUnreachable, showLeftInVault, type VaultNotice } from './encryption/ui.ts';
import { finishEncrypting, finishVersions, exclusive } from './encryption/convert.ts';
import { EmbedAccess, type EmbedHost } from './encryption/embeds.ts';
import { blankThumbnail, cloudAtLeast, conflictCopyName, copyStored, downloadHeard, downloadOnce, downloadWaitsUntil, downloadToOpen, STALLED_MS, keepAsConflictCopy, openFromCloud, prefetchFromCloud, uploadNewToCloud, uploadToCloud, type MergeHost, type NoteOf, DamagedFile, readableCopies, sealAllLeft } from './library.ts';
import { entryUpdates, foldersWithUnread, isUnreadVersion, lastSeenVersion, onOwnUpload, UnreadStore, updatesOf, wroteFromOutside } from './unread.ts';
import { MAX_SHOWN, RecentDocs, resolve as resolveRecent, type RecentIds } from './recentDocs.ts';
import {
  adoptGuestDocuments,
  releaseToGuest,
  clearAllSaved,
  deleteOwnedBy,
  deleteSaved,
  getSaved,
  getUndo,
  getSavedInfo, getSavedManifest,
  openInfo,
  dropThumbnail, getThumbnail, getImage, saveImage,
  listLocalFolders,
  listSaved,
  markSynced,
  saveFromCloud,
  saveSaved,
  setSavedName,
  getSavedName,
  saveThumbnail,
  deleteSearchIndexes,
  listSearchIndexes,
  listTrashedSaved,
  purgeTrashedSaved,
  getTrashedSaved,
  restoreTrashedSaved,
  trashSaved,
  putSearchIndex,
  setSavedConversation,
  type SavedInfo,
  addVersion,
  getSyncedBase,
  keepSyncedBase,
  keepVersion,
  nameVersion,
  saveFromCloudOver,
  saveSavedOver,
  setSavedUnsure,
} from './storage/local.ts';
import { folderContents, folderOf, folderPath, resolveFolder, type Folder } from './folders.ts';
import { isBuiltin } from './live/builtinAddress.ts';
import { UploadQueue } from './uploadQueue.ts';
import { LibraryStore } from './libraryStore.ts';
import { settingsProfile, stopSettingsSync, syncSettings, type SyncedKey } from './settingsSync.ts';
import { rereadDrawingOptions } from './ui/drawingOptions.ts';
import { fillsScreen, isFullScreen, onFillsScreenChange, onFullScreenChange, rereadFullScreenOptions, toggleFullScreen } from './ui/fullScreen.ts';
import { activeMode, modeName, modeValue, onModesChange, rereadModes, setModeValue } from './ui/modes.ts';
import { inTurn } from './moveTurns.ts';
import { inNameTurn, namesSettled, sendName as sendNameOf } from './names.ts';
import { FIRST_SAVE_MS, forgetCatalogue, forgetInCatalogue, hasUnsentChanges, hasUnsentEdits, isSharedWithMe, lastHeard, loadLocalLibrary, localCopies, putDocInCatalogue, sharedEntry, waitsForFirstSave, type LibraryEntry } from './sync.ts';
import { traced } from './quietRunner.ts';
import { capturePageThumbnail, drawPages, pictureLayout, readPage, textThumbnail } from './thumbnail.ts';
import { CommentsPanel, type CommentInfo } from './ui/commentsPanel.ts';
import { threadRoots } from './layout/commentMarks.ts';
import { CommentMarkers } from './ui/commentMarkers.ts';
import { CommentConnector, connectorPoints } from './ui/commentConnector.ts';
import { memoryCommentRecord, NO_COMMENT_RECORD, type CommentSeenSource } from './ui/commentUnread.ts';
import { loadView, saveView, type SavedView } from './viewMemory.ts';
import { BookReading, type ReadingPlace } from './reading.ts';
import { FilesPanel } from './ui/filesPanel.ts';
import { FlowMap } from './ui/flowMap.ts';
import { PagesPanel } from './ui/pagesPanel.ts';
import { OutlinePanel } from './ui/outlinePanel.ts';
import { FormLayer } from './ui/formLayer.ts';
import { PdfEditTools } from './ui/pdfEditTools.ts';
import { PdfTextLayer } from './ui/pdfTextLayer.ts';
import { PointerLayer } from './ui/pointerLayer.ts';
import { SelectionHandles, type HandleEnd } from './ui/selectionHandles.ts';
import { PictureFrame } from './ui/pictureFrame.ts';
import { showPopupMenu, type PopupItem } from './ui/popupMenu.ts';
import { inCaseOf, synonymsOf } from './spelling/thesaurus.ts';
import { DetourBar } from './ui/detourBar.ts';
import { showFolderShareDialog, showShareDialog } from './ui/shareDialog.ts';
import { showSignInDialog } from './ui/signIn.ts';
import { loadSite, site, siteUnknown } from './site.ts';
import { checkoutUrl, fetchSubscription, planState, portalUrl, sellsSubscriptions, SubscriptionError, waitForSubscription, type Subscription } from './subscription.ts';
import { Dashboard, type DashboardState } from './ui/dashboard.ts';
import { opensFromCloud } from './ui/dashboardFormat.ts';
import { narrow, showChoice, showConfirm, showDialog } from './ui/popup.ts';
import { uniqueName } from './storage/uniqueName.ts';
import { askToRun, pickScript, showScriptsDialog } from './ui/scriptDialogs.ts';
import { ScriptsApp } from './scripts/app.ts';
import { buttonScript } from './live/scriptAddress.ts';
import { scriptState } from './scripts/state.ts';
import { fetchForScript } from '@golemdocs/script/fetch';
import { NewVersionNotice } from './ui/newVersionNotice.ts';
import { isChunkOfOldBuild, updateToOffer } from './buildCheck.ts';
import { UpdateNotice } from './ui/updateNotice.ts';
import { SharedDeviceNotice } from './ui/sharedDeviceNotice.ts';
import { SignInExpiredNotice } from './ui/signInExpiredNotice.ts';
import { ChangedSinceNotice } from './ui/changedSinceNotice.ts';
import { WatchBanner } from './ui/watchBanner.ts';
import { IndexWorker } from './search/indexClient.ts';
import { SearchLibrary, type SearchHit } from './search/searchLibrary.ts';
import { searchableDocuments, searchableEntry, type SourceDeps } from './search/sources.ts';
import { SearchPanel } from './ui/searchPanel.ts';
import { countText, embedTitle, liveTitle, parseTagAddress } from '@golemdocs/docx';
import { LoadingScreen } from './ui/loadingScreen.ts';
import { savedViewMode, saveViewMode } from './ui/viewMode.ts';
import { NothingOpenScreen } from './ui/nothingOpen.ts';
import { TextPopover } from './ui/textPopover.ts';
import { showToast, type ToastKind } from './ui/toast.ts';
import { arrangeGrid, arrangePages, joinedBand, nearestPage, onSeam, shownBottom, shownTop } from './document/arrange.ts';
import { LayoutClient, type PictureState } from './layout/layoutClient.ts';
import { nearRange } from './webgl/pageShelf.ts';
import { MAX_SHARED_TEXT_BYTES } from '@golemdocs/ops/textOps';
import { FONT_BASE, selectionKey, type DocumentSource, type LayoutUpdate, type ReviewSummary, type RoomOptions, type RoomState, type SelectionUpdate, type SpellIssue, type WireCommand } from './layout/protocol.ts';
import { ImageRenderer } from './webgl/shapes/imageRenderer.ts';
import { AtlasLibrary } from './webgl/text/gpuFace.ts';
import { CSS_PX_PER_POINT, type Camera } from './view/camera.ts';
import { onScrollPastEndChange, rereadScrollPastEnd, scrollPastEndOn } from './ui/scrollOptions.ts';
import { flowOptions, lineCharacters, onFlowOptionsChange, rereadFlowOptions, setFlowOption, typewriterFraction } from './ui/flowOptions.ts';
import { GpuPage } from './webgl/gpuPage.ts';
import { PageRenderer, type FrameStats, type PaneOrigin } from './webgl/pageRenderer.ts';
import { getLocale, initLocale, t, type MessageKey } from './i18n/index.ts';
import { convertLosesContent, switchedNoticeKey } from './formats/convertNotice.ts';
import { FindDialog } from './ui/findDialog.ts';
import { SpellDialog } from './ui/spellDialog.ts';
import { autoCorrectOptions, autoCorrectReplacements, onAutoCorrect, rereadAutoCorrect } from './ui/autoCorrect.ts';
import { autoFormatOn, onAutoFormat, rereadAutoFormat } from './ui/autoFormat.ts';
import { SpellMenu } from './ui/spellMenu.ts';
import { ThesaurusDialog } from './ui/thesaurusDialog.ts';
import { loadIgnored, saveIgnored, withIgnored } from './spelling/ignored.ts';
import { makeDocumentPane } from './session/documentPaneDom.ts';
import { DocumentSession, noDocument, type EditedPicture, type Jump, type Making, type OpenAsk, type OpenDocument, type Overtaken, type SharedState, type TypedEarly } from './session/documentSession.ts';
import { showColumnsDialog } from './ui/columnsDialog.ts';
import { showParagraphDialog } from './ui/paragraphDialog.ts';
import { showPageSetupDialog } from './ui/pageSetupDialog.ts';
import { readClipboard, writeClipboardRich, type Clipboard } from './ui/clipboard.ts';
import { clipboardLiveLink } from './live/liveMarks.ts';
import { showPasteSpecialDialog } from './ui/pasteSpecialDialog.ts';
import { TypeAhead } from './ui/typeAhead.ts';
import { matches } from './ui/shortcuts.ts';
import { attachTextInput, editKey, focusTextInput, isDocumentField, type EditKey } from './ui/textInput.ts';
import { cleanDocumentName, isXmlName, renamedFileName, retitledFileName, savedFileName } from './documentName.ts';
import { splitExtension } from './ui/fileIcons.ts';
import { PropertiesDialog } from './ui/propertiesDialog.ts';
import { TrashActions } from './ui/trashActions.ts';
import { heldCount, VaultDialog } from './ui/vaultDialog.ts';
import { copyText, desktopBridge, desktopUpdater, isDesktopApp, linkBridge, openExternal } from './desktop/bridge.ts';
import { printPdf } from './ui/printPdf.ts';
import { forgetTexts, vaultMemory } from './desktop/vaultMemory.ts';
import { findInManifest, folderName, headingsAbove, makeLink, parseLink, pathInVault, revealPath, sectionHeadings, shownText, vaultMatches } from './desktop/vaultLink.ts';
import { saveFile } from './ui/saveFile.ts';
import { putAway } from './desktop/vaultEnding.ts';
import { VaultService } from './desktop/vaultService.ts';
import { excludedFolders, keepsCopy, setExcludedFolders, setKeepsCopy } from './desktop/vaultShared.ts';
import { UpdateService } from './desktop/updateService.ts';
import { describeEdit, EditTimes, SLOW_EDIT_MS } from './editTimes.ts';
import { AUTO_UPDATE_TICK_MS, autoUpdateMinutes, autoUpdateTick, storeLastUpdate, storedLastUpdate, watchActivity, type AutoUpdateHost } from './desktop/autoUpdate.ts';
import { UpdateDialog } from './ui/updateDialog.ts';
import { VersionHistoryDialog } from './ui/versionHistoryDialog.ts';
import { TrashStore, type TrashDeps, type TrashItem } from './trash.ts';
import { TRASH_MS } from '@golemdocs/ops';
import { deviceVersionBytes, restoreFromAccount, restoredName, type HistoryEntry, type HistoryTarget } from './history.ts';
import { WordCountDialog } from './ui/wordCountDialog.ts';
import { DocumentWords, periodWords, type WordPlace } from './wordHistory.ts';
import { browserWordStore } from './storage/wordStore.ts';
import { footerWordPeriod, onFooterWordPeriodChange, rereadFooterWordPeriod } from './ui/footerWords.ts';
import { showOptions } from './ui/optionsDialog.ts';
import { Footer } from './ui/footer.ts';
import { Ruler } from './ui/ruler.ts';
import { showSplitDialog, showTableDialog } from './ui/tableDialog.ts';
import { CropLayer } from './ui/cropLayer.ts';
import { DrawLayer, isDrawTool } from './ui/drawLayer.ts';
import type { VectorSession } from './ui/vectorSession.ts';
import { askDropChoice } from './ui/dropChoice.ts';
import { askDuplicate } from './ui/duplicateDialog.ts';
import type { DocumentEngine } from './documentEngine.ts';
import { TextEditor } from './textEditor/handle.ts';
import { SheetEditor } from './sheet/handle.ts';
import type { AudioEditor } from './media/edit/audioEditor.ts';
import { MediaViewer, spokenTime, type CaptionTrack } from './media/viewer.ts';
import { FrameStrip, drawSoundPiece, mediaMapPieces } from './media/mediaMap.ts';
import { darkPageColor } from './webgl/program.ts';
import type { MapPiece } from './ui/flowMapLayout.ts';
import type { PageController, PageHost, PageResults } from './pages/controller.ts';
import { isConversation, isConversationFile } from './chat/conversation.ts';
import { CHAT_PANE, CHATS_PANE, chatPane } from './chat/mount.ts';
import { chatHost, isChatEntry, type ChatDocument, type PlaceItem } from './chat/host.ts';
import type { PlaceOutcome } from './chat/tools.ts';
import { aiBridge, aiOn, updateRelay } from './chat/enabled.ts';
import { openingView } from './pages/detect.ts';
import { pageBar } from './pages/pageBar.ts';
import { addressesIn, addressesOf, fingerprint, listedOrigin, PageMemory, readsAny } from './pages/trust.ts';
import type { ListedPage, PageOrigin } from './pages/trust.ts';
import { isMediaName, mediaMime, playsInPlace } from './media/mediaFiles.ts';
import { formatClock, momentFragment, parseMoment } from './media/timecode.ts';
import { captionFilesFor, isSrtName, srtToVtt } from './media/captions.ts';
import { SlidesEditor } from './slides/handle.ts';
import { showAdjustDialog, showBackgroundDialog, showFrameTimingDialog, showPictureCanvasDialog, showResizeDialog } from './ui/pictureDialogs.ts';
import { FramesPanel, type FrameOp } from './ui/framesPanel.ts';
import { PictureLayersPanel } from './ui/pictureLayersPanel.ts';
import { picturePixels, samplePicture } from './formats/imageSample.ts';
import { DEFAULT_DRAW_STYLE, paintOf } from './formats/imageDraw.ts';
import type { DrawStyle, Shape } from './formats/imageDraw.ts';
import { applyImageEdit, editShapes, frameShapes, isFrameEdit, movesShapes, type ImageEdit } from './formats/imageEdit.ts';
import { gifFrameCount, gifFrameTime } from './formats/gif.ts';
import type { ChromeState, DocumentInfo, ImageOp, ListedDocument, SubscriptionState } from './ui/actions.ts';
import { opensLink } from './ui/linkDialog.ts';
import { LinkPopover, type LinkDraft } from './ui/linkPopover.ts';
import { LiveCard } from './ui/liveCard.ts';
import { droppedDocumentKey, isDocumentDrag } from './ui/documentDrag.ts';
import { isFormat, type Format } from './formats/convert.ts';
import { isZipName, mayBeEncrypted, sourceFromFile, stem, storedSource } from './formats/source.ts';
import { pdfPasswordFor } from './ui/pdfPassword.ts';
import type { SheetLayout } from './formats/wdoc.ts';
import { pictureFileName, sniffImage } from './formats/images.ts';
import { LARGE_TEXT_BYTES, isProseName, usesTextEngine, toUtf8WithEncoding } from './formats/textFiles.ts';
import { isVectorFormat } from './formats/roomDoc.ts';
import { ensureUids } from './vector/nodes.ts';
import { docAddress, findByTitle, parseDocAddress, splitLink, type LinkPlaces } from './formats/wikiLinks.ts';
import { rewriteDocumentLinks } from './formats/docLinks.ts';
import { LiveKeeper } from './live/keeper.ts';
import { LiveWorker, LiveWorkerDown } from './live/liveClient.ts';
import type { LiveWorkerHandle } from './live/liveClient.ts';
import type { StoredUpdater } from './live/storedLookup.ts';
import { BACKGROUND_IDLE_MS, BackgroundLive } from './live/background.ts';
import type { LiveMarker } from './live/background.ts';
import { liveLimitBytes } from './live/backgroundLimit.ts';
import { learnAccountOwner, liveOwner, newBlockBy, setLiveAccount } from './live/ownerStore.ts';
import { LiveCheckLog } from './live/checkLog.ts';
import { afterChange, anyFolderMoved, anyMoved, folderRetargets, mergeRetargets, placedDocs, retargets, shortestTitle, type LibraryChange, type LibrarySnapshot } from './linkRename.ts';
import { LinkUpdates } from './linkUpdates.ts';
import { encodeCanvas, toPng, transcode } from './formats/imageCodec.ts';
import { MAX_PIXELS, MAX_SIDE } from './formats/imagePixels.ts';
import { formatAllows } from './ui/formats.ts';
import { DEFAULT_STATE, FORMATS, PICTURE_KINDS, VECTOR_KINDS, initTooltips, kindFromName, mountChrome, type DocumentKind, type DocumentSync, type FormMode, type SyncStatus, type ViewMode } from './ui/index.ts';
import type { AudioOp, MediaOp } from './ui/actions.ts';
import { h, isFormField, modalOpen, stripMnemonic } from './ui/dom.ts';
import { ScreenReaderSupport } from './screenReaderSupport.ts';
import { cycleRegions, focusFirst, type Region } from './ui/focusRegions.ts';
import { PaneSystem } from './panes/paneSystem.ts';
import { MAC_WINDOW_BUTTONS } from './ui/menu.ts';
import { registerPaneKind, type PaneHost, type PaneKind, type PaneView } from './panes/kinds.ts';
import { registerDocumentPane } from './panes/documentPane.ts';
import type { Layout } from './panes/layout.ts';
import { caretBlinks, caretPoints, forcedColors, onAccessibilityChange, rereadCaretOptions } from './ui/accessibilityOptions.ts';
import { rereadScreenReader, screenReaderOn } from './ui/screenReader.ts';
import { announce } from './ui/announce.ts';

// Every string the UI builds goes through t(): the language has to be loaded first. Started here
// and awaited once the worker is running, so it doesn't hold up starting the worker.
// The static welcome text in index.html is for crawlers; the canvas is the page for everyone else.
document.getElementById('seo')?.setAttribute('aria-hidden', 'true');

initTooltips();
const localeReady = initLocale();
// Who is signed in decides whether a saved document joins its room, so ask straight away too.
const accountLookup = currentUser().catch(() => null);
// This server's links and whether it sells the subscription (site.ts): remembered from last time until it answers.
void loadSite();
/** How long the welcome document waits to hear this server's links on a first visit before opening with golemdocs.com's. */
const SITE_WAIT_MS = 1000;

const PAGE_GAP = 18;
const CARET_BLINK_MS = 530;
const MAC = /Mac|iPhone|iPad/.test(navigator.platform);

/** The one canvas every document pane is drawn on, lying under the panes (docs/panes-stage-4.md, step 4). It takes no pointer: each pane's surface does. */
const canvas = document.getElementById('glCanvas') as HTMLCanvasElement;
const input = document.getElementById('input') as HTMLTextAreaElement;
/** What is typed while a new document is on its way. Made here, before anything listens for keys. */
const typeAhead = new TypeAhead(window);
const statusPanelsEl = document.getElementById('statusPanels') as HTMLElement;
const renderInfoEl = document.getElementById('renderInfo') as HTMLElement;
const renderStatsEl = renderInfoEl.querySelector('.debug-stats') as HTMLElement;
const renderLight = document.getElementById('renderLight') as HTMLSpanElement;
const gl = canvas.getContext('webgl2', { antialias: false, alpha: false, premultipliedAlpha: true });
if (!gl) {
  await localeReady;
  throw new Error(t('app.webglUnsupported'));
}

// A new canvas is black until it is first drawn to: paint the desk at once, before pages arrive.
{
  const [r, g, b] = deskColor();
  gl.clearColor(r, g, b, 1);
  gl.clear(gl.COLOR_BUFFER_BIT);
}

// Flow's options: the next frame sends the worker what changed (syncReflow, syncFocus), and the outline panel follows its choice.
/** Where typewriter scrolling last put the line, so a new choice of where (or turning it on) brings the caret there at once. */
const typewriterPlace = (): string => (flowOptions().typewriter ? `${flowOptions().typewriterAt}${flowOptions().typewriterCaret ? ' caret' : ''}` : '');
let typewriterWas = typewriterPlace();
onFlowOptionsChange(() => {
  syncOutlinePanel();
  const now = typewriterPlace();
  if (now !== typewriterWas && now && typewriting() && session.selection.caret) reveal(session.selection.caret);
  typewriterWas = now;
  requestRender();
});
// Modes (View › Modes): a layer over the view's choices. Flow's choices follow it through their own listeners (above); the view, the
// toolbars, the status bar and full screen are put right here. Full screen is the window's, so a mode that holds it changes it as it
// comes on and puts it back as it goes, rather than keeping it.
let modeWas = activeMode();
/** Whether the window filled the screen before a mode changed that; null while no mode has. */
let fullScreenBefore: boolean | null = null;
/** What the mode on last asked of full screen: the window is changed only when that changes (a mode coming on or going, or its own setting), never on another edit, so leaving full screen by hand while a mode is on holds. */
let fullScreenWanted = modeWas?.values.fullScreen;
onModesChange(() => {
  rereadViewMode();
  const mode = activeMode();
  const want = mode?.values.fullScreen;
  const asked = mode?.id !== modeWas?.id || want !== fullScreenWanted;
  fullScreenWanted = want;
  if (!asked) {
    // Nothing about full screen changed: the window stays as the person left it.
  } else if (want !== undefined) {
    fullScreenBefore ??= isFullScreen();
    if (isFullScreen() !== want) void toggleFullScreen();
  } else if (fullScreenBefore !== null) {
    if (isFullScreen() !== fullScreenBefore) void toggleFullScreen();
    fullScreenBefore = null;
  }
  if (footerShown()) refreshFooter();
  if (mode?.id !== modeWas?.id) {
    // What changed on screen is not something typed: say so.
    if (mode) announce(t('modes.turnedOn', { name: modeName(mode) }));
    else if (modeWas) announce(t('modes.turnedOff', { name: modeName(modeWas) }));
  }
  modeWas = mode;
  // After the menus have made the mode's command again (their listener comes after this one), so its key is known.
  queueMicrotask(showModeInFooter);
  chrome.refresh();
  requestRender();
});
const renderer = new PageRenderer(gl, deskColor);
// The glyphs of pages away from the view are kept packed small (a book of tens of thousands of pages ran out of memory otherwise).
const atlases = new AtlasLibrary(gl, FONT_BASE, assetLoaded);
// The default font nearly every document uses: fetch its atlases now, not after the first layout.
atlases.warm(['calibri/regular.webp', 'calibri/bold.webp']);
// The document, layout and editing live in a worker; it streams pages here as GPU-ready
// buffers and answers input with page updates and selection geometry. This thread draws.
// `worker` is the connection and the first document pane's channel; what is the app's (the locale, the formatting marks, Screen
// Reader Mode, spelling and the thesaurus, copies converted from other files, starting it early) is asked of it, and what is about a
// document of that document's session (`session.channel`; another pane's is `worker.channel()`).
const worker = new LayoutClient((faces) => {
  for (const face of faces) atlases.define(face);
});
/**
 * The active document's session (docs/panes-stage-2.md and panes-stage-4.md): what the app holds about the document open in the
 * document pane last clicked or typed in, which everything that acts on "the document" acts on. Its `doc` is a new one per open(),
 * so a save finishing for the previous document can't touch this one. Each pane's own session is in `paneSessions`.
 */
let session = new DocumentSession(
  {
    id: 'main',
    el: document.getElementById('document')!,
    viewport: document.getElementById('viewport')!,
    surface: document.getElementById('canvas')!,
    focus: () => {
      focusByTap();
      return true;
    },
    regions: () => documentRegions(firstSession()),
    redraw: () => requestRender(),
    gl,
    atlases,
    channel: worker,
  },
  noDocument(),
);
/** Each document pane's session, by the session's id (the first pane's is `'main'`; `beginOpen` puts each new one in). */
const paneSessions = new Map<string, DocumentSession>([[session.id, session]]);
/** Every document session open: one per document pane. */
const sessions = (): DocumentSession[] => [...paneSessions.values()];
/** The first document pane's session: the one the singleton editors (text, sheet, slides, media...) belong to until step 8. */
const firstSession = (): DocumentSession => paneSessions.get('main')!;
/** The session a pane shows now, given any session it has shown: each open makes the pane a new one (`DocumentSession.next`). */
const paneOf =
  (s: DocumentSession): (() => DocumentSession) =>
  () =>
    paneSessions.get(s.id) ?? s;
/** The session whose surface is `el` (a pane's), if one is. */
const sessionOfSurface = (el: EventTarget | null): DocumentSession | undefined => sessions().find((s) => s.surface === el);
/**
 * The active document: the document pane last clicked or typed in (docs/panes-stage-2.md, "Side panes"). The chrome, the window
 * title, the status bar, the ruler, the dialogs and Pages, Outline, Comments and Layers follow it.
 */
const activeSession = (): DocumentSession => session;
/** What shows a selection, and what waits for one, hears of each the active session takes (another pane's goes unshown). */
function listenToSelection(s: DocumentSession): void {
  s.onSelectionChanged((update, from) => {
    if (from === activeSession()) showSelection(update);
  });
}
listenToSelection(session);
// Focus moving into a pane (F6, Tab into its editor) makes it the active one, as a click does, leaving the focus where it went.
document.getElementById('document')!.addEventListener('focusin', () => activate(firstSession(), { focus: false }));
session.view.camera.scrollPastEnd = scrollPastEndOn();
onScrollPastEndChange(() => {
  for (const s of sessions()) s.view.camera.scrollPastEnd = scrollPastEndOn();
  requestRender();
});

// Every document pane's surface takes the same pointer handlers (registered below with `onSurfaces`); a press makes its pane the
// active one first, so the handlers act on it (`session`), in its surface's own coordinates.
const surfaceListeners: [string, EventListener, boolean | AddEventListenerOptions | undefined][] = [];
const listenedSurfaces: HTMLElement[] = [];
function onSurfaces<K extends keyof HTMLElementEventMap>(type: K, listener: (ev: HTMLElementEventMap[K]) => unknown, options?: boolean | AddEventListenerOptions): void {
  surfaceListeners.push([type, listener as EventListener, options]);
  for (const surface of listenedSurfaces) surface.addEventListener(type, listener as EventListener, options);
}
/** Gives a pane's surface every pointer handler, those registered so far and those to come. */
function listenOnSurface(surface: HTMLElement): void {
  listenedSurfaces.push(surface);
  for (const [type, listener, options] of surfaceListeners) surface.addEventListener(type, listener, options);
}
/** A closed pane's surface: its handlers go, and it is no longer kept (nor, through them, its session). */
function stopListeningOnSurface(surface: HTMLElement): void {
  const at = listenedSurfaces.indexOf(surface);
  if (at >= 0) listenedSurfaces.splice(at, 1);
  for (const [type, listener, options] of surfaceListeners) surface.removeEventListener(type, listener, options);
}
listenOnSurface(session.surface);
onSurfaces(
  'pointerdown',
  (e) => {
    const s = sessionOfSurface(e.currentTarget);
    if (s) activate(s);
  },
  true,
);

/** The active pane's editors and overlays become the ones `textView`, `sheetView`... and `cropLayer` name (each pane has its own). */
/** A session's own editors, for what is done to it whether or not its pane has the keyboard (saving it, docs/panes-stage-4.md step 11). */
function editorsOf(s: DocumentSession): { text: TextEditor; sheet: SheetEditor; slides: SlidesEditor; media: MediaViewer; page: PageController | null } {
  const e = s.editors;
  return { text: e.text ?? textView, sheet: e.sheet ?? sheetView, slides: e.slides ?? slidesView, media: e.media ?? mediaView, page: e.page ?? null };
}

function useEditorsOf(s: DocumentSession): void {
  const e = s.editors;
  textView = e.text ?? textView;
  sheetView = e.sheet ?? sheetView;
  slidesView = e.slides ?? slidesView;
  mediaView = e.media ?? mediaView;
  loadingScreen = e.loading ?? loadingScreen;
  nothingOpenScreen = e.nothing ?? nothingOpenScreen;
  selectionHandles = e.handles ?? selectionHandles;
  pointerLayer = e.pointers ?? pointerLayer;
  pictureFrame = e.frame ?? pictureFrame;
  watchBanner = e.watch ?? watchBanner;
  cropLayer = e.crop ?? cropLayer;
  drawLayer = e.draw ?? drawLayer;
  formLayer = e.form ?? formLayer;
  pdfTextLayer = e.pdfText ?? pdfTextLayer;
  pdfTools = e.pdfTools ?? pdfTools;
  pictureLayers = e.pictureLayers ?? pictureLayers;
  vector = e.vector ?? null;
  // The Layers pane shows the active document's list only.
  for (const other of sessions()) {
    if (other === s) continue;
    other.editors.pictureLayers?.setVisible(false);
    other.editors.vector?.position(false);
  }
}

/**
 * Makes `s` (a document pane's session) the active one: the textarea goes into its pane, and the chrome, the dialogs and the side
 * panes show it. Until each pane has its own editors (step 8), only documents the layout worker holds can be active beside another
 * pane: a pane showing a workbook, deck, text file, audio, video, page, picture, drawing or a PDF's own pages keeps the keyboard.
 */
function activate(s: DocumentSession, options: { focus?: boolean; quiet?: boolean } = {}): void {
  if (s === session || !paneSessions.has(s.id)) return;
  const usesEditors = (x: DocumentSession): boolean =>
    x === session && audioEditor !== null;
  if (usesEditors(session) || usesEditors(s)) return;
  // Typing is this pane's from now on, not a document's still on its way in the other. (`quiet`: the app's doing, not the person's.)
  if (!options.quiet) typeAhead.dropUnless(s.id);
  session = s;
  useEditorsOf(s);
  s.viewport.append(input);
  // Screen Reader Mode follows the keyboard: its reading layer goes to this pane and reads this document.
  screenReader.follow(s.channel, s.doc.name);
  if (s.lastSelection) showSelection(s.lastSelection);
  pagesPanel.setPages(s.pages);
  flowMap.setPages(s.pages);
  refreshOutlineSoon(0);
  paneSystem?.refresh();
  if (options.focus !== false) focusInput();
  requestRender();
  runWaiting(s);
}

/** What waited for the pane to have the keyboard (`whenActive`) goes on now. */
function runWaiting(s: DocumentSession): void {
  const waiting = waitingForPane.get(s.id);
  waitingForPane.delete(s.id);
  for (const run of waiting?.values() ?? []) run();
}

/** Work for a pane that waits until it has the keyboard, by pane and then by what it is (a later one of the same replaces it). */
const waitingForPane = new Map<string, Map<string, () => void>>();

/**
 * Runs `run` now if `s` is the active session, or once its pane is made the active one: for what goes through the open path, which
 * works on the active session (opening a watched document again, say), so it never takes the keyboard from another pane.
 */
function whenActive(s: DocumentSession, what: string, run: () => void): void {
  if (s === session) return run();
  const waiting = waitingForPane.get(s.id) ?? new Map<string, () => void>();
  waiting.set(what, run);
  waitingForPane.set(s.id, waiting);
}

/** The session showing `doc` now, in whichever pane: none once it was closed or another document opened in its place. */
const sessionShowing = (doc: OpenDocument): DocumentSession | undefined => sessions().find((x) => x.doc === doc);
session.selection.setCaretWidth(caretPoints());
await localeReady;
worker.setLocale(getLocale());
holdPage();

// Formatting marks (¶): remembered in this browser, and told to the worker before any document opens.
const MARKS_KEY = 'word.formattingMarks';
let formattingMarks = false;
try {
  formattingMarks = localStorage.getItem(MARKS_KEY) === 'on';
} catch {
  // Storage unavailable: marks start off.
}
if (formattingMarks) worker.setMarks(true);

// The panes beside the document (Files, Pages, Outline, Comments, Search, Layers) are the pane system's (see docs/panes.md):
// which are open, where and how big, kept per device. It is made once the panels exist (near the end of this file).
let paneSystem: PaneSystem | null = null;
/** Whether a pane of `kind` is in the layout (View › Files is checked). */
const paneOpen = (kind: string): boolean => paneSystem?.has(kind) ?? false;
/** Whether a pane of `kind` is on the screen now. */
const paneShowing = (kind: string): boolean => paneSystem?.showing(kind) ?? false;
/** The Layers pane's body: the picture's layers panel and the drawing's (made with the vector editor) both go in it. */
const layersBody = h('div', { class: 'wm-layers-host' });

// The status bar (View > Status Bar): on until turned off, then remembered in this browser.
const FOOTER_KEY = 'word.footer';
let footerOn = true;
try {
  footerOn = localStorage.getItem(FOOTER_KEY) !== 'off';
} catch {
  // Storage unavailable: the bar starts on.
}

// The toolbars (View > Toolbars > Show Toolbars): on until turned off, then remembered in this browser.
const TOOLBARS_KEY = 'word.toolbarsShown';
let toolbarsOn = true;
try {
  toolbarsOn = localStorage.getItem(TOOLBARS_KEY) !== 'off';
} catch {
  // Storage unavailable: the toolbars start on.
}
// A mode that is on (View › Modes, ui/modes.ts) may show or hide either over what is saved.
const footerShown = (): boolean => modeValue('footer') ?? footerOn;
const toolbarsShown = (): boolean => modeValue('toolbars') ?? toolbarsOn;

// View > Hide Space Between Pages: Print layout without the gap between pages. Remembered in this browser.
const COLLAPSE_KEY = 'word.collapsePages';
let collapsePages = false;
try {
  collapsePages = localStorage.getItem(COLLAPSE_KEY) === 'on';
} catch {
  // Storage unavailable: the pages start apart.
}

// The ruler (View > Ruler): off until turned on, then remembered in this browser.
const RULER_KEY = 'word.ruler';
let rulerOn = false;
try {
  rulerOn = localStorage.getItem(RULER_KEY) === 'on';
} catch {
  // Storage unavailable: the ruler starts off.
}

/** The pixel size of the open picture, found once per opening (and which are being looked up). */
const pictureSizes = new WeakMap<object, { width: number; height: number }>();
const pictureSizing = new WeakSet<object>();

/** A picture's size in pixels, read from its file the first time it is asked for (null until then). */
function pictureSize(s: DocumentSession): { width: number; height: number } | null {
  const known = pictureSizes.get(s.doc);
  if (known || pictureSizing.has(s.doc) || !s.loaded) return known ?? null;
  const doc = s.doc;
  pictureSizing.add(doc);
  void s.channel
    .convert(doc.kind as Format)
    .then((bytes) => {
      const size = sniffImage(bytes);
      if (!size) return;
      pictureSizes.set(doc, { width: size.width, height: size.height });
      requestRender();
    })
    .catch(() => pictureSizing.delete(doc));
  return null;
}

/**
 * How much a picture's zoom is told bigger than its camera's: a picture's zoom is in its own pixels (100%: one CSS pixel each),
 * whatever size its page was given (imageDoc.ts gives a tiny picture an inch, and shrinks a huge one to Word's largest page).
 * 1 for anything else, or a picture whose size isn't known yet.
 */
function pictureZoomScale(s: DocumentSession = session): number {
  const size = isPicture(s) ? pictureSize(s) : null;
  const page = s.pages[0];
  return size && page && size.width > 0 ? (page.width * CSS_PX_PER_POINT) / size.width : 1;
}

// View: Print layout or Flow, remembered in this browser for each kind of file (ui/viewMode.ts) and set again as each document
// opens, in the pane it opens in (`DocumentView.mode`). The third view, the page grid, is `grid`: it is left when another document
// opens, back to this one.

let earlySaved: { id: string; saved: Promise<Awaited<ReturnType<typeof getSaved>>> } | null = null;
{
  const params = new URLSearchParams(location.search);
  const wanted = wantedDoc(params) ?? lastDoc();
  if (wanted?.startsWith('local:')) earlySaved = { id: wanted.slice(6), saved: getSaved(wanted.slice(6)).catch(() => null) };
}

// Development convenience: the round-trip test corpus (pnpm --filter @golemdocs/docx corpus),
// served by a dev-only Vite plugin (see vite.config.ts), so builds never include it.
const CORPUS_URL = '/__corpus/';
let corpusNames: string[] = [];
if (import.meta.env.DEV) {
  void fetch(CORPUS_URL)
    .then((r) => (r.ok ? (r.json() as Promise<string[]>) : []))
    .then((names) => (corpusNames = names))
    .catch(() => {});
}

// --- Current document ------------------------------------------------------------------

let status = '';
/** Edit round trips (command sent to its result on screen), for View › Debug › Edit times. */
const editTimes = new EditTimes();
/** When the oldest edit not answered yet was sent, for the latency readout (0: none waiting). */
let editSent = 0;
/** Edits sent so far (the status bar's count waits for the typing to stop, but not for the spelling and other updates that follow). */
let editsSent = 0;
/** When the count asked for by `refreshFooterSoon` runs, and the edits it was asked for after. */
let footerDue = 0;
let footerEdits = 0;
/** How long the current document took to open, ms. */
let loadTimes: { pages: number; glyphs: number; firstPage: number; total: number; read: number; embeds: number; room: number; fonts: number; body: number; headers: number } | null = null;
/**
 * The source `openSource` was last asked for in each pane (its session's id), until an open begins there: what is on its way, for the checks
 * that skip opening again what is open or about to be. What the open is for travels with it, as `OpenOptions.ask`.
 */
const openingKeys = new Map<string, string>();

/**
 * What a document's view is remembered under: its copy in this browser when it has one, so it is the same
 * however it was opened (`cloud:<id>` opens the account's copy through this browser's), else its source.
 */
const viewMemoryKey = (localId: string | null | undefined, source: string | null): string | null => (localId ? `local:${localId}` : source);

/** The caret is in text that a click can put it back in (not a picture, a grid or a PDF's own pages). */
const textCaret = (s: DocumentSession = session): boolean => !s.view.grid && !s.annotating && !isPicture(s) && !isDrawing(s);

/** Remembers where the open document is scrolled to, its zoom, caret and selection, so opening it again returns there. */
function rememberView(s: DocumentSession = session): void {
  const key = viewMemoryKey(s.doc.localId, s.viewKey);
  if (!key || !s.loaded || !s.view.cameraPlaced) return;
  const view: SavedView = {};
  if (!s.view.grid) view.camera = { x: s.view.camera.x, y: s.view.camera.y, zoom: s.view.camera.zoom, reflow: reflowing(s) };
  const at = s.selection.at;
  if (at && textCaret(s)) view.selection = { anchor: at.anchor, focus: at.focus };
  if (view.camera || view.selection) saveView(key, view);
}

// --- Reading a book --------------------------------------------------------------------
// An EPUB is read, not edited: it opens where it was left, on this device or another (see reading.ts), and the place is
// kept as the person reads. A place is the text at the top of the view, which means the same on every screen.

let readingTimer: number | undefined;
/** The view when the place was last looked up: the same view is the same place. */
let readingView = '';
/** The account has answered (or the wait for it is over): until then the place isn't tracked, so a slow answer isn't lost to a reading taken here first. */
let readingAsked = false;
/** How long the account may take to answer before the place is tracked anyway. */
const ACCOUNT_WAIT_MS = 10_000;
/** How far below the top of the view the place is looked for (CSS px): below the gap above a page, inside its top margin. */
const READING_TOP_PX = 24;

const isBook = (): boolean => session.reading !== null && session.doc.kind === 'epub';

/** A book is being opened at its place, which isn't laid out yet. */
const restoringBook = (): boolean => session.view.readingHold !== null && session.view.readingHold.y === null && !session.loaded;

/** How long a book may take to reach its place, its pages hidden, before the loading screen says it is still coming. */
const RESTORE_COVER_MS = 600;
let restoreCover: number | undefined;
/** The loading screen is up because a book's place is still coming (and only then is it this code's to take down). */
let coveredForPlace = false;

/**
 * While a book opens at its place, its pages are hidden, so its first page doesn't show and then jump away; a long book
 * (on a phone, the place far in) gets the loading screen after a moment. `on` false: the place is shown, or given up on.
 */
function hidePagesForPlace(on: boolean): void {
  window.clearTimeout(restoreCover);
  canvas.style.visibility = on ? 'hidden' : '';
  if (on) {
    const name = session.doc.name;
    restoreCover = window.setTimeout(() => {
      if (!restoringBook()) return;
      showLoading(name);
      coveredForPlace = true;
    }, RESTORE_COVER_MS);
  } else if (coveredForPlace) {
    coveredForPlace = false;
    loadingScreen.hide();
  }
}

/** A book opened: brought to where it was left here, then to where it was read last anywhere when that is later. */
function startBook(key: string): void {
  closeBook();
  const book = new BookReading(key, () => account !== null);
  session.reading = book;
  // Nothing is typed in a book: a tap must not bring up the on-screen keyboard (a hardware keyboard still turns pages).
  input.inputMode = 'none';
  if (book.current) goToReading(book.current);
  readingAsked = false;
  const asked = (): void => {
    if (session.reading === book) readingAsked = true;
  };
  window.setTimeout(asked, ACCOUNT_WAIT_MS);
  void book.fromAccount().then((theirs) => {
    if (theirs && session.reading === book) {
      goToReading(theirs);
      showToast(t('app.readingElsewhere', { percent: readingPercent(theirs) }), 'info');
    }
    asked();
  }, asked);
  readingTimer = window.setInterval(trackReading, 1000);
}

/** The book is put away: its last place goes to the account. */
function closeBook(): void {
  window.clearInterval(readingTimer);
  session.reading?.close();
  session.reading = null;
  input.removeAttribute('inputmode');
  session.view.readingHold = null;
  session.view.readingLanded = '';
  hidePagesForPlace(false);
  readingView = '';
}

const readingPercent = (place: ReadingPlace): number => (place.pages ? Math.round((place.page / place.pages) * 100) : 0);

/** Brings a reading place to the top of the view, page by page in Print layout (the worker answers through `keep` as the pages up to it are laid out). */
function goToReading(place: ReadingPlace): void {
  session.view.readingHold = { y: null };
  if (!session.loaded) hidePagesForPlace(true);
  session.channel.goTo(place.place);
  // In case the place is never laid out (another edition of the book): reading carries on from wherever the view is.
  const hold = session.view.readingHold;
  const letGo = (): void => {
    if (session.view.readingHold !== hold) return;
    if (session.loaded) {
      session.view.readingHold = null;
      hidePagesForPlace(false);
    }
    else window.setTimeout(letGo, 1000); // a long book still being laid out: the place may yet come
  };
  window.setTimeout(letGo, 5000);
}

/** The worker says where the text being brought into view is: a page, and a point on it. */
/** `screen`: how far below the top of the view the place goes, in points (a Flow re-layout keeps it where it was); else near the top. */
function showReadingPlace(page: GpuPage, y: number, screen?: number): void {
  const hold = session.view.readingHold;
  if (!hold) return;
  // Moved since the view was last put there: the person is reading somewhere else now.
  if (hold.y !== null && Math.abs(session.view.camera.y - hold.y) > 1) {
    session.view.readingHold = null;
    return;
  }
  if (wordView()) goToPage(session.pages.indexOf(page));
  else session.view.camera.y = page.y + y - (screen ?? READING_TOP_PX / (session.view.camera.zoom * CSS_PX_PER_POINT));
  hold.y = session.view.camera.y;
  session.view.readingLanded = `${session.view.camera.x}/${session.view.camera.y}/${session.view.camera.zoom}`;
  hidePagesForPlace(false);
  // Laid out: it stays where it is now.
  if (session.loaded) session.view.readingHold = null;
  requestRender();
}

/** Keeps the place being read: the text at the top of the view, once the view has moved and settled. */
function trackReading(): void {
  const book = session.reading;
  if (!book || !session.loaded || session.view.readingHold || !readingAsked || document.hidden || !session.pages.length || session.view.grid) return;
  const view = `${session.view.camera.x}/${session.view.camera.y}/${session.view.camera.zoom}/${session.pages.length}/${reflowing()}`;
  if (view === readingView) return;
  const top = pageAt(session.view.width / 2, READING_TOP_PX);
  if (!top) return;
  readingView = view;
  const landed = session.view.readingLanded === `${session.view.camera.x}/${session.view.camera.y}/${session.view.camera.zoom}`;
  session.view.readingLanded = '';
  const page = session.pages.indexOf(top.page) + 1;
  const count = session.pages.length;
  void session.channel.textAt(top.page.id, top.x, top.y).then((place) => {
    if (place && session.reading === book && !session.view.readingHold) book.read({ place, page, pages: count }, Date.now(), landed);
  });
}

/** How much of the book has been read: down to the bottom of the view, as a share of all of it. */
function bookProgress(): number {
  if (!session.view.bounds.height) return 0;
  const bottom = session.view.camera.y + session.view.height / (session.view.camera.zoom * CSS_PX_PER_POINT);
  return Math.round(Math.min(Math.max((bottom - session.view.bounds.y) / session.view.bounds.height, 0), 1) * 100);
}

/** Turning a page of a book: the next or previous page in Print layout, a screen less a line in Flow. */
function turnPage(by: 1 | -1): void {
  if (wordView() && session.pages.length) {
    const center = session.view.camera.toDocument(session.view.width / 2, READING_TOP_PX);
    const here = nearestPage(session.pages, center.x, center.y);
    const index = here ? session.pages.indexOf(here) : 0;
    goToPage(Math.min(Math.max(index + by, 0), session.pages.length - 1));
    readTurnedPage();
    return;
  }
  const viewHeight = session.view.height / (session.view.camera.zoom * CSS_PX_PER_POINT);
  session.view.camera.y += by * (viewHeight - 2 * READING_TOP_PX / (session.view.camera.zoom * CSS_PX_PER_POINT));
  session.view.userMoved = true;
  requestRender();
  readTurnedPage();
}

/**
 * Screen Reader Mode: a book's page was turned (or the reading layer went on to another page). Where the reader is now is
 * said, as the status bar shows it, and the caret goes to the top of the page in view, so the textarea holds the text read
 * next (and the screen reader reads on from there). The view stays where the turn put it (`quiet`).
 */
function readTurnedPage(): void {
  if (!isBook() || !screenReaderOn() || !session.pages.length) return;
  const top = pageAt(session.view.width / 2, READING_TOP_PX);
  const index = top ? session.pages.indexOf(top.page) : -1;
  screenReader.pageTurned(wordView() && index >= 0 ? { page: index + 1, pages: session.pages.length } : null, bookProgress());
  if (!top) return;
  const book = session.reading;
  // At the page's left edge: the start of the first line in view, not the middle of it.
  void session.channel.textAt(top.page.id, 0, top.y).then((place) => {
    if (place && session.reading === book) send({ kind: 'select', paragraph: place[0], from: place[1], to: place[1], quiet: true });
  });
}

/** Something typed, deleted or pasted in a book goes nowhere: in Screen Reader Mode it is said why. Whether it was a book. */
function bookRefuses(): boolean {
  if (!isBook()) return false;
  screenReader.readOnly();
  return true;
}

/** Back to a book after a while away (another window, another device): it moves to where it was read since, if that was elsewhere. */
let lastReadingLook = 0;
function lookForLaterReading(): void {
  const book = session.reading;
  if (!book || Date.now() - lastReadingLook < 10_000) return;
  lastReadingLook = Date.now();
  void book.fromAccount().then((theirs) => {
    if (!theirs || session.reading !== book) return;
    goToReading(theirs);
    showToast(t('app.readingElsewhere', { percent: readingPercent(theirs) }), 'info');
  });
}
window.addEventListener('focus', lookForLaterReading);

/** The kind a picture opens as, from its bytes: PNG, JPEG, WebP or GIF (null when they say none of those). */
function sniffedPictureKind(bytes: ArrayBuffer): 'png' | 'jpeg' | 'webp' | 'gif' | null {
  const type = sniffImage(new Uint8Array(bytes))?.type;
  return type === 'png' || type === 'jpeg' || type === 'webp' || type === 'gif' ? type : null;
}

/**
 * The format a source is opened as (everything but PDF, Markdown and text is a Word document).
 * A .wdoc says for itself once the worker has read it; until then, its name's extension.
 */
function kindOfSource(source: DocumentSource): DocumentKind {
  if (source.kind === 'wdoc') {
    const kind = kindFromName(source.name);
    return isFormat(kind) ? kind : 'docx';
  }
  // A picture is what its bytes say, whatever it is called (a PNG renamed "Photo.pdf" is a PNG).
  if (source.kind === 'image') return sniffedPictureKind(source.bytes) ?? kindFromName(source.name, 'png');
  if (source.kind === 'audio' || source.kind === 'video') return source.kind;
  if (source.kind === 'svg') return kindFromName(source.name, 'svg');
  return source.kind === 'pdf' || source.kind === 'md' || source.kind === 'txt' || source.kind === 'odt' || source.kind === 'rtf' || source.kind === 'epub' || source.kind === 'csv' || source.kind === 'tex' || source.kind === 'adoc' || source.kind === 'rst' || source.kind === 'org' || source.kind === 'mediawiki' || source.kind === 'eml' || source.kind === 'ipynb' || source.kind === 'textile' || source.kind === 'typst' || source.kind === 'docbook' || source.kind === 'jats' || source.kind === 'fb2' || source.kind === 'opml' || source.kind === 'tsv' || source.kind === 'mhtml' || source.kind === 'html' || source.kind === 'xlsx' || source.kind === 'pptx' ? source.kind : 'docx';
}

function setStatus(text: string): void {
  status = text;
  loadingScreen.update(text);
  requestRender();
}

/** A message the person needs to see (something failed, or, as `info`, something to know): the status, and a toast. */
function reportError(text: string, kind: ToastKind = 'error'): void {
  loadingScreen.hide();
  setStatus(text);
  showToast(text, kind);
}

/** The note offering a reload, once it is made. */
let updateNotice: UpdateNotice | undefined;

/**
 * Something failed to load or open, and `message` is what the browser or a worker said. When that is a page out of date asking for a chunk the
 * site no longer has, the person is told what to do about it instead. `say`: how to word any other failure.
 */
async function reportOpenFailure(message: string, say: (message: string) => string = (message) => t('app.openFailed', { message })): Promise<void> {
  openingKeys.clear(); // whichever pane it was for: asking for it again opens it
  if (await isChunkOfOldBuild(message, __BUILD_ID__)) {
    void updateNotice?.show();
    reportError(t('app.outOfDate'));
  } else reportError(say(message || t('app.workerFailed')));
}

/**
 * Opens, and opens asked for, by pane (its session's id): one that waits for something first (a download, say) doesn't replace a
 * document opened in that pane since. Each pane counts its own, so an open in one pane doesn't stop one on its way to another.
 */
const openRequests = new Map<string, number>();

/** Counts an open in the pane (the active one), so any open still waiting for something there gives way to it. */
function nextOpen(pane = session.id): number {
  const n = (openRequests.get(pane) ?? 0) + 1;
  openRequests.set(pane, n);
  return n;
}

/** What the person has asked to open in each pane (a document, a file, New), counted: a New overtaken by a later one gives up (`Making.current`). */
const asks = new Map<string, number>();

/** Something is asked for in the pane. What was typed for a New before it is let go, unless it is another New (`keepTyped`), which takes it. */
function newAsk(pane = session.id, keepTyped = false): number {
  if (!keepTyped) typeAhead.dropFor(pane);
  const n = (asks.get(pane) ?? 0) + 1;
  asks.set(pane, n);
  return n;
}

/** The latest New of each pane. */
const news = new Map<string, Making>();

/** Whether a New is still on its way in the pane: nothing the person didn't ask for is opened there meanwhile, as that would take its place. */
function newPending(pane = session.id): boolean {
  const making = news.get(pane);
  return !!making && making.current() && making.opens < making.needs;
}

/** Whether it is only the blank a New is made from, about to become what was asked for: it stays covered. */
const halfMade = (doc: OpenDocument): boolean => !!doc.making && doc.making.opens < doc.making.needs && doc.making.current();

/** The document already open is asked for: a New on its way in its pane is given up, and the document shown again. */
function stayHere(): void {
  if (!newPending()) return;
  newAsk();
  nextOpen(); // its editor may be on its way already
  loadingScreen.hide();
  onTheWay.delete(session.id);
  openAgainIfWaiting(session);
}

/**
 * What was to take the place of the document in `s` isn't coming, so that stays. It may have been about to be opened again itself, and
 * can't be changed until it is: a newer version of it came, or its room answered that others are editing it.
 */
function openAgainIfWaiting(s: DocumentSession | undefined): void {
  const doc = s?.doc;
  if (!s || !doc || !(doc.roomHas || doc.reopen)) return;
  // Once what gave up is done; and not again and again if it can't be opened.
  const tries = (doc.roomTries = (doc.roomTries ?? 0) + 1);
  if (tries > 5) return;
  window.setTimeout(() => {
    if (sessionShowing(doc) !== s) return;
    if (doc.roomHas) void openFromRoom(s);
    else if (doc.behind) void openStored(doc, 'same'); // (or 'changed', if that is why it is behind: it keeps that)
  }, (tries - 1) * 3000);
}

/** The panes a document is on its way to (read, or downloaded), until it opens or won't. */
const onTheWay = new Set<string>();
/** Whether something else is on its way to the pane of `s`: what the person asked for there isn't given up for opening again what it shows. */
const opensNext = (s: DocumentSession): boolean => newPending(s.id) || onTheWay.has(s.id);

/** For an open that waits for something first: says whether it is still the latest one asked for in its pane. */
function openTicket(pane = session.id): () => boolean {
  const ticket = nextOpen(pane);
  return () => openRequests.get(pane) === ticket;
}

/**
 * An open for a pane other than the active one (`OpenAsk.pane`) makes that pane active first, so everything the open does is that
 * pane's. Each opener calls it before anything else, and so does each one an open hands on to after a wait.
 */
function intoPane(ask: OpenAsk | undefined): void {
  const s = ask?.pane ? paneSessions.get(ask.pane) : undefined;
  // The keyboard follows once the document is open (`focusInput`), as for any open.
  if (s && s !== session) activate(s, { focus: false, quiet: true });
}

/** Makes a pane the active one again after a wait, for what was asked for in it: false when it can't be (closed since, or sound is being edited in another). */
function backInto(pane: string): boolean {
  intoPane({ key: null, pane });
  return session.id === pane && paneSessions.has(pane);
}

/** Gives the keyboard back to the pane the person had gone on to (`was`), once what they asked for in another has opened there. */
function giveBack(was: string): void {
  const s = paneSessions.get(was);
  if (s && s !== session) activate(s, { quiet: true });
}

/** What was on its way to a pane won't open: its loading screen goes, whichever pane has the keyboard now. */
function uncover(pane: string): void {
  const s = paneSessions.get(pane);
  s?.editors.loading?.hide();
  onTheWay.delete(pane);
  openAgainIfWaiting(s);
}

/** What was on its way to a pane was given up (its password not given, say): asked for again, it opens. Not if something else is on its way by now. */
function givenUp(pane: string, source: string | null): void {
  if (openingKeys.get(pane) === source) openingKeys.delete(pane);
}

/** `keepRoom`: the same document, opened again in place of itself (watching it, it was saved): it keeps its room; `version`: the save it is. */
type OpenOptions = { ask?: OpenAsk; /** A new document made from an encrypted one: the item key to save it with (`besideOpen`). */ wrappedKey?: string; delimited?: 'csv' | 'tsv'; sheetLayout?: SheetLayout; wdocChecked?: boolean; detour?: boolean; grid?: boolean; localId?: string; cloudId?: string; shared?: CloudDocument; pictureEdit?: boolean; keepRoom?: boolean; version?: number; store?: boolean; asDocument?: boolean; /** Shown this once in a way it doesn't open in by itself (`OpenDocument.passing`). */ passing?: boolean; none?: boolean; pageChecked?: boolean; /** A PDF looked at for a password already. */ pdfChecked?: boolean; /** The password of a PDF locked with one (asked for, or known from the document it opens in place of). */ pdfPassword?: string };

/** Documents renamed in a list while not open, by what each is opened as: one that was read before the rename still has an old name (`from`). */
const renamedUnopened = new Map<string, { from: string[]; name: string; saved: boolean }>();

/** An open is about to read the document afresh: a rename already saved needs no more minding. */
function readingAfresh(key: string | null): void {
  if (key && renamedUnopened.get(key)?.saved) renamedUnopened.delete(key);
}

/** Everything that starts a new document, before whatever shows it is asked for it: the old one is put away, the page's state is reset, and `session.doc` is the new one. */
/** How many documents have begun opening (the automation API's `doc.open` waits for the next). */
let opensBegun = 0;

function beginOpen(source: DocumentSource, options: OpenOptions): { name: string; opening: OpenDocument } {
  opensBegun++;
  if (options.ask?.making) options.ask.making.opens++;
  typeAhead.opening(options.ask?.making, session.id);
  keepCamera = !!options.pictureEdit && source.kind === 'svg';
  // Going anywhere but back to the document leaves the picture that was taken from it.
  if (!options.detour && pictureDetour) {
    pictureDetour = null;
    pictureDetourBar.update(null);
  }
  const named = 'name' in source ? source.name : source.kind === 'welcome' ? t('app.welcomeName') : source.kind === 'legal' ? t(source.page === 'privacy' ? 'app.privacyName' : 'app.termsName') : t('app.fontsName');
  // A picture is named for what it is (a PNG called "Photo.pdf" opens as "Photo.png"), so its kind, saved copy and downloads agree.
  const sniffed = source.kind === 'image' ? sniffedPictureKind(source.bytes) : null;
  const name = sniffed ? pictureFileName(named, sniffed) : named;
  saveIfEdited(); // the worker is asked for the bytes now, before it switches documents
  keepEarly(session.doc);
  // Opened again, it takes along what it is still to be given.
  const left = session.doc;
  const overtaken = (options.localId ? options.localId === left.localId : !!options.shared && options.shared.id === left.shared?.id) ? left.overtaken : undefined;
  if (overtaken) left.overtaken = undefined;
  else void keepOvertaken(left);
  rememberView();
  if (session.loaded && session.view.cameraPlaced && reflowing() && !editorHolds(session)) session.view.readFlowAt(session.view.camera.zoom);
  closeBook();
  const ask = options.ask ?? { key: null };
  openingKeys.delete(session.id);
  onTheWay.delete(session.id);
  const key = viewMemoryKey(options.localId, ask.key);
  session.view.pendingView = (key && loadView(key)) || (ask.key && loadView(ask.key)) || null;
  commandsAtOpen = commandsSent;
  session.view.viewRestored = false;
  cropLayer.cancel();
  leaveTextRoom();
  if (!options.keepRoom) leaveSheetRoom();
  session.markdownSource = null; // its text was saved with the document just now
  textView.close();
  sheetView.close();
  closeMedia();
  pageView.close();
  slidesView.close();
  drawLayer.cancel();
  // A drawing that was changed comes back as the same drawing, with the editor's own copy still in front of it.
  if (!options.pictureEdit) {
    if (session.embeddedDrawing) drawingDetourBar.update(null);
    session.embeddedDrawing = null;
    vector?.closeEmbedded();
    vector?.editor.close();
  }
  // A picture that was changed comes back as the same document, so its undo history goes on; any other opening starts afresh.
  if (!options.pictureEdit) session.pictureHistory = { undo: [], redo: [] };
  const encrypted = isEncryptedFolder(options.localId ? null : newDocumentFolder) || !!options.wrappedKey || (!!options.localId && isSealedCopy(options.localId));
  // A new session for it, taking over what goes on from the one before (see `DocumentSession.next`), which is let go of. A changed
  // drawing keeps showing its old page until the new one is laid out, so nothing flashes in between.
  const keepPages = !!options.pictureEdit && source.kind === 'svg' && session.pages.length > 0;
  // And one shared with the person is still that one, not a new document of their own.
  const again = options.pictureEdit ? session.doc.shared : null;
  const from = options.shared ?? again;
  // Opened again in its own place while a merge of it is on its way: its saves wait for that too.
  const merge = options.localId ? merges.get(options.localId) : undefined;
  const doc: OpenDocument = {
    localId: options.localId ?? null,
    ...(merge && { merging: merge.done, ...(merge.stored && { behind: {} }) }),
    journal: !from && !options.detour && !encrypted && journalsSupported() ? new EditJournal(localStorage, crypto.randomUUID(), pageId) : null,
    ...(encrypted && { encrypted: true }),
    ...(options.pdfPassword !== undefined && { pdfPassword: options.pdfPassword }),
    unsavedSince: 0,
    builtIn: !!options.none || source.kind === 'welcome' || source.kind === 'legal' || source.kind === 'fonts',
    room: null,
    roomRequested: false,
    ignored: { words: [], rules: [] },
    // (The same object: uploads of it go on, and one still being made in a shared folder gets its id once it is, `newInSharedFolder`.)
    shared: again ?? (from?.role === 'editor' || from?.role === 'viewer' ? { id: from.id, role: from.role, dirty: false, uploading: 0, error: null } : null),
    newFolder: options.localId ? null : newDocumentFolder,
    ...(options.wrappedKey && { newKey: options.wrappedKey }),
    asked: ask,
    ...(ask.notice && { notice: ask.notice }),
    ...(ask.making && { making: ask.making }),
    // Once anything is changed in it, it is one no more (`documentEdited`).
    blank: ask.blank || ask.making?.opens === 1,
    ...((options.asDocument || options.passing) && { passing: true }),
    name,
    kind: kindOfSource(source),
    ...(options.detour && { detour: true }),
    ...(options.none && { none: true }),
    // The same document in its place goes on from the same version.
    ...(options.pictureEdit && { holds: session.doc.holds, held: session.doc.held }),
    ...(overtaken && { overtaken }),
  };
  session = session.next(doc, { pages: keepPages, picture: !!options.pictureEdit });
  // (One opened again as a drawing or picture was changed goes on from what it did.)
  const on: NonNullable<OpenDocument['on']> = (doc.on = (options.pictureEdit && left.on) || { at: undefined, bases: ask.read?.bytes ? [ask.read.bytes] : [] });
  void Promise.resolve(ask.stored).then((stored) => {
    doc.stored ??= stored;
    on.at ??= stored?.updatedAt;
  });
  session.viewKey = ask.key;
  if (ask.key && !encrypted) rememberNavName(ask.key, name);
  paneSessions.set(session.id, session);
  if (ask.newDrawing) session.newDrawingSince = ask.newDrawing;
  if (options.none) nothingOpenScreen.show();
  else nothingOpenScreen.hide();
  if (!session.doc.builtIn) rememberOpenedKind(session.doc.kind);
  // Meant for this document only: a later one isn't filed there by mistake.
  newDocumentFolder = null;
  const opening = session.doc;
  // Renamed in a list since it was read. Once whatever shows it has it, which every opener sees to before it waits for anything.
  const renamed = ask.key ? renamedUnopened.get(ask.key) : undefined;
  if (ask.key) renamedUnopened.delete(ask.key);
  if (renamed && renamed.name !== name && (renamed.from.includes(name) || renamed.from.includes(named))) {
    const s = session;
    queueMicrotask(() => s.doc === opening && renameDocument(renamed.name, s));
  }
  showSync();
  if (!keepPages) {
    pagesPanel.setPages(session.pages);
    flowMap.setPages(session.pages);
  }
  session.selection.clear();
  screenReader.opened(name);
  commentsPanel.reset();
  commentMarkers.update([]);
  session.comments = [];
  formLayer.update(null);
  pdfTextLayer.update(null);
  pdfTools.update(null, null);
  pointerLayer.update([]);
  setSelectedPicture(null);
  session.formMode = 'fill';
  formLayer.setMode(session.formMode);
  pdfTools.setMode(session.formMode);
  session.selectionFormat = {};
  session.canUndo = session.canRedo = false;
  session.footerWords = session.footerSelection = null;
  window.clearTimeout(session.footerTimer);
  footerDue = 0;
  startWordHistory(options);
  // The session's picture textures, which the one renderer draws with: clear() drops the old document's and any loads still under way.
  session.images?.clear();
  // It is kept for every document this pane shows, and asks for the pictures of that one, whichever pane is active by then.
  const inPane = paneOf(session);
  session.images ??= new ImageRenderer(gl!, { bytes: (part) => inPane().channel.media(part) }, assetLoaded, requestRender);
  session.view.focusBand = null; // the last document's paragraph, which would fade the whole of this one until the caret is known
  session.view.keepHeldAt = null;
  session.view.outlineJump = null;
  // What was asked of the document before, or shown for it, isn't this one's: a heading still awaited is none, the outline's
  // headings and the slide strip are asked for again, and a spelling menu waiting for its answer doesn't open.
  for (const answer of headingWaiting.splice(0)) answer(null);
  outlineAsked = null;
  panelStrip = null;
  panelCamera = '';
  spellMenuAt = null;
  sourceBar = null;
  // Page Grid carries over to the next document only if it has one (a picture or a drawing made from a document in it has none).
  session.view.grid = (options.grid ?? false) && formatAllows(FORMATS[session.doc.kind], { kind: 'toggleGrid' });
  session.view.mode = savedViewMode(session.doc.kind);
  session.view.gridState.columns = session.expectedPages = 0;
  session.loaded = false;
  session.view.cameraPlaced = false;
  session.view.userMoved = false;
  editTimes.clear();
  editSent = 0; // an edit of the document being left will never be answered
  loadTimes = null;
  session.annotating = false;
  sharedDeviceNotice.update({ welcome: source.kind === 'welcome' || source.kind === 'legal' });
  setStatus(options.none ? t('app.nothingOpen') : t('app.loading', { name }));

  session.layerSteps = { canUndo: false, canRedo: false };
  session.vectorSteps = { canUndo: false, canRedo: false };
  session.latestVectorScene = null;
  drawLayer.unbind();
  drawLayer.setBase(null);
  session.baseFor = null;
  // (Used once: what opens in place of this document reads its copy again.)
  const { read, older, downloaded } = ask;
  delete ask.read;
  delete ask.older;
  delete ask.downloaded;
  if (older) opening.olderEdits = true;
  if (isHeld(opening.localId)) opening.heldFor = opening.localId!;
  if (from) opening.early = ask.typed?.mine;
  if (ask.holds) [opening.holds, opening.held] = [ask.holds.at, ask.holds];
  delete ask.holds;
  if (overtaken) void nextDocumentReady(30_000, null).then(() => settleOvertaken(opening));
  if (read && opening.localId) {
    opening.from = opening.holds = read.cloudUpdatedAt;
    // Before anything typed into it is sent: what is typed until its room answers may have to be put into what the others have (`openFromRoom`).
    if (read.cloudUpdatedAt !== undefined) {
      const id = opening.localId;
      opening.agreed = ask.unsent ? Promise.resolve(ask.unsent.base) : downloaded ? downloaded.then(() => agreedVersion(id)) : agreedVersion(id);
    }
    void stillThatCopy(opening, read);
    // (One just downloaded is the newest.)
    if (read.cloudUpdatedAt !== undefined && !older && !downloaded) void newerListed(opening, read.cloudUpdatedAt, read.bytes);
  }
  return { name, opening };
}

/**
 * A document that has just opened was read a while ago (its editor was fetched since, or its password asked for): if the account's newer
 * version was put into its copy meanwhile, that is opened instead. What is on screen would be saved over it otherwise.
 */
async function stillThatCopy(doc: OpenDocument, read: { updatedAt: number; cloudUpdatedAt?: number }): Promise<void> {
  const id = doc.localId!;
  const now = await getSavedInfo(id).catch(() => null);
  if (!now || now.updatedAt === read.updatedAt || (now.cloudUpdatedAt ?? 0) <= (read.cloudUpdatedAt ?? 0)) return;
  // (One still on its way, or a merge, sees to every document open by then.)
  if (doc.localId === id && !doc.behind && !doc.merging && !newerVersions.has(id)) await openStored(doc);
}

function open(source: DocumentSource, options: OpenOptions = {}): void {
  // A Markdown file that says `kind: conversation` is a chat with an AI model (docs/ai-chat.md), unless it was asked for as a
  // document (Open as Document).
  const chosenAsDocument = (options.localId && asDocumentIds.has(options.localId)) || (options.cloudId && asDocumentIds.has(options.cloudId));
  // While AI is off (chat/enabled.ts) a chat's file opens as the Markdown it is.
  if (!options.asDocument && !chosenAsDocument && aiOn()) {
    const text = conversationText(source);
    if (text !== null) return openConversation(options, text);
  }
  intoPane(options.ask);
  // A changed drawing in the text is put back in its document first, so the change is saved with it; then this opens, whatever opens its kind (unless another was asked for meanwhile).
  if (session.embeddedDrawing?.latest != null && !options.pictureEdit) {
    const still = openTicket();
    const pane = session.id;
    void leaveEmbeddedDrawing(false).then(() => {
      if (still() && backInto(pane)) open(source, options);
    });
    return;
  }
  // A PDF locked with a password (or a document made from one) is asked for it, and opens with it, staying locked (formats/pdfUnlock.ts);
  // without it, nothing opens. The same document opened again in place of itself (a watched save, a conversion) knows it already.
  if ((source.kind === 'pdf' || source.kind === 'wdoc') && !options.pdfChecked && mayBeEncrypted(new Uint8Array(source.bytes))) {
    const pane = session.id;
    const latest = openTicket();
    const sameDocument = (!!options.localId && options.localId === session.doc.localId) || (!!options.shared && options.shared.id === session.doc.shared?.id);
    const known = options.pdfPassword ?? (sameDocument ? session.doc.pdfPassword : undefined);
    void pdfPasswordFor(source.name, source.kind, new Uint8Array(source.bytes), known, () => void (latest() && paneSessions.get(pane)?.editors.loading?.hide())).then(
      (unlocked) => {
        if (!latest()) return;
        if (unlocked) open(source, { ...options, pdfChecked: true, pdfPassword: unlocked.password });
        else {
          givenUp(pane, options.ask?.key ?? null);
          uncover(pane);
          setStatus(t('dialogs.pdfPassword.cancelled', { name: source.name }));
        }
      },
      (e: unknown) => {
        if (!latest()) return;
        uncover(pane);
        void reportOpenFailure((e as Error).message);
      },
    );
    return;
  }
  // An HTML file shows as the page it makes, as a document, or as its source, as it was last shown here (docs/html-pages.md §2).
  if (!options.asDocument && !options.pageChecked && isHtmlSource(source)) {
    const latest = openTicket();
    const stored = new Uint8Array(source.bytes);
    void pageHtmlOf(stored, source.name).then((html) => {
      if (!latest()) return;
      const key = pageKeyOf(options);
      // A view picked from the menu this once (HTML as Document, which a page doesn't remember), else as it opens by itself.
      const picked = options.ask?.htmlView;
      const view = (picked?.key === key ? picked.view : null) ?? pageView.viewFor(key, html);
      const ask = options.ask && { ...options.ask, htmlView: undefined };
      if (view === 'page') openPage(source, { ...options, ask }, stored);
      else if (view === 'source')
        void openLarge(source.name, new TextEncoder().encode(html), { localId: options.localId, cloudId: options.cloudId, shared: options.shared, ask }).then(() => showSourceBar(source.name));
      else open(source, { ...options, ask, pageChecked: true, passing: view !== pageView.viewFor(key, html) });
    });
    return;
  }
  // Audio and video play in the media viewer, from a blob of the saved bytes (a file from the computer comes through openMediaFile).
  if (source.kind === 'audio' || source.kind === 'video') {
    openMedia(source.name, source.kind, { blob: new Blob([source.bytes], { type: mediaMime(source.name) }) }, options);
    return;
  }
  // Plain text is edited in the text editor, not as a document (`asDocument`: for the things only a document does, such as printing).
  if (source.kind === 'txt' && !options.asDocument) {
    void openLarge(source.name, new Uint8Array(source.bytes), options);
    return;
  }
  // A deck is edited in the slides editor (`asDocument`: its outline, for converting).
  if (source.kind === 'pptx' && !options.asDocument) {
    void openSlides(source.name, new Uint8Array(source.bytes), options);
    return;
  }
  // A workbook is edited in the spreadsheet editor (`asDocument`: its active sheet as a table, for printing and converting).
  if (source.kind === 'xlsx' && !options.asDocument) {
    void openSheet(source.name, new Uint8Array(source.bytes), options);
    return;
  }
  // A CSV or TSV saved as a document, as they all were before they opened in the grid (its name says what it is edited as):
  // its table becomes the file, opened in the grid and saved as that from now on. Or one kept in the container with its layout.
  if (source.kind === 'wdoc' && /\.(csv|tsv|tab)$/i.test(source.name) && !options.asDocument && !options.wdocChecked) {
    const latest = openTicket();
    void import('./formats/wdocDelimited.ts')
      .then(({ delimitedFromWdoc }) => delimitedFromWdoc(new Uint8Array(source.bytes)))
      .then((file) => {
        if (!latest()) return;
        if (file) void openSheet(source.name, file.bytes, { ...options, delimited: file.kind, sheetLayout: file.layout });
        else open(source, { ...options, wdocChecked: true });
      });
    return;
  }
  // CSV and TSV files too, at every size (saved back as they were: see sheet/delimited.ts).
  if ((source.kind === 'csv' || source.kind === 'tsv') && !options.asDocument) {
    void openSheet(source.name, new Uint8Array(source.bytes), { ...options, delimited: source.kind });
    return;
  }
  nextOpen();
  const start = performance.now();
  // A changed picture or drawing (or one watched, saved by whoever holds it) opened in place of itself keeps its room rather than
  // leaving and joining again (when nothing is edited together in it).
  const keptRoom = (options.pictureEdit || options.keepRoom) && session.doc.room?.mode === 'solo' ? session.doc.room : null;
  let { name, opening } = beginOpen(source, options);
  opening.openingAs = name;
  // The session this open makes: what the worker says of the document goes to it, whichever is shown when the answer comes.
  const s = session;
  let firstPage = 0;
  const { clock } = opening.asked;
  if (clock && 'bytes' in source) clock.size = source.bytes.byteLength;
  const requestedRoom = keptRoom ? undefined : networkRoom(options.cloudId ?? options.shared?.id);
  // Someone else's has just been downloaded, and keeps no copy here to look at meanwhile: its room is waited for a little longer.
  if (requestedRoom && options.shared) requestedRoom.wait = SHARED_ROOM_WAIT_MS;
  session.doc.roomRequested = keptRoom !== null || requestedRoom !== undefined;
  session.doc.room = keptRoom;
  showWatch();
  // Flow view: the worker lays the document out at the window's width from the start, not after a re-layout once the first frame asks,
  // and at the zoom it was left at, which placeCamera puts back once the first pages arrive: laid out at another, the text would
  // flow again just after it appears. One not left in Flow before takes the zoom Flow was last read at (see `flowZoom`).
  const savedCamera = session.view.pendingView?.camera;
  if (reflowing()) session.view.camera.zoom = Math.min(Math.max(savedCamera?.reflow ? savedCamera.zoom : session.view.flowZoom, session.view.camera.minZoom), session.view.camera.maxZoom);
  syncReflow(true);
  s.channel.open(source, {
    opened(docName, format, fixedPages, outdated) {
      // Renamed while it was being read: the name it was given stays.
      if (opening.name === opening.openingAs) opening.name = docName;
      else saveSoon(s); // saved whole now, with the extension of what it turned out to be (see saveNameOnly)
      opening.openingAs = undefined;
      name = opening.name;
      // A .wdoc's kind was guessed from its name: the view of the kind it turns out to be.
      if (format !== opening.kind && opening === session.doc) {
        opening.kind = format;
        rereadViewMode();
      } else opening.kind = format;
      // Not what its name says (a PDF kept under a document's, say): it can't be merged with the newer version on its way after all.
      const coming = opening.localId ? newerVersions.get(opening.localId) : undefined;
      if (coming && !coming.held && UNMERGED_KINDS.has(format)) {
        coming.held = true;
        opening.heldFor = coming.localId;
        s.channel.hold(true);
      }
      screenReader.layer.setName(name);
      s.annotating = fixedPages;
      // A document saved by an older version as plain text (a .wdoc of the text lens): the text editor takes it from here.
      if (format === 'txt' && !options.asDocument && !options.pictureEdit) void migrateText(s.doc, name, options);
      if (outdated) opening.notice = outdatedPages();
      spellDialog.sendLive();
      startIgnored(s.doc, s);
      s.channel.command({ kind: 'autoFormat', on: autoFormatOn() });
      s.channel.command({ kind: 'autoCorrect', options: autoCorrectOptions(), replacements: autoCorrectReplacements() });
      s.channel.command({ kind: 'liveOwner', owner: liveOwner() });
      if (!opening.none) setStatus(t('app.layingOut', { name }));
    },
    layout(update) {
      if (!firstPage && update.pages.length) {
        firstPage = performance.now() - start;
        clock?.shown();
      }
      applyLayout(update, s);
      // The first pages are the document: the rest is laid out behind them while they are looked at (the status bar counts them).
      // A book reopened at its place stays behind the loading screen until that place is laid out, rather than showing its first page and then jumping.
      const loading = s.editors.loading ?? loadingScreen;
      if (loading.visible && update.pages.length && s.pages.length && !restoringBook() && !halfMade(s.doc)) loading.hide();
      if (update.selection) s.takeSelection(update.selection);
      if (!s.loaded && !opening.none && s === session) setStatus(t('app.layingOutPages', { name, count: s.pages.length, pages: s.pages.length.toLocaleString(getLocale()) }));
    },
    done(count, times, fromRoom) {
      s.loaded = true;
      if (clock) {
        for (const step of ['read', 'embeds', 'room', 'fonts', 'body', 'headers'] as const) clock.add(step, times[step]);
        if (!opening.none) clock.done(opening.kind);
      }
      // The words it opened with, before anything is typed: where today's writing starts (wordHistory.ts).
      if (s.docWords) send({ kind: 'countWords', whole: true, footer: true }, s);
      // A book's place should have come with the last pages (or just after, when it was asked for late): if it hasn't, there is none to show.
      const hold = s.view.readingHold;
      if (hold?.y === null)
        window.setTimeout(() => {
          if (s.view.readingHold !== hold || hold.y !== null) return;
          s.view.readingHold = null;
          hidePagesForPlace(false);
        }, 500);
      // The drawing's editor works on the active pane, so it waits for its own to be that.
      if (isDrawing(s)) whenActive(s, 'showDrawing', () => void showDrawing());
      documentReady();
      if (!halfMade(s.doc)) (s.editors.loading ?? loadingScreen).hide();
      arrange(s);
      if (s.view.pendingView) {
        // Streaming is over, so the restored position can be held to the real page bounds now.
        if (s.view.viewRestored) s.view.userMoved = true;
        const saved = s.view.pendingView.selection;
        // Not in a document with comments: a caret put back inside commented text would open that thread (even a resolved one).
        if (saved && textCaret(s) && commandsSent === commandsAtOpen && s.comments.length === 0) {
          // Where the view was put back too, it stays; otherwise the caret is scrolled into view.
          send({ kind: 'select', paragraph: saved.anchor[0], from: saved.anchor[1], toParagraph: saved.focus[0], to: saved.focus[1], quiet: s.view.viewRestored }, s);
        }
        s.view.pendingView = null;
      }
      const glyphs = s.pages.reduce((n, p) => n + p.glyphCount, 0);
      loadTimes = { pages: count, glyphs, firstPage, total: performance.now() - start, read: times.read, embeds: times.embeds, room: times.room, fonts: times.fonts, body: times.body, headers: times.headers };
      setStatus(opening.none ? t('app.nothingOpen') : t('app.ready', { name }));
      const { jump, picture, typed, unsent } = opening.asked;
      opening.asked = { key: opening.asked.key };
      if (jump && jump.source === s.viewKey) goToHit(jump);
      if (picture && picture.source === s.viewKey) putEditedPicture(picture, s);
      if (typed) void putTypedIn(s, typed);
      // Its room answered at once, and others are editing it: the edits made here before (offline, say) go into what they have.
      else if (fromRoom && unsent) void putTypedIn(s, { mine: unsent.mine, bases: unsent.base ? [unsent.base] : [], unsure: !unsent.base, version: null, older: true });
      if (opening.notice) {
        setStatus(opening.notice);
        opening.notice = undefined;
      }
      if (s.doc.localId) {
        backfillThumbnail(s.doc.localId);
        checkLive(s.doc.localId);
      }
      // A file the person added is kept in the document store as soon as it is open, edited or not.
      else if (options.store && opening === s.doc) keepOpened(s);
    },
    journal(seq, ops) {
      const journal = opening.journal;
      if (!journal || cleared) return;
      const blocked = journal.blocked;
      const kept = ops ? journal.add(seq, ops) : (journal.barrier(seq), false);
      // What can't be kept is only safe once saved. Later edits count on the usual autosave.
      // Its pane's document, whichever pane has the keyboard now.
      if (!kept && !blocked && opening === s.doc) void saveInBrowser(s);
    },
    selection(update) {
      s.takeSelection(update);
    },
    book(key) {
      if (opening === session.doc) startBook(key);
    },
    selectionHtml(text, html) {
      selectionHtml = { text, html };
    },
    roomReplace() {
      void openFromRoom(s);
    },
    checking(on) {
      opening.checking = on;
    },
    roomState(state) {
      // Its pane's document, whichever pane has the keyboard.
      roomStateChanged(state, paneOf(s)());
    },
    roomGone(others) {
      roomGone(opening, others);
    },
    roomSaved(updatedAt) {
      if (opening.room?.watching || opening.room?.catchingUp) void refreshWatched(opening, updatedAt);
      else void accountSaved(opening, updatedAt);
    },
    giveToRoom: (bytes) => giveToRoom(opening, bytes),
    roomRelease() {
      void releaseRoom(opening);
    },
    roomFlush() {
      const shown = sessionShowing(opening);
      if (shown) void saveAndSend(shown);
    },
    pointers(list) {
      // The others' pointers, over its own pane.
      paneOf(s)().editors.pointers?.update(list);
    },
    remoteEdit() {
      // Other people's edits are part of this document too, so they're kept in this browser. Its own, whichever pane has the keyboard.
      if (opening === s.doc) documentEdited(s);
    },
    embedsHidden(stored) {
      if (opening === s.doc) embedsHidden(s, stored);
    },
    review(review) {
      reviewChanged(opening, review);
    },
    error(message, crashed) {
      const fresh = !s.loaded && opening === s.doc;
      s.loaded = true;
      opening.failed = true;
      documentReady();
      void (async () => {
        // A file that could not be read at all (damaged, or not what its name says): nothing is left open, and a dialog says so in
        // plain words, rather than an empty page under a toast that goes away. (Code of an older build is reported as before, and so is a
        // worker that crashed: that is no fault of the file's.)
        if (fresh && !crashed && !(await isChunkOfOldBuild(message, __BUILD_ID__)) && opening === s.doc) {
          openSource('none', 'replace', { pane: s.id });
          showDialog(t('app.cantOpenTitle', { name }), h('div', {}, h('p', { text: t('app.cantOpenBody') }), message ? h('p', { class: 'wm-find-message', text: t('app.cantOpenDetail', { message }) }) : null));
          return;
        }
        await reportOpenFailure(message, (message) => t('app.documentError', { name, message }));
      })();
    },
    notice: (message) => reportError(message),
    vectorScene(state) {
      s.vectorSteps = { canUndo: state.canUndo, canRedo: state.canRedo };
      if (state.scene) {
        s.latestVectorScene = state.scene;
        // Its own pane's editor, whichever pane has the keyboard.
        const own = s.editors.vector;
        if (own?.editor.active) own.syncScene(state.scene);
        pagesPanel.refresh();
      }
      requestRender();
    },
    shapes(state) {
      s.layerSteps = { canUndo: state.canUndo, canRedo: state.canRedo };
      (s.editors.draw ?? drawLayer).bind(state.width, state.height, state.shapes);
      if (isPicture(s)) whenActive(s, 'pictureBase', () => void loadPictureBase());
      requestRender();
    },
  }, requestedRoom, keptRoom !== null, keptRoom ? options.version : undefined, options.pdfPassword, options.ask?.again, opening.shared !== null);
  if (isHeld(opening.localId)) s.channel.hold(true);
  focusInput();
}

// --- Documents edited one person at a time (PDFs, pictures: see ROOM_POLICY in @golemdocs/ops) ---------------------------------

/** Saves the open document and sends it to the account now, rather than after the usual pause. */
async function saveAndSend(s: DocumentSession = session): Promise<void> {
  const doc = s.doc;
  saveIfEdited(s);
  await saving;
  if (doc.shared) await uploadShared(s);
  else await flushUploads();
}

/** Someone takes over the document this person holds: what they have is saved and sent first, then it is theirs. */
async function releaseRoom(doc: OpenDocument): Promise<void> {
  // In whichever pane shows it: someone is waiting to take it over.
  const s = sessionShowing(doc);
  if (!s) return;
  try {
    await saveAndSend(s);
  } finally {
    const now = sessionShowing(doc);
    if (now?.sheetRoomHandle) now.sheetRoomHandle.client.released();
    else now?.channel.roomReleased();
  }
}

const WATCHED_RETRY_MS = 3000;


/**
 * Watching a document someone else holds, it was saved: it is opened again from the account, as it is now, keeping its room and
 * where it was scrolled to. Saves that arrive while it is being opened are taken together, once it is.
 */
async function refreshWatched(doc: OpenDocument, updatedAt?: number): Promise<void> {
  // Opened again through the open path, so in its pane once that has the keyboard (it can't be changed meanwhile).
  const shown = sessionShowing(doc);
  if (shown && shown !== session) return whenActive(shown, 'refreshWatched', () => void refreshWatched(doc, updatedAt));
  if (session.doc !== doc || !(doc.room?.watching || doc.room?.catchingUp)) return;
  if (session.watchedOpening) {
    session.watchedNext = Math.max(session.watchedNext ?? 0, updatedAt ?? 0);
    return;
  }
  const pane = session.id;
  // The person went to another pane while it was fetched: it waits for its own to have the keyboard again.
  let away = false;
  const left = (): boolean => session.doc !== doc && ((away = !!sessionShowing(doc)), true);
  session.watchedOpening = true;
  try {
    const shared = doc.shared ? sharedDocs.get(doc.shared.id) : undefined;
    // Not from the library's list alone: a save heard just after the document opened (someone taking it over) would be dropped.
    const cloudId = !shared && doc.localId ? await library.cloudIdOf(doc.localId) : undefined;
    if (left()) return;
    if (!doc.shared && !cloudId) throw new Error('not in the account yet'); // tried again in a moment
    if (doc.shared && !shared) throw new Error('not in the shared list yet');
    const wait = (): void => {
      if (newPending()) throw new Error('a new document is on its way'); // tried again, if that doesn't come
    };
    const ask: OpenAsk = { key: session.viewKey }; // back where it was
    if (shared) {
      const bytes = await downloadDocument(shared.id);
      if (left()) return;
      wait();
      open(storedSource(shared.name, bytes), { shared, keepRoom: true, version: updatedAt, ask });
    } else if (cloudId) {
      const { info, bytes } = await openFromCloud({ id: cloudId, name: doc.name, updatedAt }, account?.id);
      if (left()) return;
      wait();
      const source = storedSource(info.name, bytes);
      open(source, { localId: info.id, cloudId, keepRoom: true, version: updatedAt, ask });
    }
  } catch (e) {
    // It stays as it is (and can't be changed) until it can be opened again.
    console.warn('could not open the saved document again', e);
    window.setTimeout(() => void refreshWatched(doc, updatedAt), WATCHED_RETRY_MS);
  } finally {
    // Its pane's, whichever has the keyboard now (opened again, the document has a new session there).
    const s = paneSessions.get(pane);
    if (s) {
      const next = away ? Math.max(s.watchedNext ?? 0, updatedAt ?? 0) : s.watchedNext;
      s.watchedOpening = false;
      s.watchedNext = null;
      if (next !== null) void refreshWatched(s.doc, next || undefined);
    }
  }
}

/**
 * A document open here alone was saved to the account (its room says so: see RoomClient). When that wasn't this browser (an ai app
 * working in a vault folder on another computer, say), the account's version is put in in place, as after a vault sync, so the next save here starts from it rather
 * than making a "(conflicted copy)". Edits here that the account hasn't got are left alone: their upload keeps both, as before.
 */
async function accountSaved(doc: OpenDocument, updatedAt: number): Promise<void> {
  // The account's version is put in through the open path, so in its pane once that has the keyboard.
  const shown = sessionShowing(doc);
  if (shown && shown !== session) return whenActive(shown, 'accountSaved', () => void accountSaved(doc, updatedAt));
  if (session.doc !== doc || !doc.localId || doc.shared || !account) return;
  await newerVersions.get(doc.localId)?.done;
  // This browser's own save is announced too, before its answer is back: let it finish, then see whose save it was.
  await flushUploads().catch(() => {});
  const info = (await getSaved(doc.localId).catch(() => null))?.info;
  if (session.doc !== doc || doc.unsavedSince !== 0 || doc.room?.mode === 'shared' || !info?.cloudId) return;
  if (info.updatedAt > (info.cloudSyncedAt ?? 0)) return;
  if ((info.cloudUpdatedAt ?? 0) >= updatedAt) {
    // The copy here has it: this page's own save, or one of another tab's, which isn't on screen here (and would be handed to whoever comes without it).
    if ((doc.holds ?? updatedAt) < updatedAt && !withOthers(doc.localId) && !(await refreshFromStore(doc))) await openStored(doc);
    return;
  }
  await refreshLibrary();
  // Never older than the save heard of: the listing may have been overtaken by another before it landed (see `cloudAtLeast`).
  const cloud = cloudAtLeast(library.entries.find((e) => e.local?.id === doc.localId)?.cloud, { id: info.cloudId, name: info.name, updatedAt });
  await holdBase(doc);
  await openFromCloud(cloud, account.id).catch(() => {});
  if (withOthers(doc.localId)) return; // someone came meanwhile
  if (!newPending() && session.doc === doc && doc.unsavedSince === 0 && !(await refreshFromStore(doc))) await openStored(doc);
}

/** Someone else holds the open document (one edited by one person at a time): says so, and is true. Also true, saying nothing, for a moment while its newest save is being opened. */
function refuseWhileWatching(): boolean {
  const room = session.doc.room;
  if (session.doc.heldFor || session.doc.checking) {
    reportError(t(session.doc.heldFor ? 'app.fetchingNewer' : 'app.checkingOthers', { name: session.doc.name }), 'info');
    return true;
  }
  if (!room?.watching) return !!room?.catchingUp;
  reportError(room.holder?.mine ? t('room.watchingMineNoEdit') : t('room.watchingNoEdit', { name: room.holder?.name ?? '' }));
  return true;
}

/**
 * Watching a document someone else holds, this copy has changes the account doesn't (made here before it was opened, say): they are
 * kept as a "(conflicted copy)" in the account, never sent over the holder's, and the holder's version is opened in their place.
 */
let keeping: Promise<unknown> = Promise.resolve();

async function keepWatchedEdits(doc: OpenDocument): Promise<void> {
  const id = doc.localId;
  if (!id) return;
  // One at a time: the second finds nothing left to keep.
  const turn = keeping.then(() => saving).then(() => keepAsConflictCopy(id));
  keeping = turn.catch(() => {});
  const kept = await turn;
  if (!kept) return;
  library.putCloud(kept);
  putDocInCatalogue(kept);
  if (session.doc === doc) notify(t('room.keptAsCopy', { name: await shownName(kept.name, kept.wrappedKey) }));
  void refreshWatched(doc);
}

/** Asks to hold the open document someone else is editing (it is theirs to save first). */
function takeOverEditing(): boolean {
  if (!session.doc.room?.watching) return false;
  if (session.sheetRoomHandle) session.sheetRoomHandle.client.takeOver();
  else session.channel.takeOver();
  setStatus(t('room.takingOver'));
  return true;
}

/**
 * The document has no room after all: it could not be joined, or the connection was lost while this person was alone in it. It is
 * edited and saved as if it never had one, and the room is joined again once the document is next saved to the account. `others`: the
 * others there share another version of it, which this one goes into: joined again at once.
 */
function roomGone(doc: OpenDocument, others = false): void {
  const s = sessionShowing(doc);
  if (!s) return;
  doc.room = null;
  doc.roomRequested = false;
  if (doc.localId && account) doc.agreed ??= agreedVersion(doc.localId);
  // Refused while the room was being handed it, which came to nothing.
  if (doc.handing !== undefined && doc.localId) scheduleUpload(doc.localId);
  doc.handing = undefined;
  // (It may have got there: what the others have then began as that.)
  if (doc.gave) (doc.sentEarly ??= []).push(doc.gave.bytes);
  doc.gave = undefined;
  if (others) comeIn(doc);
  else if (doc.overtaken) void putOvertakenIn(s);
  s.editors.pointers?.update([]);
  requestRender();
  // What the window shows is the active document's.
  if (s !== session) return;
  lastRoomText = '';
  showWatch();
  showSync();
}

/** Joins the room of an open document that has none: others share it there, and it is opened again from that (`openFromRoom`). */
function comeIn(doc: OpenDocument): void {
  const s = sessionShowing(doc);
  const cloudId = doc.shared?.id ?? library.local.find((d) => d.id === doc.localId)?.cloudId;
  if (s && cloudId && !doc.room) whenActive(s, 'joinRoomOf', () => sessionShowing(doc) === s && joinRoomOf(doc, cloudId));
}

/** A plain text document opened by the layout worker (one saved by an older version) is given to the text editor, as the text it says. */
async function migrateText(doc: OpenDocument, name: string, options: { localId?: string; shared?: CloudDocument }): Promise<void> {
  try {
    // The same source, and what it was opened for; the switch that made it text says what it left out. Taken now: the worker's
    // layout, which may finish while the text is converted, would say it and use it up.
    const ask: OpenAsk = { ...doc.asked, notice: doc.notice };
    const bytes = await session.channel.convert('txt');
    if (session.doc !== doc) return;
    await openLarge(name, bytes, { localId: options.localId, shared: options.shared, ask });
  } catch (e) {
    console.error(e);
  }
}

/**
 * The room of an open document ended for good, as it does when the document is encrypted on another device: if that is why, the library is listed
 * again now, so its name doesn't stay on screen here while locked. (Otherwise it is left alone: one deleted there keeps its copy here for now.)
 */
async function encryptedElsewhere(localId: string): Promise<void> {
  const cloudId = (await getSavedInfo(localId).catch(() => null))?.cloudId;
  const listed = cloudId && (await listDocuments().catch(() => [])).find((d) => d.id === cloudId);
  if (listed && listed.encrypted) await library.refresh();
}

/** Where the document stands in its room changed (from the layout worker for a document, from the text editor's own room for a text file). */
function roomStateChanged(state: RoomState, s: DocumentSession = session): void {
  const doc = s.doc;
  // What the window says (the notes, the status, Screen Reader Mode) is the active document's.
  const shown = s === session;
  const was = doc.room;
  doc.room = state;
  doc.agreed = doc.sentEarly = undefined; // only until its room answers, or once it is lost (`roomGone`)
  if (state.mode === 'shared' || doc.localId) doc.openedFrom = undefined;
  if (state.mode === 'shared') doc.journal?.clear(); // the room holds the edits now
  // What the others typed is in it, whatever this browser's copy was: never taken for a new document's blank.
  if (state.mode === 'shared') {
    doc.sharedOnce = true;
    doc.blank = false;
    doc.holds = doc.held = doc.sending = doc.handing = doc.gave = undefined; // the room saves it now
    if (doc.shared) [doc.shared.dirty, doc.shared.error] = [false, null];
    if (doc.overtaken) void putOvertakenIn(s);
  }
  // Someone joined while the Markdown source shows: it goes back to the document now, before their edits arrive under it.
  if (state.mode === 'shared' && s.markdownSource?.doc === doc && shown) void leaveMarkdownSource();
  if (shown) screenReader.room(state.people.filter((p) => !p.me).map((p) => p.name));
  const text = describeRoom(state);
  if (shown && text !== lastRoomText) notify(text || t('app.editingAlone'));
  if (shown) lastRoomText = text;
  // The server saves while several people are editing: an upload from here would be refused.
  if (state.mode !== 'solo' && doc.localId) void uploads.forget([doc.localId]);
  // Back to saving from here: the server's last version is what this copy now continues from.
  if (was && was.mode !== 'solo' && state.mode === 'solo') void resumeAfterRoom(doc, state.left);
  if (state.mode === 'offline') {
    if (shown) notify(t('app.roomLost'));
    if (was?.mode !== 'offline') {
      rejoinWhenBack(doc);
      if (!doc.shared && !doc.encrypted && doc.localId) void encryptedElsewhere(doc.localId);
    }
  }
  // Watching, with changes made here that the account doesn't have: kept as a copy, and the holder's version opened instead.
  if (state.watching && !was?.watching && doc.localId) {
    saveIfEdited(s);
    void keepWatchedEdits(doc).catch((e) => console.warn('could not keep the changes made here', e));
  }
  // Holding the document now (someone left it, or it was taken over): it can be edited. Watching now: what was being drawn or cropped is let go.
  if (shown && was?.watching && !state.watching && state.mode !== 'offline') notify(t('room.nowEditing'));
  if (state.watching && !was?.watching) {
    s.editors.draw?.cancel();
    s.editors.crop?.cancel();
  }
  // This session has just become the one that updates the live blocks of the document edited together: it catches up.
  if (state.mode === 'shared' && state.liveUpdater && !(was?.mode === 'shared' && was.liveUpdater) && doc.localId) checkLive(doc.localId, false);
  requestRender();
  if (!shown) return;
  showWatch();
  showSync();
}


function leaveSheetRoom(s: DocumentSession = session, pageGone = false): void {
  s.sheetRoomHandle?.client.leave(pageGone);
  s.sheetRoomHandle = null;
  s.sheetRoomDoc = null;
}

/**
 * A workbook or a deck in the account has a room of its own, watched (see sheet/sheetSync.ts): one session edits it, the others
 * look. A workbook's is a `cells` room, a deck's a `slides` room, an audio file's (one that can be edited) an `audio` room.
 */
async function joinSheetRoom(doc: OpenDocument, cloudId: string): Promise<void> {
  // The pane it is joined for, and its editors, whichever pane has the keyboard when the room speaks (`shown`: the session the
  // pane shows by then; a new open there hands the room over with it).
  const shown = paneOf(session);
  const { sheet, slides, media } = editorsOf(session);
  const room = networkRoom(cloudId);
  const deck = slides.active;
  const audio = media.active;
  const still = (): boolean => (audio ? media.active : deck ? slides.active : sheet.active);
  if (!room || doc.roomRequested || shown().doc !== doc || !still()) return;
  doc.roomRequested = true;
  // The room client is loaded with the first workbook that has a room.
  const { sheetRoom } = await import('./sheet/sheetSync.ts');
  if (shown().doc !== doc || !still()) {
    doc.roomRequested = false;
    return;
  }
  shown().sheetRoomDoc = doc;
  /** The room's workbook, if it is the one open in its pane. */
  const open = (): OpenDocument | null => {
    const s = shown();
    return s.sheetRoomDoc && s.doc === s.sheetRoomDoc ? s.sheetRoomDoc : null;
  };
  const handle = sheetRoom({
    docId: cloudId,
    client: crypto.randomUUID(),
    name: room.user,
    color: room.color,
    kind: audio ? 'audio' : deck ? 'slides' : 'cells',
    serialize: async () => (audio ? await mediaBytes(shown()) : deck ? await slides.save() : (await sheet.save())?.stored) ?? new Uint8Array(0),
    changed: (state) => {
      const d = open();
      if (!d) return;
      // Watching (someone else holds it), or only allowed to look: read-only.
      const readOnly = state.role === 'viewer' || state.watching || state.catchingUp || d.shared?.role === 'viewer';
      if (audio) {
        if (shown() === session) setAudioReadOnly(readOnly);
        else shown().audioReadOnly = readOnly;
      } else if (deck) slides.readOnly = readOnly;
      else sheet.readOnly = readOnly;
      roomStateChanged(state, shown());
    },
    // What the room holds is this session's own editing (alone in it): no copy kept of what it replaces (docs/unread.md).
    upload: async (bytes) => {
      await saveDocument(cloudId, bytes, undefined, undefined, true);
    },
    lost: () => {
      const d = open();
      if (shown().sheetRoomHandle === handle) leaveSheetRoom(shown());
      if (d) roomGone(d);
    },
    saved: (updatedAt) => {
      const d = open();
      if (!d) return;
      if (d.room?.watching || d.room?.catchingUp) void refreshWatched(d, updatedAt);
      else void accountSaved(d, updatedAt);
    },
    release: () => {
      const d = open();
      if (d) void releaseRoom(d);
    },
    flush: () => {
      if (open()) void saveAndSend(shown());
    },
  });
  shown().sheetRoomHandle = handle;
  try {
    const start = await handle.client.join();
    if (!open() || shown().sheetRoomHandle !== handle) return handle.client.leave();
    handle.client.ready(start);
  } catch {
    // No room to be had: the workbook is edited alone, and saved as usual.
    handle.client.leave();
    if (shown().sheetRoomHandle !== handle) return; // left meanwhile (it may be joining another)
    shown().sheetRoomHandle = null;
    doc.roomRequested = false;
  }
}

function leaveTextRoom(s: DocumentSession = session, pageGone = false): void {
  s.textRoomHandle?.client.leave(pageGone);
  s.textRoomHandle = null;
}

/** The lines of a text file. */
const linesOf = (bytes: Uint8Array): string[] => new TextDecoder().decode(toUtf8WithEncoding(bytes).bytes).split(/\r?\n/);

/** A big text file in the account is edited together with others in a room of its own (see textEditor/textSync.ts), joined here like a document's room is joined by the layout worker. */
async function joinTextRoom(doc: OpenDocument, cloudId: string): Promise<void> {
  // The pane it is joined for and its text editor, whichever pane has the keyboard when the room speaks.
  const shown = paneOf(session);
  const text = editorsOf(session).text;
  const view = text.editor;
  const room = networkRoom(cloudId);
  if (!view || !room || doc.roomRequested || shown().doc !== doc) return;
  if (text.size > MAX_SHARED_TEXT_BYTES) return notify(t('textEditor.tooBigToShare', { max: '16 MB' }));
  doc.roomRequested = true;
  const handle = await text.room({
    docId: cloudId,
    client: crypto.randomUUID(),
    name: room.user,
    color: room.color,
    view: () => (text.editor === view ? view : null),
    changed: (state) => {
      if (shown().doc !== doc) return;
      view.readOnly = state.role === 'viewer' || isHeld(doc.localId);
      roomStateChanged(state, shown());
    },
    remoteEdit: () => {
      if (shown().doc === doc) documentEdited(shown());
    },
    upload: (bytes) => giveToRoom(doc, bytes),
    lost: (others) => {
      if (shown().textRoomHandle === handle) leaveTextRoom(shown());
      roomGone(doc, others);
    },
  });
  shown().textRoomHandle = handle;
  try {
    const start = await handle.client.join();
    if (shown().doc !== doc || text.editor !== view) return handle.client.leave();
    // Others are editing: the room's file is the one to open (as UTF-8: a room keeps it so whatever the file was).
    let replaced = false;
    if (start.kind === 'room') {
      // What was changed before the room was heard from gives way to the room's text, and is kept (`keepReplaced`): all of it, so nothing more is typed meanwhile.
      view.readOnly = true;
      const info = doc.localId ? await getSavedInfo(doc.localId).catch(() => null) : null;
      const mine = doc.unsavedSince || doc.changed || doc.olderEdits || (info && hasUnsentEdits(info)) ? text.snapshot() : null;
      // Unless the others have it already: it was sent since, say. (With one of the versions they may have started from not known, only if theirs is the same.)
      const bases = mine && (await startedFrom(doc, (await doc.agreed) ?? doc.openedFrom ?? (doc.olderEdits ? null : text.original), info));
      if (mine && bases && !changesKeptSince(bases.map((base) => linesOf(base ?? start.bytes)), linesOf(mine), linesOf(start.bytes)) && shown().doc === doc && text.editor === view) {
        // (Never merged, so it isn't known that they changed the same place, or anything.)
        await keepReplaced(doc, mine, null, !!doc.olderEdits, true);
        replaced = true;
      }
      if (shown().doc !== doc || text.editor !== view) return handle.client.leave();
      if (doc.shared) doc.shared.dirty = false;
      text.open(text.fileName, start.bytes, { encoding: 'utf-8', bom: false, original: null });
      view.readOnly = doc.shared?.role === 'viewer';
    }
    handle.client.ready(start);
    if (replaced && doc.localId) documentEdited(shown()); // the copy here is the room's text from now on
  } catch {
    // No room to be had: the file is edited alone, and saved as usual.
    if (shown().doc === doc) view.readOnly = doc.shared?.role === 'viewer' || isHeld(doc.localId);
    handle.client.leave();
    if (shown().textRoomHandle !== handle) return; // left meanwhile (it may be joining another)
    shown().textRoomHandle = null;
    doc.roomRequested = false;
  }
}

// --- Collaboration ---------------------------------------------------------------------
// A cloud document is edited together with others in the multiplayer server's room (see collab/roomClient.ts).

const USER_COLORS = [0xe8590c, 0x2f9e44, 0x7048e8, 0xd6336c, 0x1098ad, 0xf08c00];
const userColor = USER_COLORS[Math.floor(Math.random() * USER_COLORS.length)];
const guestNumber = Math.floor(Math.random() * 900 + 100);
const guestName = (): string => t('app.guestName', { number: guestNumber });

/** The multiplayer server's room for a cloud document, when signed in (else the document is edited on its own). */
function networkRoom(cloudId: string | undefined): RoomOptions | undefined {
  // An encrypted document never has a room: the server would read the edits it orders (docs/encrypted-folders.md).
  if (!cloudId || !account || encryptedDocumentKey(cloudId) || session.doc.encrypted) return undefined;
  // Shown while a newer version is on its way: joined once that is in, or whoever comes there would be given the older one.
  if ([...newerVersions.values()].some((n) => n.cloud.id === cloudId)) return undefined;
  return { docId: cloudId, user: account.name ?? account.email ?? guestName(), color: userColor };
}

let lastRoomText = '';

/**
 * The room stopped saving for us (we are alone again). What is in this browser is the document as
 * the server last saved it, so it continues from the cloud's current version: without this, its next
 * upload would look like it started from an older one and be kept as a "(conflicted copy)". `left`: the version the room says it left
 * (a room from before 0.71.3 doesn't): one saved elsewhere since isn't on screen here.
 */
async function resumeAfterRoom(doc: OpenDocument, left?: number): Promise<void> {
  if (left !== undefined) doc.holds = left;
  if (doc.shared) return resumeShared(doc, left);
  try {
    await saving;
    const info = library.local.find((d) => d.id === doc.localId);
    const cloud = info?.cloudId ? (await listDocuments()).find((d) => d.id === info.cloudId) : undefined;
    if (doc === session.doc && info?.cloudId && cloud) {
      const at = left ?? cloud.updatedAt;
      if (doc.room?.mode !== 'shared') doc.holds ??= at;
      // Only the version it continues from changes; edits made since still count as unsent. (Nothing was saved there: it still has that one's bytes.)
      if (info.cloudUpdatedAt !== at) {
        await markSynced(info.id, { cloudId: info.cloudId, syncedAt: info.cloudSyncedAt ?? 0, cloudUpdatedAt: at });
        void holdLeft(doc, info.cloudId);
      }
      library.putCloud(cloud);
    }
  } catch {
    // Offline: the next upload sorts itself out as any other.
  }
  if (doc === session.doc) documentEdited(); // saves the copy, and so uploads it
}

/** The same for someone else's document, which has no copy here: its next save says which version it goes on from, or it would go over the owner's unseen. */
async function resumeShared(doc: OpenDocument, left: number | undefined): Promise<void> {
  const { id } = doc.shared!;
  const alone = () => doc.room?.mode !== 'shared';
  if (left === undefined) {
    doc.resuming = listedNow(doc, id).then(
      (cloud) => void (alone() && (doc.holds ??= cloud?.updatedAt)),
      () => undefined, // offline: the save after it fails too
    );
    await doc.resuming;
  }
  const s = sessionShowing(doc);
  if (s && alone()) documentEdited(s);
  await holdLeft(doc, id);
}

/** Alone again, what the document goes on from is fetched, to tell what is changed here from what is changed there. */
async function holdLeft(doc: OpenDocument, cloudId: string): Promise<void> {
  const at = doc.holds;
  if (at === undefined) return;
  const bytes = await downloadDocument(cloudId).then((file) => new Uint8Array(file), () => null);
  const cloud = bytes && (await listedNow(doc, cloudId).catch(() => undefined));
  if (!bytes || cloud?.updatedAt !== at || doc.holds !== at || doc.room?.mode === 'shared') return;
  doc.held = { at, bytes };
  if (doc.shared) doc.openedFrom ??= bytes;
  // The copy here goes on from it too: with a save made elsewhere before its next one goes, the two are merged from this.
  else if (doc.localId) await keepSyncedBase(doc.localId, cloudId, at, bytes).catch(() => {});
}

/** What the status line says about the room. */
function describeRoom(state: RoomState): string {
  // Offline, nobody else's edits arrive and nobody sees these: who was here last is not who is here now. Alone, it says
  // nothing, as with no room: the save indicator already says Offline.
  if (state.mode === 'offline' || (state.mode === 'shared' && !navigator.onLine)) return t('app.roomConnectionLost');
  const others = state.people.length - 1;
  const parts: string[] = [];
  if (state.role === 'viewer') parts.push(t('app.roomViewOnly'));
  if (others > 0) parts.push(t('app.roomPeople', { count: state.people.length }));
  return parts.join(' · ');
}

/**
 * Every document open here: one today (`session.doc`), each pane's once there are several (docs/panes-stage-2.md). What the app checks
 * about all of them (unsaved edits before an update, the vault's copies, live blocks) asks this rather than `session.doc`.
 */
const openDocuments = (): OpenDocument[] => sessions().map((s) => s.doc);

/** Whether its room has been asked for and hasn't answered yet. */
const awaitsRoom = (doc: OpenDocument): boolean => doc.roomRequested && !doc.room && !doc.roomless;

/** Others may be editing the open document with this person now (a room). */
const sharedLive = (s: DocumentSession = session): boolean => s.doc.room?.mode === 'shared';


// Every pane's document is kept and leaves its room, not only the one with the keyboard: the layout worker's rooms, and those
// the page holds itself (a workbook's, a deck's, an audio file's, a text file's). Each says the page is going away (`pageGone`), so
// a watched room keeps the document for a reloaded page rather than handing it to another window at once.
window.addEventListener('pagehide', () => {
  for (const s of sessions()) {
    rememberView(s);
    void s.reading?.send(true);
    void s.docWords?.flush(true);
    saveIfEdited(s);
    s.channel.leave();
    leaveSheetRoom(s, true);
    leaveTextRoom(s, true);
  }
  letPageGo();
});
// Back from the back/forward cache: the room was left on the way out (above), so edits here would
// reach no one. Reloading joins it again, at the view and with the edits saved on the way out.
window.addEventListener('pageshow', (event) => {
  holdPage();
  if (event.persisted && openDocuments().some((doc) => doc.roomRequested)) location.reload();
});


/** A layout from the worker: the session takes its pages, and what shows them follows (the panels, the arrangement, the view). */
function applyLayout(update: LayoutUpdate, s: DocumentSession = session): void {
  s.applyPages(update);
  // Pages, Overview, the reading layer and the outline show the active pane: another pane's layout leaves them be (`activate`
  // gives them its pages when it becomes the active one).
  const active = s === session;
  if (active) {
    screenReader.layout(update.drop);
    pagesPanel.setPages(s.pages);
    flowMap.setPages(s.pages, true);
  }
  arrange(s);
  // The file changed outside the app: the text that was at the top of the view stays there. In a book, the place being read is brought there.
  // A long layout sends that place with every slice; once the person scrolls (or the caret is brought into view), they lead.
  if (!update.keep) s.view.keepHeldAt = null;
  else if (s.view.keepHeldAt === 'let go' || (s.view.keepHeldAt !== null && Math.abs(s.view.camera.y - s.view.keepHeldAt) > 1)) s.view.keepHeldAt = 'let go';
  const kept = s.view.keepHeldAt !== 'let go' && update.keep && s.pagesById.get(update.keep.page);
  if (kept && isBook() && s.view.readingHold) showReadingPlace(kept, update.keep!.y, update.keep!.screen);
  else if (kept) s.view.camera.y = kept.y + update.keep!.y - (update.keep!.screen ?? 0);
  if (kept) {
    clampView(s);
    s.view.keepHeldAt = s.view.camera.y;
  }
  const { from, to } = reach(s);
  s.shelf.keep(s.pages.slice(from, to));
  if (active) refreshOutlineSoon(); // headings change only as the text is laid out again
  if (s.newDrawingSince) {
    for (const page of s.pages) {
      const added = page.images.find((i) => i.svg && !s.newDrawingSince!.has(i.svg));
      if (added?.svg) {
        s.newDrawingSince = null;
        void editEmbeddedDrawing(page.id, added.svg);
        break;
      }
    }
  }
}

/** Where the pages in view and a screen either side are in `pages`. */
function reach(s: DocumentSession = session): { from: number; to: number } {
  return nearRange(s.pages, { top: s.view.camera.y, bottom: s.view.camera.y + s.view.camera.height / s.view.camera.scale }, 1);
}

/** Positions pages; places the camera the first time, and keeps a grid fitted while it grows. */
function arrange(s: DocumentSession = session): void {
  // A big text file draws itself, on this camera: the empty document under it must not move it.
  if (s.editors.text?.active) return;
  const aspect = s.view.width / Math.max(1, s.view.height);
  const joined = pagesJoined(s);
  const gap = reflowing(s) || joined ? 0 : PAGE_GAP;
  // Hiding the space between pages hides the margins at each seam too, as Word does; the document's own top and bottom keep theirs.
  for (let i = 0; i < s.pages.length; i++) s.pages[i].shown = joined ? joinedBand(i, s.pages.length, s.pages[i].bodyBand, s.pages[i].height) : null;
  if (s.view.grid) s.view.bounds = arrangeGrid(s.pages, s.expectedPages, aspect, gap, s.view.gridState);
  else {
    s.view.gridState.blanks.length = 0;
    s.view.bounds = arrangePages(s.pages, 1, gap);
  }
  renderer.blanks = s.view.gridState.blanks;
  if (s.pages.length && (!s.view.cameraPlaced || (s.view.grid && !s.view.userMoved))) placeCamera(s);
  requestRender();
}

/** The pages touch: the space between them is hidden (Print layout only). */
function pagesJoined(s: DocumentSession = session): boolean {
  return collapsePages && wordView(s);
}

/** Flow view is on, and applies to this document (not a PDF's own pages, a picture or the page grid). */
function reflowing(s: DocumentSession = session): boolean {
  return s.view.mode === 'flow' && !s.annotating && !isPicture(s) && !isDrawing(s) && !s.view.grid;
}

/** Flow view: the width in points the text should fill at the current zoom. */
function reflowTarget(s: DocumentSession = session): number | null {
  return reflowing(s) ? Math.round(s.view.width / (s.view.camera.zoom * CSS_PX_PER_POINT)) : null;
}


/** Tells the worker the width to lay out at when it has changed (a resize or zoom), once things settle, and Flow's options when they change. */
function syncReflow(immediate = false, s: DocumentSession = session): void {
  const target = reflowTarget(s);
  const { lineLength, pageBreaks } = flowOptions();
  const flow = `${lineLength}/${pageBreaks}`;
  if (target === s.view.reflowSent && (flow === s.view.flowSent || target === null)) return;
  const send = (): void => {
    const was = s.view.reflowSent;
    s.view.reflowSent = reflowTarget(s);
    s.view.flowSent = flow;
    // Flow's width changes under a document already laid out in Flow: the reader's place is kept where it is on screen.
    const view = was !== null && s.view.reflowSent !== null && s.loaded && !s.keepPages ? readingPoint() : undefined;
    s.channel.setReflow(s.view.reflowSent, lineCharacters(lineLength), pageBreaks, view);
  };
  clearTimeout(s.view.reflowTimer);
  if (immediate || target === null || target === s.view.reflowSent) send();
  else s.view.reflowTimer = window.setTimeout(send, 150);
}

/**
 * The point to keep still on screen while Flow lays the text out again: the caret when it is in view (what is being written),
 * else the middle of the window. A point of a page as laid out now, and how far below the top of the view it is, in points.
 */
function readingPoint(): { page: number; x: number; y: number; screen: number } | undefined {
  const viewHeight = session.view.height / (session.view.camera.zoom * CSS_PX_PER_POINT);
  const caret = session.selection.focus ?? session.selection.caret;
  const page = caret && session.pagesById.get(caret.page);
  if (caret && page) {
    const top = page.y + caret.y;
    if (top >= session.view.camera.y && top + caret.height <= session.view.camera.y + viewHeight) return { page: caret.page, x: caret.x, y: caret.y + caret.height / 2, screen: top + caret.height / 2 - session.view.camera.y };
  }
  const middle = pageAt(session.view.width / 2, session.view.height / 2);
  if (!middle) return undefined;
  return { page: middle.page.id, x: middle.page.width / 2, y: middle.y, screen: viewHeight / 2 };
}

/** Focus mode is on and applies here (Flow view on a document of text). */
/** A pane's document is held by an editor of its own (a text file, a workbook, a deck), not laid out as pages. */
const editorHolds = (s: DocumentSession): boolean => !!(s.editors.text?.active || s.editors.sheet?.active || s.editors.slides?.active);
const focusing = (s: DocumentSession = session): boolean => reflowing(s) && !editorHolds(s) && flowOptions().focus;
/** Typewriter scrolling is on and applies here. */
const typewriting = (s: DocumentSession = session): boolean => reflowing(s) && !editorHolds(s) && flowOptions().typewriter;

/** Tells the worker whether selections should carry the paragraph's band (focus mode), and stops fading when it is off. */
function syncFocus(s: DocumentSession = session): void {
  const on = focusing(s);
  if (!on) s.view.focusBand = null;
  if (on === s.view.focusSent) return;
  s.view.focusSent = on;
  s.channel.setFocusBand(on);
}

/** Word's page view (not reflowed text, a grid or a picture). */
const wordView = (s: DocumentSession = session): boolean => !reflowing(s) && !s.view.grid && !isPicture(s) && !isDrawing(s);

/** Gray kept beside a page that was zoomed to fit the screen's width. */
const PAGE_FIT_MARGIN_PX = 16;

/** A drawing was just changed and opened again: the view stays where it was. */
let keepCamera = false;

function placeCamera(s: DocumentSession = session): void {
  const first = !s.view.cameraPlaced;
  s.view.cameraPlaced = true;
  // A workbook places its own camera when it opens (openSheet): pages left from the last document, or a resize, must not move it.
  if ((s.editors.sheet ?? sheetView).active || (s.editors.slides ?? slidesView).active) return;
  if (keepCamera) {
    keepCamera = false;
    s.view.viewRestored = true;
    return;
  }
  const saved = s.view.pendingView?.camera;
  if (saved && saved.reflow === reflowing(s) && !s.view.grid) {
    s.view.camera.zoom = Math.min(Math.max(saved.zoom, s.view.camera.minZoom), s.view.camera.maxZoom);
    s.view.camera.x = saved.x;
    s.view.camera.y = saved.y;
    s.view.viewRestored = true;
    return;
  }
  if (reflowing(s)) {
    // Flow view: the text fills the window from the top, at the zoom the user has (clampView centres it).
    s.view.camera.x = s.view.bounds.x;
    s.view.camera.y = s.view.bounds.y;
  } else if (s.view.grid) {
    s.view.camera.fit(s.view.bounds, s.view.width, s.view.height);
  } else if (isPicture(s) || isDrawing(s)) {
    // A picture or drawing: the whole page in view.
    s.view.camera.fit(s.view.bounds, s.view.width, s.view.height, 32);
  } else {
    // Word's view: first page at 100%, centered, with a little gray above it. On a screen narrower
    // than the page, zoomed out until the page's width fits. Once placed, a page at 100% stays so when the view narrows (a
    // panel opening beside it): only one zoomed out to fit follows the view's width. A window narrowed to a phone's width
    // always fits, or most of the page would be off the screen.
    const fit = Math.min(1, Math.max(0.1, (s.view.width - PAGE_FIT_MARGIN_PX) / (s.view.bounds.width * CSS_PX_PER_POINT)));
    s.view.camera.zoom = first || s.view.camera.zoom < 1 || narrow().matches ? fit : s.view.camera.zoom;
    const pointsPerCss = 1 / (s.view.camera.zoom * CSS_PX_PER_POINT);
    s.view.camera.x = s.view.bounds.x + s.view.bounds.width / 2 - (s.view.width / 2) * pointsPerCss;
    s.view.camera.y = s.view.bounds.y - 24 * pointsPerCss;
  }
}

/** A document pane's loading screen and No Document screen, on its viewport. */
function makeLoadingScreen(viewport: HTMLElement): LoadingScreen {
  const loading = new LoadingScreen(viewport, (screen) => {
    const s = sessions().find((x) => x.editors.loading === screen);
    if (s) activate(s);
    focusInput();
  });
  loading.onCover = requestRender; // `syncCovered`
  return loading;
}
function makeNothingOpenScreen(viewport: HTMLElement): NothingOpenScreen {
  return new NothingOpenScreen(viewport, {
    newDocument: () => void Promise.resolve(chromeHost.perform({ kind: 'new' })).then(focusInput),
    open: () => void dashboard.show(),
  });
}
/** The active pane's loading and No Document screens (each pane has its own: `DocumentSession.editors`). */
let loadingScreen = makeLoadingScreen(session.viewport);
let nothingOpenScreen = makeNothingOpenScreen(session.viewport);
firstSession().editors.loading = loadingScreen;
typeAhead.covered = () => loadingScreen.visible;
firstSession().editors.nothing = nothingOpenScreen;

/** File › Close: the open document is put away (saved first, as any document left is) and nothing is open in its place. */
function closeDocument(): void {
  if (session.doc.none) return;
  openSource('none');
}

/** Covers the editor (and the dashboard) with the loading screen until the document is open. */
function showLoading(name: string): void {
  document.dispatchEvent(new Event('wm-caret-off'));
  loadingScreen.show(name, false, dashboard.visible);
  dashboard.hide();
}

/** Covers the document open in the active pane while `source` is fetched: until that opens, the old one would still be shown and typed into. */
function coverOld(source: string): void {
  if ((!session.loaded && !session.pages.length) || loadingScreen.visible) return;
  document.dispatchEvent(new Event('wm-caret-off'));
  loadingScreen.show(library.entries.find((e) => sourceOf(e) === source)?.name ?? sharedDocs.get(source.replace(/^shared:/, ''))?.name ?? navNames.get(source) ?? t('app.cloudDocumentName'));
}

/**
 * Sets the address for what opens in the active pane: only the first pane's document is in the address (and Back); another pane's
 * is remembered for it (`rememberPaneDoc`) by whatever opens it.
 */
function address(params: URLSearchParams, push = false): void {
  if (session.id === firstSession().id) setUrl(params, push);
}

function openFile(file: File): void {
  address(new URLSearchParams(), true);
  chromeHost.openFile(file);
}

/**
 * The names documents had when they opened, for the lists of Go Back and Go Forward (ui/toolbar.ts `historyButton`). Kept for the
 * tab, as its history is, so the lists still name them after a reload.
 */
const NAV_NAMES_KEY = 'golem.navNames';
const navNames = (() => {
  const names = new Map<string, string>();
  try {
    for (const [doc, name] of Object.entries(JSON.parse(sessionStorage.getItem(NAV_NAMES_KEY) ?? '{}') as Record<string, unknown>)) {
      if (typeof name === 'string') names.set(doc, name);
    }
  } catch {
    // Storage unavailable or spoilt: the names start again.
  }
  return names;
})();

function rememberNavName(doc: string, name: string): void {
  if (navNames.get(doc) === name) return;
  navNames.set(doc, name);
  try {
    sessionStorage.setItem(NAV_NAMES_KEY, JSON.stringify(Object.fromEntries(navNames)));
  } catch {
    // Storage full or unavailable: the names last until the tab reloads.
  }
}

/** Everything a document of the library may have been opened as. */
const sourcesOf = (e: LibraryEntry): string[] => [...(e.local ? [`local:${e.local.id}`] : []), ...(e.cloud ? [`cloud:${e.cloud.id}`] : [])];

/** The names of encrypted documents opened before (from before they were encrypted, say) aren't kept: the lists have them from the library, while unlocked. */
function forgetNavNames(): void {
  const secret = library.entries.filter(isEncryptedEntry).flatMap(sourcesOf).filter((doc) => navNames.delete(doc));
  if (!secret.length) return;
  try {
    sessionStorage.setItem(NAV_NAMES_KEY, JSON.stringify(Object.fromEntries(navNames)));
  } catch {
    // Storage unavailable: there is nothing there either.
  }
}

/** What Go Back's and Go Forward's lists call the document a history step shows: its name in the library, else as it opened. */
function navLabel(doc: string): string {
  const entry = library.entries.find((e) => sourceOf(e) === doc || sourcesOf(e).includes(doc));
  return entry?.name ?? navNames.get(doc) ?? doc.replace(/^[a-z]+:/, '');
}

/** Help › What's New, over the open document (its own chunk: the changelog grows with every release). */
function showChangelog(): void {
  void import('./ui/whatsNew.ts').then(({ showWhatsNew }) => showWhatsNew(focusInput));
}

/**
 * Opens a document by name.
 * `step` says how the address changes: a new step in history (Back returns to the document before),
 * or `'replace'` for the one at start-up or after a delete, or `'none'` when Back/Forward already moved it.
 */
function openSource(source: string, step: 'push' | 'replace' | 'none' = 'push', what: Omit<OpenAsk, 'key'> = {}): void {
  // What's New is a dialog over what is open, not a document: it changes neither the address nor the document (ui/whatsNew.ts).
  if (source === 'changelog') return showChangelog();
  // The pane it opens in (the active one unless `what.pane` names another). The address, Back and the document to carry on with
  // are the first pane's; what another pane has open is remembered for it on this device, and opened in it again after a restart.
  const pane = what.pane ?? session.id;
  const first = pane === firstSession().id;
  const ask: OpenAsk = { ...what, pane, key: source, clock: new OpenClock() };
  // The open document opened again in place of itself (its room is back, say) is nothing new, and stays in view.
  const same = !!paneSessions.get(pane)?.doc.localId && source === `local:${paneSessions.get(pane)!.doc.localId}`;
  if (!same) newAsk(pane, what.meanwhile);
  openingKeys.set(pane, source);
  if (first) {
    const params = new URLSearchParams(location.search);
    params.set('doc', source);
    if (step === 'none') noteAddressDoc(source);
    else setUrl(params, step === 'push');
    // Coming back, the app carries on with what was open here: a document, or none after File › Close.
    if (source === 'none' || source.startsWith('local:')) rememberLastDoc(source);
  } else rememberPaneDoc(pane, source === 'none' ? null : source);
  if (source === 'war-and-peace') {
    open({ kind: 'text-url', name: t('app.warAndPeaceName'), url: warAndPeaceUrl }, { ask });
  } else if (source.startsWith('corpus:')) {
    const name = source.slice(7);
    open({ kind: 'docx-url', name, url: CORPUS_URL + encodeURIComponent(name) }, { ask });
  } else if (source.startsWith('local:')) {
    void openLocal(source.slice(6), ask);
    if (!same) coverOld(source);
  } else if (source.startsWith('cloud:')) {
    void openCloud(source.slice(6), ask);
    coverOld(source);
  } else if (source.startsWith('vault:')) {
    void openVaultMedia(source.slice(6), ask);
    coverOld(source);
  } else if (source.startsWith('shared:')) {
    void openShared(source.slice(7), ask);
    coverOld(source);
  } else if (source === 'welcome') {
    // Its links are this server's (a self-hosted one's, see site.ts). Only a first visit to such a server waits a moment to hear them.
    if (!siteUnknown()) open({ kind: 'welcome', links: site().links }, { ask });
    else
      void Promise.race([loadSite(), new Promise<void>((resolve) => setTimeout(resolve, SITE_WAIT_MS)).then(site)]).then(({ links }) => {
        if (openingKeys.get(pane) === 'welcome') open({ kind: 'welcome', links }, { ask });
      });
  } else if (source === 'privacy' || source === 'terms') {
    open({ kind: 'legal', page: source }, { ask });
  } else if (source === 'none') {
    open({ kind: 'blank', name: '' }, { none: true, ask });
  } else {
    open({ kind: 'fonts' }, { ask });
  }
}

// --- Saving ----------------------------------------------------------------------------
// Documents save themselves a moment after each edit, so there's no Save command, and the user
// never picks where a document goes. Signed out, documents are saved in this browser (IndexedDB)
// and the app needs no account. Signed in, the account is where they live: each save still lands
// in this browser first (instant, and safe offline) and is uploaded soon after. Signing in brings
// this browser's documents into the account; signing out removes the account's from this browser.

const AUTOSAVE_DELAY_MS = 1000;
/** Typing without a pause still saves this often. */
const AUTOSAVE_MAX_WAIT_MS = 10_000;



/** Screen Reader Mode: the textarea mirroring the caret's text, the reading layer over the pages, and what is announced (screenReaderSupport.ts). */
const screenReader = new ScreenReaderSupport(input, worker, {
  request: (ids, headings) => session.channel.a11yPages(ids, headings),
  goTo: (paragraph, offset) => {
    send({ kind: 'select', paragraph, from: offset, to: offset });
    focusInput();
  },
  showPage: (id) => {
    goToPage(session.pages.findIndex((page) => page.id === id));
    readTurnedPage();
  },
  documentName: () => session.doc.name,
});
/**
 * The folder the next document to open goes in once first saved (null: the top level): set just
 * before it opens (New, Import or a file dropped on a folder), and taken over by open().
 */
let newDocumentFolder: string | null = null;
/** Saves write one at a time, in order, so a new document's first saves don't each create a copy. */
let saving: Promise<unknown> = Promise.resolve();
/** Saves started and not yet written (updating by itself waits for them). */
let savesInFlight = 0;


/** The document was edited: it is saved once editing pauses. */
function documentEdited(s: DocumentSession = session): void {
  s.doc.blank = false;
  s.doc.changed = true;
  saveSoon(s);
}

/** Schedules a save for once editing pauses. */
function saveSoon(s: DocumentSession): void {
  if (s.doc.inPlace) return;
  s.thumbnailQuiet.touch();
  if (s.doc.detour) {
    if (pictureDetour) pictureDetour.edited = true;
    return;
  }
  if (s.doc.shared) return sharedEdited(s);
  const now = performance.now();
  if (!s.doc.unsavedSince) s.doc.unsavedSince = now;
  clearTimeout(s.autosaveTimer);
  const wait = appInstalling ? 0 : Math.min(AUTOSAVE_DELAY_MS, s.doc.unsavedSince + AUTOSAVE_MAX_WAIT_MS - now);
  // The session edited, whichever pane has the keyboard when the pause comes.
  s.autosaveTimer = window.setTimeout(() => {
    pageTask('autosave');
    void saveInBrowser(s);
  }, Math.max(0, wait));
}

/**
 * A document that has just opened is kept in this browser once editing pauses. One made with New is also stored at once, so it is
 * listed while its first words are typed; the blank a New is made from isn't, as it is about to become something else.
 */
function keepOpened(s: DocumentSession = session): void {
  if (s.doc.making && s.doc.blank && !halfMade(s.doc) && !s.doc.localId) void saveInBrowser(s, { listing: true });
  saveSoon(s);
}

/**
 * Saves now if there are unsaved edits (another document is opening, or the page is going away). The bytes are asked for at once;
 * what it returns settles once the save is done (a closed pane is let go of only then).
 */
function saveIfEdited(s: DocumentSession = session): Promise<unknown> {
  s.thumbnailQuiet.flush(); // the document may be about to go: its last save's thumbnail is drawn from what is on screen
  // What is being recorded is part of the document (shared or not: it marks it edited now), and a lossy file's edits are kept here.
  // The audio editor is only ever the active pane's.
  const audio = s === session ? audioEditor : null;
  if (audio?.recording) void audio.finishRecording();
  if (s.doc.shared) return uploadShared(s);
  audio?.flushDraft();
  return s.doc.unsavedSince ? saveInBrowser(s, { leaving: true }) : Promise.resolve();
}

// A shared document has no copy in this browser. When this user is the only one editing it, the
// document goes to the cloud a moment after each edit; while several people edit, the server saves.

function sharedEdited(s: DocumentSession = session): void {
  const shared = s.doc.shared!;
  if (shared.role === 'viewer' || s.doc.room?.mode === 'shared' || s.doc.room?.mode === 'offline') return;
  shared.dirty = true;
  clearTimeout(s.sharedTimer);
  s.sharedTimer = window.setTimeout(() => void uploadShared(s), UPLOAD_DELAY_MS);
  showSync();
  chrome.accountChanged();
}

/** Uploads of shared documents running or waiting, of any document, open or not. */
let sharedUploads = 0;

/** Sends the shared document as it is now, if it was edited since it was last taken; done once everything of it asked for so far has gone. */
async function uploadShared(s: DocumentSession = session): Promise<void> {
  const doc = s.doc;
  const shared = doc.shared;
  if (!shared) return;
  if (!shared.dirty) return shared.sent;
  // Someone else holds it: never sent over theirs (it can't be changed here meanwhile).
  if (doc.room?.watching || doc.room?.catchingUp) return;
  clearTimeout(s.sharedTimer);
  // Asked for now, before anything is awaited: whoever called this may next close the pane or open another document in it, and a
  // save asked for after that would be refused, or answered with the next document's bytes (sent over this one).
  const asked = editorBytes('stored', s) ?? s.channel.save();
  asked.catch(() => {}); // handled in its turn
  // A new document in a shared folder has no id until it is made there (`newInSharedFolder`): its edits wait for that.
  if (!shared.id) {
    shared.early = asked;
    return;
  }
  shared.dirty = false;
  shared.error = null;
  return sendShared(doc, shared, asked);
}

/** Saves a shared document in its owner's account, as `bytes`; over a version that isn't on screen here only with that put in, or kept (`overtake`). */
async function sendOver(doc: OpenDocument, shared: SharedState, bytes: Uint8Array): Promise<{ bytes: Uint8Array; saved: CloudDocument }> {
  await doc.resuming;
  for (let tries = 0; ; tries++) {
    const on = doc.holds;
    try {
      noteSent(doc, bytes);
      doc.sending = { at: 0, bytes };
      let saved: CloudDocument;
      if (bytes.length >= CHUNK_MIN_FILE) {
        // A big document goes as chunks, and after the first save of this session only those that changed.
        const { manifest, fresh } = await traced('chunkBytes', () => chunkBytes(bytes));
        const byHash = new Map(fresh.map((c) => [c.hash, c.bytes]));
        saved = await noteTaken(shared.id, saveChunked(shared.id, manifest, async (hashes) => hashes.map((hash) => ({ hash, bytes: byHash.get(hash)! })), shared.known ?? new Set(), undefined, on));
        shared.known = new Set(manifest.chunks.map((c) => c.h));
      } else {
        saved = await noteTaken(shared.id, saveDocument(shared.id, bytes, undefined, on));
        shared.known = undefined;
      }
      doc.sending = undefined;
      return { bytes, saved };
    } catch (e) {
      if (!(e instanceof CloudError) || tries >= 30) throw e;
      if (e.status === 423 && e.code === 'handoff') await new Promise((resolve) => setTimeout(resolve, 2000));
      else if (e.status === 423 && !sessionShowing(doc) && doc.changed && !doc.handedOn && (!doc.room || doc.room.mode === 'solo')) {
        // Left before its room was heard from, or while it was being given to it: the account takes it no more, and unless the others have it, nothing has.
        if (!(await inAccountAlready(doc, shared.id, bytes))) await keepAsCopy(doc, bytes);
        throw e;
      } else if (e.status === 409 && (await overtake(doc, shared.id, on))) {
        const s = sessionShowing(doc);
        if (s) {
          await putOvertakenIn(s);
          if (sessionShowing(doc) === s) bytes = await (editorBytes('stored', s) ?? s.channel.save());
        } else {
          const { mergeStored } = await import('./formats/merge.ts');
          for (const one of doc.overtaken?.splice(0) ?? []) {
            const theirs = await contentsOf(one);
            const merged = theirs && one.base && (await mergeStored(...(await hiddenAlike(doc, doc.name, [await asDocument(doc.name, one.base), bytes, await asDocument(doc.name, theirs)]))));
            if (merged) bytes = merged;
            else await keepApart(doc, one);
          }
        }
      } else throw e;
    }
  }
}

/** Whether the account's version of an open document has all that was changed in `bytes`, as far as can be told. */
async function inAccountAlready(doc: OpenDocument, cloudId: string, bytes: Uint8Array): Promise<boolean> {
  try {
    const bases = [doc.held?.bytes ?? doc.openedFrom, doc.gave?.bytes].filter((base) => !!base);
    if (!bases.length) return false;
    const now = new Uint8Array(await downloadDocument(cloudId));
    if (doc.kind === 'txt' || doc.kind === 'largetext') return changesKeptSince(bases.map(linesOf), linesOf(bytes), linesOf(now));
    if (UNMERGED_KINDS.has(doc.kind)) return sameBytes(now, bytes);
    const { mergeSince } = await import('./formats/merge.ts');
    const [theirs, own, ...from] = await Promise.all([now, bytes, ...bases].map((file) => asDocument(doc.name, file)));
    return (await mergeSince(from, own!, theirs!)) === 'there';
  } catch {
    return false;
  }
}

/** How long until someone else's document that couldn't be sent is tried again (longer each time), ms. */
const SHARED_RETRY_MS = 5000;
const SHARED_RETRY_MAX_MS = 60_000;

/** An upload that failed for now: the account couldn't be reached, or wouldn't take it yet. */
const failedForNow = (e: unknown): boolean => e instanceof TypeError || (e instanceof CloudError && (e.status === 423 || e.status >= 500));

/** Someone else's document wasn't sent, and nothing else has what was typed in it: tried again by itself, as it is then, or, left meanwhile, as it was (`bytes`). */
function sendSharedAgain(doc: OpenDocument, shared: SharedState, bytes: Uint8Array | null): void {
  clearTimeout(shared.again);
  shared.tries = (shared.tries ?? 0) + 1;
  shared.retry = () => {
    clearTimeout(shared.again);
    shared.retry = undefined;
    const s = sessionShowing(doc);
    if (s) return void (shared.dirty && doc.room?.mode !== 'shared' && uploadShared(s));
    if (bytes && !shared.waiting && !shared.uploading) void sendShared(doc, shared, Promise.resolve(bytes));
  };
  shared.again = window.setTimeout(shared.retry, Math.min(SHARED_RETRY_MS * 2 ** (shared.tries - 1), SHARED_RETRY_MAX_MS));
  sharedAgain.add(shared);
}

/** Those waiting to be tried again: at once when the browser is back online. */
const sharedAgain = new Set<SharedState>();
window.addEventListener('online', () => {
  for (const shared of [...sharedAgain]) shared.retry?.();
});

/**
 * Sends contents of a shared document (`asked`) to its owner's account. One upload runs at a time and at most one waits: newer contents
 * asked for meanwhile go in the place of the waiting one's.
 */
function sendShared(doc: OpenDocument, shared: SharedState, asked: Promise<Uint8Array>): Promise<void> {
  if (shared.waiting) {
    const before = shared.waiting.bytes;
    shared.waiting.bytes = asked.catch(() => before);
    shared.waiting.bytes.catch(() => {});
    return shared.waiting.sent;
  }
  shared.uploading++;
  sharedUploads++;
  const upload = { bytes: asked, sent: Promise.resolve() };
  // In turn: a changed drawing or picture is opened again as it goes, and the save of the one before must not land after its own.
  upload.sent = inTurn([`shared:${shared.id}`], async () => {
    shared.waiting = undefined;
    let taken: Uint8Array | null = null;
    try {
      // No name: only the owner renames it (`fileName()` would also be the next document's, if one is
      // being opened). The whole document goes, so what it is edited as (Markdown...) is kept.
      taken = await upload.bytes;
      const { bytes, saved } = await sendOver(doc, shared, taken);
      shared.tries = 0;
      sharedAgain.delete(shared);
      putDocInCatalogue(saved);
      if (doc.room?.mode !== 'shared') {
        doc.holds = saved.updatedAt;
        doc.held = { at: saved.updatedAt, bytes };
      }
      if (doc.room?.mode === 'solo') doc.openedFrom = bytes;
      library.refreshSoon();
      // Without a room (it could not be reached when the document opened): try it again now the account answers.
      joinRoomOf(doc, shared.id);
    } catch (e) {
      // Refused because the room started saving: the edits are in the room's hands, if it is this document's. One that waits has them too.
      const refused = e instanceof CloudError && e.status === 423;
      const here = !!sessionShowing(doc);
      const inRoom = doc.room?.mode === 'shared' || doc.handedOn || (refused && (!here || doc.handing !== undefined));
      if (!inRoom && !shared.waiting) {
        shared.dirty = true;
        shared.error = (e as Error).message;
        // (Others share it by now: it goes into that.)
        if (refused && e.code !== 'handoff') comeIn(doc);
        if (failedForNow(e)) sendSharedAgain(doc, shared, here ? null : taken);
      }
    } finally {
      shared.uploading--;
      sharedUploads--;
      if (shared === session.doc.shared) showSync();
    }
  });
  shared.waiting = upload;
  shared.sent = upload.sent;
  showSync();
  return upload.sent;
}

document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'hidden') return lookForLaterReading();
  for (const s of sessions()) {
    void s.reading?.send(true);
    rememberView(s);
    saveIfEdited(s);
  }
  liveChecks.flush();
  void saving.then(() => liveKeeper.flush()).then(() => flushUploads()); // the page may be closing: don't wait for the pause
});

/** The open document's id in this browser, saving it first if it has unsaved edits or was never saved. */
function saveNow(s: DocumentSession = session): Promise<string | null> {
  const doc = s.doc;
  if (doc.shared) return Promise.resolve(null); // no copy in this browser
  return doc.unsavedSince || (!doc.localId && !doc.builtIn) ? saveInBrowser(s) : saving.then(() => doc.localId);
}

/** What is kept for a saved copy from before the page last went away, and what to do with it. Null, as nearly always, when nothing is. */
async function keptEdits(info: SavedInfo): Promise<RecoveryPlan | null> {
  if (!journalsSupported() || !hasJournal(localStorage, info.id)) return null;
  const others = await otherPages();
  if (!others) return null;
  // Those of a document encrypted since are sealed (`sealLeftJournals`).
  const sealed = await readSealedJournals(localStorage, info.id, (key, text) => (knowVersionKey(key), openSealedText(text)));
  return planRecovery(info, [...readJournals(localStorage, info.id), ...sealed].sort((a, b) => a.startedAt - b.startedAt), others);
}

/** What was kept of edits to a document that is encrypted by now, and that no page has open, is its text, readable: it is sealed, to go back in when it is opened. */
async function sealLeftJournals(): Promise<void> {
  if (!journalsSupported() || !journalDocuments(localStorage).size) return;
  const others = await otherPages();
  if (!others) return;
  const keyOf = async (id: string) => {
    const info = await getSavedInfo(id);
    return info?.encrypted && info.wrappedKey && (await opens(info.wrappedKey)) ? info.wrappedKey : null;
  };
  await sealJournals(localStorage, keyOf, (id, page) => others.has(page) || (page === pageId && sessions().some((s) => s.doc.localId === id)), sealTextWith);
}

/** A saved copy has just been opened: its journal starts from it, and what was kept from before goes back in. */
function bringBackEdits(info: SavedInfo, source: DocumentSource, plan: RecoveryPlan | null, undo: string | null = null): void {
  const doc = session.doc;
  if (doc.localId !== info.id) return;
  doc.journal?.attach(info.id, info.updatedAt);
  // The undo steps kept with this copy go back first: kept edits are replayed on top of them, as one more step.
  if (undo && !textView.active && !sheetView.active && !slidesView.active && source.kind !== 'audio' && source.kind !== 'video') session.channel.restoreUndo(undo);
  if (!plan) return;
  for (const journalSession of plan.discard) removeJournal(localStorage, info.id, journalSession);
  // A kept journal is of a document, and those open in the worker: not one that has since become something else (a workbook, a big text file).
  const inWorker = !textView.active && !sheetView.active && !slidesView.active && source.kind !== 'audio' && source.kind !== 'video' && source.kind !== 'pptx' && source.kind !== 'xlsx' && source.kind !== 'csv' && source.kind !== 'tsv' && source.kind !== 'txt' && !/\.(csv|tsv|tab)$/i.test(info.name);
  // A book takes no edits (one may have been kept from before books were read-only): they are let go.
  if (source.kind === 'epub') {
    for (const journalSession of [...plan.absorb, ...plan.conflicted]) removeJournal(localStorage, info.id, journalSession);
    return;
  }
  if (plan.replay.length && inWorker) {
    session.channel.replayJournal(plan.replay);
    doc.absorbing = plan.absorb;
    documentEdited();
  }
  if (plan.conflict.length && inWorker) void keepKeptEdits(info, plan);
  if (plan.cut) notify(t('app.journalCut', { name: info.name }));
}

/** Edits made on top of a copy that has since been replaced don't go over it: they are saved as a "(conflicted copy)" of their own. */
async function keepKeptEdits(info: SavedInfo, plan: RecoveryPlan): Promise<void> {
  try {
    // Read again: what was opened has gone to the worker.
    const stored = await getSaved(info.id);
    if (!stored) return;
    const source = storedSource(stored.info.name, stored.bytes);
    const sealed = stored.info.wrappedKey ?? stored.info.encryptedThere;
    const made = await worker.journalCopy(source, plan.conflict);
    const bytes = sealed ? made : await withoutWithheld(stored.info, made);
    // Beside the original, wherever it is now (not at the top level).
    // (Of an encrypted document, with its key: never readable, wherever it goes.)
    const copy = await saveSaved({ name: conflictCopyName(info.name), bytes, owner: account?.id, folderId: stored.info.folderId ?? undefined, wrappedKey: sealed, ...(await copyOf(info.id)) });
    copied(copy, info.id);
    library.putLocal(copy);
    if (account) uploads.add(copy.id);
    for (const journalSession of plan.conflicted) removeJournal(localStorage, info.id, journalSession);
    notify(t('app.conflictNotice', { before: info.name, name: copy.name }));
  } catch (e) {
    console.error(e); // the journal stays, to try again next time
  }
}

/** A journal whose document has gone is no use, and it is someone's text: it isn't kept. */
async function sweepJournals(): Promise<void> {
  if (!journalsSupported()) return;
  const documents = journalDocuments(localStorage);
  if (!documents.size) return;
  const saved = new Set((await listSaved()).map((info) => info.id));
  for (const id of documents) {
    if (saved.has(id)) continue;
    removeJournals(localStorage, id);
  }
}


/** Who is signed in; null signed out. Offline, whoever was last time (see auth.ts). */
let signedIn: User | null = null;
/**
 * The signed-in user whose documents live in the cloud: `signedIn`, when they have sync. Without it
 * (no subscription) they are saved in this browser, as for someone signed out.
 */
let account: User | null = null;
/** The server has said who is signed in (`signedIn` is known): until then the account button shows whoever was last. */
let userKnown = false;
/** `connect()` has finished once: until then `account` is only a guess (see `accountForFiles`). */
let accountResolved = false;
/** Diary entries made in this page for an account that hadn't been confirmed yet (`releaseEarly`). */
const madeEarlyHere = new Set<string>();
/**
 * The account the Files Sidebar lists for. On load, before the server has said who is signed in,
 * that is whoever was last, so the sidebar can show its saved catalogue at once instead of waiting
 * for the sign-in, plan and listing round trips.
 */
function accountForFiles(): User | null {
  return accountResolved ? account : (remembered() ?? account);
}
/** Whose documents the library last listed: when it changes, it starts again from theirs. */
let drawnFor: string | null = null;
/**
 * The library (see libraryStore.ts): this browser's copies of the documents in view (the account's,
 * or signed out, the browser's own), the account's documents as last listed, and their folders.
 * The Documents screen and the Files Sidebar show this same copy.
 */
const library = new LibraryStore({
  account: () => accountForFiles(),
  signedIn: () => signedIn,
  listed: ({ signedOut, offline }) => {
    if (!account) return;
    uploads.signedOut = signedOut;
    if (offline) wentOffline();
    // A listing of its own (not only refreshLibrary's) may be what finds out: the button says so.
    showSync();
  },
});

/**
 * What the person has seen of each document, kept in the account so every device agrees (unread.ts, docs/unread.md). The Files
 * sidebar and the Documents screen mark what changed since.
 */
const unread = new UnreadStore({
  active: () => account !== null,
  changed: () => void library.refresh(),
  folders: () => library.folders,
  // Comments (docs/unread.md, "Comments"): the person's own are never new.
  me: () => (account ? commentAuthor() : undefined),
  version: (id) => openVersions().showing.get(id),
  encrypted: (id) => !!encryptedDocumentKey(id) || openDocuments().some((doc) => doc.encrypted && unreadDocId(doc) === id),
});
onOwnUpload((doc, base) => unread.ownSave(doc, base));
unread.start();

/**
 * The documents opened lately, newest first (recentDocs.ts): the Files sidebar's Recent and File › Open Recent. Kept in this browser,
 * one list per person signed in (and one signed out), and in the account for people with sync, so every device shares one list.
 */
const recent = new RecentDocs({ owner: () => signedIn?.id ?? null, active: () => account !== null });
recent.start();

/** Whether a document is one Recent lists once it has an id: the person's own or one shared with them, not help or a picture taken out to edit. */
const recentKind = (doc: OpenDocument): boolean => !(doc.builtIn || doc.none || doc.detour || doc.inPlace);

/** The ids an open document is known by, for Recent; null for what isn't one of the person's documents (help, nothing open, a picture taken out to edit). */
function recentIdsOf(doc: OpenDocument): RecentIds | null {
  if (!recentKind(doc)) return null;
  const cloud = doc.shared?.id ?? (doc.localId ? library.local.find((l) => l.id === doc.localId)?.cloudId : undefined) ?? undefined;
  const ids: RecentIds = { ...(doc.localId && { local: doc.localId }), ...(cloud && { cloud }) };
  return ids.local || ids.cloud ? ids : null;
}

/** What each open document was last noted as, and when it was opened: a document is noted again only when it is known by new ids (saved for the first time, uploaded). */
const recentNoted = new WeakMap<OpenDocument, { key: string; at: number }>();

/** Notes every document opened in any pane since last time (called whenever what is open, or what the library knows of it, changes). */
function noteRecent(): void {
  // Not before it is known who is signed in: whose list it goes in depends on it.
  if (!userKnown) return;
  for (const doc of openDocuments()) {
    const ids = recentIdsOf(doc);
    if (!ids) {
      // Not saved yet (a new document): when it was opened is kept, for when it is (`noteSavedLater`).
      if (recentKind(doc) && !recentNoted.has(doc)) recentNoted.set(doc, { key: '|', at: Date.now() });
      continue;
    }
    const key = `${ids.local ?? ''}|${ids.cloud ?? ''}`;
    const was = recentNoted.get(doc);
    if (was?.key === key) continue;
    const at = was?.at ?? Date.now();
    recentNoted.set(doc, { key, at });
    recent.opened(ids, at);
  }
}

/** A new document first saved as it was left (another opened over it): noted at the time it was opened, as it would have been had it stayed open. */
function noteSavedLater(doc: OpenDocument, local: string): void {
  if (openDocuments().includes(doc) || !recentKind(doc)) return;
  const was = recentNoted.get(doc);
  if (was && was.key !== '|') return;
  recentNoted.set(doc, { key: `${local}|`, at: was?.at ?? Date.now() });
  recent.opened({ local }, was?.at ?? Date.now());
}

/** A document in Recent that is only in this browser there, and has since been uploaded (after signing in, say): the account hears of its open too. */
function linkRecent(): void {
  for (const item of recent.items) {
    if (!item.local || item.cloud) continue;
    const cloud = library.local.find((l) => l.id === item.local)?.cloudId;
    if (cloud) recent.linked(item.local, cloud);
  }
}
library.subscribe(linkRecent);

/** Recent's documents as the library has them now (what it no longer has left out), newest first. */
function recentEntries(max = MAX_SHOWN): { entry: LibraryEntry; at: number }[] {
  const byLocal = new Map<string, LibraryEntry>();
  const byCloud = new Map<string, LibraryEntry>();
  for (const e of library.entries) {
    if (e.local) byLocal.set(e.local.id, e);
    if (e.cloud) byCloud.set(e.cloud.id, e);
  }
  // Documents shared with the person are listed too, opened as they are from the Documents screen (their own copy wins).
  for (const d of signedIn ? library.shared : []) if (!byCloud.has(d.id)) byCloud.set(d.id, sharedEntry(d));
  return resolveRecent(recent.items, (i) => (i.local ? byLocal.get(i.local) : undefined) ?? (i.cloud ? byCloud.get(i.cloud) : undefined), (e) => e.key, max);
}

/** Whether the updates of a document (by its id in the account) are tracked: turned off for it or a folder it is in, it is never unread. */
function updatesTracked(id: string): boolean {
  const entry = library.entries.find((e) => e.cloud?.id === id);
  return (entry ? entryUpdates(unread.state, entry, library.folders) : updatesOf(unread.state, id, null, [])) === 'on';
}

/** Tracks the updates of a document or folder, or stops. What changed while they weren't tracked counts as read, so turning it on starts from now. */
function setUpdatesTracked(id: string, tracked: boolean): void {
  const off = tracked ? library.entries.filter((e) => e.cloud && !updatesTracked(e.cloud.id)) : [];
  unread.setTracked(id, tracked);
  unread.markReadByHand(off.flatMap((e) => (unread.isUnread(e) ? [{ id: e.cloud!.id, version: e.cloud!.updatedAt }] : [])));
}

/** The version of each open document marked seen, by its id in the account: each is marked once, so Mark as Unread on it holds. */
let openSeen = new Map<string, number>();

/**
 * A document is seen when it is opened, at the newest version known (what opening it shows). A change from elsewhere that arrives while
 * it is open (an agent's reply put into the open note) is not: it stays unread until the person opens it again or marks it, and their own
 * saves on top of it don't count it as seen either (`ownSave`). A document edited live with others (a shared room) is the exception: they
 * watched each change come in, so every version is seen.
 */
function markOpenSeen(): void {
  // Not before the account's marks are known: what is unread decides whether to compare.
  if (!account || document.visibilityState !== 'visible' || !unread.state.kept) return;
  const { showing, live } = openVersions();
  // A document closed and opened again is seen again; one still open keeps the version it was opened at.
  const before = openSeen;
  openSeen = new Map([...showing].map(([id, version]) => [id, before.has(id) && !live.has(id) ? before.get(id)! : version]));
  // Opened unread: what changed since the version last seen is shown, once it is open (docs/unread.md, "What changed"). It is marked read
  // once that version is in hand (`compareWanted`): the account keeps it only until then.
  for (const [id, version] of showing) {
    if (before.has(id) || live.has(id) || !isUnreadVersion(unread.state, id, version) || !updatesTracked(id)) continue;
    const seen = lastSeenVersion(unread.state, id);
    if (seen !== undefined && seen < version) sinceWanted.set(id, { seen, version });
  }
  if (sinceWanted.size) void compareWanted();
  unread.markRead(
    [...showing].filter(([id, version]) => !sinceWanted.has(id) && (!before.has(id) || (live.has(id) && before.get(id) !== version))).map(([id, version]) => ({ id, version })),
  );
}
library.subscribe(markOpenSeen);
// Once the account's marks first arrive (the documents open when the page loads are unread or not only then).
unread.subscribe(markOpenSeen);

/**
 * Documents opened unread, to be compared with the version last seen (`seen`: the mark, or the baseline) once the open copy shows the
 * newest one; `version` is the one shown when it was opened, marked read once compared (or given up on).
 */
const sinceWanted = new Map<string, { seen: number; version: number }>();
/** The changes shown in each open document (since the person last looked, and from outside the app while open), until they close the note. */
const sinceShown = new WeakMap<OpenDocument, ReviewSummary>();
const changedSinceNotice = new ChangedSinceNotice(document.body);
/** Kinds that are not laid out as flowing text: nothing to compare word by word (docs/unread.md). */
const NOT_COMPARED = new Set<DocumentKind>(['pdf', 'epub', 'largetext', 'txt', 'csv', 'tsv', 'png', 'jpeg', 'webp', 'gif', 'svg', 'svgz', 'xlsx', 'pptx', 'audio', 'video', 'page']);
let comparing = false;

/**
 * Compares each document opened unread with the version the person last saw, which the account keeps for this (server/src/versions.ts,
 * `pin`): the new text is highlighted and a note says what is gone. Only the person's own documents; one at a time.
 */
async function compareWanted(): Promise<void> {
  if (comparing) return;
  comparing = true;
  const tried = new Set(sinceWanted.keys());
  // Seen, compared or not: the open document showed it (`now`: the newer version it caught up with since it was opened).
  const done = (id: string, want: { version: number }, now = 0) => {
    sinceWanted.delete(id);
    unread.markRead([{ id, version: Math.max(want.version, now) }]);
  };
  try {
    for (const [id, want] of [...sinceWanted]) {
      const s = sessions().find((x) => !x.doc.shared && x.doc.localId && library.local.find((l) => l.id === x.doc.localId)?.cloudId === id);
      // Closed, or edited before it could be compared (the person's own typing would show as new): no comparing.
      if (!s || s.doc.shared || NOT_COMPARED.has(s.doc.kind) || s.doc.unsavedSince) {
        done(id, want);
        continue;
      }
      // The open copy is still catching up with the account: compared once it has (the library tells of it).
      const info = library.local.find((l) => l.id === s.doc.localId);
      const listed = library.cloud.find((c) => c.id === id)?.updatedAt ?? 0;
      if (!info?.cloudUpdatedAt || info.cloudUpdatedAt < listed) continue;
      const doc = s.doc;
      const versions = await listCloudVersions(id).catch(() => null);
      // Offline: tried again with the next change of the library.
      if (!versions) continue;
      // Newest first: the version seen, or the newest one before it.
      const seen = versions.find((v) => v.version <= want.seen);
      let bytes: Uint8Array = seen ? new Uint8Array(await downloadCloudVersion(id, seen.version).catch(() => new ArrayBuffer(0))) : new Uint8Array();
      // In hand (or not there to have): the account may let go of it now.
      done(id, want, info.cloudUpdatedAt);
      if (!bytes.length) continue;
      if (isSealed(bytes)) bytes = await openSealedFile(bytes).catch(() => new Uint8Array());
      const source = bytes.length ? sourceFromFile(doc.name, bytes.slice().buffer) : null;
      if (!source || s.doc !== doc) continue;
      // The note follows from the worker's `review` (with any changes from outside that came meanwhile); one that changed only in its
      // formatting says so.
      const result = await s.channel.changedSince(source).catch(() => null);
      if (!result || s.doc !== doc) continue;
      if (!result.sections && !sinceShown.has(doc)) reviewChanged(doc, result);
    }
  } finally {
    comparing = false;
  }
  // Opened while these were compared.
  if ([...sinceWanted.keys()].some((id) => !tried.has(id))) void compareWanted();
}

/** The note about the changes shown, for the document `s` shows (or none). */
function showChangedSince(s: DocumentSession): void {
  const doc = s.doc;
  const found = sinceShown.get(doc);
  if (!found) return changedSinceNotice.hide();
  changedSinceNotice.show(found, {
    closed: () => {
      sinceShown.delete(doc);
      if (s.doc === doc) s.channel.clearSince();
    },
    go: (backward) => (s.doc === doc ? s.channel.goToSince(backward) : Promise.resolve(null)),
    showRemoved: (on) => {
      if (s.doc === doc) s.channel.showRemoved(on);
    },
  });
}

/** The changes shown in `doc` changed (a change came from outside the app, or one went with its text): its note says so, or goes. */
function reviewChanged(doc: OpenDocument, review: ReviewSummary | null): void {
  if (review) sinceShown.set(doc, review);
  else sinceShown.delete(doc);
  const s = activeSession();
  if (s.doc === doc) showChangedSince(s);
}

/** The note follows the active document: another one shown hides it, and coming back shows it again. */
let sinceNoticeFor: OpenDocument | null = null;
function followChangedSince(): void {
  const s = activeSession();
  if (s.doc === sinceNoticeFor) return;
  sinceNoticeFor = s.doc;
  showChangedSince(s);
}
library.subscribe(() => {
  if (sinceWanted.size) void compareWanted();
});
document.addEventListener('visibilitychange', markOpenSeen);

/** The id in the account that unread marks use for an open document (its own, or a shared one's), if it has one. */
function unreadDocId(doc: OpenDocument): string | undefined {
  const info = doc.localId ? library.local.find((l) => l.id === doc.localId) : undefined;
  return info?.cloudId ?? (doc.shared ? library.shared.find((d) => d.id === doc.shared!.id)?.id : undefined);
}

/** The active document, as unread marks know it: its id in the account and newest version, if it is there, marks are kept and its updates are tracked. */
function activeUnreadDoc(): { id: string; version: number } | undefined {
  if (!account || !unread.state.kept) return undefined;
  const id = unreadDocId(activeSession().doc);
  const version = id ? openVersions().showing.get(id) : undefined;
  return id && version && updatesTracked(id) ? { id, version } : undefined;
}

/** Whether the active document is unread, for File › Mark as Read / Unread (undefined: it can't be either). */
function activeUnread(): boolean | undefined {
  const doc = activeUnreadDoc();
  return doc ? isUnreadVersion(unread.state, doc.id, doc.version) : undefined;
}

/** File › Mark as Read / Mark as Unread (⇧⌘U), as in Mail: whichever the open document isn't. */
function toggleRead(): void {
  const doc = activeUnreadDoc();
  if (!doc) return;
  if (isUnreadVersion(unread.state, doc.id, doc.version)) unread.markReadByHand([doc]);
  else unread.markUnread([doc.id]);
}

/** The newest version known of each open document in the account, and which of them are edited live with others. */
function openVersions(): { showing: Map<string, number>; live: Set<string> } {
  const showing = new Map<string, number>();
  const live = new Set<string>();
  for (const doc of openDocuments()) {
    const info = doc.localId ? library.local.find((l) => l.id === doc.localId) : undefined;
    if (info?.cloudId && info.cloudUpdatedAt) {
      const listed = library.cloud.find((c) => c.id === info.cloudId)?.updatedAt ?? 0;
      showing.set(info.cloudId, Math.max(info.cloudUpdatedAt, listed));
      if (doc.room?.mode === 'shared') live.add(info.cloudId);
    }
    const shared = doc.shared ? library.shared.find((d) => d.id === doc.shared!.id) : undefined;
    if (shared) {
      showing.set(shared.id, shared.updatedAt);
      if (doc.room?.mode === 'shared') live.add(shared.id);
    }
  }
  return { showing, live };
}

/** The first `connect()`, on load: opening a document in the account waits for it, to know who is signed in. */
let firstConnect: Promise<void> = Promise.resolve();
/** Whether the account syncs is known (`account` is settled): enough to decide whether a document joins its room. */
let markAccountKnown = (): void => {};
const accountKnown = new Promise<void>((resolve) => (markAccountKnown = resolve));
/** The account's settings are here (or it couldn't be reached). */
let settingsIn: Promise<void> = Promise.resolve();

/**
 * Finds out who is signed in and gets going: signed in, any documents made here while signed out
 * join the account, and whatever the account doesn't have yet is sent. Run on load and whenever
 * the connection comes back.
 */
async function connect(lookup: Promise<User | null> = currentUser()): Promise<void> {
  signedIn = await lookup;
  userKnown = true;
  const plan = signedIn ? await fetchSubscription() : null;
  applyPlan(plan);
  // An unknown plan (offline) or a server that doesn't say leaves sync on; the server refuses what isn't allowed.
  account = signedIn && plan?.sync !== false ? signedIn : null;
  accountResolved = true;
  markAccountKnown();
  // Signed in, a browser's chat reaches a computer's models through the relay, and this computer may lend its own (docs/ai-relay.md).
  updateRelay({ signedIn: signedIn !== null });
  // Signed in (again): the open document's word history goes to the account once more, if it was refused before.
  if (account) session.docWords?.retry();
  loadLiveOwner();
  // Signed in but no sync (never subscribed, or it ended): what they made here stays in view as this browser's own.
  if (signedIn && !account) await releaseToGuest(signedIn.id).catch(() => {});
  const early = await releaseEarly();
  // Told its sign-in ran out, a lapsed account isn't also told it is a guest on a shared computer.
  sharedDeviceNotice.update({ signedIn: signedIn !== null || lapsedAccount() !== null });
  // Interface settings follow the account, and what comes from it shows at once; see settingsSync.ts.
  if (account) settingsIn = syncSettings(account.id, { applied: showSettingsFromAccount });
  else stopSettingsSync();
  if (account) {
    // Folders made before signing in go to the account first, so the documents in them can be filed there.
    await adoptGuestFolders().catch(() => {});
    const adopted = await adoptGuestDocuments(account.id).catch(() => []);
    if (adopted.length) notify(t('app.adopted', { count: adopted.length }));
    // What they opened signed out, of the documents now theirs, joins their Recent.
    recent.adoptGuest(adopted);
  }
  // Someone else's documents (or none, signed out): the library starts again from theirs.
  if ((account?.id ?? null) !== drawnFor) {
    library.reset();
    unread.reset();
  }
  void unread.load();
  void recent.load();
  drawnFor = account?.id ?? null;
  await refreshLibrary();
  void connectVault();
  placeEarly(early);
  void fileDiary();
  if (account) {
    queueUnsent();
    void flushUploads();
  }
  showSync();
}

/** Reloads the page into a new version of the site, once what is open is saved. */
async function reloadForUpdate(): Promise<void> {
  if (cleared) return;
  saveIfEdited();
  await saving.catch(() => {});
  location.reload();
}

/**
 * How a setting from the account takes effect with no reload (settingsSync.ts): what the page holds of it is read
 * from storage again. These read and never write, so a value isn't sent straight back to the account in another form.
 * Null: nothing to do, as the setting is read from storage each time it is used, or (the language) can only show from
 * the next load. The type makes a new synced key choose.
 */
const SETTING_APPLIED: Record<SyncedKey, (() => void) | null> = {
  'golem.theme': rereadTheme,
  'golem.appearance': rereadTheme,
  'golem.darkPages': rereadTheme,
  'wm.locale': null, // the interface is built in its language at startup, so a language from the account shows from the next load
  'wm-shortcuts': () => chrome.rereadShortcuts(),
  'word.autoFormat': rereadAutoFormat,
  'word.replacements.v1': rereadAutoCorrect,
  'word.autoCorrect': rereadAutoCorrect,
  'word.spelling.asYouType': rereadSpelling,
  'word.spelling.grammar': rereadSpelling,
  'word.userDictionary.v1': rereadSpelling,
  'word.spelling.ignored.v1': rereadIgnored,
  'golem.newKinds': () => dashboard.showNewKind(), // the toolbar's New button and the menus ask each time
  'golem.diary': null, // read each time an entry is asked for (diary.ts)
  'golem.newVersion.off': () => newVersionNotice.rereadOff(),
  'golem.liveBackgroundLimit': null, // read each time a background update starts
  'golem.sharedVaultOff': null, // read by the vault's next sync
  'golem.sharedVaultFolders': null, // read by the vault's next sync
  'golem.autoUpdate': null, // read at each look (desktop/autoUpdate.ts)
  'golem.chat.changes': () => window.dispatchEvent(new Event('golem-chat-changes')), // an open chat redraws its chips (chat/changeSetting.ts)
  'word.viewMode': rereadViewMode,
  'word.viewModes': rereadViewMode,
  'word.formattingMarks': rereadViewOptions,
  'word.ruler': rereadViewOptions,
  'golem.mediaCaptions': () => mediaView.refreshCaptions(),
  'word.collapsePages': rereadViewOptions,
  'word.footer': rereadViewOptions,
  'word.footerWords': rereadFooterWordPeriod,
  'word.toolbarsShown': rereadViewOptions,
  'word.toolbarsOneRow': () => chrome.rereadToolbarRow(),
  'word.fullScreenMenus': rereadFullScreenOptions,
  'golem.macInAppMenu': rereadFullScreenOptions,
  'golem.macHideTitleRow': rereadFullScreenOptions,
  'word.scrollPastEnd': rereadScrollPastEnd,
  'word.flow': rereadFlowOptions,
  'golem.modes': rereadModes,
  'wm.largeWrap': () => textView.rereadWrap(),
  'vector.selectAfterPencil': rereadDrawingOptions,
  'vector.returnToSelect': rereadDrawingOptions,
  'vector.pencilSmoothing': rereadDrawingOptions,
  'vector.penPressure': rereadDrawingOptions,
  'vector.nudgeSize': rereadDrawingOptions,
  'vector.nudgeStrength': rereadDrawingOptions,
  'golem.screenReader': rereadScreenReader,
  'golem.caretWidth': rereadCaretOptions,
  'golem.caretBlink': rereadCaretOptions,
  'golem.playAnimations': rereadCaretOptions,
};

function rereadSpelling(): void {
  spellDialog.reread();
}

/** What is ignored in the open document, with what came from the account: saving it later without that would take it out of the account too. */
function rereadIgnored(): void {
  // Every pane's document: each keeps its own in the layout worker.
  for (const s of sessions()) {
    startIgnored(s.doc, s);
    editorsOf(s).text.spellReset();
  }
}

/** The status bar, toolbars, ruler and formatting marks, as saved. */
function rereadViewOptions(): void {
  const stored = (key: string): string | null => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  footerOn = stored(FOOTER_KEY) !== 'off';
  toolbarsOn = stored(TOOLBARS_KEY) !== 'off';
  rulerOn = stored(RULER_KEY) === 'on';
  const collapsed = stored(COLLAPSE_KEY) === 'on';
  if (collapsed !== collapsePages) {
    collapsePages = collapsed;
    rearrangeKeepingPlace();
  }
  const marks = stored(MARKS_KEY) === 'on';
  if (marks !== formattingMarks) worker.setMarks((formattingMarks = marks));
  if (footerShown()) refreshFooter();
  requestRender();
}

/**
 * Print or Flow, as saved for this kind of file. Where that changes nothing on screen (the page grid, a PDF's own pages, a picture) the view
 * stays where it is. A position still to be put back stays too: placing the camera skips one saved in the other view,
 * and the caret goes back all the same.
 */
function rereadViewMode(): void {
  // Each pane's document, as saved for its kind.
  for (const s of sessions()) {
    const was = reflowing(s);
    s.view.mode = savedViewMode(s.doc.kind);
    if (reflowing(s) === was) continue;
    s.view.cameraPlaced = false;
    s.view.userMoved = false;
    syncReflow(true, s);
    arrange(s);
  }
  requestRender();
}

/** Shows what came from the account, each setting once however many of its keys came. One that fails doesn't stop the others. */
function showSettingsFromAccount(keys: SyncedKey[]): void {
  for (const show of new Set(keys.map((key) => SETTING_APPLIED[key]))) {
    try {
      show?.();
    } catch (e) {
      window.reportError(e);
    }
  }
  chrome.refresh(); // the check marks in the menus
}

/** Refreshes what File ▸ Open Recent lists. */
async function refreshLibrary(): Promise<void> {
  await library.refresh();
  showSync();
}

/** A document has opened, and has taken the keyboard, which is done in the same go. */
function settle(doc: OpenDocument): void {
  window.setTimeout(() => (doc.settled = true), 0);
}

/** Waiting for a document other than `before` to finish opening (its first layout done, or failed); `before` null: whichever finishes next. */
const readyWaiters: { before: OpenDocument | null; resolve: () => void }[] = [];

function documentReady(): void {
  // (A drawing's editor is still to come: see `showDrawing`.)
  for (const s of sessions()) if (s.loaded && !isDrawing(s)) settle(s.doc);
  // (A document of the layout worker is timed in its `done`, with what the worker waited for.)
  session.doc.asked.clock?.done(session.doc.kind);
  for (const waiter of readyWaiters.filter((w) => w.before !== session.doc)) {
    readyWaiters.splice(readyWaiters.indexOf(waiter), 1);
    waiter.resolve();
  }
}

/** Resolves once a document other than `before` (the one open now) has opened, or with `before` null the next to finish (or `ms` have passed, for one that never does). */
function nextDocumentReady(ms = 30_000, before: OpenDocument | null = session.doc): Promise<void> {
  return new Promise((resolve) => {
    const waiter = { before, resolve };
    readyWaiters.push(waiter);
    window.setTimeout(() => {
      const at = readyWaiters.indexOf(waiter);
      if (at >= 0) readyWaiters.splice(at, 1);
      resolve();
    }, ms);
  });
}

/** Where to open a listed document from: the account only when this browser's copy is missing or older. */
function sourceOf(entry: LibraryEntry): string {
  if (entry.vault) return `vault:${entry.vault.path}`;
  if (isSharedWithMe(entry)) return `shared:${entry.cloud!.id}`;
  return entry.local && !opensFromCloud(entry) ? `local:${entry.local.id}` : `cloud:${entry.cloud!.id}`;
}

// --- Uploading ------------------------------------------------------------------------------
// Signed in, each save schedules an upload of that document (see uploadQueue.ts, which keeps track
// of what is waiting, offline or signed out); what an upload changes here is below.

/** How long after a save its upload starts (editing usually goes on). */
const UPLOAD_DELAY_MS = 2000;
/** How often to try again while offline (the browser's "online" event isn't always reliable). */
const OFFLINE_RETRY_MS = 30_000;

const uploads = new UploadQueue({
  enabled: () => account !== null,
  send: (id) => upload(id),
  settled: async () => {
    await library.reloadLocal();
    showSync();
    library.refreshSoon();
  },
  // No subscription (it ended, or this page hadn't heard): carry on as someone without sync.
  noSync: () => void connect(Promise.resolve(signedIn)),
  retry: backOnline,
  changed: () => showSync(),
}, { delayMs: UPLOAD_DELAY_MS, offlineRetryMs: OFFLINE_RETRY_MS });

function syncStatus(): SyncStatus {
  if (!account) {
    const info = library.local.find((d) => d.id === session.doc.localId);
    const local = { error: null, savedAt: info?.updatedAt ?? null, localSaved: session.doc.unsavedSince === 0 && info !== undefined };
    // Before the server answers, whoever was signed in last time, so a signed-in person doesn't first see "Sign in".
    const who = userKnown ? signedIn : remembered();
    const checking = userKnown ? {} : { checking: true };
    return who ? { user: who.email ?? who.name ?? null, picture: who.picture, document: 'unsubscribed', ...local, ...checking } : { user: null, document: 'guest', ...local, ...checking };
  }
  const user = account.email ?? account.name ?? null;
  const id = session.doc.localId;
  const info = library.local.find((d) => d.id === id);
  const unsent = session.doc.unsavedSince > 0 || (id !== null && uploads.uploading === id) || (info !== undefined && hasUnsentChanges(info));
  let document: DocumentSync;
  const shared = session.doc.shared;
  if (shared) {
    let state: DocumentSync;
    if (shared.role === 'viewer') state = 'saved';
    // Offline, edits are kept here (in the room's unconfirmed changes, or for the next upload) until the connection is back.
    else if (!navigator.onLine) state = 'offline';
    else if (session.doc.room?.mode === 'shared' && !session.doc.room.unconfirmed) state = 'saved';
    else if (session.doc.room?.mode === 'shared') state = 'saving';
    else if (shared.error) state = 'failed';
    else state = shared.uploading || shared.dirty ? 'saving' : 'saved';
    return { user, picture: account.picture, document: state, error: state === 'failed' ? shared.error : null };
  }
  if (id && uploads.failures.has(id)) document = 'failed';
  else if (!navigator.onLine && (session.doc.room || info?.cloudId)) document = 'offline';
  else if (session.doc.room?.mode === 'shared') document = session.doc.room.unconfirmed ? 'saving' : 'saved';
  else if (!unsent) document = 'saved';
  else if (uploads.signedOut) document = 'signedOut';
  else if (uploads.offline) document = 'offline';
  else document = 'saving';
  const savedAt = document === 'saved' ? (info?.cloudSyncedAt ?? null) : null;
  return { user, document, error: document === 'failed' ? uploads.failures.get(id!)! : null, savedAt };
}

function showSync(): void {
  noteRecent();
  filesPanel.mark();
  markOpenSeen();
  chrome.update({ sync: syncStatus() });
  // Found out on load (auth.ts), or by the account refusing a listing or an upload while this page is open.
  signInExpiredNotice.update(lapsedAccount() ?? (uploads.signedOut ? signedIn : null));
}

/** Uploads a browser copy once editing has paused. */
function scheduleUpload(id: string, delay?: number): void {
  uploads.schedule(id, delay);
}

/** Uploads everything waiting, now. Resolves once they have all gone (or can't, for now). */
async function flushUploads(): Promise<void> {
  // One just opened, that may turn out to have a newer version in the account, has a moment to hear of it.
  if (listAwaited.size) await inTime(Promise.all([...listAwaited.values()].flatMap((waits) => [...waits])), 5_000);
  return uploads.flush();
}

/** How long signing out or clearing data waits for uploads that are slow to get ready. */
const LEAVING_WAIT_MS = 15_000;

/** The same before leaving the account, where one that stepped aside (`UploadQueue.stepAside`) has a moment too: what hasn't gone by then is told as unsent. */
async function flushBeforeLeaving(): Promise<void> {
  await flushUploads();
  // (One saved again while it was aside goes after it.)
  await inTime(uploads.asideDone().then(flushUploads), LEAVING_WAIT_MS);
}

/** Joins the open document's room, unless it is in one or has asked: a text file's is its own (see joinTextRoom), a document's the layout worker's. */
function joinRoomOf(doc: OpenDocument, cloudId: string): void {
  if (session.doc !== doc || doc.roomRequested) return;
  // Audio that can be edited has a watched room; the rest is only played, so there is nothing to share a room for (see docs/media.md).
  if (mediaView.active) return editableAudio() ? void joinSheetRoom(doc, cloudId) : undefined;
  if (textView.active && !session.markdownSource) return void joinTextRoom(doc, cloudId);
  if (sheetView.active || slidesView.active) return void joinSheetRoom(doc, cloudId);
  const room = networkRoom(cloudId);
  if (!room) return;
  doc.roomRequested = true;
  session.channel.joinRoom(room);
}

/** Joins the room of `doc` again, which left it to be opened again (see openStored) but stays open after all. */
function rejoinRoom(doc: OpenDocument): void {
  const cloudId = library.local.find((d) => d.id === doc.localId)?.cloudId;
  if (session.doc !== doc || !cloudId) return;
  doc.roomRequested = false;
  joinRoomOf(doc, cloudId);
}

/** When this tab last sent each document (by its id in the account) and it was taken: null while a save is on its way. */
const sentAt = new Map<string, number | null>();
/** Keeps `sentAt` around a save, which it returns. */
async function noteTaken<T>(cloudId: string | undefined, save: Promise<T>): Promise<T> {
  if (!cloudId) return save;
  const before = sentAt.get(cloudId);
  sentAt.set(cloudId, null);
  try {
    const saved = await save;
    sentAt.set(cloudId, performance.now());
    return saved;
  } catch (e) {
    // (Refused, as the room is being given what the one before it left, say.)
    if (typeof before === 'number') sentAt.set(cloudId, before);
    else sentAt.delete(cloudId);
    throw e;
  }
}

/** Copies whose upload was refused because the room is the one saving them. */
const refusedByRoom = new Set<string>();

/** One upload: the queue says when (and handles what failing means); here is what it changes on screen. */
async function upload(id: string): Promise<void> {
  // Only its name is new: that goes alone, whoever else has the document open.
  const kept = await getSavedInfo(id);
  if (kept?.cloudId && kept.nameUnsent && !hasUnsentEdits(kept)) return sendName(id, kept.cloudId);
  // Refused by its room before, which has turned out to have it.
  if (refusedByRoom.delete(id) && kept?.cloudId && !hasUnsentEdits(kept)) return;
  // Someone else holds the open document: this copy is never sent over theirs (what it had is kept as a copy instead).
  if (id === session.doc.localId && (session.doc.room?.watching || session.doc.room?.catchingUp)) return keepWatchedEdits(session.doc);
  // Edited together in its room (edits made offline, say, queued again once back): the room has them and the server saves it,
  // and would refuse this upload (423). It is uploaded from here again once the room is down to one session.
  // An offline room was a shared one (a room lost while alone is let go of), as in roomStateChanged.
  if (openDocuments().some((d) => d.localId === id && d.room && d.room.mode !== 'solo')) return;
  // Typed while a newer version is on its way: sent once the two are put together (`followNewer`).
  if (newerVersions.has(id) || listAwaited.has(id)) return;
  const before = library.local.find((d) => d.id === id)?.name;
  // A rename from a list still on its way goes first, or it could reach the account after this one's name and undo it.
  if (kept?.cloudId) await inNameTurn(kept.cloudId, async () => {});
  const { doc, conflictCopy, merged } = await noteTaken(kept?.cloudId, uploadToCloud(id, true, mergeHost)).catch((e: unknown) => {
    if (e instanceof CloudError && e.status === 423) {
      refusedByRoom.add(id);
      // Others share it, and this one isn't in its room (it was lost, say): it goes into that. (Not open, it is sent once they are done: see the queue.)
      if (e.code !== 'handoff') for (const open of withId(id)) comeIn(open);
    }
    throw e;
  });
  for (const open of withId(id)) {
    // (What another tab saved in the copy isn't on screen here.)
    if (open.sending && open.on?.at !== NOT_ON_SCREEN && (open.stored?.updatedAt ?? open.sending.at) >= open.sending.at && open.room?.mode !== 'shared') open.holds = doc.updatedAt;
    open.sending = undefined;
  }
  // A document made in this session gets its room once it is in the account (and one without a room, as it could not be reached, tries again).
  if (id === session.doc.localId && !conflictCopy) joinRoomOf(session.doc, doc.id);
  library.putCloud(doc);
  putDocInCatalogue(doc);
  // A page that came from outside, or was marked as the person's own, before the account had it: the account can be told now.
  const key = library.entries.find((e) => e.local?.id === id)?.key ?? id;
  for (const s of sessions()) if (s.doc.kind === 'page' && s.doc.localId === id) s.editors.page?.saved(key);
  // Renamed while it was being sent: the upload carried the old name, and may have reached the account after the new one did.
  if (!conflictCopy && !merged) {
    const [here, there] = await Promise.all([getSavedName(id), openSealedName(doc.name)]).catch(() => [null, null]);
    if (here !== null && here !== there) void sendName(id, doc.id).catch(() => undefined);
  }
  if (conflictCopy) {
    for (const open of withId(id)) changeRoom(open, doc);
    // The account answers with an encrypted document's name sealed. The open document takes it opened, or the next save would seal the
    // sealed name again, as if that were what it is called. Null once locked, when the document has been closed.
    const name = await openSealedName(doc.name).catch(() => null);
    if (name !== null) {
      for (const shown of sessions().filter((s) => s.doc.localId === id)) {
        shown.doc.name = name;
        // A text file is saved under the text editor's name, as in renameDocument. (Another pane's own: without one, it isn't in a text editor.)
        (shown === session ? textView : shown.editors.text)?.rename(name);
        if (shown === session) chrome.update({ documentName: name });
      }
      paneSystem?.refresh();
    }
    notify(t('app.conflictNotice', { before: before ? await shownName(before, undefined) : t('app.thisDocument'), name: name ?? t('encryption.lockedDocument') }));
  } else if (merged) notify(t('app.mergedNotice', { name: doc.name }));
}

/**
 * The copy an open document is of has become another document in the account (`cloud`), its "(conflicted copy)": out of the room of the one it
 * was, which would be given this one's text and change with it from then on, and into its own.
 */
function changeRoom(doc: OpenDocument, cloud: CloudDocument): void {
  const s = sessionShowing(doc);
  if (!s) return;
  if (doc.roomRequested) {
    s.channel.leaveRoom();
    leaveTextRoom(s);
    if (s.sheetRoomDoc === doc) leaveSheetRoom(s);
    // (What that document was given from here, or is without, doesn't go into this one.)
    void keepOvertaken(doc);
    doc.gave = undefined;
    roomGone(doc);
  }
  if (doc.on?.at !== NOT_ON_SCREEN) doc.holds = cloud.updatedAt;
  doc.held = doc.sentEarly = doc.openedFrom = undefined;
  doc.agreed = agreedVersion(doc.localId!);
  if (s === session) return joinRoomOf(doc, cloud.id);
  // In its pane once that has the keyboard, as any, with what was typed in another pane meanwhile.
  whenActive(s, 'joinRoomOf', async () => {
    const at = (await getSavedInfo(doc.localId!).catch(() => undefined))?.cloudUpdatedAt;
    if (at !== undefined) await accountSaved(doc, at);
    if (sessionShowing(doc) === s) joinRoomOf(doc, cloud.id);
  });
}

/** How many versions sent before a document's room answered are kept to compare with (`OpenDocument.sentEarly`), and how much of them. */
const MAX_SENT_EARLY = 8;
const MAX_SENT_EARLY_BYTES = 32 * 1024 * 1024;

/** Whether what is typed into a document early is merged with what the others have, or, as a text file, compared with it. */
const isCompared = (doc: OpenDocument): boolean => doc.kind === 'txt' || doc.kind === 'largetext' || !UNMERGED_KINDS.has(doc.kind);

/** `bytes` of an open document are on their way to the account: until its room is heard from, the others may have started from them. */
function noteSent(doc: OpenDocument, bytes: Uint8Array | null): void {
  if (doc.room) return;
  const sent = (doc.sentEarly ??= []);
  // Not held on to where nothing is compared with it (a picture, say).
  if (!isCompared(doc)) bytes = null;
  const last = sent[sent.length - 1];
  if (bytes ? last && sameBytes(bytes, last) : last === null) return;
  sent.push(bytes);
  // Many, or big ones: the first and the latest stay, and one null stands for those that went from between them.
  for (;;) {
    const kept = sent.filter((one) => one !== null);
    if (kept.length <= 2 || (kept.length <= MAX_SENT_EARLY && kept.reduce((sum, one) => sum + one.length, 0) <= MAX_SENT_EARLY_BYTES)) return;
    const at = sent.indexOf(kept[1]!);
    if (sent.includes(null)) sent.splice(at, 1);
    else sent[at] = null;
  }
}

/**
 * The versions the others may have started from: what an open document was opened from (`first`), and what was sent since. What was changed
 * here since any of them has to be in what they have, or it is lost. Null among them: one that isn't known. (Only of a document that was
 * new is the first one sent what it began as: any other's has what was typed already, which would count as nothing changed.)
 */
async function startedFrom(doc: OpenDocument, first: Uint8Array | null, info: SavedInfo | null): Promise<(Uint8Array | null)[]> {
  const sent = doc.sentEarly ?? [];
  const wasNew = !doc.olderEdits && doc.from === undefined && !doc.sharedOnce;
  // Sent from another tab.
  const moved = !!info && !sent.length && doc.from !== undefined && info.cloudUpdatedAt !== doc.from;
  return [first ?? (wasNew ? (sent[0] ?? null) : null), ...sent, ...(moved ? [await agreedVersion(info.id)] : [])];
}

/**
 * Says whether an upload's merge with the account's copy may go in (library.ts, MergeHost), and puts it in. A document not open here
 * takes it as it is. The open one takes it only with nothing unsaved, and its saves wait meanwhile (`merging`), so what is on screen,
 * which doesn't have the account's changes yet, can't be saved over the merge: the merge goes into the stored copy, then into the editor
 * in place. Anything typed while that happens is merged in the same way (it is "mine", the merge "theirs"); if it can't be, it is kept
 * as a "(conflicted copy)" document of its own and the merged version is opened, so nothing is ever lost.
 */
/** A merge on its way into the copy here of a document (`mergeHost`), whether or not it is open. */
interface Merge {
  /** Over: it is in, or it won't be. */
  done: Promise<void>;
  /** The copy here is the merge now. */
  stored: boolean;
  /** Whether it may still be put in the copy: asked just before it is. */
  begin(): boolean;
  end(): void;
  /** Ends it, for an open that has waited long enough: it isn't put in any more, or, being put in, it is waited for once more. */
  giveUp(): Promise<void>;
}

/** By the id of the copy. */
const merges = new Map<string, Merge>();
/** How many merges were put in copies here, for an open to know that what it read may be from before one. */
let mergesStored = 0;
/** How long opening a document waits for a merge of it: the account may never answer. */
const MERGE_WAIT_MS = 5_000;

const withId = (localId: string): OpenDocument[] => openDocuments().filter((doc) => doc.localId === localId);

/** A room that is handed a document is shared by then, or won't be. */
const HANDING_MS = 15_000;

/** Whether the document is open in a room with others in it, or about to be (`openFromRoom`): it has the newest there is, and nothing of the account's or the copy's goes into it. */
const withOthers = (localId: string): boolean => withId(localId).some((doc) => doc.roomHas || performance.now() - (doc.handing ?? -Infinity) < HANDING_MS || (doc.room && doc.room.mode !== 'solo'));

function beginMerge(localId: string): Merge {
  let resolve!: () => void;
  const done = new Promise<void>((r) => (resolve = r));
  const were = withId(localId);
  let begun = false;
  let ended = false;
  const merge: Merge = {
    done,
    stored: false,
    // Opened again since (as another format, say), it was opened without the merge.
    begin: () => (begun = !ended && withId(localId).every((doc) => were.includes(doc))),
    end() {
      if (ended) return;
      ended = true;
      merges.delete(localId);
      for (const doc of new Set([...were, ...openDocuments()])) if (doc.merging === done) doc.merging = undefined;
      resolve();
    },
    giveUp() {
      // Being put in, nothing it waits for any more is the account's.
      if (begun) return Promise.race([done, new Promise<void>((r) => window.setTimeout(r, MERGE_WAIT_MS))]);
      merge.end();
      return done;
    },
  };
  merges.set(localId, merge);
  for (const doc of were) doc.merging = done;
  return merge;
}

/** How long an upload that conflicts waits to hear whether others are in the document, ms. */
const SHARED_WAIT_MS = 5000;

/**
 * Before a copy is read to be opened: a merge of it is in, or given up, and its last save written, also the one of a document left while
 * the merge was on its way. Given up, the copy is as it was with that save, and the upload keeps the two apart (a conflicted copy).
 */
async function copySettled(localId: string | undefined): Promise<void> {
  const merge = localId === undefined ? undefined : merges.get(localId);
  if (merge) {
    const late = new Promise<boolean>((r) => window.setTimeout(() => r(true), MERGE_WAIT_MS));
    if (await Promise.race([merge.done.then(() => false), late])) await merge.giveUp();
  }
  await saving;
}

const mergeHost: MergeHost = {
  async sending(info, bytes) {
    for (const doc of withId(info.id)) doc.sending = { at: info.updatedAt, bytes };
    const open = withId(info.id).filter((doc) => !doc.room);
    // One kept here as chunks is read whole, if it is still what is sent.
    const saved = !bytes && open.some(isCompared) && info.size <= MAX_SENT_EARLY_BYTES ? await getSaved(info.id).catch(() => null) : null;
    if (saved?.info.updatedAt === info.updatedAt) bytes = new Uint8Array(saved.bytes);
    for (const doc of open) noteSent(doc, bytes);
  },
  async sharedNow(localId) {
    // Just clicked, it isn't known yet to be this one; open, its room is heard from first.
    const until = performance.now() + SHARED_WAIT_MS;
    while ((onTheWay.size || withId(localId).some(awaitsRoom)) && !withOthers(localId) && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 50));
    // (What someone else holds, watched here, takes no changes: they are kept from here.)
    return withOthers(localId) && !withId(localId).some((d) => d.room?.watching || d.room?.catchingUp);
  },
  async replace({ localId, mine, merged, write }) {
    const open = session.doc.localId === localId ? session : sessions().find((s) => s.doc.localId === localId);
    const doc = open?.doc;
    // (One to be opened again anyway takes what is stored by then.)
    const putIn = !!open && !doc!.behind;
    if (putIn && (doc!.unsavedSince !== 0 || doc!.merging || doc!.shared)) return false;
    // In a pane without the keyboard it can't be opened again now: merged only in place, or that pane's next edit would go over the merge.
    if (putIn && open !== session && !takesStored(open!)) return false;
    if (putIn) await holdBase(doc!);
    const merge = beginMerge(localId);
    /** Shown in other panes too: opened again there. */
    let others: OpenDocument[] = [];
    try {
      if (!(await write(merge.begin))) return false;
      merge.stored = true;
      mergesStored++;
      others = withId(localId).filter((other) => other !== doc && !other.behind);
      // What is on screen is behind until it is put in (`refreshFromStore`), or opened again.
      for (const shown of [...others, ...(putIn ? [doc!] : [])]) shown.behind = {};
      if (!putIn || !doc) return true;
      return await putOnScreen(doc, merge, mine, merged, (typed) => keepTyping(doc, typed, merge));
    } finally {
      merge.end();
      for (const other of others) void openStored(other, 'same');
    }
  },
};

/**
 * Puts what is stored of the open document now (`next`) into it, during `merge`: in place, or by opening it again. `before`: what was on
 * screen when that was made. What is typed meanwhile is merged in too; when it can't be, `conflicted` is given what is on screen.
 */
async function putOnScreen(doc: OpenDocument, merge: Merge, before: Uint8Array, next: Uint8Array, conflicted: (onScreen: Uint8Array) => Promise<boolean>): Promise<boolean> {
  const localId = doc.localId!;
  let taken = 0;
  /** What is on screen, which counts as saved from here on: what is typed next isn't in it. */
  const take = (s: DocumentSession): Promise<Uint8Array> => {
    taken = doc.unsavedSince || taken || performance.now();
    doc.unsavedSince = 0;
    return onScreen(s);
  };
  try {
    for (let attempt = 0; attempt < 3 && sessionShowing(doc); attempt++) {
      if (doc.unsavedSince === 0) {
        const put = await refreshFromStore(doc);
        // In, in place: anything typed from now on is on top of the merge.
        if (put === true) return true;
        // It can't be put in place (a text file in its own editor, say): opened again, nothing being unsaved.
        if (put === false && doc.unsavedSince === 0) {
          merge.end();
          await openStored(doc);
          return true;
        }
      }
      // Typed meanwhile: what is on screen is `before` plus that typing, without the account's changes. Merge it in too.
      const shown = sessionShowing(doc);
      if (!shown) return true; // closed: what was typed is saved as a conflicted copy (`behind`)
      const typed = await take(shown);
      const { mergeStored } = await import('./formats/merge.ts');
      const again = await mergeStored(...(await hiddenAlike(doc, doc.name, [before, typed, next])));
      if (!again) return await conflicted(typed);
      // (Under the name it has there: it may have been renamed elsewhere too.)
      await saveSaved({ id: localId, name: (await getSavedName(localId)) ?? doc.name, bytes: again });
      before = typed;
      next = again;
    }
    const shown = sessionShowing(doc);
    if (!shown) return true;
    return await conflicted(await take(shown));
  } catch (e) {
    // It wasn't saved after all (storage is full, say): it is tried again, as a conflicted copy (`behind`).
    const s = sessionShowing(doc);
    if (taken) doc.unsavedSince ||= taken;
    if (taken && s) saveSoon(s);
    throw e;
  }
}

/**
 * Opens a document again from what is stored of it, in the pane that shows it: now, or once that pane has the keyboard. The changes shown
 * in it stay shown, and what is different joins them (`again`); 'same': it isn't shown, since it didn't come from outside the app, or
 * (another pane's document, after a merge) can't be told from what the person typed there.
 */
async function openStored(doc: OpenDocument, again: 'changed' | 'same' = 'changed'): Promise<void> {
  const s = sessionShowing(doc);
  const id = doc.localId;
  if (!s || !id) return;
  doc.behind ??= {};
  // Kept until it is opened again, whatever asks for that meanwhile: an outside change waiting for its pane is still one after a live block's.
  if (again === 'changed') doc.behind.changed = true;
  if (doc.unsavedSince === 0) clearTimeout(s.autosaveTimer); // nothing it would save isn't saved
  // Nor may its room give what it has to whoever comes there (the same document in another pane, say). One that is watched gives nothing:
  // who comes there reads the account's.
  const leaves = doc.room?.mode === 'solo' && !isPicture(s) && doc.kind !== 'pdf' && !editorsOf(s).sheet.active && !editorsOf(s).slides.active;
  if (leaves) {
    s.channel.leaveRoom();
    leaveTextRoom(s);
    roomGone(doc);
    doc.roomRequested = true; // joined again once it is opened again
  }
  // The person may go on to another pane while a merge of it is waited for, or open something else here, or it may be put in place after all.
  const asked = openRequests.get(s.id);
  await copySettled(id);
  if (!doc.behind && doc.localId === id) {
    // Put in place, it stays open: back into the room it left.
    if (leaves && sessionShowing(doc) === s) whenActive(s, 'joinRoomOf', () => rejoinRoom(doc));
    return;
  }
  // Something else is on its way there: it takes this one's place, or this one is opened again once it isn't coming (`openAgainIfWaiting`).
  doc.reopen = true;
  if (openRequests.get(s.id) !== asked || opensNext(s)) return;
  // By its address, which is the conflicted copy's if one was saved from here meanwhile.
  whenActive(s, 'openStored', () => sessionShowing(doc) === s && !opensNext(s) && openSource(`local:${id}`, 'replace', { pane: s.id, again: doc.behind?.changed ? 'changed' : again }));
}

/** The document of session `s` is behind what is stored of it (`OpenDocument.behind`), and has something to save: it is the conflicted copy from now on. Its name (from `leftAs`, the one it had, when it was left since). */
function becomeCopy(s: DocumentSession, leftAs?: string): string {
  const { doc } = s;
  const copy = doc.behind?.copy;
  doc.behind = undefined;
  doc.on = undefined; // another copy
  const before = leftAs ?? doc.name;
  doc.newFolder = library.local.find((d) => d.id === doc.localId)?.folderId ?? null;
  doc.localId = copy?.id ?? null;
  doc.name = copy?.name ?? conflictCopyName(before);
  if (leftAs === undefined) editorsOf(s).text.rename(doc.name); // (left, the pane's text editor has another's)
  // Its edits so far are in the save about to be made; the next ones are kept with the copy.
  if (doc.journal) {
    doc.journal.clear();
    doc.journal = new EditJournal(localStorage, crypto.randomUUID(), pageId);
  }
  if (s === session) chrome.update({ documentName: doc.name });
  paneSystem?.refresh();
  if (!copy) notify(t('app.conflictNotice', { before, name: doc.name }));
  return doc.name;
}

/** What was typed during a merge couldn't be merged: it becomes a "(conflicted copy)" of its own, and the merged document is opened. */
async function keepTyping(doc: OpenDocument, onScreen: Uint8Array, merge: Merge): Promise<boolean> {
  // Beside the original, wherever it is now (not at the top level).
  const folderId = doc.localId ? (await getSaved(doc.localId).catch(() => null))?.info.folderId : undefined;
  const copy = await saveSaved({ name: conflictCopyName(doc.name), bytes: await withoutWithheld({ id: doc.localId ?? undefined, name: doc.name }, onScreen), owner: account?.id, folderId: folderId ?? undefined, ...(await copyOf(doc.localId)) });
  copied(copy, doc.localId);
  library.putLocal(copy);
  if (account) uploads.add(copy.id);
  // Typed since then: saved into the copy too, before anything opens in its place.
  doc.behind = { copy };
  if (doc.unsavedSince === 0) doc.journal?.clear(); // the copy has it all
  merge.end();
  await openStored(doc);
  notify(t('app.conflictNotice', { before: doc.name, name: copy.name }));
  return true;
}

/** The account can't be reached: uploads wait, and are tried again every so often. */
function wentOffline(): void {
  uploads.wentOffline();
}

function backOnline(): void {
  if (!account) return;
  uploads.backOnline();
  void connect();
}

window.addEventListener('online', backOnline);

/** The browser went offline or came back: the room's part of the status line and the save indicator say so at once. */
function connectionChanged(): void {
  const room = session.doc.room;
  if (room) {
    const text = describeRoom(room);
    if (text !== lastRoomText) notify(text || t('app.editingAlone'));
    lastRoomText = text;
  }
  showSync();
}
window.addEventListener('offline', connectionChanged);
window.addEventListener('online', connectionChanged);

let queueLater = 0;
/** Queues what the account hasn't got. A document New has only just listed is left to its first save, and looked at again after that. */
function queueUnsent(): void {
  const unsent = library.local.filter(hasUnsentChanges);
  uploads.add(...unsent.filter((info) => !waitsForFirstSave(info)).map((info) => info.id));
  clearTimeout(queueLater);
  if (!unsent.some((info) => waitsForFirstSave(info))) return;
  queueLater = window.setTimeout(async () => {
    await library.reloadLocal();
    if (!account) return;
    queueUnsent();
    void flushUploads();
  }, FIRST_SAVE_MS);
}

/** Tries the uploads that failed again, now (the button's Try again). */
async function syncNow(): Promise<void> {
  saveIfEdited();
  await saving;
  uploads.failures.clear();
  uploads.backOnline();
  queueUnsent();
  showSync();
  await flushUploads();
}

/** A document has loaded: what its open was asked to say (a conversion's notice), else that it is ready. */
function sayReady(doc: OpenDocument, name: string): void {
  setStatus(doc.notice ?? t('app.ready', { name }));
  doc.notice = undefined;
}

/** Tells the user something now, or once the document being loaded has finished. */
function notify(message: string): void {
  if (session.loaded) setStatus(message);
  else session.doc.notice = message;
}

/** How often a document whose room was lost tries to open again (as well as when the browser is back online). */
const ROOM_RETRY_MS = 30_000;

/**
 * A cloud document whose room connection is lost for good (a laptop asleep, say) can no longer be
 * edited. Once the connection seems back, it is opened again from its copy here, which joins the
 * room again (or, if the room still can't be reached, edits it on its own until it can).
 */
function rejoinWhenBack(doc: OpenDocument): void {
  const stop = (): void => {
    clearInterval(timer);
    window.removeEventListener('online', retry);
  };
  const retry = (): void => {
    if (session.doc !== doc || doc.room?.mode !== 'offline' || !doc.localId) return stop();
    if (!navigator.onLine) return;
    stop();
    rememberView();
    openSource(`local:${doc.localId}`, 'none');
  };
  const timer = window.setInterval(retry, ROOM_RETRY_MS);
  window.addEventListener('online', retry);
}

/** Makes reloading the page reopen this document. */
function rememberInUrl(doc: string, s: DocumentSession = session): void {
  s.viewKey ??= doc; // a new document, saved for the first time
  // Another pane's: kept for its pane only while it still shows this session (a save that ends after the pane closed, or after
  // another document opened in it, leaves the pane's entry as it is).
  if (s.id !== firstSession().id) return void (paneSessions.get(s.id) === s && rememberPaneDoc(s.id, doc));
  const params = new URLSearchParams(location.search);
  params.set('doc', doc);
  setUrl(params);
  if (doc.startsWith('local:')) rememberLastDoc(doc);
}

/** Whether the open document can be renamed: not one of the built-in pages, nor one shared by someone else. */
const NO_PEOPLE: ChromeState['people'] = [];
const renamable = (s: DocumentSession = session) => !s.doc.builtIn && !s.doc.shared;

/**
 * Gives the open document (or the one session `s` shows, renamed from its pane's header) a new name, cleaned for a file name, and
 * saves it under that name. Returns the name kept, or null.
 */
function renameDocument(input: string, s: DocumentSession = session): string | null {
  // A text file and an HTML page keep the extension they came with too, which the title shows beside the name.
  let name = s.doc.kind === 'txt' || s.doc.kind === 'page' ? retitledFileName(s.doc.name, input) : cleanDocumentName(input);
  // Audio and video keep the extension they came with (a .mov is no .mp4), unless a new one is given.
  if (name && isMediaName(s.doc.name) && !isMediaName(name)) name += s.doc.name.slice(s.doc.name.lastIndexOf('.'));
  if (!name || !renamable(s)) return null;
  if (name === s.doc.name) return name;
  s.doc.name = name;
  // A text file is saved under the text editor's name (`fileName`): it is renamed too, or the save would put the old name back.
  editorsOf(s).text.rename(name);
  if (s === session) chrome.update({ documentName: name });
  // Still being read: its name is saved by itself. A save of the whole document waits for it to be read, and is lost if another document
  // takes its place first (one already due still comes).
  // Behind what is stored of it (`behind`): only its name is new, and the whole document would be saved as a conflicted copy.
  // So is it while a newer version is on its way to what can't be merged: the older document would be saved as a change of its own.
  if ((s.doc.openingAs !== undefined || s.doc.behind || isHeld(s.doc.localId)) && s.doc.localId) saveNameOnly(s, fileName(s));
  else saveSoon(s); // saved under the new name, which goes on to the account too
  paneSystem?.refresh();
  return s.doc.name;
}

/** Edit › Copy as Live Link in a document (docs/live-blocks.md §9): the part at the caret, pasted anywhere as a live block of it. */
async function copyDocumentLiveLink(): Promise<void> {
  // A PDF: the form field being filled in, else the page in view, as a picture (live/pdfLive.ts).
  const field = session.annotating ? formLayer.currentFieldName() : null;
  let part: string | null;
  if (field !== null) part = `field:${field}`;
  else if (session.annotating || session.doc.kind === 'pdf') {
    const center = session.view.camera.toDocument(session.view.width / 2, session.view.height / 2);
    const page = nearestPage(session.pages, center.x, center.y);
    part = page ? `page:${session.pages.indexOf(page) + 1}` : null;
  } else part = await session.channel.livePart();
  if (!part) return reportError(t('live.copy.nothing'));
  const source = `${fileName()}#${part}`;
  const attr = source.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  // Filled in from the document where it is pasted (the layout worker updates a pasted block at once).
  await writeClipboardRich(`![[${source}]]`, `<div data-golem-live="${attr}"><p></p></div>`);
}

/** The name a download or save of the document gets (`savedFileName`; the text editor has a text file's own). */
const fileName = (s: DocumentSession = session): string => {
  const text = editorsOf(s).text;
  return text.active ? text.fileName : savedFileName(s.doc.name, s.doc.kind);
};
const returnTo = (params: Record<string, string>) => `${location.pathname}?${new URLSearchParams(params)}`;

/** How long Download All waits for the account's list before it goes on with what is known, and says so. */
const LIST_WAIT_MS = 10_000;

/** Download All is under way: asked for again meanwhile, it isn't started twice. */
let downloadingAll = false;

/** File ▸ Download All (`downloadEverything`), one at a time. */
async function downloadAll(): Promise<void> {
  if (downloadingAll) return;
  downloadingAll = true;
  try {
    await downloadEverything();
  } catch (e) {
    reportError(t('app.downloadFailed', { message: (e as Error).message }));
  } finally {
    downloadingAll = false;
  }
}

/**
 * Every document of the person's, as one ZIP: this browser's copies, and the account's where it has the only or the newer one. What can't
 * be had is left out, and said (storage/archiveGather.ts).
 */
async function downloadEverything(): Promise<void> {
  await accountKnown;
  // (One that failed is asked for again; one that takes too long counts as failed, unless it comes while the questions are asked.)
  let listed = false;
  const listing = (library.problem ? library.refresh() : library.recent(60_000)).then(() => void (listed = true));
  const looking = showProgressLate(t('app.downloadingAll'));
  try {
    await whileWanted(inTime(listing, LIST_WAIT_MS), looking.signal);
  } catch (e) {
    if (looking.signal.aborted) return;
    throw e;
  } finally {
    looking.close();
  }
  // In the ZIP an encrypted document is a readable file, so it goes in only if the person says so; then their key is asked for, once.
  const count = library.entries.filter(isEncryptedInArchive).length;
  let encrypted = false;
  if (count) {
    const choice = await showChoice(t('app.downloadAllEncryptedTitle'), h('p', { text: t('app.downloadAllEncrypted', { count }) }), [
      { label: t('app.downloadAllLeaveOut'), value: 'without' },
      { label: t('app.downloadAllInclude'), value: 'with', primary: true },
    ]);
    if (!choice) return;
    encrypted = choice === 'with';
    // (Given up, those that are locked are left out.)
    if (encrypted && library.entries.some((e) => e.locked)) await unlockForArchive();
  }
  const folders = await foldersForArchive();
  const entries = library.entries;
  const unlisted = !!account && (!listed || library.problem !== null);
  const progress = showProgressLate(t('app.downloadingAll'));
  // Other programs must be able to read what is in the ZIP: each document goes as a file, on another thread, as the vault writes it.
  const converter = new ConvertWorker(startConvertWorker);
  const files: ArchiveDoc[] = [];
  const kept: string[] = [];
  let got: Gathered | null;
  let bytes: Uint8Array | null = null;
  try {
    got = await gatherDocuments(
      entries,
      {
        saved: savedForArchive,
        download: downloadForArchive,
        heard: (id) => {
          const until = downloadWaitsUntil(id);
          if (until) progress.update(0, 0, t('app.downloadAllWaiting'));
          return until ?? downloadHeard(id);
        },
      },
      {
        encrypted,
        signal: progress.signal,
        progress: (done, total) => progress.update(done, total),
        take: async (entry, doc) => {
          const inFolders = folderPath(folders, folderOf({ local: { folderId: entry.folderId } }, folders)).map((f) => f.name);
          const file = await archiveFiles([{ name: doc.name, bytes: doc.bytes, folders: inFolders }], (stored, name) => converter.toFile(stored, name));
          files.push(...file.docs);
          kept.push(...file.kept);
        },
      },
    );
    if (!got) return;
    if (files.length) {
      progress.update(1, 1, t('viewer.zippingAll'));
      bytes = await whileWanted(zipDocuments(files), progress.signal).catch((e) => {
        if (progress.signal.aborted) return null;
        throw e;
      });
      if (!bytes) return;
    }
  } finally {
    converter.stop();
    progress.close();
  }
  if (bytes && !(await saveFile(t('app.downloadAllName'), bytes, 'application/zip'))) return;
  const missing = got.encrypted + got.failed.length + got.vault.length > 0;
  const notes = [
    got.encrypted && t('app.downloadAllLeftEncrypted', { count: got.encrypted }),
    got.failed.length && t('app.downloadAllLeftFailed', { names: nameList(got.failed, 20) }),
    got.older.length && t('app.downloadAllOlder', { names: nameList(got.older, 20) }),
    got.vault.length && t('app.downloadAllLeftVault', { names: nameList(got.vault) }),
    unlisted && t('app.downloadAllUnlisted'),
  ].filter((text) => typeof text === 'string');
  if (!notes.length) {
    if (!bytes) return setStatus(t('app.downloadAllNone'));
    return setStatus(kept.length ? t('app.downloadedAllSomeKept', { names: kept.join(', ') }) : t('app.downloadedAll'));
  }
  if (kept.length) notes.push(t('app.downloadAllKept', { names: nameList(kept) }));
  notes.unshift(t(!bytes ? 'app.downloadAllNothing' : missing ? 'app.downloadedAllPart' : 'app.downloadedAllKnown'));
  const text = notes.join(' ');
  // In a dialog, which stays until it is read, unless all that is missing is what the person left out or has as files.
  if (!got.failed.length && !got.older.length && !unlisted) return reportError(text, 'info');
  setStatus(text);
  showDialog(t(got.failed.length ? 'app.downloadAllPartTitle' : 'app.downloadAllAboutTitle'), h('div', {}, ...notes.map((line) => h('p', { text: line }))));
}

/** Asks for the key, for Download All. Once it is open, the library lists again with the names; that isn't waited for longer than the first listing was. */
async function unlockForArchive(): Promise<void> {
  let stop = (): void => undefined;
  const opened = new Promise<void>((resolve) => (stop = onSessionChange((open) => open && resolve())));
  await Promise.race([showUnlock(), opened.then(() => new Promise((resolve) => setTimeout(resolve, LIST_WAIT_MS)))]).finally(() => stop());
}

/** This browser's copy of a document, opened, for Download All. */
async function savedForArchive(id: string): Promise<GatheredDocument | null> {
  const saved = await getSaved(id);
  return saved && { name: saved.info.name, bytes: saved.bytes, encrypted: !!saved.info.encrypted };
}

/** The account's version of a document, opened, for Download All: read, not kept in this browser. */
async function downloadForArchive(cloud: CloudDocument): Promise<GatheredDocument> {
  if (cloud.encrypted && !(await opens(cloud.wrappedKey))) throw new LockedError(); // not downloaded for nothing
  const bytes = new Uint8Array(await downloadOnce(cloud));
  // What came says whether it is sealed: it may have been encrypted, or decrypted, since the account was listed.
  const encrypted = isSealed(bytes) && isSealedSize(bytes.length);
  return { name: cloud.encrypted ? await openSealedName(cloud.name) : cloud.name, bytes: encrypted ? await openSealedFile(bytes) : bytes, encrypted };
}

/**
 * The folders as Download All names them: the library's, and this browser's own (folder ids are unique, so they can be looked up together).
 * The library goes on showing a folder as locked after an unlock until the account is listed again, which it can't be offline: such a
 * folder's name is opened from the lists kept here. They are only read: what the session knows of folders stays as it is, as a list
 * that is missing or old would make a folder's new documents be saved readable.
 */
async function foldersForArchive(): Promise<Folder[]> {
  const own = await listLocalFolders().catch(() => []);
  const known = new Set(library.folders.map((f) => f.id));
  const sealed = new Map([...keptFolderNames(account?.id), ...own.map((f) => [f.id, f.name] as const)]);
  return Promise.all(
    [...library.folders, ...own.filter((f) => !known.has(f.id))].map(async (f) => {
      const name = f.locked ? (sealed.get(f.id) ?? f.name) : f.name;
      return f.encrypted && isSealedName(name) ? { ...f, name: await openSealedName(name).catch(() => t('encryption.lockedFolder')) } : f;
    }),
  );
}

/** How often a ZIP import shows what it has added so far in the dashboard and the Files panel. */
const IMPORT_REFRESH_MS = 1000;
/** Into the account the lists cost the server requests to Cloudflare's API, which limits them, so they are shown less often. */
const IMPORT_CLOUD_REFRESH_MS = 15_000;
/** A ZIP's documents are sent to the account this many at a time (or this many bytes, if that comes first). */
const IMPORT_UPLOAD_COUNT = 50;
const IMPORT_UPLOAD_BYTES = 8 * 1024 * 1024;

/**
 * File ▸ Import of a ZIP: its documents go in the folders they were in (made as needed, or the ones
 * here with the same names), and keep to their own names, with " (2)" and so on where one is taken.
 * From the dashboard, the ZIP's top level goes in the folder being looked at.
 */
async function importZip(file: File): Promise<void> {
  await importDocuments(file.name, async (signal, onProgress) => readZipFiles(new Uint8Array(await file.arrayBuffer()), { signal, onProgress }));
}

/** Several files or a folder dropped from the computer: imported as a ZIP is (see storage/droppedFiles.ts). */
function importDropped(drop: Extract<Dropped, { kind: 'import' }>): Promise<void> {
  return importDocuments(drop.name, () => drop.read());
}

/**
 * Imports documents (a ZIP's, or files dropped together) into their folders, made as needed, or the
 * ones here with the same names; `name` is what they came in, for the progress card.
 */
/** A Word 97-2003 file as a .docx of the same name; null if it can't be read (an encrypted one is kept as it is). */
async function legacyAsDocx(name: string, bytes: Uint8Array): Promise<{ name: string; bytes: Uint8Array } | null> {
  try {
    const { docToDocument } = await import('./formats/docImport.ts');
    return { name: `${stem(name)}.docx`, bytes: await (await docToDocument(bytes)).write() };
  } catch {
    return null;
  }
}

async function importDocuments(name: string, read: (signal: AbortSignal, onProgress: (done: number, total: number) => void) => Promise<ZipContents>): Promise<void> {
  const root = newDocumentFolder;
  newDocumentFolder = null;
  const progress = showProgress(t('app.importingZip', { name }));
  // Saved here but not sent yet: if the import stops part way, these go the ordinary way.
  let waiting: string[] = [];
  let waitingBytes = 0;
  // The card was left to close itself after showing the end.
  let finished = false;
  // Reading the ZIP is the first 10% of the bar (it is quick), saving what is in it the rest.
  const READ_SHARE = 10;
  try {
    setStatus(t('app.importingZip', { name }));
    const { files, skipped, skippedNames = [] } = await read(progress.signal, (done, total) => progress.update((done / total) * READ_SHARE, 100, t('app.importProgress', { done, total })));
    if (!files.length) return setStatus(t('app.importZipNone', { name }));
    const cloud = account !== null;
    // Not guessed from nothing: a folder list that can't be read would make every folder a duplicate.
    const folders = cloud ? await listFolders() : await listLocalFolders();
    const owner = account?.id;
    // What has been imported so far shows in the lists as it lands, not all at the end.
    let shownAt = 0;
    const showSoFar = (): void => {
      if (Date.now() - shownAt < (cloud ? IMPORT_CLOUD_REFRESH_MS : IMPORT_REFRESH_MS)) return;
      shownAt = Date.now();
      void refreshLibrary();
    };
    const sendWaiting = async (): Promise<void> => {
      const ids = waiting;
      waiting = [];
      waitingBytes = 0;
      await uploads.sendBatch(ids, async (still) => {
        const made = await uploadNewToCloud(still);
        library.putCloud(...made.values());
        return made.keys();
      });
      await library.reloadLocal();
      showSync();
    };
    // A picture is kept as the PNG it opens as (BMP and SVG); null if it can't be read.
    // A Word 97-2003 file becomes the Word document it opens as, as File › Import makes it.
    const kept = async (name: string, bytes: Uint8Array): Promise<{ name: string; bytes: Uint8Array } | null> => {
      if (/\.doc$/i.test(name) && isCfb(bytes)) return (await legacyAsDocx(name, bytes)) ?? { name, bytes };
      if (sourceFromFile(name, new ArrayBuffer(0))?.kind !== 'image') return { name, bytes };
      try {
        return await toPng(name, bytes);
      } catch {
        return null;
      }
    };
    // Files that turned out not to be readable, or a document that couldn't be replaced, by name (with the files that were never going to open, they are named at the end).
    const unreadable: string[] = [];
    progress.startTimer();
    const result = await importFiles(files, {
      folders,
      documents: library.entries.map((e) => ({ id: e.key, name: e.name, folderId: folderOf({ local: { folderId: e.folderId } }, folders) })),
      root: root !== null && folders.some((f) => f.id === root) ? root : null,
      signal: progress.signal,
      onProgress: (done, total) => progress.update(READ_SHARE + (done / total) * (100 - READ_SHARE), 100, t('app.importProgress', { done, total })),
      async makeFolder(name, parentId) {
        return createFolder(cloud, name, parentId);
      },
      // Converted first, so a report.doc in a folder that has report.docx is found as a duplicate of it.
      async prepare(name, bytes) {
        const doc = await kept(name, bytes);
        if (!doc) unreadable.push(name);
        return doc;
      },
      async same(id, _name, bytes) {
        const entry = library.entries.find((e) => e.key === id);
        if (!entry) return false;
        try {
          // The copy that is current: this browser's, else the account's. Sizes first, as they are free (the listing has them).
          if (entry.local && !opensFromCloud(entry)) {
            if (entry.local.size !== bytes.byteLength) return false;
            const saved = await getSaved(entry.local.id);
            return !!saved && sameBytes(saved.bytes, bytes);
          }
          if (!entry.cloud || entry.cloud.size !== bytes.byteLength) return false;
          // Same size: one download (a read, no egress charge) is cheaper than overwriting and re-syncing everywhere.
          return sameBytes(await downloadDocument(entry.cloud.id), bytes);
        } catch {
          return false; // can't be read now (busy, offline): the user decides
        }
      },
      async replace(id, name, bytes) {
        const entry = library.entries.find((e) => e.key === id);
        // Not replaced (the document went away meanwhile): named with the files skipped.
        if (!entry || (!entry.local && !entry.cloud)) {
          unreadable.push(name);
          return false;
        }
        let saved: SavedInfo;
        if (entry.local) saved = await saveSaved({ id: entry.local.id, name: entry.name, bytes });
        else if (entry.cloud) {
          // A cloud-only document gets its browser copy linked to the cloud one, then changed, so it uploads as an edit.
          const link = { id: entry.cloud.id, cloudId: entry.cloud.id, cloudUpdatedAt: entry.cloud.updatedAt, name: entry.name, owner, ...(entry.folderId !== null && { folderId: entry.folderId }) };
          await saveFromCloud({ ...link, bytes });
          saved = await saveSaved({ id: entry.cloud.id, name: entry.name, bytes });
        } else return false; // not reached: one of the two is there
        if (owner) uploads.add(saved.id);
        showSoFar();
        return true;
      },
      ask: askDuplicate,
      async save(name, bytes, folderId) {
        const info = await saveSaved({ name, bytes, owner, ...(folderId !== null && { folderId }) });
        if (owner) {
          // Sent in batches (and left in the queue meanwhile, so whatever a batch doesn't take goes the ordinary way, offline too).
          uploads.hold(info.id);
          waiting.push(info.id);
          waitingBytes += bytes.byteLength;
          if (waiting.length >= IMPORT_UPLOAD_COUNT || waitingBytes >= IMPORT_UPLOAD_BYTES) await sendWaiting();
        }
        showSoFar();
        return true;
      },
    });
    await sendWaiting();
    await flushUploads();
    await refreshLibrary();
    const left = skipped + result.skipped;
    if (!result.cancelled) {
      progress.finish();
      finished = true;
    }
    if (result.cancelled) return setStatus(t('app.importCancelled', { count: result.imported }));
    const named = [...skippedNames, ...unreadable];
    if (left && named.length) setStatus(t('app.importedZipSkippedNames', { count: result.imported, names: nameList(named) }));
    else if (left) setStatus(t('app.importedZipSkipped', { count: result.imported, skipped: left }));
    else if (result.unchanged) setStatus(t('app.importedZipUnchanged', { count: result.imported, unchanged: result.unchanged }));
    else setStatus(t('app.importedZip', { count: result.imported }));
  } catch (e) {
    if (progress.signal.aborted) return setStatus(t('app.importCancelled', { count: 0 }));
    reportError(t('app.importZipFailed', { message: (e as Error).message }));
  } finally {
    if (!finished) progress.close();
    if (waiting.length) {
      uploads.release(waiting);
      void flushUploads();
    }
  }
}

/**
 * Renders the first page as this saved copy's thumbnail (for the dashboard, and for the cloud
 * copy). Never fails the save: without a thumbnail the dashboard just shows a blank page.
 */
async function makeThumbnail(info: SavedInfo, s: DocumentSession = session): Promise<void> {
  const { text: textEditor, sheet, slides, media, page: pageEditor } = editorsOf(s);
  if (pageEditor?.active) return;
  // A PDF locked with a password has none: its first page would be there to see, in this browser and in the account, without it.
  if (s.doc.pdfPassword !== undefined) return;
  // A video's is a frame a little way in; audio's its waveform.
  if (media.active) {
    const blob = await media.thumbnail((s === session ? audioEditor : null)?.peaks()).catch(() => null);
    if (blob) await saveThumbnail(info.id, blob, info.updatedAt).catch(() => undefined);
    return;
  }
  // A workbook's is the top left of its active sheet (see sheet/thumbnail.ts).
  if (sheet.active || slides.active) {
    const blob = await (sheet.active ? sheet.thumbnail() : slides.thumbnail()).catch(() => null);
    if (blob) await saveThumbnail(info.id, blob, info.updatedAt).catch(() => undefined);
    return;
  }
  const page = s.pages[0];
  const text = textEditor.active;
  // A Markdown document's source is not what it looks like: its thumbnail is made once it is shown formatted again.
  if (s.markdownSource) return;
  if (!text && (!page || !gl)) return;
  try {
    // A text file has no page: its first lines are drawn on one.
    if (!text) await s.shelf.bring(page!);
    if (!text) drawPicturesOf(s);
    const blob = text ? await textThumbnail(textEditor.headLines()) : await capturePageThumbnail(gl!, renderer, page!, (ctx, width, height) => void paintEdits(ctx, width, height, s));
    if (blob) await saveThumbnail(info.id, blob, info.updatedAt);
  } catch {
    // no thumbnail this time
  } finally {
    requestRender(); // the capture drew into a scratch framebuffer; the canvas is unchanged, but be sure
  }
}

/** Sends the account the thumbnail just made of a document (which it otherwise gets with an upload, if it is there by then). */
async function sendThumbnail(doc: OpenDocument): Promise<void> {
  if (!account || doc.shared || !doc.localId) return;
  try {
    await thumbnailCleared.get(doc);
    await flushUploads();
    const { cloudId } = documentIds(doc);
    const thumbnail = cloudId && doc.localId && (await getThumbnail(doc.localId));
    if (cloudId && thumbnail) library.putCloud(await uploadThumbnail(cloudId, thumbnail.blob));
  } catch {
    // offline: it goes with the next save
  }
}

/** Documents saved before thumbnails existed get one when first opened again (once their images have arrived). */
function backfillThumbnail(id: string): void {
  const doc = session.doc;
  window.setTimeout(async () => {
    if (session.doc !== doc || doc.localId !== id) return; // another document was opened meanwhile
    const info = (await listSaved().catch(() => [])).find((d) => d.id === id);
    if (!info) return;
    const existing = await getThumbnail(id).catch(() => null);
    if (existing?.forUpdatedAt === info.updatedAt) return;
    // The thumbnail is drawn from what is on screen: still this document?
    if (session.doc !== doc) return;
    await makeThumbnail(info);
    // The account's was blanked when something it showed was encrypted: it has this one, which is without that, rather than with the next save.
    if (anyEncrypted() && !takeOut.busy && session.doc === doc) await sendThumbnail(doc);
  }, 1500);
}

/** Set once the user clears this browser's data: nothing more is saved before the page reloads. */
let cleared = false;

/**
 * What a save of the document in session `s` writes, asked for now, while the worker (or the large-text editor) still has it: it can be
 * written later, when another document may be open in its place.
 */
function takeSave(s: DocumentSession, listing: boolean) {
  const doc = s.doc;
  const blank: SavedInfo['blank'] = doc.blank ? (listing ? 'listed' : 'saved') : undefined; // as the bytes asked for below are, whatever is typed next
  // A Markdown document shown as its source is saved as the document with the source merged in, never as the bare text.
  const source = s.markdownSource?.doc === doc ? s.markdownSource : null;
  const editor = source ? null : editorSave('stored', s);
  const marked = source || editor ? null : s.channel.saveMarked();
  const bytes = source ? sourceMerged(source, editorsOf(s).text.snapshot()!) : (editor?.bytes ?? marked!.then((saved) => saved.bytes));
  bytes.catch(() => {}); // handled in `saveInBrowser`, once earlier saves are written
  // The name its copy had, to tell whether it is given another by the time this is written.
  const storedAs = library.local.find((d) => d.id === doc.localId)?.name;
  return { name: fileName(s), storedAs, blank, editor, marked, bytes, on: doc.on };
}

/** Saves the open document in this browser. Returns its id, or null if that failed. */
/** `listing`: a new document stored before anything is typed, only so that it is listed. The save after it is its first, as far as anyone is told. */
/** `leaving`: another document may be open in its place next, or its pane closed. */
function saveInBrowser(s: DocumentSession = session, { listing = false, leaving = false } = {}): Promise<string | null> {
  clearTimeout(s.autosaveTimer);
  if (cleared || s.doc.detour || s.doc.inPlace) return Promise.resolve(null);
  // What is on screen doesn't have the merge yet: saved now, it would go over it.
  // Once it is done there may be nothing left to save: what was typed went into the merge, or into a conflicted copy.
  const doc = s.doc;
  if (doc.merging) {
    // Left by then, it can't be asked for any more. The last one taken as it may be left has all of it.
    const taken = leaving ? takeSave(s, listing) : null;
    if (taken) doc.taken = taken;
    return doc.merging.then(() => {
      const last = !!taken && doc.taken === taken;
      if (last) doc.taken = undefined;
      if (!doc.unsavedSince) return doc.localId;
      if (sessionShowing(doc)) return saveInBrowser(s, { listing });
      return last ? writeSave(s, taken, listing) : saving.then(() => doc.localId);
    });
  }
  return writeSave(s, null, listing);
}

/** Writes a save of the document of session `s`: as `taken` when it was left, or as it is now. */
function writeSave(s: DocumentSession, taken: ReturnType<typeof takeSave> | null, listing: boolean): Promise<string | null> {
  const doc = s.doc;
  // Not over a merge that it doesn't have.
  const copyName = doc.behind ? becomeCopy(s, taken?.name) : null;
  doc.unsavedSince = 0;
  const { blank, editor, marked, bytes, name: takenName, on = { at: undefined, bases: [] } } = taken ?? takeSave(s, listing);
  let name = taken && copyName ? copyName : takenName;
  // The session its pane shows by the time the save is written (each open in a pane makes it a new one): whether the document is
  // still there to show what saving did.
  const shown = paneOf(s);
  let merged = false;
  const done = saving.then(async () => {
    const created = !doc.localId;
    let linksAfter: ((made?: boolean) => void) | null = null;
    try {
      // Renamed since it was left: it keeps that name.
      const now = taken && !copyName && doc.localId ? await getSavedName(doc.localId) : null;
      if (now !== null && now !== taken!.storedAs) name = now;
      const owner = account?.id;
      const folderId = created ? (doc.newFolder ?? undefined) : undefined;
      // A renamed document breaks the links to it, unless they are written again once it is saved.
      const was = created ? undefined : library.entries.find((e) => e.local?.id === doc.localId);
      linksAfter = was && !was.locked && !was.unsure && was.name !== name ? keepLinks({ kind: 'rename', key: was.key, name }) : null;
      const seq = marked ? (await marked).seq : 0;
      const absorbed = doc.absorbing;
      const journal = doc.journal && marked ? { session: doc.journal.session, seq, ...(absorbed && { absorbed }) } : undefined;
      // The undo steps go with the bytes they fit, so Undo still works when the document is next opened here (docs/undo-history.md).
      const undo = marked ? (await marked).undo : undefined;
      // A newer version is on its way (`followNewer`), and another tab has put it in the copy already: what is typed here isn't saved over
      // it, but merged with it when it comes here, or kept as a version if the document was left.
      const newer = doc.localId ? newerVersions.get(doc.localId) : undefined;
      if (newer && ((await getSavedInfo(doc.localId!))?.cloudUpdatedAt ?? 0) > (doc.from ?? newer.from)) {
        if (sessionShowing(doc)) doc.unsavedSince ||= performance.now();
        else if (!(await addVersion(doc.localId!, await bytes, t('app.versionReplaced')))) throw new Error('no version could be kept');
        linksAfter?.(false);
        return doc.localId;
      }
      const mine = await bytes;
      const both = copyName || !doc.localId ? null : await withSavedElsewhere(doc, on, mine);
      const info = await saveSaved({ id: doc.localId ?? undefined, name, bytes: both ?? mine, owner: owner ?? (created && !accountResolved ? doc.making?.owner : undefined), folderId, ...(created && doc.newKey && { wrappedKey: doc.newKey }), journal, undo: both ? undefined : undo, blank: doc.sharedOnce ? undefined : blank });
      if (journal) doc.journal?.saved(info.id, info.updatedAt, seq);
      // (Whether or not this one keeps a journal, which an encrypted document doesn't: they would be put in again.)
      if (absorbed && marked) {
        for (const journalSession of absorbed) removeJournal(localStorage, info.id, journalSession);
        doc.absorbing = undefined;
      }
      linksAfter?.();
      // What shows this document in a live block is updated once editing pauses (docs/live-blocks.md §6).
      sourceSaved(info.id);
      // The workbook's memory image goes with the file it was made from.
      if (editor?.image)
        void editor.image
          .then(async (image) => {
            if (image.length) await saveImage(info.id, image);
          })
          .catch(() => undefined);
      doc.localId = info.id;
      doc.stored = info;
      const base = mine.byteLength < CHUNK_MIN_FILE ? [mine] : [];
      merged = !!both;
      // What the other tab saved isn't on screen yet: until it is, the next save is merged with it too.
      if (both) [on.at, on.bases] = [NOT_ON_SCREEN, [...on.bases, ...base]];
      // (In a room shared with others every tab of it saves the same document.)
      else [on.at, on.bases] = doc.room?.mode === 'shared' ? [undefined, []] : [info.updatedAt, base];
      doc.on ??= on;
      noteSavedLater(doc, info.id);
      // A page opened from the computer and kept here: what is known of it (it came from outside) goes with its new key.
      const page = editorsOf(shown()).page;
      if (doc === shown().doc && page?.active) page.keyed(info.id);
      rememberIgnored(doc);
      if (doc === shown().doc) {
        const now = shown();
        // Drawing it stalls the GPU, so it waits for a pause in typing. If the document is gone by then, opening it again draws it (backfillThumbnail).
        now.thumbnailQuiet.run(() => {
          if (shown().doc !== doc) return;
          const drawn = traced('thumbnail', () => makeThumbnail(info, now));
          // The account gets a save's thumbnail with the next one, as a rule: too late for one that may show what is encrypted since.
          now.thumbnailDrawing = thumbnailOwed.delete(doc) ? drawn.then(() => sendThumbnail(doc)) : drawn;
        });
        rememberInUrl(`local:${info.id}`, now);
        // Signed in, the button at the top right says how saving is going; the status bar is the active document's.
        if (!owner && !listing && now === session) setStatus(t('app.savedInBrowser', { name }));
      }
      // Shown at once wherever the library is (a new document, or a later save's new order).
      library.putLocal(info);
      if (owner) {
        if (doc.room && doc.room.mode !== 'solo') {
          // The server keeps the cloud copy while several people edit. What is saved here is
          // that same document, so it counts as in step with the cloud (which will have moved
          // on, so opening it later fetches the cloud's) unless some edits didn't reach the server.
          if (doc.room.mode === 'shared' && doc.room.unconfirmed === 0 && info.cloudId) {
            await markSynced(info.id, { cloudId: info.cloudId, syncedAt: info.updatedAt });
            await library.reloadLocal();
          }
          // The room saves the contents, never the name: a rename goes to the account on its own.
          const cloudId = info.cloudId;
          const cloud = cloudId ? library.cloud.find((d) => d.id === cloudId) : undefined;
          if (cloudId && cloud && cloud.name !== info.name) {
            void sendName(info.id, cloudId)
              .then(() => library.reloadLocal()) // no longer one with a name to send
              .then(showSync)
              .catch(() => undefined); // tried again at the next save
          }
        } else if (!listing) scheduleUpload(info.id);
      }
      showSync();
      return info.id;
    } catch (e) {
      linksAfter?.(false);
      if (!doc.unsavedSince) doc.unsavedSince = performance.now(); // still unsaved: the next edit tries again
      // Tried again and again until it is saved (`endJournal`): said once.
      const ending = endingJournal.get(doc);
      if (doc === shown().doc && !ending?.told) {
        if (ending) ending.told = true;
        reportError((e as DOMException).name === 'QuotaExceededError' ? t('textEditor.quota') : t('app.saveFailed', { message: (e as Error).message }));
      }
      return null;
    }
  });
  saving = done;
  savesInFlight++;
  void done.finally(() => savesInFlight--);
  void done.then(async () => {
    // Typed in meanwhile: the save after this one sees to it.
    if (merged && sessionShowing(doc) && doc.unsavedSince === 0 && !(await refreshFromStore(doc))) await openStored(doc);
  });
  return done;
}

/** `OpenDocument.on` while the copy has what another tab saved, and the screen hasn't: no copy was saved then. */
const NOT_ON_SCREEN = -1;

/**
 * What another tab saved in the copy of an open document since what is about to be saved over it (`mine`) went on from it (`on`): the two
 * merged, or null when there is nothing of it to keep. One that can't be merged is kept in the document's history, and said.
 */
async function withSavedElsewhere(doc: OpenDocument, on: NonNullable<OpenDocument['on']>, mine: Uint8Array): Promise<Uint8Array | null> {
  const id = doc.localId!;
  if (on.at === undefined || doc.room?.mode === 'shared' || (await getSavedInfo(id))?.updatedAt === on.at) return null;
  const there = await getSaved(id);
  if (!there) return null;
  const theirs = new Uint8Array(there.bytes);
  if ([mine, ...on.bases].some((bytes) => sameBytes(bytes, theirs))) return null;
  try {
    if (doc.kind === 'txt' || doc.kind === 'largetext') {
      if (on.bases.length && changesKeptSince(on.bases.map(linesOf), linesOf(theirs), linesOf(mine))) return null;
    } else if (on.bases.length && !UNMERGED_KINDS.has(doc.kind)) {
      const { mergeSince } = await import('./formats/merge.ts');
      const [own, others, ...from] = await hiddenAlike(doc, doc.name, await Promise.all([mine, theirs, ...on.bases].map((file) => asDocument(doc.name, file))));
      if ((await mergeSince(from, others!, own!)) === 'there') return null;
      const merged = await mergeSince(from, own!, others!);
      if (merged) return merged === 'there' ? theirs : merged;
    }
  } catch (e) {
    console.error(e);
  }
  // (An encrypted document's history takes none from here.)
  if (await addVersion(id, theirs, t('app.versionReplaced'))) say(t('app.olderInHistory', { name: doc.name }));
  else await keepAsCopy(doc, theirs, there.info.folderId);
  return null;
}

/** Gives the account's document the name its copy here has (names.ts), apart from `saving`, which must never wait for the account. */
const sendName = (localId: string, cloudId: string): Promise<void> =>
  sendNameOf(localId, cloudId, (renamed) => {
    library.putCloud(renamed);
    putDocInCatalogue(renamed);
  });

/** Saves the name of a document that is still being read, or is behind what is stored of it, as a rename of one that isn't open: here first, then in the account. */
function saveNameOnly(s: DocumentSession, name: string): void {
  const doc = s.doc;
  const local = (work: () => Promise<void>): Promise<void> => {
    const done = saving.then(work).catch((e: unknown) => {
      const still = sessionShowing(doc);
      if (still && !doc.behind) saveSoon(still); // tried again with the whole document
      else reportError(t('app.saveFailed', { message: (e as Error).message }));
    });
    saving = done;
    savesInFlight++;
    return done.finally(() => void savesInFlight--);
  };
  void local(async () => {
    const find = () => library.entries.find((e) => e.local?.id === doc.localId);
    if (!find()) await library.reloadLocal(); // just after a reload, the list may not be here yet
    const entry = find();
    if (!entry) throw new Error(t('app.documentNotOpen'));
    const id = entry.local!.id;
    // Under the extension it has: the file itself is as it was (a .doc's bytes called .docx would not open). A text file's or an HTML page's is typed.
    const extension = splitExtension(entry.name)[1];
    const kept = doc.kind === 'txt' || doc.kind === 'page' || !extension ? name : splitExtension(name)[0] + extension;
    const linksAfter = keepLinks({ kind: 'rename', key: entry.key, name: kept });
    await setSavedName(id, kept, { unsent: true }).catch((e: unknown) => {
      linksAfter(false);
      throw e;
    });
    await library.reloadLocal();
    linksAfter();
    showSync();
    const cloudId = entry.cloud?.id ?? entry.local!.cloudId;
    if (!cloudId) return void (account && scheduleUpload(id));
    void sendName(id, cloudId)
      // The account can't be reached, or won't have it now: the copy counts as one with something to send (`nameUnsent`), and goes with the uploads.
      .catch(() => void (account && !cleared && scheduleUpload(id)))
      .then(async () => {
        if (cleared) return;
        await library.reloadLocal();
        showSync();
      });
  });
}

async function signIn(options: { dashboard?: boolean } = {}): Promise<void> {
  // Signing in leaves the page, so keep the document first. Coming back, it joins the account.
  const id = await saveNow();
  const back: Record<string, string> = options.dashboard ? { dashboard: '1' } : {};
  showSignInDialog(id ? returnTo({ doc: `local:${id}`, ...back }) : returnTo(back));
}

/** Whether the signed-in user pays for sync (null: signed out, or it couldn't be asked). */
let subscription: SubscriptionState | null = null;

function applyPlan(plan: Subscription | null): void {
  subscription = plan ? planState(plan) : null;
  chrome.update({ subscription });
}

async function refreshSubscription(): Promise<void> {
  applyPlan(signedIn ? await fetchSubscription() : null);
}

/** Takes the user to a Polar page (checkout or portal). Leaving the page, so the document is kept first. */
async function goToPolar(address: () => Promise<string>, failed: 'app.subscribeFailed' | 'app.portalFailed'): Promise<void> {
  let url: string;
  try {
    url = await address();
  } catch (e) {
    if (e instanceof SubscriptionError && e.status === 409) return void (await refreshSubscription()); // already subscribed: the menus now offer to manage it
    reportError(t(failed, { message: (e as Error).message }));
    return;
  }
  await saveNow();
  location.assign(url);
}

/** Subscribe…: to Polar's checkout. Signed out, they sign in first and come back to go on. Never in the phone apps. */
async function subscribe(): Promise<void> {
  if (!sellsSubscriptions()) return;
  if (!signedIn) {
    const id = await saveNow();
    showSignInDialog(returnTo(id ? { doc: `local:${id}`, subscribe: '1' } : { subscribe: '1' }), { subscribe: true });
    return;
  }
  if (subscription === 'active') return manageSubscription();
  await goToPolar(checkoutUrl, 'app.subscribeFailed');
}

/** Manage Subscription…: Polar's customer portal. Never in the phone apps. */
async function manageSubscription(): Promise<void> {
  if (!sellsSubscriptions()) return;
  if (!signedIn) return signIn();
  await goToPolar(portalUrl, 'app.portalFailed');
}

/** Back from paying: Polar tells the server a moment later, so wait for it to show. */
async function afterCheckout(): Promise<void> {
  const paid = await waitForSubscription();
  await connect(Promise.resolve(signedIn)); // sync starts: their browser's documents move into the account
  showToast(paid ? t('app.subscribed') : t('app.subscribePending'), 'info');
}

/**
 * Signs out, and removes the account's documents from this browser (they're in the account). If
 * some changes haven't reached the account yet, it says so first, since signing out loses them.
 */
function signOut(): Promise<void> {
  return oneLeaving('signOut', async () => {
    if (await signOutQuietly()) location.replace(location.pathname);
  });
}

/** Signing out or clearing this browser's data, while one is under way. */
let leaving: { kind: 'signOut' | 'clear'; done: Promise<void> } | null = null;
/** One at a time, as each may take a while and ask: asked for again it is the same one, and the other waits its turn (not once the page is about to go). */
function oneLeaving(kind: 'signOut' | 'clear', work: () => Promise<void>): Promise<void> {
  if (leaving?.kind === kind) return leaving.done;
  const before = leaving?.done.catch(() => {});
  const run = async (): Promise<void> => {
    await before;
    if (!cleared) await work();
  };
  const mine = { kind, done: run().finally(() => leaving === mine && (leaving = null)) };
  leaving = mine;
  return mine.done;
}

/** How long signing out waits for names on their way to the account. */
const NAMES_WAIT_MS = 5000;

/** `signOut` without the reload; false if the user cancelled or the sign-out failed. `vaultSeen`: `vaultBeforeLeaving` is done. */
async function signOutQuietly(vaultSeen = false): Promise<boolean> {
  const user = signedIn;
  if (!user) return true;
  const back = vaultSeen ? () => {} : await vaultBeforeLeaving(false);
  if (!back) {
    focusInput();
    return false;
  }
  const done = await leaveAccount(user);
  if (!done) back();
  return done;
}

/** The work of `signOutQuietly`, once the vault folder is seen to. */
async function leaveAccount(user: User): Promise<boolean> {
  saveIfEdited();
  await saving;
  // A lossy file's edits being written as a draft: once there, signing out says it would lose them, and removes them.
  await audioEditor?.draftsWritten();
  uploads.backOnline();
  // A name on its way has a moment to get there; one that doesn't is counted below as unsent.
  await namesSettled(NAMES_WAIT_MS);
  await flushBeforeLeaving();
  // The same copies the Documents page lists (not those of documents already deleted from the account).
  const unsent: { name: string }[] = ((await localCopies(user)) ?? []).filter(hasUnsentChanges);
  const drafts = localStorage.getItem('golem.audioDrafts') ? await import('./media/edit/audioEditor.ts').catch(() => null) : null;
  for (const name of (await drafts?.draftNames(user.id).catch(() => null)) ?? []) if (!unsent.some((u) => u.name === name)) unsent.push({ name });
  if (unsent.length) {
    const key = uploads.offline ? 'app.signOutLossOffline' : uploads.signedOut ? 'app.signOutLossExpired' : 'app.signOutLoss';
    const body = document.createElement('p');
    body.textContent = t(key, { count: unsent.length, name: unsent[0]!.name });
    if (!(await showConfirm(t('app.signOutTitle'), body, t('app.signOutAnyway')))) {
      focusInput();
      return false;
    }
  }
  try {
    await signOutOfCloud();
  } catch (e) {
    reportError(e instanceof TypeError ? t('app.signOutOffline') : t('app.signOutFailed', { message: (e as Error).message }));
    return false;
  }
  cleared = true; // nothing more is saved for this account here
  stopSettingsSync();
  clearTimeout(session.autosaveTimer);
  uploads.clear();
  await saving.catch(() => {});
  await deleteOwnedBy(user.id).catch(() => {});
  await drafts?.removeDraftsOf(user.id).catch(() => {});
  forgetCatalogue();
  takeOut.end();
  keepUnfiled(unfiledEntries().filter((u) => u.owner !== user.id));
  keepEarlyEntries(earlyEntries().filter((e) => e.owner !== user.id)); // (the entries themselves went with the account's copies)
  try {
    localStorage.setItem(SIGNED_OUT_KEY, String(Date.now())); // tells this page's other tabs
  } catch {}
  return true;
}

/** Set when signing out, so the app's other tabs hear of it (a `storage` event). */
const SIGNED_OUT_KEY = 'wm.signedOut';

window.addEventListener('storage', (event) => {
  if (event.key !== SIGNED_OUT_KEY || !signedIn) return;
  // Signed out in another tab, which removed the account's copies here: a save or upload from this
  // one would bring them back (and send them with whoever signs in next), so it starts again signed out.
  cleared = true;
  takeOut.end();
  clearTimeout(session.autosaveTimer);
  uploads.clear();
  location.replace(location.pathname);
});


/** A delete of more than this many documents and folders shows a progress card. */
const DELETE_PROGRESS_FROM = 200;

/** Deletes documents (from the dashboard): from the account in one request, and this browser's copies. */
async function deleteEverywhere(entries: readonly LibraryEntry[], folderIds: readonly string[] = []): Promise<void> {
  const deletingOpen = entries.some((entry) => entry.local && entry.local.id === session.doc.localId);
  const open = session.doc;
  const openId = open.localId;
  if (deletingOpen) {
    // The open document: its next autosave (or one under way) would write it back, and upload it
    // again as a new cloud document. Once it is gone, nothing is open in its place.
    clearTimeout(session.autosaveTimer);
    await saving;
    open.localId = null;
    open.unsavedSince = 0;
    open.builtIn = true;
  }
  // Not deleted after all (offline, or refused): it stays open as it was, rather than carrying on
  // unsaved and being saved again later as a second copy of itself.
  const keepOpen = (): void => {
    if (!deletingOpen || session.doc !== open || open.localId !== null) return;
    open.localId = openId;
    open.builtIn = false;
    showSync();
  };
  let result: { removed: Set<string>; refused: Map<string, string> };
  try {
    result = await deleteEntries(entries, folderIds);
  } catch (e) {
    keepOpen();
    throw e;
  }
  if (deletingOpen) {
    if (openId !== null && result.removed.has(openId)) openSource('none', 'replace');
    else keepOpen();
  }
  if (result.refused.size) throw new Error([...result.refused.values()][0]);
}

/** The work of `deleteEverywhere`. Returns the browser copies removed, and why the account refused to delete the documents and folders it did not. */
async function deleteEntries(entries: readonly LibraryEntry[], folderIds: readonly string[]): Promise<{ removed: Set<string>; refused: Map<string, string> }> {
  // An upload under way would make a deleted document again (its cloud copy is gone, so it starts a
  // new one), or give a new one a cloud copy this delete doesn't know of: none of these start now,
  // and one that is running finishes first.
  const localIds = new Set(entries.flatMap((entry) => (entry.local ? [entry.local.id] : [])));
  await uploads.forget(localIds);
  const cloudIdOf = (entry: LibraryEntry) => entry.cloud?.id ?? library.local.find((d) => d.id === entry.local?.id)?.cloudId ?? entry.local?.cloudId ?? '';
  // The server deletes a folder's documents with it, so those are not named (a big folder is then one id, not thousands).
  const inDeleted = new Set(folderIds);
  const cloudIds = [
    ...new Set(
      entries.flatMap((entry) => (account && !(entry.cloud?.folderId && inDeleted.has(entry.cloud.folderId)) ? [cloudIdOf(entry)] : [])).filter(Boolean),
    ),
  ];
  // Already gone is fine; otherwise keep it, rather than have it come back from the account later.
  const refused = new Map<string, string>();
  const removed = new Set<string>();
  // A big delete takes several requests and as many removals here: say how far it is. Stopping half way would leave a folder part deleted, so there is no Cancel.
  const cloudWork = account ? cloudIds.length + folderIds.length : 0;
  const total = cloudWork + localIds.size;
  const progress = total > DELETE_PROGRESS_FROM ? showProgress(t('app.deleting'), false) : null;
  progress?.update(0, total);
  try {
    if (account && (cloudIds.length || folderIds.length)) {
      const result = await deleteDocuments(cloudIds, folderIds, (done) => progress?.update(done, total));
      for (const f of result.failed) if (f.error !== 'not found') refused.set(f.id, f.error);
    }
    if (account) forgetInCatalogue(account, cloudIds.filter((id) => !refused.has(id)), folderIds.filter((id) => !refused.has(id)));
    let done = cloudWork;
    for (const entry of entries) {
      if (refused.has(cloudIdOf(entry)) || (entry.cloud?.folderId && refused.has(entry.cloud.folderId))) continue;
      if (!entry.local) continue;
      // The account keeps what it deleted for 30 days (its trash); a document only this browser has goes to this browser's.
      if (account && cloudIdOf(entry)) await deleteSaved(entry.local.id);
      else await trashSaved(entry.local.id);
      removed.add(entry.local.id);
      progress?.update(++done, total);
    }
    progress?.finish();
  } catch (e) {
    progress?.close();
    throw e;
  }
  await refreshLibrary();
  return { removed, refused };
}

/**
 * File ▸ Clear Local Data: deletes every document, thumbnail and setting kept in this browser,
 * then starts afresh (with the welcome document). Signed in, it signs out first (with the usual
 * warning about changes not yet in the account), so the next person at this browser isn't you.
 */
const clearLocalData = (): Promise<void> => oneLeaving('clear', clearLocalDataNow);

async function clearLocalDataNow(): Promise<void> {
  if (account) {
    // Let the open document's last edit reach the account first, so only real leftovers are counted.
    saveIfEdited();
    await saving;
    uploads.backOnline();
    await flushBeforeLeaving();
  }
  // Everything in this browser's storage goes, whoever it belongs to and whichever folder it is in.
  const saved = await listSaved().catch(() => []);
  const count = saved.length;
  const unsent = account ? ((await localCopies(account)) ?? []).filter(hasUnsentChanges).length : 0;
  const body = document.createElement('p');
  if (account) {
    // Synced: this browser only holds copies, so the count would only alarm. Say more only if something hasn't reached the account.
    body.textContent = t('app.clearBodyAccount');
    if (unsent) body.textContent += ` ${t('app.clearUnsent', { count: unsent })}`;
  } else {
    const which = count === 0 ? 'None' : count === 1 ? 'One' : 'Many';
    body.textContent = t(`app.clearBody${which}` as MessageKey, { count });
    if (signedIn) body.textContent += ` ${t('app.clearSignOut')}`;
    body.textContent += ` ${t('app.clearLoss')}`;
  }
  if (!(await showConfirm(t('app.clearTitle'), body, t('app.clearConfirm')))) {
    focusInput();
    return;
  }
  const back = await vaultBeforeLeaving(true);
  if (!back) {
    focusInput();
    return;
  }
  if (signedIn && !(await signOutQuietly(true))) return back();
  cleared = true;
  clearTimeout(session.autosaveTimer);
  try {
    await saving.catch(() => {}); // a save still writing would otherwise land after the wipe
    vaultService?.end(); // so would what a sync writes
    await clearAllSaved();
    // The texts the vault keeps to merge from. (Which file is which document's stays known: the folder and its files stay too.)
    await forgetTexts();
    // The audio editor's (media/edit/pageStore.ts).
    indexedDB.deleteDatabase('golemdocs-audio');
    searchLibrary.reset();
    try {
      localStorage.clear();
    } catch {
      // storage blocked: nothing was kept there either
    }
  } catch (e) {
    cleared = false;
    void vaultService?.start();
    reportError(t('app.clearFailed', { message: (e as Error).message }));
    return;
  }
  location.replace(location.pathname);
}

/** `ask`: what the open is for (by default, only that it is `local:<id>`: opened again in place of itself, say). */
async function openLocal(id: string, ask: OpenAsk = { key: `local:${id}` }): Promise<void> {
  intoPane(ask);
  const pane = session.id;
  const early = earlySaved?.id === id ? earlySaved.saved : null;
  earlySaved = null;
  if (!early) readingAfresh(ask.key);
  const latest = openTicket();
  onTheWay.add(pane);
  // Reopened straight after leaving it (Back, say), its last edits may still be on their way to this
  // browser's copy: reading the copy before they land would open, and then save, the older one.
  if (!early) await copySettled(id);
  // Open in another pane while a newer version is on its way: what is typed in two places couldn't be put together with that.
  if (newerVersions.has(id) && openInOtherPane(id, pane)) {
    await newerVersions.get(id)!.done;
    if (!latest()) return;
    await copySettled(id);
  }
  ask.clock?.mark('saving');
  const before = early ? 0 : mergesStored;
  const saved = await (early ?? getSaved(id).catch(() => null));
  const kept = saved && (await keptEdits(saved.info));
  const undo = saved && (await getUndo(saved.info).catch(() => null));
  const base = saved && hasUnsentEdits(saved.info) ? await agreedVersion(id) : null;
  if (!latest()) return;
  if (mergesStored !== before) return openLocal(id, ask); // it may have been read before a merge
  if (!saved) {
    // Encrypted, and locked (as reloading leaves it): it opens once unlocked, as from the list (docs/encrypted-folders.md).
    const sealed = await getSaved(id, { sealed: true }).catch(() => null);
    if (!latest()) return;
    if ((sealed?.info.encrypted || sealed?.info.encryptedThere) && !isUnlocked()) {
      openSource('none', 'replace', { pane });
      // Unless something else was opened meanwhile.
      if ((await showUnlock()) && new URLSearchParams(location.search).get('doc') === 'none') openSource(`local:${id}`, 'replace', { ...ask, again: undefined }); // in place of nothing now
      return;
    }
    // Gone (deleted, or Back to where it was): nothing is open in its place.
    openSource('none', 'replace', { pane, notice: t('app.localGone') });
    return;
  }
  ask.clock?.mark('copy');
  if (ask.clock) ask.clock.from = 'copy';
  openCopy(saved, kept ?? null, undo, ask, base);
}

/** What an open remembers of the copy it read (`OpenAsk.read`, `older` and `unsent`). */
const readAs = (info: SavedInfo, bytes: ArrayBuffer, kept: RecoveryPlan | null | undefined, base: Uint8Array | null): Pick<OpenAsk, 'read' | 'older' | 'unsent'> => ({
  read: { updatedAt: info.updatedAt, cloudUpdatedAt: info.cloudUpdatedAt, ...(bytes.byteLength < CHUNK_MIN_FILE && { bytes: new Uint8Array(bytes.slice(0)) }) },
  older: hasUnsentEdits(info) || !!kept?.replay.length,
  // (The document takes the bytes it is opened with.)
  unsent: info.cloudId && hasUnsentEdits(info) ? { mine: new Uint8Array(bytes.slice(0)), base } : undefined,
});

/** The version the copy here and the account last agreed on (the start of a merge). */
const agreedVersion = (localId: string): Promise<Uint8Array | null> => getSyncedBase(localId).then((base) => base && new Uint8Array(base.bytes), () => null);

/**
 * The bytes a big document with nothing unsent is opened from, to keep until its room answers (`OpenDocument.openedFrom`): `agreedVersion`
 * has none of that size. (Copied: the document takes the ones it is opened with.)
 */
const openedWhole = (info: SavedInfo, bytes: ArrayBuffer, source: DocumentSource, ask: OpenAsk): Uint8Array | undefined =>
  info.cloudId && !info.encrypted && !ask.older && !ask.typed && bytes.byteLength >= CHUNK_MIN_FILE && !UNMERGED_KINDS.has(kindOfSource(source)) ? new Uint8Array(bytes.slice(0)) : undefined;

/** Whether the copy `localId` is open in a pane other than `pane`. */
const openInOtherPane = (localId: string, pane: string): boolean => sessions().some((s) => s.id !== pane && s.doc.localId === localId);

/** Opens this browser's copy of a document, as read. */
function openCopy(saved: { info: SavedInfo; bytes: ArrayBuffer }, kept: RecoveryPlan | null, undo: string | null, given: OpenAsk, base: Uint8Array | null): void {
  const id = saved.info.id;
  const ask: OpenAsk = { ...given, ...readAs(saved.info, saved.bytes, kept, base) };
  // Shown at once. Whether it joins its room depends on who is signed in, so if that isn't known
  // yet the room is joined once it is (the room's own copy replaces this one only if untouched).
  const cloudId = saved.info.cloudId;
  const source = storedSource(saved.info.name, saved.bytes);
  const was = session.id;
  // Whoever went on in another pane meanwhile goes on there, once whatever called this is done with the pane it opened in.
  const goOn = (): void => void (given.meanwhile && queueMicrotask(() => giveBack(was)));
  // A huge text file (imported in a ZIP, say) opens in the viewer, as it does from the computer.
  if (usesTextEngine(source.kind, saved.bytes.byteLength)) {
    void openLarge(saved.info.name, new Uint8Array(saved.bytes), { localId: id, ask: { ...ask, blank: !!saved.info.blank, stored: saved.info } });
    return goOn();
  }
  const whole = openedWhole(saved.info, saved.bytes, source, ask);
  open(source, { localId: id, cloudId, ask: { ...ask, blank: !!saved.info.blank, stored: saved.info } });
  if (session.doc.localId === id && !session.doc.room) session.doc.openedFrom = whole;
  bringBackEdits(saved.info, source, kept, undo);
  const doc = session.doc;
  if (cloudId) void accountKnown.then(() => account && fetchMerge());
  if (cloudId && !doc.roomRequested) {
    void accountKnown.then(() => {
      if (!account) doc.openedFrom = undefined; // there will be no room
      // (What was read may have opened elsewhere, as a chat does: this is another document then.)
      const room = session.doc === doc && doc.localId === id && !doc.roomRequested ? networkRoom(cloudId) : undefined;
      if (!room) return;
      doc.roomRequested = true;
      session.channel.joinRoom(room);
    });
  }
  goOn();
}

/** Where documents are, so a link can name a folder (`[[Notes/Plan]]`), and the open document's folder, for plain titles and `../`. */
function linkPlaces(): LinkPlaces<LibraryEntry> {
  const names = (e: LibraryEntry) => folderPath(library.folders, folderOf(e, library.folders)).map((f) => f.name);
  const here = library.entries.find((e) => e.key === session.doc.localId);
  return { folderNames: names, from: here ? names(here) : [] };
}

// --- Keeping links working -------------------------------------------------------------------
// Renaming or moving a document or folder can leave the links to it (`[[Plan]]`, `[[Notes/Plan]]`, a live block's source,
// a built-in block's folder) naming nothing. So the documents that link to a moved one are found from their search indexes
// (which list their links) and the links are written again (see linkRename.ts, formats/docLinks.ts). Done after the change, in the background, one change at a time, in the order they were asked for (linkUpdates.ts).

function librarySnapshot(): LibrarySnapshot {
  return { docs: library.entries.map((e) => ({ key: e.key, name: e.name, folderId: folderOf(e, library.folders), ...((e.locked || isHidden(e)) && { encrypted: true }) })), folders: library.folders };
}

const linkUpdates = new LinkUpdates((e) => reportError(t('app.linksUpdateFailed', { message: e.message })));
/** How long what is to be taken out of documents waits for the links in them to be written. */
const LINKS_WAIT_MS = 20_000;

/** Call before `change` is made (or shown: else with the library as it was `before` that); call what it returns once it is, to update the links it broke, or with false when it wasn't made. */
function keepLinks(change: LibraryChange, before = librarySnapshot()): (made?: boolean) => void {
  const after = afterChange(before, change);
  if (!anyMoved(placedDocs(before), placedDocs(after)) && !anyFolderMoved(before, after)) return () => {};
  return linkUpdates.ask(() => updateLinks(before, after));
}

async function updateLinks(before: LibrarySnapshot, after: LibrarySnapshot): Promise<void> {
  await saving; // the open document's links are in its saved copy
  const own = searchableDocuments(library.entries, [], searchSources);
  await searchLibrary.sync(own, { known: searchableNow() });
  // By the key each document had in the snapshots: one only in the account is listed under another once it is kept here too (as an update just before this one leaves it).
  const listed = new Map(library.entries.map((e) => [e.key, e]));
  const had = new Set(before.docs.map((d) => d.key));
  const entries = new Map<string, LibraryEntry>();
  const links = new Map<string, string[]>();
  for (const [key, titles] of await searchLibrary.links(own)) {
    const entry = listed.get(key);
    if (!entry) continue;
    const was = [key, entry.cloud?.id, entry.local?.id].find((k) => k !== undefined && had.has(k)) ?? key;
    entries.set(was, entry);
    links.set(was, titles);
  }
  // Links to documents, and built-in live blocks' folders (`@list:Characters`).
  const plan = mergeRetargets(retargets(placedDocs(before), placedDocs(after), links), folderRetargets(before, after, links));
  let updated = 0;
  let skipped = 0;
  for (const [key, renames] of plan) {
    const entry = library.entries.find((e) => e.key === entries.get(key)?.key);
    const result = entry && entry.state !== 'conflict' ? await updateLinksIn(entry, renames).catch(() => 'skipped' as const) : 'skipped'; // one that can't be read leaves the others to do
    if (result === 'updated') updated++;
    else if (result === 'skipped') skipped++;
  }
  if (updated) setStatus(t('app.linksUpdated', { count: updated }));
  if (skipped) reportError(t('app.linksSkipped', { count: skipped }));
}

/** Writes `renames` into one stored document; whether it was changed, left as it was, or could not be changed now. */
async function updateLinksIn(entry: LibraryEntry, renames: ReadonlyMap<string, string>, tries = 3): Promise<'updated' | 'unchanged' | 'skipped'> {
  // The pane it is open in, if any: looked for again after each wait, as another document may have been opened there, or this one.
  const showing = (id = entry.local?.id) => (id ? sessions().find((s) => s.doc.localId === id) : undefined);
  const open = showing();
  if (open) {
    await saveNow(open);
    // Others are editing it: the server keeps its copy.
    if (open.doc.room && open.doc.room.mode !== 'solo') return 'skipped';
  }
  const found = entry.cloud && opensFromCloud(entry) ? await openFromCloud(entry.cloud, account?.id) : await getSaved(entry.local!.id);
  if (!found) return 'skipped';
  const { bytes } = await rewriteDocumentLinks(found.bytes, renames);
  if (!bytes) return 'unchanged';
  // Edited while this was being worked out: the next save would put the old links back.
  if (showing(found.info.id)?.doc.unsavedSince) return 'skipped';
  // Saved meanwhile (what it showed of a document just encrypted taken out, say): never written over.
  if ((await getSaved(found.info.id).catch(() => null))?.info.updatedAt !== found.info.updatedAt) return tries > 1 ? updateLinksIn(entry, renames, tries - 1) : 'skipped';
  const info = await saveSaved({ id: found.info.id, name: found.info.name, bytes, owner: account?.id });
  library.putLocal(info);
  if (account) scheduleUpload(info.id);
  const shown = showing(info.id);
  if (shown && !opensNext(shown)) openSource(`local:${info.id}`, 'replace', { pane: shown.id });
  return 'updated';
}

setLinkKeeper(keepLinks);

// --- Encrypted folders (docs/encrypted-folders.md) --------------------------------------------
// The session's keys live in encryption/session.ts. Locking (Lock, or the idle timer) saves the open encrypted document while the keys
// are still here, then closes it; the library is listed again either way, to hide or show what is inside.
const saveEncrypted = async (): Promise<void> => {
  for (const s of sessions()) if (s.doc.encrypted) await saveNow(s);
};
onBeforeLock(saveEncrypted);
onBeforeLock(() => chats.beforeLock((key) => library.entries.some((e) => e.key === key && isEncryptedEntry(e))));
/** Chats that are locked don't stay in the chat panel. */
const lockChats = (): void => chats.lock((key) => library.entries.some((e) => e.key === key && e.locked));
/**
 * Ends encrypted folders' time in the vault folder (Stop decrypting in vault folder, Lock, the idle timer) before the keys go:
 * `putAway`. Answers which files are still there, readable, or the folders' names (`unchecked`) when that isn't known.
 */
async function endInVault(ids: readonly string[]): Promise<VaultNotice> {
  const names = library.folders.filter((f) => ids.includes(f.id)).map((f) => f.name);
  const left = await putAway(
    async () => (vaultService?.current.root ? vaultService.syncAfterCurrent({ settle: true }) : null),
    () => {
      ending = true;
      for (const id of ids) setDecryptedInVault(id, false);
      ending = false;
    },
  );
  return left ?? { folders: [], unsaved: [], unsynced: [], unchecked: names.length ? names : [vaultService?.current.root ?? ''] };
}
/** `endInVault`, and tells the person of files still readable there. */
async function endAndTell(ids: readonly string[]): Promise<VaultNotice> {
  if (!ids.length) return { folders: [], unsaved: [], unsynced: [] };
  puttingAway++;
  const left = await endInVault(ids).finally(() => puttingAway--);
  tellLeft(left);
  return left;
}
/** What a try to take encrypted folders out of the vault left there, though none counts as decrypted into it any more. For the vault folder there is now: another one, or none, starts without (`connectVault`). */
let stillInVault: VaultNotice | null = null;
/** How long a look at what is left in the vault may take; the syncs that take folders out of it have a limit of their own (`putAway`). */
const VAULT_LOOK_MS = 30_000;
/**
 * Takes every encrypted folder out of the vault: `endAndTell`, and a look at what an earlier try left. `unreachable`: why the vault folder can't
 * be looked at (`left` is what was known of it then). `back` decrypts them into it again. `quiet`: the caller tells the person.
 */
async function takeAllOut(quiet = false): Promise<{ left: VaultNotice; unreachable?: string; back: () => void }> {
  const ids = foldersInVault();
  const back = (): void => {
    if (isUnlocked()) for (const id of ids) setDecryptedInVault(id, true);
  };
  let left = await (quiet && ids.length ? endInVault(ids) : endAndTell(ids));
  if (!left.unsaved.length && !left.unchecked?.length && (stillInVault || vaultService?.current.report?.readable)) {
    // (Before the sync, which may find neither the folder nor the account.)
    const known = stillInVault ?? { folders: [], unsaved: vaultService!.current.report?.readable ?? [], unsynced: [] };
    const report = ids.length ? vaultService!.current.report : await inTime(vaultService!.syncAfterCurrent(), VAULT_LOOK_MS);
    if (report && !report.wrongAccount) left = { folders: [], unsaved: report.readable ?? [], unsynced: [] };
    else {
      // The account can't be reached, or the folder: what is still there of what was known, or, if that can't be seen, the person decides.
      const there = await inTime(vaultService!.stillThere(known.unsaved), VAULT_LOOK_MS);
      if (!there) {
        stillInVault = known;
        return { left: known, unreachable: vaultService!.current.message || vaultService!.current.root || '', back };
      }
      left = { ...known, unsaved: there };
    }
    // (Shown again, though they were told of it: it is why the folder is kept.)
    if (!quiet && (left.unsaved.length || left.unchecked?.length)) showLeftInVault(left, (folders) => vaultService?.toldLeft(folders));
  }
  stillInVault = left.unsaved.length || left.unchecked?.length ? left : null;
  return { left, back };
}
/**
 * Before the vault folder is another one, or none: `takeAllOut`. Null when documents of an encrypted folder are, or may be, still readable in it, now
 * or since an earlier try; else what decrypts them into it again.
 */
async function putAllAway(): Promise<(() => void) | null> {
  if (!vaultService?.current.root) return () => {}; // no folder to leave
  const { left, unreachable, back } = await takeAllOut();
  if (unreachable !== undefined) return (await leaveUnreachable(unreachable, left.unsaved)) ? () => {} : null;
  return stillInVault ? null : back;
}
/**
 * What was typed until now is saved, and is in the vault's files, for when those are to be all there is. False when it may not be: a document
 * couldn't be saved, or not in time, or a file couldn't be written. Once more after a conflict, for the file of the copy that was made of one.
 */
async function intoVault(): Promise<boolean> {
  for (let n = 0; n < 3; n++) {
    const saved = await inTime(Promise.all(sessions().map((s) => saveIfEdited(s))).then(() => saving).then(() => true, () => false), VAULT_LOOK_MS);
    // (A save that fails says so to the person, and leaves the document unsaved.)
    if (!saved || openDocuments().some((doc) => doc.unsavedSince)) return false;
    const report = await inTime(vaultService!.syncAfterCurrent({ settle: true }), VAULT_LOOK_MS);
    if (!report || report.blocked || report.errors.length) return false;
    if (!report.conflicts.length) return true;
  }
  return false;
}
/**
 * Before the account is signed out of, or this browser's data is cleared, which end what puts readable files away (the session, the key, the
 * documents): takes the encrypted folders decrypted into the vault out of it, as Lock does. Files that must stay are named, and the person goes on
 * or not. Null when they don't; else what decrypts the folders into the vault again, should signing out fail. With nothing of an encrypted
 * folder in the vault it does nothing.
 *
 * `clearing` a guest's data deletes their encrypted documents too, so what is in the vault may be all there will be: it stays, and is named.
 */
async function vaultBeforeLeaving(clearing: boolean): Promise<(() => void) | null> {
  const nothing = (): void => {};
  const service = vaultService;
  if (!service?.current.root) return nothing;
  const before = await inTime(service.readable(), VAULT_LOOK_MS);
  const ids = foldersInVault();
  const held = service.current.report?.held?.files ?? []; // (those in copies of shared folders too)
  // (Without a sync subscription the vault may still be the account's from before.)
  const theirs = before?.mine || (!!signedIn && before?.account === signedIn.id);
  if (!ids.length && !held.length && !(theirs && before.any)) return nothing;
  puttingAway++; // (told here)
  try {
    if (clearing && !account) {
      const saved = await intoVault();
      const now = await inTime(service.readable(), VAULT_LOOK_MS);
      const { open = [], other = [], mine } = now ?? before ?? {};
      if (!saved || !now?.reached || (ids.length && now.account === null)) return (await leaveUnreachable(service.current.message || service.current.root, [...open, ...other], true)) ? nothing : null;
      if (!open.length && !other.length) return nothing;
      // (Not a guest's own vault: the sign-in ended, and the documents are in that account.)
      return (await leaveReadable({ folders: [], unsaved: mine ? [] : open, unsynced: [] }, other, mine ? open : [])) ? nothing : null;
    }
    // Offline, signing out fails anyway, and nothing can be put away.
    if (signedIn && !(await fetch('/api/auth/me', { signal: AbortSignal.timeout(NAMES_WAIT_MS) }).then(() => true, (e: unknown) => !(e instanceof TypeError)))) {
      reportError(t('app.signOutOffline'));
      return null;
    }
    if (ids.length) say(t('encryption.vaultStopped'), 'info');
    await inTime(saveEncrypted().catch(() => {}), VAULT_LOOK_MS);
    // Left by a quit, and not seen to yet: a sync removes what the documents hold.
    const first = ids.length || !(before?.open.length || !service.current.report) ? null : { report: await inTime(service.syncAfterCurrent(), VAULT_LOOK_MS) };
    const { left, unreachable, back } = await takeAllOut(true);
    if (first && (!first.report || first.report.wrongAccount)) left.unchecked = [service.current.root];
    const after = unreachable === undefined ? await inTime(service.readable(), VAULT_LOOK_MS) : null;
    if (!after?.reached) {
      const known = [...new Set([...left.unsaved, ...left.unsynced, ...(after ?? before)?.open ?? [], ...(after ?? before)?.other ?? []])].sort();
      return (await leaveUnreachable(unreachable ?? (service.current.message || service.current.root), known)) ? nothing : null;
    }
    // (With what couldn't be checked, as a file may have been moved out of the folder.)
    const unsaved = [...new Set([...left.unsaved, ...after.open])].filter((path) => !left.unsynced.includes(path)).sort();
    const others = [...new Set([...after.other, ...held])].filter((path) => !unsaved.includes(path) && !left.unsynced.includes(path)).sort();
    if (!unsaved.length && !left.unsynced.length && !others.length && !left.unchecked?.length) return back;
    if (await leaveReadable({ ...left, unsaved }, others)) return back;
    service.toldLeft(left.folders);
    return null;
  } finally {
    puttingAway--;
  }
}
/** Asks what files held in the vault folder are (desktop/vaultHeld.ts). */
const heldFiles: HeldFiles = { answer: (answers) => void vaultService?.answerHeld(answers), putOff: (later) => vaultService?.putOffHeld(later) };
/** Tells the person of files still readable in the vault folder, or takes that back when none are. They count as told once they have closed that; until then, every sync says it again. */
function tellLeft(left: VaultNotice | null): void {
  const some = left && (left.unsaved.length || left.unsynced.length || left.unchecked?.length) && !vaultService?.hasTold(left);
  showLeftInVault(some ? left : null, (folders) => vaultService?.toldLeft(folders));
}
let ending = false;
/** Folders are being put away: what a sync finds left meanwhile may still go, so it is told at the end. */
let puttingAway = 0;
// Before the keys go.
onBeforeLock(async () => void (await endAndTell(foldersInVault())));
// Again: what was typed while the vault folder was seen to.
onBeforeLock(saveEncrypted);

/** Whether a document of the library is known to be encrypted, here or in the account (its copy here may not be sealed yet: `SavedInfo.encryptedThere`). */
function isEncryptedEntry(e: LibraryEntry): boolean {
  return !!(e.local?.encrypted || e.cloud?.encrypted || e.local?.encryptedThere);
}

/** While locked, nothing encrypted stays open, in any pane. One that couldn't be saved does: its text would be lost. */
function closeEncrypted(): void {
  const was = session.id;
  for (const s of sessions()) {
    const { doc } = s;
    if (doc.none || doc.unsavedSince || !(doc.encrypted || (doc.inPlace && s.viewKey && library.hidden(s.viewKey)))) continue;
    const close = () => {
      if (!isUnlocked() && paneSessions.get(s.id)?.doc === doc) openSource('none', 'replace', { pane: s.id, notice: t('encryption.locked') });
    };
    activate(s, { focus: false, quiet: true });
    // (The other pane's sound is being edited: this one is covered now, and closed once it can be.)
    if (s !== session) s.editors.loading?.show(t('encryption.lockedDocument'));
    whenActive(s, 'locked', close);
  }
  giveBack(was);
}

/**
 * An open document that turns out to be encrypted (on another device, or from another pane) is one from here on: no readable journal is kept
 * of it, and while locked it is closed, once what was typed is saved to the copy here.
 */
library.subscribe(() => {
  forgetNavNames();
  for (const s of sessions()) {
    const { doc } = s;
    if ((doc.encrypted && !doc.journal) || doc.shared || doc.none || !doc.localId) continue;
    const entry = library.entries.find((e) => e.local?.id === doc.localId);
    if (!entry || !isEncryptedEntry(entry)) continue;
    doc.encrypted = true;
    void endJournal(doc);
  }
});

/** How long after a save that left something unsaved the next is tried: what was typed while it was made, or, longer each time, one that failed. */
const JOURNAL_RETRY_MS = 250;
const JOURNAL_RETRY_MAX_MS = 15_000;
/** The documents that is done for, and whether the person has been told that it can't be saved. */
const endingJournal = new WeakMap<OpenDocument, { told: boolean }>();
/** Saves an open document until all of it is saved, so that its readable journal can go, and while locked closes it then. */
async function endJournal(doc: OpenDocument): Promise<void> {
  if (endingJournal.has(doc)) return;
  endingJournal.set(doc, { told: false });
  try {
    for (let wait = JOURNAL_RETRY_MS; !cleared; ) {
      const s = sessionShowing(doc);
      if (!s) return; // left: that saved it, or left the journal to be sealed (`sealLeftJournals`)
      const saved = await saveNow(s);
      if (!doc.unsavedSince) {
        doc.journal?.clear();
        doc.journal = null;
        if (!isUnlocked()) closeEncrypted();
        return;
      }
      wait = saved === null ? Math.min(wait * 2, JOURNAL_RETRY_MAX_MS) : JOURNAL_RETRY_MS;
      await new Promise((resolve) => setTimeout(resolve, wait));
    }
  } finally {
    endingJournal.delete(doc);
  }
}

/** Copies here of documents encrypted on another device, still readable, are sealed as soon as their key is open; what they have that the account hasn't goes then. */
let sealing = false;
/** This unlock's look at every copy here has been made: at those in the trash, and those an earlier version left readable, too (`sealAllLeft`). */
let sealedAll = false;
async function sealCopies(): Promise<void> {
  if (sealing || !isUnlocked() || (sealedAll && !library.local.some((l) => l.encryptedThere))) return;
  sealing = true;
  try {
    sealedAll = true;
    const sealed = await exclusive(() => sealAllLeft(account?.id));
    await sealLeftJournals().catch((error) => console.error('sealing kept edits', error));
    if (!sealed.length) return;
    for (const info of sealed) {
      if (!hasUnsentChanges(info)) continue;
      uploads.failures.delete(info.id);
      uploads.add(info.id);
    }
    await library.refresh();
    if (account) void flushUploads();
  } finally {
    sealing = false;
  }
}
library.subscribe(() => void sealCopies().catch((error) => console.error('sealing copies', error)));
// Starting syncs the vault now, rather than at its next look (stopping syncs in `endInVault`).
onVaultChange(() => {
  if (!ending) void vaultService?.syncAfterCurrent();
});
onSessionChange((open) => {
  if (!open) {
    sealedAll = false;
    // At once, whatever the account takes to answer: every list, then what is open.
    library.lock();
    trashStore.lock(t('encryption.lockedDocument'));
    forgetNavNames();
    propertiesDialog.close(); // (Version History hides its names itself)
    lockChats();
    if (pictureDetour && library.entries.some((e) => e.locked && sourcesOf(e).includes(pictureDetour!.source))) {
      pictureDetour.name = t('encryption.lockedDocument');
      pictureDetourBar.update(t('picture.detour.message', { name: pictureDetour.name }));
    }
    closeEncrypted();
  }
  // File › Unlock and Lock show by the session's state; the library lists again to hide or show what is inside.
  chrome.refresh();
  void library.refresh().then(() => chrome.refresh());
});
// Encrypting and decrypting documents and folders (encryption/convert.ts): the open documents among them, in every pane, are saved and
// closed while they are converted, and opened again after.
const reopenAfterConvert: { pane: string; key: string }[] = [];
setEncryptionHost({
  vaultRoot: () => vaultService?.desktopRoot ?? null,
  stopInVault: async (folderId) => void (await endAndTell(foldersInVault().filter((id) => id === folderId))),
  convert: () => ({ owner: account?.id, cloud: !!account }),
  folders: () => library.folders,
  entries: () => library.entries,
  before: async (entries) => {
    const was = session.id;
    for (const s of sessions()) {
      const { doc } = s;
      const ids = documentIds(doc);
      const open = entries.find((e) => (ids.localId !== null && e.local?.id === ids.localId) || (ids.cloudId !== null && e.cloud?.id === ids.cloudId));
      if (!open) continue;
      // (An embed of what was encrypted a moment ago may be leaving it: that, too, is saved first.)
      for (let tries = 0; tries < 5 && (!tries || doc.unsavedSince) && s.doc === doc; tries++) await saveNow(s);
      // One that couldn't be saved stays open, or its text would be lost: saved later, it goes into the converted document (convert.ts).
      if (doc.unsavedSince || s.doc !== doc || !paneSessions.has(s.id)) continue;
      activate(s, { focus: false, quiet: true });
      if (s !== session) continue; // (sound is being edited in the other pane)
      reopenAfterConvert.push({ pane: s.id, key: open.key });
      openSource('none', 'replace', { pane: s.id });
    }
    giveBack(was);
    // What is still on its way to the account would be a newer version there than the one converted.
    if (account && entries.some((e) => e.local && uploads.pending(e.local.id))) {
      await flushUploads();
      await uploads.asideDone(entries.flatMap((e) => (e.local ? [e.local.id] : [])));
    }
  },
  refresh: () => library.refresh(),
  after: () => {
    // The pane with the keyboard last, so that it has it from then on.
    const was = session.id;
    void (async () => {
      for (const { pane, key } of reopenAfterConvert.splice(0).sort((a, b) => Number(a.pane === was) - Number(b.pane === was))) {
        const entry = library.entries.find((e) => e.key === key);
        if (!entry || !paneSessions.get(pane)?.doc.none) continue;
        const ready = nextDocumentReady(5_000);
        libraryHost.open(entry, { pane });
        if (pane === was) continue;
        await ready;
        if (session.id === pane) giveBack(was);
      }
    })();
    chrome.refresh();
    // What a conversion left to be sent, or couldn't convert until it is sent (convert.ts `ChangedElsewhere`).
    if (account) {
      queueUnsent();
      void flushUploads();
    }
    // The vault takes what was encrypted out, or what was decrypted in, now rather than at its next look at the account.
    void vaultService?.syncAfterCurrent();
  },
});
// An encrypted folder whose encryption was cut short (a tab closed, the network lost) is finished while unlocked, a moment after the
// library lists it: what was left readable in it is encrypted now (convert.ts `finishEncrypting`).
let finishTimer: number | undefined;
library.subscribe(() => {
  if (!isUnlocked()) return;
  window.clearTimeout(finishTimer);
  finishTimer = window.setTimeout(() => {
    void finishEncrypting(library.folders, library.entries, { owner: account?.id, cloud: !!account })
      .then((did) => {
        if (!did) return;
        // A copy sealed here that differs from the account's text waited for this: it goes up now, not at the next edit.
        void library.refresh().then(() => {
          if (!account) return;
          queueUnsent();
          void flushUploads();
        });
        void vaultService?.syncAfterCurrent();
      })
      .catch((error) => console.error('finishing encryption', error));
  }, 2000);
});
// Anything done in the app keeps the session from locking for being idle.
for (const type of ['pointerdown', 'keydown', 'wheel'] as const) window.addEventListener(type, () => touchEncryption(), { capture: true, passive: true });

// --- Keeping live blocks up to date ----------------------------------------------------------
// A live block (docs/live-blocks.md) shows a part of another document (a workbook's range, a drawing) and is kept up to date:
// when that document is saved, synced or the one holding the block is opened. The keeper (live/keeper.ts) finds what depends on
// what from the search index; this is where documents are read and written.

/** Where documents are, as a link written in `from` sees them. */
function linkPlacesFrom(from: LibraryEntry): LinkPlaces<LibraryEntry> {
  const names = (e: LibraryEntry) => folderPath(library.folders, folderOf(e, library.folders)).map((f) => f.name);
  return { folderNames: names, from: names(from) };
}

/** A document's bytes: this browser's copy, or the account's. */
async function storedBytes(entry: LibraryEntry): Promise<ArrayBuffer | null> {
  try {
    return (entry.local && !opensFromCloud(entry) ? (await getSaved(entry.local.id))?.bytes : null) ?? (entry.cloud ? await downloadDocument(entry.cloud.id) : null);
  } catch {
    return null;
  }
}

/**
 * Where live blocks are updated (docs/live-blocks.md §6, *Where an update runs*): a worker, so a document and its sources
 * are parsed away from the page and their memory is given back when it ends. Should the worker not start in this browser,
 * updates run on the page, as before.
 */
const liveWorker = new LiveWorker(() => new Worker(new URL('./live/liveWorkerEntry.ts', import.meta.url), { type: 'module', name: 'live-blocks' }) as unknown as LiveWorkerHandle);
/** Whether an update has come back from the worker (until then, a failure falls back to the page). */
let liveWorkerWorked = false;
// A worker draws charts and drawings on an OffscreenCanvas: a browser without one (iOS before 16.4) updates on the page.
let liveOnPage = typeof Worker === 'undefined' || typeof OffscreenCanvas === 'undefined';
const liveUpdater: StoredUpdater = async (bytes, name, lookup, options) => {
  const onPage = async () => (await import('./live/stored.ts')).updateFromStored(bytes, name, lookup, async (b) => (await import('./formats/vectorDoc.ts')).storedDrawing(b), options);
  if (liveOnPage) return onPage();
  if (liveWorkerWorked) return liveWorker.update(bytes, name, lookup, options);
  // The first time, a copy goes, so the page still has the bytes should the worker not work here.
  try {
    const outcome = await liveWorker.update(bytes.slice(), name, lookup, options);
    liveWorkerWorked = true;
    return outcome;
  } catch (e) {
    if (!(e instanceof LiveWorkerDown)) throw e;
    console.warn('The live worker did not work; live blocks are updated on the page.', e);
    liveOnPage = true;
    liveWorker.stop();
    return onPage();
  }
};

/** Whether a library entry is the document open now. */
/** The open document that is this entry's copy in this browser, if one is. */
const openDocOf = (entry: LibraryEntry): OpenDocument | null => (entry.local ? (openDocuments().find((doc) => doc.localId === entry.local!.id) ?? null) : null);

/** For the open document edited together: how many changes it had had when the update being made was read from it. */
const roomSnapshots = new Map<string, number>();
/** Updates of the open document refused because someone edited it meanwhile, by document: tried again, a few times. */
const roomRetries = new Map<string, number>();
const LIVE_ROOM_RETRY_MS = 3_000;
const ROOM_RETRIES = 5;

/** An update of the document edited together lost to someone's edit: tried again shortly, from the document as it is then. */
function retryRoomUpdate(key: string): void {
  const tries = (roomRetries.get(key) ?? 0) + 1;
  if (tries > ROOM_RETRIES) return void roomRetries.delete(key);
  roomRetries.set(key, tries);
  window.setTimeout(() => void liveKeeper.check(key), LIVE_ROOM_RETRY_MS * tries);
}

/** The documents live blocks are kept in: this device's copies, and the account's (downloaded when one is updated). */
const liveDocuments = (): LibraryEntry[] => library.entries.filter((e) => e.local || e.cloud);

/**
 * The account's live-block secret (live/owner.ts), asked for once it is known who is signed in; updates wait for the answer a
 * few seconds at most (offline, the one this device last had is used).
 */
let liveOwnerLoaded: Promise<void> = Promise.resolve();
function loadLiveOwner(): void {
  const id = account?.id ?? null;
  setLiveAccount(id);
  // Blocks pasted in the open document are signed with it (the layout worker's `liveOwner`).
  const tell = (): void => session.channel.command({ kind: 'liveOwner', owner: liveOwner() });
  tell();
  if (!id) {
    liveOwnerLoaded = Promise.resolve();
    return;
  }
  const asked = fetch('/api/live-marker')
    .then((r) => (r.ok ? (r.json() as Promise<LiveMarker & { owner?: unknown }>) : null))
    .then((marker) => void (marker?.owner && learnAccountOwner(id, marker.owner)))
    .catch(() => undefined)
    .then(tell);
  liveOwnerLoaded = Promise.race([asked, new Promise<void>((resolve) => window.setTimeout(resolve, 5_000))]);
}

/** The `updatedAt` of the copy each live update read, by document key (-1 for none). */
const liveReadFrom = new Map<string, number>();

/** Whether the account refused a document updated in the background: what it lists may have changed since. */
let writeRefused = false;
const liveKeeper: LiveKeeper<LibraryEntry> = new LiveKeeper<LibraryEntry>({
  entries: liveDocuments,
  owner: async () => {
    await liveOwnerLoaded;
    return liveOwner();
  },
  async links() {
    const own = searchableDocuments(library.entries, [], searchSources);
    await searchLibrary.sync(own, { known: searchableNow() });
    return searchLibrary.links(own, true);
  },
  // Opening a document asks only about it: its own index, not a sync of every document's (which fetches each one the account has).
  async linksOf(key) {
    const entry = library.entries.find((e) => e.key === key);
    if (!entry || entry.local?.encrypted || entry.cloud?.encrypted) return [];
    return searchLibrary.liveLinksOf(searchableEntry(entry, searchSources));
  },
  find(title, from) {
    const found = findByTitle(title, library.entries, linkPlacesFrom(from));
    if (isHidden(from)) return found;
    const places = linkPlacesFrom(from).from;
    if (found && isHidden(found)) takeOut.heard(title, found, places);
    return found ?? takeOut.named(title, places);
  },
  folder(path, from) {
    const id = resolveFolder(library.folders, path, linkPlacesFrom(from).from ?? []);
    if (id === undefined) return null;
    const docs = liveDocuments();
    if (id === null) return docs;
    const folder = library.folders.find((f) => f.id === id);
    return folder ? folderContents(library.folders, docs, folder).items : null;
  },
  // The open document while it is edited together: as it is in the room now, not as last saved, with how many changes it had
  // had then (an update made from it goes in only if nothing changed since).
  async read(entry) {
    if (entry.locked) return null;
    const open = openDocOf(entry);
    if (open?.room?.mode !== 'shared') {
      // Which save of this device's copy the update is made from: it is written only over that same save (see `write`).
      if (entry.local && !opensFromCloud(entry)) {
        const saved = await getSaved(entry.local.id).catch(() => null);
        liveReadFrom.set(entry.key, saved?.info.updatedAt ?? -1);
        if (saved) return saved.bytes;
      }
      return storedBytes(entry);
    }
    const shown = sessionShowing(open);
    const snapshot = await shown?.channel.snapshot().catch(() => null);
    if (!snapshot || sessionShowing(open) !== shown) return null;
    roomSnapshots.set(entry.key, snapshot.changes);
    return snapshot.bytes.slice().buffer;
  },
  // Edited together, only the owner's session there longest updates it (docs/live-blocks.md §6): the others wait.
  writable: (entry) => {
    const open = openDocOf(entry);
    const room = open?.room;
    return !(room && room.mode !== 'solo' && !(room.mode === 'shared' && room.liveUpdater && !open!.shared));
  },
  drawing: async (bytes) => (await import('./formats/vectorDoc.ts')).storedDrawing(bytes),
  updater: liveUpdater,
  encrypted: (entry) => isHidden(entry),
  hiddenTitles: () => takeOut.hiddenTitles(),
  async unlisted() {
    const unlisted = new Set((await searchLibrary.unlistedLive(searchableDocuments(library.entries, [], searchSources))).map((d) => d.key));
    return liveDocuments().filter((e) => unlisted.has(e.key));
  },
  learned: (entry, titles) => searchLibrary.learnLive(searchableEntry(entry, searchSources), titles),
  dropPictures(entry) {
    const open = openDocOf(entry);
    if (open) thumbnailOwed.add(open);
    return clearThumbnails({ localId: entry.local?.id ?? null, cloudId: entry.cloud?.id ?? null });
  },
  cleaned: (entry, bytes) => readableCopies.toSend({ id: entry.local?.id, cloudId: entry.cloud?.id, name: entry.name }, async () => bytes, false),
  script: (_from, path, ordinary) => scriptsApp.produce(path, ordinary),
  button: (path) => scriptsApp.button(path),
  scriptReads: (path) => scriptsApp.reads(path),
  // A live export's document, laid out and written as Download writes its PDF (the open document is left alone).
  async exportPdf(entry, bytes, into) {
    // Made before the document was encrypted, the PDF is readable: it stays as it was then.
    if (keptEncrypted(entry) && !keptEncrypted(into)) return null;
    const source = sourceFromFile(entry.name, bytes.slice().buffer);
    return source ? worker.exportCopy(source, 'pdf', keptEncrypted(entry) ? undefined : entry.key) : null;
  },
  async write(entry, bytes) {
    const open = openDocOf(entry);
    // Edited together, by this session for the owner: put in as an outside edit, which the room sends to everyone. Someone
    // edited meanwhile: tried again in a moment, from the document as it is then.
    if (open?.room?.mode === 'shared') {
      const changes = roomSnapshots.get(entry.key);
      roomSnapshots.delete(entry.key);
      if (changes === undefined || !open.room.liveUpdater || open.shared) return false;
      const source = storedSource(entry.name, bytes.slice().buffer);
      // Its own pane, whichever has the keyboard by now; none, and the update isn't made.
      const shown = sessionShowing(open);
      if (!shown) return false;
      const done = await refreshWith(source, changes, false, shown);
      if (done === 'typed') retryRoomUpdate(entry.key);
      else roomRetries.delete(entry.key);
      return done === true;
    }
    // Only in the account, or newer there than here (updated in the background): written there, unless it changed meanwhile
    // (then the next look updates it again). This device's copy, if any, follows as any change from elsewhere does.
    if (!open && entry.cloud && opensFromCloud(entry)) {
      if (entry.state === 'conflict' || !account) return false;
      try {
        const readable = (await readableCopies.toSend({ cloudId: entry.cloud.id, name: entry.name }, async () => bytes, false)) ?? bytes;
        library.putCloud(await saveDocument(entry.cloud.id, readable, undefined, entry.cloud.updatedAt));
        return true;
      } catch {
        writeRefused = true;
        return false;
      }
    }
    // Edited here meanwhile, or edited with others: left for the next check (on open, or the next save of its source).
    if (!entry.local || entry.state === 'conflict' || (open && (open.unsavedSince > 0 || open.shared || (open.room && open.room.mode !== 'solo')))) return false;
    // Saved since the update read it (typing in the open document, autosaved; a sync): its blocks are updated from that next time,
    // rather than this copy, made from the one before, replacing it.
    const readFrom = liveReadFrom.get(entry.key);
    liveReadFrom.delete(entry.key);
    if (readFrom === undefined || (await getSaved(entry.local.id).catch(() => null))?.info.updatedAt !== readFrom) return false;
    if (cleared || !library.entries.some((e) => e.local?.id === entry.local!.id)) return false; // (signed out, or another account's, meanwhile)
    const info = await saveSaved({ id: entry.local.id, name: entry.name, bytes, owner: account?.id });
    library.putLocal(info);
    if (account) scheduleUpload(info.id);
    // Brought up to date from its source, not changed by anyone: highlighted for a moment, not kept to review.
    if (open && open.localId === info.id && open.unsavedSince === 0 && !(await refreshFromStore(open, true))) await openStored(open, 'same');
    return true;
  },
  report(entry, report) {
    const open = openDocOf(entry) !== null;
    const say = (problem: (typeof report.problems)[number]) => t(`live.error.${problem.code}`, { source: problem.code === 'missing' ? (problem.detail ?? problem.source) : problem.source, detail: problem.detail ?? '' });
    if (open) {
      session.liveProblems.clear();
      session.liveForeign.clear();
      for (const problem of report.problems) session.liveProblems.set(problem.source, say(problem));
      for (const problem of report.problems) if (problem.code === 'foreign') session.liveForeign.add(problem.source);
      liveCard.refresh();
      if (session.liveForeign.size) void askToMakeMine(entry, [...session.liveForeign]);
      // A block showing a script not allowed on this device: asked once, as a phone app asks (docs/live-blocks.md §8).
      for (const problem of report.problems.filter((p) => p.code === 'notAllowed'))
        void scriptsApp.askForBlock(problem.source.split(/[?#]/)[0].trim()).then((ok) => ok && liveKeeper.check(entry.key, { force: true }));
    }
    const problem = report.problems[0];
    if (!problem) return;
    console.warn(`Live blocks in ${entry.name} not updated:`, JSON.stringify(report.problems));
    // Told when it is about the document in front of the person; a block keeps its last result meanwhile.
    if (open) {
      setStatus(t('live.notUpdated', { name: entry.name, problem: say(problem) }));
      session.liveProblemTold = true;
    }
  },
});

/** When the person last pressed a key, clicked or touched: background updates wait for a pause. */
let lastInputAt = Date.now();
for (const type of ['keydown', 'pointerdown', 'wheel']) window.addEventListener(type, () => (lastInputAt = Date.now()), { capture: true, passive: true });

/** The open document's size as stored (0 when it isn't one of the library's). */
const openSize = (): number => Math.max(0, ...openDocuments().map((doc) => (doc.localId ? (library.entries.find((e) => e.local?.id === doc.localId)?.size ?? 0) : 0)));

/** The status line the background updates last showed, so finishing clears only that. */
let backgroundStatus: string | null = null;

/**
 * Live blocks kept up to date in the background, on any of the owner's devices (docs/live-blocks.md §6): the sources changed
 * since the account's marker, by whoever, and what shows them, one document at a time while the person is not busy.
 */
const backgroundLive = new BackgroundLive<LibraryEntry>({
  async marker() {
    if (!account) return null;
    const response = await fetch('/api/live-marker');
    return response.ok ? ((await response.json()) as LiveMarker) : null;
  },
  async move(change) {
    if (!account) return;
    await fetch('/api/live-marker', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(change) });
  },
  // The open document is left alone: it is updated as it always was, when opened and when its sources are saved here.
  entries: () => liveDocuments().filter((e) => e.cloud),
  // Unless it is edited together and this session updates it for the owner: no one else would. Otherwise it is left deferred,
  // so it is updated once it is closed, here or on another device.
  dependents: (keys) => liveKeeper.dependentsOfKeys(keys),
  sources: (entry) => liveKeeper.sourcesOf(entry),
  update: async (entry) => {
    const open = openDocOf(entry);
    return open && !(open.room?.mode === 'shared' && open.room.liveUpdater) ? 'notNow' : liveKeeper.outcome(entry.key);
  },
  limit: liveLimitBytes,
  idle: () =>
    new Promise<void>((resolve) => {
      // A pause in typing and clicking; on a phone, nothing large open as well (iOS reloads a page that grows too big).
      const quiet = () => Date.now() - lastInputAt >= BACKGROUND_IDLE_MS && !(settingsProfile() === 'mobile' && openSize() > liveLimitBytes() / 2);
      if (quiet()) return resolve();
      const timer = window.setInterval(() => {
        if (!quiet()) return;
        window.clearInterval(timer);
        resolve();
      }, 1000);
    }),
  progress(left) {
    if (left !== null && left > 0) {
      backgroundStatus = t('live.background.left', { count: left });
      setStatus(backgroundStatus);
    } else if (backgroundStatus !== null) {
      if (status === backgroundStatus) setStatus('');
      backgroundStatus = null;
    }
  },
});

/** How long after the library changes background updates look for changed sources (a listing often comes in several steps). */
const BACKGROUND_LOOK_DELAY_MS = 10_000;
let backgroundLookTimer: number | undefined;
library.subscribe(() => {
  if (!account) return;
  window.clearTimeout(backgroundLookTimer);
  backgroundLookTimer = window.setTimeout(() => void backgroundLive.look(), BACKGROUND_LOOK_DELAY_MS);
});

/** How often a document's live blocks were out of date when it was opened, for the account (live/checkLog.ts). */
const liveChecks = new LiveCheckLog(() => account !== null);

/** A live block's label: where it comes from, Update Now and Open Source (docs/live-blocks.md §9). */
const liveCard = new LiveCard({
  update: (source) => void updateLiveNow(source),
  // The source's title is the part of its address before `#`, found from where this document is, as a link's is.
  open: (source) => void openDocumentLink(source.split('#')[0].trim()),
  canOpen: (source) => !isBuiltin(source) && !buttonScript(source),
  canRun: (source) => buttonScript(source) !== null,
  run: (source) => {
    const path = buttonScript(source);
    if (path) void scriptsApp.act(path, 'button').catch((e: unknown) => reportError((e as Error).message));
  },
  // Someone else's document: their devices keep its blocks up to date, as only they have what the blocks read.
  problem: (source) => session.liveProblems.get(source) ?? (session.doc.shared ? t('live.card.keptBy', { owner: sharedOwner(session.doc.shared.id) }) : null),
  canUpdate: () => !session.doc.shared,
  // Anyone who can edit the document may turn a block into what it shows (the worker refuses where it is read-only).
  stop: (source) => session.channel.command({ kind: 'stopLive', source }),
  canStop: () => FORMATS[session.doc.kind].editable && session.doc.shared?.role !== 'viewer' && session.doc.room?.role !== 'viewer',
  isForeign: (source) => session.liveForeign.has(source),
  makeMine: (source) => void makeLiveMine(source),
});

/** Documents whose blocks someone else made that have been asked about on this page (asked once). */
const foreignAsked = new Set<string>();

/** Make It Mine: the open document's blocks showing `source` (all of them: undefined) are updated from this person's files. */
async function makeLiveMine(source?: string): Promise<void> {
  await saveNow();
  const entry = session.doc.localId ? library.entries.find((e) => e.local?.id === session.doc.localId) : undefined;
  if (!entry) return;
  session.liveProblemTold = false;
  const updated = await liveKeeper.check(entry.key, { force: true, adopt: source ?? true });
  if (!session.liveProblemTold) setStatus(updated ? t('live.card.updated') : t('live.card.notNow'));
  focusInput();
}

/** A document just opened has blocks someone else made: asked once whether they should be the person's. */
async function askToMakeMine(entry: LibraryEntry, sources: readonly string[]): Promise<void> {
  if (foreignAsked.has(entry.key) || session.doc.shared || !FORMATS[session.doc.kind].editable) return;
  foreignAsked.add(entry.key);
  const body = h('p', { text: t('live.foreign.body', { name: entry.name, sources: sources.join(', ') }) });
  if ((await showChoice(t('live.foreign.title'), body, [{ label: t('live.card.makeMine'), value: true, primary: true }])) && entry.local?.id === session.doc.localId) await makeLiveMine();
}

/** Who owns a document shared with this person, as the library lists them. */
function sharedOwner(id: string): string {
  const owner = library.shared.find((d) => d.id === id)?.owner;
  return owner?.name ?? owner?.email ?? t('live.card.theOwner');
}

/**
 * File › Live PDF Copy (docs/live-blocks.md §3): a PDF of the open document beside it in its folder, written again whenever
 * the document changes. Asked again, it brings the copy that is already there up to date.
 */
async function makeLivePdf(): Promise<void> {
  const doc = session.doc;
  await saveNow();
  if (session.doc !== doc) return; // another was opened meanwhile
  const entry = session.doc.localId ? library.entries.find((e) => e.local?.id === session.doc.localId) : undefined;
  if (!entry) return;
  const folderId = folderOf(entry, library.folders);
  const here = library.entries.filter((e) => e.local && folderOf(e, library.folders) === folderId);
  const [{ newLiveExport }, { isWdoc, readWdoc }] = await Promise.all([import('./live/stored.ts'), import('./formats/wdoc.ts')]);
  // The copy made before, found by its source: made again now. (A readable one of a document encrypted since is left as it is: see `exportPdf`.)
  const base = stem(entry.name);
  for (const other of here.filter((e) => /\.pdf$/i.test(e.name) && (keptEncrypted(e) || !keptEncrypted(entry)))) {
    const bytes = await storedBytes(other).catch(() => null);
    if (!bytes || !isWdoc(new Uint8Array(bytes))) continue;
    const tag = (await readWdoc(new Uint8Array(bytes)).catch(() => null))?.extensions.pdf?.export;
    if (liveTitle(tag) !== entry.name) continue;
    setStatus(t('live.export.updating', { name: other.name }));
    await liveKeeper.check(other.key, { force: true });
    setStatus(t('live.export.updated', { name: other.name }));
    return;
  }
  setStatus(t('live.export.making', { name: `${base}.pdf` }));
  const beside = await besideOpen(doc);
  const stored = await storedBytes(entry);
  if (!stored || session.doc !== doc) return;
  const taken = new Set(here.map((e) => e.name.toLowerCase()));
  let name = `${base}.pdf`;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${base} (${n}).pdf`;
  // The source is named as a link in the same folder names it: by its name.
  const bytes = await newLiveExport(entry.name, await session.channel.convert('pdf'), new Uint8Array(stored), await newBlockBy());
  const info = await saveSaved({ name, bytes, owner: account?.id, folderId: entry.local?.folderId ?? undefined, ...beside });
  library.putLocal(info);
  void refreshLibrary();
  if (account) scheduleUpload(info.id);
  setStatus(t('live.export.made', { name }));
}

/** Update Now: the open document is saved, then every block in it is made again from its source, changed or not. */
async function updateLiveNow(source: string): Promise<void> {
  setStatus(t('live.card.updating', { source }));
  await saveNow();
  const entry = session.doc.localId ? library.entries.find((e) => e.local?.id === session.doc.localId) : undefined;
  if (!entry) return;
  session.liveProblemTold = false;
  const updated = await liveKeeper.check(entry.key, { force: true });
  if (!session.liveProblemTold) setStatus(updated ? t('live.card.updated') : t('live.card.notNow'));
  focusInput();
}

/** Opening a document checks its live blocks (docs/live-blocks.md §6, rule 2). */
function checkLive(localId: string, opened = true): void {
  session.liveProblems.clear();
  const entry = library.entries.find((e) => e.local?.id === localId);
  // Just put in this browser (opened from the account, say), and not listed yet: checked once it is.
  if (!entry) {
    const stop = library.subscribe(() => {
      if (!library.entries.some((e) => e.local?.id === localId)) return;
      stop();
      window.clearTimeout(giveUp);
      if (session.doc.localId === localId) checkLive(localId, opened);
    });
    const giveUp = window.setTimeout(stop, 30_000);
    return;
  }
  // In the background once the page is idle: nothing about opening waits for it, and it doesn't compete with the first pages.
  const key = entry.key;
  whenIdle(() => {
    // Closed meanwhile: it is checked when opened again.
    if (!sessions().some((x) => x.doc.localId === localId)) return;
    void liveKeeper
      .mayHaveLive(key)
      .then(async (may) => {
        if (!may) return;
        const updated = await liveKeeper.check(key);
        // Counted only when a document is opened (how often blocks were out of date then).
        if (opened) liveChecks.record(updated);
      })
      .catch((e: unknown) => console.error(e));
  });
}

let mergeFetched = false;
/**
 * Has the merge (`formats/merge.ts`, 9 kB) here before the connection can be lost, once a document of the account is open. First asked for
 * without one, it would fail, and Chromium gives a page that same failure ever after: what was typed offline would be a "(conflicted copy)".
 */
function fetchMerge(): void {
  if (mergeFetched) return;
  mergeFetched = true;
  if (!navigator.onLine) return window.addEventListener('online', () => void import('./formats/merge.ts').catch(() => {}), { once: true });
  whenIdle(() => void import('./formats/merge.ts').catch(() => {}));
}

/** Runs `task` once the page has nothing else to do (or after a second at most). */
function whenIdle(task: () => void): void {
  // Safari before 18 has no requestIdleCallback.
  if (typeof requestIdleCallback === 'function') requestIdleCallback(task, { timeout: 1000 });
  else setTimeout(task, 200);
}

// --- Scripts (docs/live-blocks.md §8) -----------------------------------------------------------
// Scripts are files in the vault's Scripts folder: producers fill live blocks, actions change documents. scripts/app.ts runs
// them; this is where they reach the library.

/** A document's path in the vault: its folders and name. */
const vaultPath = (e: LibraryEntry): string => [...folderPath(library.folders, folderOf(e, library.folders)).map((f) => f.name), e.name].join('/');

/** The folder at a vault path (below `parent`, else from the top), made (with those above it) if it isn't there; null for the top level. */
function vaultFolder(names: readonly string[], parent: string | null = null): Promise<string | null> {
  return folderAtPath(accountForFiles() !== null, names, parent, () => library.folders, (folder) => library.update({ folders: [...library.folders, folder] }));
}

/** Stores a document's new bytes by its vault path (made, with its folders, when `key` is null): a script's or a page's edit. Its key. */
async function storeVaultDocument(path: string, bytes: Uint8Array, key: string | null): Promise<string> {
  let entry = key ? library.entries.find((e) => e.key === key) : undefined;
  // A document only the account has gets its browser copy first, linked to it, so the change is saved to it and not to a new document.
  if (entry && !entry.local && entry.cloud && account) {
    const { info } = await openFromCloud(entry.cloud, account.id);
    library.putLocal(info);
    entry = { ...entry, local: info };
  }
  if (entry && !entry.local) entry = undefined;
  const isOpen = !!entry && entry.local!.id === session.doc.localId;
  const parts = path.split('/');
  const name = parts.pop()!;
  const info = await saveSaved(entry ? { id: entry.local!.id, name: entry.name, bytes, owner: account?.id } : { name, bytes, owner: account?.id, folderId: (await vaultFolder(parts)) ?? undefined });
  library.putLocal(info);
  if (!entry) void refreshLibrary();
  if (account) scheduleUpload(info.id);
  const { doc } = session;
  if (isOpen && doc.localId === info.id && doc.unsavedSince === 0 && !(await refreshFromStore(doc))) await openStored(doc);
  sourceSaved(info.id);
  return info.id;
}

/** An ordinary document's bytes, without what they still hold of encrypted ones. Null when that can't be told: it keeps no other from being read. */
async function readOrdinary(key: string): Promise<Uint8Array | null> {
  const entry = library.entries.find((e) => e.key === key);
  const stored = entry ? await storedBytes(entry) : null;
  if (!entry || !stored) return null;
  const bytes = new Uint8Array(stored);
  try {
    return (await readableCopies.toSend({ id: entry.local?.id, cloudId: entry.cloud?.id, name: entry.name }, async () => bytes, false)) ?? bytes;
  } catch (e) {
    console.warn('could not tell what a document holds of encrypted ones', e);
    return null;
  }
}

const scriptsApp: ScriptsApp = new ScriptsApp({
  documents: () => library.entries.filter((e) => e.local).map((e) => ({ key: e.key, path: vaultPath(e) })),
  async read(key) {
    const entry = library.entries.find((e) => e.key === key);
    const bytes = entry ? await storedBytes(entry) : null;
    return bytes ? new Uint8Array(bytes) : null;
  },
  encrypted: (key) => library.entries.some((e) => e.key === key && isHidden(e)),
  readOrdinary,
  produce: (address, ordinary) => liveKeeper.produce(`/${address.replace(/^\/+/, '')}`, undefined, ordinary),
  saveOpen: async () => void (await saveNow()),
  // A script's writing is not the person's: it shows as unread (docs/unread.md).
  store: async (path, bytes, key) => {
    const id = await storeVaultDocument(path, bytes, key);
    wroteFromOutside(id);
    return id;
  },
  fetch: (url, init) => fetchForScript(url, init),
  async remove(key) {
    const entry = library.entries.find((e) => e.key === key);
    if (entry) await deleteEverywhere([entry]);
  },
  async claim(run, done) {
    // With no account the vault is on this computer only: nothing to share the run with.
    if (!account) return true;
    const response = await fetch('/api/script-claims', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ run, device: scriptState.device(), ...(done && { done }) }) });
    // No answer (offline, a server error): thrown, so the run is asked about again on the next tick.
    if (!response.ok) throw new Error(`claim: ${response.status}`);
    return done || ((await response.json()) as { claimed?: boolean }).claimed === true;
  },
  ask: (path, meta) => askToRun(path, meta),
  status: (text) => setStatus(text),
  error: (text) => reportError(text),
  say: {
    running: (name) => t('live.script.running', { name }),
    ran: (name, count, message) => (message ? t('live.script.said', { name, message }) : t('live.script.ran', { name, count })),
    failed: (name, message) => t('live.script.failed', { name, message }),
    paused: (name) => t('live.script.pausedNow', { name }),
    off: (name) => t('live.script.isOff', { name }),
    undone: (name) => t('live.script.undone', { name }),
    undoChanged: (path) => t('live.script.undoChanged', { path }),
    undoGone: () => t('live.script.undoGone'),
  },
});

// Scheduled actions are checked once the library has had time to load, then every minute.
setTimeout(() => scriptsApp.startSchedules(), 15_000);

/** A document was saved or synced: what shows it in a live block is updated, and actions watching its folder run. */
function sourceSaved(id: string): void {
  liveKeeper.saved(id);
  scriptsApp.saved(id);
  pageView.saved(id);
}

/** Tools › Run Script: picks a script and runs it as an action. */
async function runScriptByHand(): Promise<void> {
  const listing = await scriptsApp.listing();
  const path = await pickScript(listing.map((s) => ({ path: s.path, name: s.meta?.name ?? s.path })));
  focusInput();
  if (path) await scriptsApp.act(path, 'hand');
}

/** A live block put in at the caret, as a pasted one would be, then filled from the vault (which only the page can read). */
function insertLiveSource(source: string, inline = false): void {
  const attr = source.replace(/&/g, '&amp;').replace(/"/g, '&quot;').replace(/</g, '&lt;');
  send({ kind: 'pasteHtml', html: inline ? `<span data-golem-live="${attr}">…</span>` : `<div data-golem-live="${attr}"><p></p></div>`, text: '' });
  void updateLiveNow(source);
}

/** Tools › Scripts. */
function showScripts(): void {
  void showScriptsDialog({
    scripts: () => scriptsApp.listing(),
    run: async (path) => void (await scriptsApp.act(path, 'hand')),
    undo: (run) => scriptsApp.undo(run),
    canUndo: (run) => scriptsApp.canUndo(run),
    ...(!session.doc.none && formatAllows(FORMATS[session.doc.kind], { kind: 'insertLiveBlock' }) && { insert: (source: string) => insertLiveSource(source) }),
  }).catch((e: unknown) => reportError((e as Error).message));
}

/** The library's entry of an open document, if it has one. */
function entryOfDoc(doc: OpenDocument): LibraryEntry | undefined {
  const { localId, cloudId } = documentIds(doc);
  return library.entries.find((e) => (localId !== null && e.local?.id === localId) || (cloudId !== null && e.cloud?.id === cloudId));
}
/** A note that asks about what it embeds: an open document, or (`notOpen`) one that isn't, as it is or is about to be readable. */
type EmbedAsker = OpenDocument | { notOpen: LibraryEntry | undefined };
/** Which embeds a note may show (encryption/embeds.ts): in one that isn't encrypted, those of encrypted documents are only links. */
const embedHost: EmbedHost<LibraryEntry, EmbedAsker> = {
  find(title, asker, within) {
    const at = 'notOpen' in asker ? asker.notOpen : entryOfDoc(asker);
    const others = library.entries.filter((e) => e !== at);
    const places = (from: LibraryEntry | undefined) => (from ? linkPlacesFrom(from) : { ...linkPlaces(), from: [] });
    const inner = within === undefined ? undefined : findByTitle(within, others, places(at));
    return findByTitle(title, others, places(inner ?? at));
  },
  ids: (e) => [e.local?.id, e.cloud?.id ?? e.local?.cloudId].filter((id) => id != null),
  entries: () => library.entries,
  encrypted: (e) => isHidden(e),
  known: (title, asker) => {
    const entry = 'notOpen' in asker ? asker.notOpen : entryOfDoc(asker);
    return takeOut.named(title, entry ? linkPlacesFrom(entry).from : []);
  },
  askerEncrypted(asker) {
    if ('notOpen' in asker) return false;
    const entry = entryOfDoc(asker);
    return !asker.shared && (!!asker.encrypted || (!!entry && isHidden(entry)));
  },
  askerShared: (asker) => !('notOpen' in asker) && !!asker.shared,
  namesHidden: () => library.entries.some((e) => e.locked),
};
const embedAccess = new EmbedAccess(embedHost);
/** What was encrypted, and under which names, when the open notes were last looked at for embeds of it. */
let embedsGuarded = '';
/** Takes what live blocks and pages show of a document out of ordinary ones, once it is encrypted, here or on another device. */
const takeOut = new TakeOut<LibraryEntry>(
  {
    // (Not one merely shown as locked while the account can't be reached: encryption/present.ts.)
    encrypted: (e) => (!!e.encrypted && !e.locked) || !!(e.local?.encrypted || e.local?.encryptedThere || e.cloud?.encrypted) || isEncryptedFolder(e.folderId),
    id: (e) => e.cloud?.id ?? e.local?.cloudId ?? e.local?.id ?? e.key,
    path: vaultPath,
    owner: () => accountForFiles()?.id ?? '',
    blocks: async (keys, still) => {
      // (Someone else was saving it: tried again from what the account has now.)
      if (writeRefused) await library.refresh().catch(() => undefined);
      writeRefused = false;
      await linkUpdates.settled(LINKS_WAIT_MS); // (links to a document moved just before it was encrypted)
      const { leads, ...outcome } = await liveKeeper.hide(keys, still);
      return { ...outcome, leads: leads.map(vaultPath) };
    },
    pages: (paths, keys, still) => clearPageResults(paths, keys, still),
  },
  localStorage,
);
library.subscribe(() => {
  // (Not while the library still lists what the account before had: `connect` starts it again.)
  const ours = !cleared && (!accountResolved || drawnFor === null || drawnFor === (account?.id ?? null));
  if (ours) takeOut.listed(library.entries);
  const hidden = library.entries.filter((e) => e.locked || isHidden(e));
  if (ours && account && hidden.length) void liveKeeper.savedByOthers(library.entries.filter((e) => e.cloud?.byOther)).catch((e: unknown) => console.warn('could not look at what others saved', e));
  const now = hidden.map((e) => `${e.key} ${e.cloud?.id ?? ''} ${e.locked ? 'locked' : e.name}`).sort().join('\n');
  if (now === embedsGuarded) return;
  embedsGuarded = now;
  worker.guardEmbeds(hidden.length > 0);
});
/** Documents whose embeds were hidden: the account gets their new thumbnail at once, rather than with the next save. */
const thumbnailOwed = new WeakSet<OpenDocument>();
/** Their old thumbnails going: a new one is sent after that. */
const thumbnailCleared = new WeakMap<OpenDocument, Promise<unknown>>();
async function clearThumbnails({ localId, cloudId }: { localId: string | null; cloudId: string | null }): Promise<boolean> {
  try {
    if (localId) await dropThumbnail(localId, Date.now());
    if (!account || !cloudId || library.entries.find((e) => e.cloud?.id === cloudId)?.cloud?.thumbAt == null) return true;
    await blankThumbnail(cloudId);
    library.refreshSoon();
    return true;
  } catch (e) {
    console.warn('could not clear a thumbnail', e); // offline: the next is sent once drawn
    return false;
  }
}
/**
 * What a note showed of an encrypted document became links. `stored`: its file still has it, so it is saved, here and in the account.
 * Never in its file, only a picture of the note may show it.
 */
function embedsHidden(s: DocumentSession, stored: boolean): void {
  const { doc } = s;
  if (doc.shared) return;
  thumbnailOwed.add(doc);
  // The pictures of it there are go first, here and in the account: it may be left, or fail to draw, before there is a new one.
  thumbnailCleared.set(doc, clearThumbnails(documentIds(doc)));
  if (stored) return documentEdited(s);
  // Once it is drawn as it is now.
  s.thumbnailQuiet.touch();
  s.thumbnailQuiet.run(() => {
    s.thumbnailDrawing = (async () => {
      const info = doc.localId ? await getSavedInfo(doc.localId) : undefined;
      if (!info || s.doc !== doc) return;
      await makeThumbnail(info, s);
      if (thumbnailOwed.delete(doc)) await sendThumbnail(doc);
    })();
  });
}
// (Before a document that was encrypted is readable again: what it showed of others that still are.)
readableCopies.clean = async (key, name, bytes) => {
  const source = storedSource(name, bytes.slice().buffer);
  const copy = source.kind === 'wdoc' ? await inGoodTime(worker.withheldCopy(source, key), name, bytes.byteLength) : null;
  if (copy === 'damaged') throw new DamagedFile();
  const entry = library.entries.find((e) => e.key === key) ?? notListed({ name });
  return (await inGoodTime(liveKeeper.withoutEncrypted(entry, copy ?? bytes), name, bytes.byteLength)) ?? copy ?? bytes;
};
/** Who asks about the embeds of a file being cleaned, by the name the worker asks with; `stale`: once the account has been listed lately. */
const cleaning = new Map<string, { asker: EmbedAsker; listed?: Promise<void>; stale: boolean }>();
let cleanings = 0;
/** Listed no longer ago than this, what is encrypted is known. */
const LISTED_MS = 10_000;

/** The account's list, asked for lately. Throws when it can't be had: more may be encrypted than is known here. */
async function listedLately(): Promise<void> {
  if (!account) return;
  await library.recent(LISTED_MS);
  if (library.problem) await library.refresh(); // (from before it could be reached, perhaps)
  // (As a connection's failure: what waits for it is tried again.)
  if (library.problem) throw new TypeError(library.problem);
}

/** Without the embeds `asker` may not show, or as its other files are compared (`alike`). Null: as it is. Throws when it can't be told. */
async function cleanedOf(asker: EmbedAsker, name: string, bytes: Uint8Array, { stale = false, alike = false } = {}): Promise<Uint8Array | null> {
  const source = storedSource(name, bytes.slice().buffer);
  if (source.kind !== 'wdoc') return null;
  const from = `cleaning ${++cleanings}`;
  const asks: { asker: EmbedAsker; listed?: Promise<void>; stale: boolean } = { asker, stale };
  cleaning.set(from, asks);
  try {
    const copy = await inGoodTime(worker.withheldCopy(source, from, alike), name, bytes.byteLength, () => uploads.stepAside('notOpen' in asker ? asker.notOpen?.local?.id : undefined));
    await asks.listed; // (not known: it isn't sent)
    if (copy === 'damaged') throw new DamagedFile(t('media.cantRead', { name }));
    return copy;
  } finally {
    cleaning.delete(from);
  }
}

const anyEncrypted = (): boolean => library.entries.some((e) => e.locked || isHidden(e));
/** A stand-in for a document that is in no list yet (a file the vault is sending), so that what it shows is found from where it will be. */
const notListed = (note: NoteOf): LibraryEntry => ({ key: '\u0000new', name: note.name, size: 0, updatedAt: 0, local: null, cloud: null, state: 'local-only', folderId: note.folderId ?? null, vault: { path: '' } });
const askerOf = (note: NoteOf): { notOpen: LibraryEntry } => ({ notOpen: library.entries.find((e) => (note.id !== undefined && e.local?.id === note.id) || (note.cloudId !== undefined && e.cloud?.id === note.cloudId)) ?? notListed(note) });

/** Whether a file has live blocks, or may: read from the file itself once anything is encrypted, and until then only from its index. */
async function mayShowLive(entry: LibraryEntry, file: Uint8Array): Promise<boolean> {
  if (anyEncrypted()) return (await liveKeeper.titlesIn(entry.name, file)).length > 0;
  if (!entry.local && !entry.cloud) return false;
  return (await liveKeeper.mayHaveLive(entry.key)) || (await searchLibrary.unlistedLive([searchableEntry(entry, searchSources)])).length > 0;
}

readableCopies.toSend = async (note, bytes, stale) => {
  if (!anyEncrypted() && !(stale && account)) return null;
  const file = await bytes();
  if (isSealed(file)) return null;
  const asker = askerOf(note);
  const clean = async (): Promise<Uint8Array | null> => {
    const copy = await cleanedOf(asker, note.name, file, { stale });
    // (Its live blocks too, whatever kind of document it is: docs/live-blocks.md §6.)
    const entry = asker.notOpen;
    const blocks = blocksCleaned({ mayShow: async () => stale && (await mayShowLive(entry, copy ?? file)), listed: listedLately, clean: () => liveKeeper.withoutEncrypted(entry, copy ?? file) });
    return (await inGoodTime(blocks, note.name, file.byteLength, () => uploads.stepAside(entry.local?.id))) ?? copy;
  };
  return cleanedToSend(clean, anyEncrypted, listedLately);
};

/** Files of one note as they can be compared: what is hidden in one is in all of them (`collapseAlike`). As they are while nothing is encrypted, or when one can't be read. */
async function hiddenAlike<T extends Uint8Array[]>(asker: EmbedAsker, name: string, files: [...T]): Promise<[...T]> {
  if (!anyEncrypted()) return files;
  const hidden = await Promise.all(files.map((file) => cleanedOf(asker, name, file, { alike: true }).catch(() => null)));
  return hidden.every((file) => file !== null) ? (hidden as [...T]) : files;
}
readableCopies.alike = (note, files) => hiddenAlike(askerOf(note), note.name, files);

/** A new document about to be made of an ordinary note's stored file, without what the note may not show. Kept as it is when that can't be told: nothing of it is sent then either (`toSend`). */
async function withoutWithheld(note: NoteOf, bytes: Uint8Array): Promise<Uint8Array> {
  return (await readableCopies.toSend(note, async () => bytes, false).catch(() => null)) ?? bytes;
}

// A Markdown document that embeds a picture or a note (`![[map.png]]`) has the layout worker ask for it by title: this browser's copy or the account's.
worker.embeds = async (title, channel, { for: what, within, from }) => {
  const asks = from === undefined ? undefined : cleaning.get(from);
  if (asks?.stale) await (asks.listed ??= listedLately());
  const entry = from === undefined ? undefined : library.entries.find((e) => e.key === from);
  const asker = asks?.asker ?? (entry ? { notOpen: entry } : sessions().find((s) => s.channel === channel)?.doc);
  // (Closed meanwhile, or deleted.)
  if (!asker) return what === 'check' ? 'withheld' : null;
  const found = embedAccess.ask(title, asker, within, what === 'live');
  if (!found || found === 'withheld') return found ?? null;
  if (what === 'check') return null;
  try {
    const here = async () => (found.local ? ((await getSaved(found.local.id))?.bytes ?? null) : null);
    let bytes = !opensFromCloud(found) ? await here() : null;
    if (!bytes && found.cloud) {
      const coming = downloadToOpen({ id: found.cloud.id, updatedAt: found.cloud.updatedAt });
      // An older copy here is shown rather than keeping the document from opening (the download is offline's or a slow connection's).
      const soon = found.local ? await inTime(coming, SHOW_COPY_MS) : null;
      bytes = soon ?? (found.local ? await here() : null) ?? (await coming);
    }
    // (Encrypted while it was fetched.)
    if (!embedAccess.allowed(library.entries.find((e) => e.key === found.key) ?? found, asker)) return 'withheld';
    // (One it may show may itself still hold what it showed of one it may not.)
    if (bytes && !isHidden(found) && !embedHost.askerEncrypted(asker)) {
      const file = new Uint8Array(bytes);
      const clean = await (what === 'live' ? readableCopies.toSend({ id: found.local?.id, cloudId: found.cloud?.id, name: found.name }, async () => file, false) : liveKeeper.withoutEncrypted(found, file));
      if (clean) return { name: found.name, bytes: clean.slice().buffer };
    }
    return bytes ? { name: found.name, bytes: bytes.slice(0) } : null;
  } catch {
    return null;
  }
};

/** Documents other people shared with this user, as last listed (the dashboard hands them over). */
const sharedDocs = new Map<string, CloudDocument>();

/** Opens a document someone shared with this user, straight from the cloud. */
async function openShared(id: string, ask: OpenAsk = { key: `shared:${id}` }): Promise<void> {
  intoPane(ask);
  const pane = session.id;
  const latest = openTicket();
  onTheWay.add(pane);
  await firstConnect;
  try {
    let doc = sharedDocs.get(id);
    if (!doc) {
      for (const d of await listShared()) sharedDocs.set(d.id, d);
      doc = sharedDocs.get(id) ?? (await findInSharedFolders(id));
      // Kept with the others, so a save heard while watching it opens it again (refreshWatched).
      if (doc) sharedDocs.set(doc.id, doc);
    }
    if (!latest()) return;
    if (!doc) {
      open({ kind: 'blank', name: t('app.newDocumentName') }, { ask: { key: null, pane, notice: t('app.sharedGone') } });
      return;
    }
    // Someone who may only look opens it in the read-only viewer, a page of its own (src/viewer/share.ts), at the share's own address
    // rather than the document's id. It takes this page's place in the history, so Back goes to where they chose it from.
    if (doc.role === 'viewer' && doc.viewToken) return location.replace(`/view?s=${encodeURIComponent(doc.viewToken)}`);
    setStatus(t('app.openingShared'));
    worker.warm(); // the fonts load while the document downloads
    // Opened by what it is, as the owner's own copy is: a workbook in the grid, a deck in the slides editor, a text file in the text editor.
    const bytes = await downloadDocument(doc.id);
    if (!latest()) return;
    ask.clock?.mark('download');
    if (ask.clock) ask.clock.from = 'account';
    openSharedBytes(doc, bytes, ask);
    fetchMerge();
  } catch (e) {
    if (latest()) {
      uncover(pane);
      givenUp(pane, ask.key);
    }
    if (e instanceof CloudError && e.status === 401) showSignInDialog(returnTo({ doc: `shared:${id}` }));
    else void reportOpenFailure((e as Error).message, (message) => t('app.openSharedFailed', { message }));
  }
}

/** Opens someone else's document from its file, which is kept until its room is heard from (`openFromRoom`). */
function openSharedBytes(cloud: CloudDocument, bytes: ArrayBuffer, ask: OpenAsk): void {
  intoPane(ask);
  const openedFrom = new Uint8Array(bytes.slice(0));
  // Its saves say which version they go on from. (With what was typed into it, it goes into its room, which saves it.)
  if (!ask.typed) ask.holds = { at: cloud.updatedAt, bytes: openedFrom };
  // What was typed into it goes into its room from here on (`ask.typed`), not over the document in the account.
  const was = session.doc.shared;
  if (ask.typed && was?.id === cloud.id) {
    clearTimeout(session.sharedTimer);
    was.dirty = false;
  }
  open(storedSource(cloud.name, bytes), { shared: cloud, ask });
  if (session.doc.shared?.id === cloud.id && !session.doc.room && !ask.typed) {
    session.doc.openedFrom = openedFrom;
  }
}

/** A document in a folder shared with this user (docs/folder-sharing.md), found by looking in each: a page reloaded at `shared:<id>`. */
async function findInSharedFolders(id: string): Promise<CloudDocument | undefined> {
  for (const share of await listSharedFolders().catch(() => [])) {
    const found = (await sharedFolderTree(share).catch(() => null))?.documents.find((d) => d.id === id);
    if (found) return sharedFolderDoc(share, found);
  }
  return undefined;
}

/** A document in a shared folder as the editor opens it: someone else's, with the folder's role; a viewer's opens in the viewer at its path. */
function sharedFolderDoc(share: SharedFolder, doc: SharedFolderDocument): CloudDocument {
  return { ...doc, role: share.role, owner: share.owner };
}

/** Opens a document in a folder shared with this user: in the editor for an editor, in the viewer (at its path in the folder) for a viewer. */
function openInSharedFolder(share: SharedFolder, doc: SharedFolderDocument): void {
  if (share.role === 'viewer' && share.viewToken) return location.assign(folderViewUrl(share.viewToken, false, doc.path));
  const opened = sharedFolderDoc(share, doc);
  sharedDocs.set(doc.id, opened);
  openSource(`shared:${doc.id}`);
}

/**
 * New, inside a folder shared with this user as an editor: a blank document, made in the folder (the owner's, in their account) and
 * then edited as any document shared with them is. It never has a copy in this browser; edits made before it is made there wait for it.
 */
async function newInSharedFolder(share: SharedFolder, folderId: string, docKind?: DocumentKind): Promise<void> {
  const { source, converted } = blankSource(docKind ?? lastNewKind(), t('app.newDocumentName'));
  const ready = nextDocumentReady();
  newAsk();
  open(source, { shared: { id: '', name: t('app.newDocumentName'), size: 0, createdAt: 0, updatedAt: 0, thumbAt: null, role: 'editor', owner: share.owner } });
  const { shared } = session.doc;
  // The session showing it, in whichever pane has the keyboard. Changed already, a drawing has been opened again in its place: it is
  // the same one while it has the same `shared`.
  const shown = (): DocumentSession | undefined => sessions().find((s) => !!shared && s.doc.shared === shared);
  try {
    await ready;
    if (converted) {
      const pane = shown()?.id;
      const was = session.id;
      if (!pane || !backInto(pane)) return;
      await convertTo(docKind ?? lastNewKind());
      giveBack(was);
    }
    const s = shown();
    if (!shared || !s) return;
    const name = fileName(s);
    const bytes = await (editorBytes('stored', s) ?? s.channel.save());
    const made = await createInSharedFolder(share.ownerId, folderId, name, bytes);
    sharedDocs.set(made.id, sharedFolderDoc(share, made));
    shared.id = made.id;
    library.refreshSoon();
    const now = shown();
    // Left already: what was typed in it since is sent as it was when it was left.
    if (!now) return void (shared.early && sendShared(s.doc, shared, shared.early));
    rememberInUrl(`shared:${made.id}`, now);
    whenActive(now, 'joinRoomOf', () => joinRoomOf(now.doc, made.id));
    if (shared.dirty) void uploadShared(now);
  } catch (e) {
    if (shared) shared.error = (e as Error).message;
    void reportOpenFailure((e as Error).message, (message) => t('app.sharedFolderAddFailed', { message }));
  }
  if (shared && session.doc.shared === shared) showSync();
}

/** Import, inside a folder shared with this user as an editor: files from this computer, each added there as it is. */
function importIntoSharedFolder(share: SharedFolder, folderId: string): Promise<void> {
  return new Promise((resolve) => {
    const input = document.createElement('input');
    input.type = 'file';
    input.multiple = true;
    input.addEventListener('change', async () => {
      const failed: string[] = [];
      for (const file of [...(input.files ?? [])]) {
        try {
          await createInSharedFolder(share.ownerId, folderId, file.name, new Uint8Array(await file.arrayBuffer()));
        } catch (e) {
          failed.push(`${file.name}: ${(e as Error).message}`);
        }
      }
      if (failed.length) setStatus(t('app.sharedFolderAddFailed', { message: failed.join('; ') }));
      resolve();
    });
    input.addEventListener('cancel', () => resolve());
    input.click();
  });
}

/** How long File ▸ Share waits for the open document's first upload before opening anyway. */
const SHARE_UPLOAD_WAIT_MS = 10_000;

/** File ▸ Share: a link that lets anyone edit the open document with you, and the people it is shared with. */
async function share(): Promise<void> {
  // Who may share depends on the account's plan: asked just after the page opened, wait for it
  // (otherwise the dialog would say to sign in, or to subscribe, to someone who has).
  await accountKnown;
  // Sharing needs the document in the account: one just opened and not saved yet, or still waiting for its first upload, goes now,
  // rather than asking to edit it or to try again later. What can't be done (offline, say) is said below.
  if (account && !session.doc.shared && !session.doc.builtIn) await saveNow().catch(() => null);
  if (session.doc.localId && !library.local.some((d) => d.id === session.doc.localId)) await library.reloadLocal();
  let info = library.local.find((d) => d.id === session.doc.localId);
  if (account && !session.doc.shared && info && !info.cloudId) {
    uploads.failures.delete(info.id);
    uploads.backOnline();
    uploads.add(info.id);
    showSync();
    // A slow connection or a long queue of other documents mustn't keep the dialog from opening: it then says to try again.
    await Promise.race([flushUploads().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, SHARE_UPLOAD_WAIT_MS))]);
    info = library.local.find((d) => d.id === session.doc.localId);
  }
  const people = !account
    ? !signedIn
      ? { unavailable: t('app.signInToShare'), action: { label: t('dialogs.sync.signIn'), run: () => void signIn() } }
      : { unavailable: sellsSubscriptions() ? t('app.subscribeToShare') : t('app.shareNotIncluded') }
    : session.doc.shared
      ? { unavailable: t('app.ownerOnlyShare') }
      : !info
        ? { unavailable: t('app.notSavedYet') } // e.g. the welcome document, until it is edited
        : !info.cloudId
          ? { unavailable: t('app.notInAccountYet') }
          : { id: info.cloudId };
  const liveEntry = info ? library.entries.find((e) => e.local?.id === info.id) : undefined;
  showShareDialog({ name: info?.name ?? session.doc.name, people, ...(liveEntry && { liveSources: liveKeeper.tableSources(liveEntry.key).catch(() => []), pageReads: pageReadsOf(liveEntry) }) });
}

async function openCloud(id: string, ask: OpenAsk = { key: `cloud:${id}` }): Promise<void> {
  intoPane(ask);
  const pane = session.id;
  const latest = openTicket();
  onTheWay.add(pane);
  readingAfresh(ask.key);
  const { clock } = ask;
  // The copy made here is the account's: who that is (and whether they have sync) must be known first.
  await accountKnown;
  try {
    if (!library.cloud.some((d) => d.id === id)) await refreshLibrary(); // only for an address opened before the list arrived
    // A listing that another one overtook leaves the list empty: ask for it directly (the name says what kind of file it is).
    const cloud = library.cloud.find((d) => d.id === id) ?? (await listDocuments().catch(() => [])).find((d) => d.id === id);
    const name = cloud?.name ?? t('app.cloudDocumentName');
    clock?.mark('account');
    setStatus(t('app.opening', { name }));
    worker.warm(); // the fonts load while the document downloads
    // A copy here with changes not uploaded yet opens as it is; uploading it sorts out the rest. So
    // whatever is still being saved to it lands first.
    await copySettled(library.local.find((d) => d.cloudId === id)?.id);
    clock?.mark('saving');
    const before = mergesStored;
    // An older copy is here: it is shown if the newer version takes more than a moment to come, which is then put in (`followNewer`).
    const older = cloud ? await olderCopy(cloud) : null;
    clock?.mark('copy');
    let coming: Promise<ArrayBuffer> | undefined;
    if (older && latest()) {
      const already = newerVersions.get(older.info.id);
      // In another pane too, what is typed in two places couldn't be put together with it: the newer version is waited for.
      const elsewhere = openInOtherPane(older.info.id, pane);
      if (already && elsewhere) {
        await already.done;
        return latest() ? openCloud(id, ask) : undefined;
      }
      if (!already) coming = downloadToOpen({ id, updatedAt: cloud!.updatedAt }, (share) => status === t('app.opening', { name }) && share < 1 && setStatus(t('app.openingProgress', { name, percent: Math.round(share * 100) })));
      coming?.catch(() => {}); // handled where it is waited for
      // (One that failed has been answered: offline is seen to below.)
      const answered = elsewhere || (coming && (await inTime(coming.then(() => true, () => true), SHOW_COPY_MS)));
      // (Unless its copy was replaced meanwhile.)
      const now = answered ? null : await getSavedInfo(older.info.id).catch(() => null);
      if (now && now.updatedAt === older.info.updatedAt && now.cloudUpdatedAt === older.info.cloudUpdatedAt && latest()) {
        if (coming && !newerVersions.has(older.info.id)) followNewer(cloud!, older, coming);
        const undo = await getUndo(older.info).catch(() => null);
        if (!latest()) return;
        clock?.mark('download');
        if (clock) clock.from = 'copy, newer on its way';
        openCopy(older, null, undo, ask, null); // (nothing unsent)
        rememberInUrl(`local:${older.info.id}`);
        setStatus(t('app.fetchingNewer', { name: older.info.name }));
        return;
      }
    }
    const { info, bytes, stored } = await openFromCloud({ id, name, updatedAt: cloud?.updatedAt }, account?.id, {
      early: true,
      coming,
      progress: (share) => setStatus(t('app.openingProgress', { name, percent: Math.round(share * 100) })),
    });
    // The browser copy is written while the document opens; whatever saves next waits for it, so an edit can't be overwritten by it.
    if (stored) {
      const writing = stored.then((real) => {
        // Listed once it is there: what asks about the open document's copy (File › Share, say) finds it.
        if ((real.owner ?? null) === (account?.id ?? null)) library.putLocal(real);
      });
      saving = Promise.all([saving, writing]).catch(() => null);
    } else if ((info.owner ?? null) === (account?.id ?? null)) library.putLocal(info);
    const kept = await keptEdits(info);
    // Undo steps are kept only with a copy saved here: one just written from the account's has none.
    const undo = stored ? null : await getUndo(info).catch(() => null);
    const base = hasUnsentEdits(info) ? await agreedVersion(info.id) : null;
    if (!latest()) {
      // Something else was opened meanwhile: this one is saved here, for next time, under the name a list gave it while it came.
      // (One the account hasn't answered yet is seen to by `renameListed`, which finds this copy, stored by then.)
      await stored;
      const renamed = renamedUnopened.get(`cloud:${id}`);
      if (renamed?.saved && renamed.from.includes(info.name)) {
        await setSavedName(info.id, renamed.name);
        await library.reloadLocal();
      }
      return;
    }
    if (!stored && mergesStored !== before) return openCloud(id, ask); // it may have been read before a merge
    clock?.mark('download');
    if (clock) clock.from = stored ? 'account' : 'copy';
    const source = storedSource(info.name, bytes);
    Object.assign(ask, readAs(info, bytes, kept, base), { stored: stored?.catch(() => undefined) ?? info, downloaded: stored?.catch(() => null) });
    const was = session.id;
    if (usesTextEngine(source.kind, bytes.byteLength)) openLarge(info.name, new Uint8Array(bytes), { localId: info.id, ask });
    else {
      const whole = openedWhole(info, bytes, source, ask);
      open(source, { localId: info.id, cloudId: info.cloudId, ask });
      if (session.doc.localId === info.id && !session.doc.room) session.doc.openedFrom = whole;
      bringBackEdits(info, source, kept, undo);
    }
    fetchMerge();
    rememberInUrl(`local:${info.id}`);
    if (ask.meanwhile) giveBack(was);
    // Only the lists need the new browser copy, so they catch up after the document is on screen.
    window.setTimeout(() => void library.recent(1000).then(showSync), 1000);
  } catch (e) {
    if (latest()) {
      uncover(pane);
      givenUp(pane, ask.key);
    }
    if (e instanceof CloudError && e.status === 401) showSignInDialog(returnTo({ doc: `cloud:${id}` }));
    else if (e instanceof LockedError && !isUnlocked() && latest()) {
      // The copy here is encrypted, and locked: it opens once unlocked, as from the list.
      openSource('none', 'replace', { pane });
      if ((await showUnlock()) && new URLSearchParams(location.search).get('doc') === 'none') openSource(`cloud:${id}`, 'replace', ask);
    } else void reportOpenFailure((e as Error).message);
  }
}

// --- A newer version on its way ----------------------------------------------------------------------
// A document whose copy here is older than the account's opens from that copy when the newer version takes more than a moment to come,
// and the newer version is put in once it is here (docs/architecture/storage-and-sync.md, "Opening never waits long for the network").
// What was typed meanwhile is merged with it. Where the two changed the same place the newer version wins: what was typed gives way, and
// stays in Version History. What can't be merged at all (a PDF, a picture, a workbook, a text file, an encrypted document) can't be
// changed until the newer version is in, or is given up.

/** How long an open waits for the account before it shows the copy here. */
const SHOW_COPY_MS = 500;
/** How long someone else's document waits to hear from its room (see `open`). */
const SHARED_ROOM_WAIT_MS = 3_000;

/** What `mergeStored` can't merge, or isn't edited in the layout worker. */
const UNMERGED_KINDS = new Set<DocumentKind>(['pdf', 'png', 'jpeg', 'webp', 'gif', 'svg', 'svgz', 'txt', 'largetext', 'xlsx', 'pptx', 'csv', 'tsv', 'audio', 'video', 'page', 'html', 'mhtml', 'epub']);

interface NewerVersion {
  cloud: CloudDocument;
  localId: string;
  /** The account's version the copy here is. */
  from: number;
  /** Nothing may be changed until it is in: it couldn't be merged. */
  held: boolean;
  /** It is in, or given up. */
  done: Promise<void>;
}

/** By the id of the copy here. */
const newerVersions = new Map<string, NewerVersion>();

function isHeld(localId: string | null | undefined): boolean {
  return !!localId && !!newerVersions.get(localId)?.held;
}

/** What `promise` gives if it does so within `ms`; null if it hasn't by then. */
function inTime<T>(promise: Promise<T>, ms: number): Promise<T | null> {
  let timer = 0;
  const late = new Promise<null>((resolve) => (timer = window.setTimeout(() => resolve(null), ms)));
  return Promise.race([promise, late]).finally(() => clearTimeout(timer));
}

type Copy = { info: SavedInfo; bytes: ArrayBuffer };

/** This browser's copy of a document whose account's version is newer, if that is all there is to it: null when it has changes of its own, or can't be read. */
async function olderCopy(cloud: CloudDocument): Promise<Copy | null> {
  const listed = library.local.find((d) => d.cloudId === cloud.id && (d.owner === undefined || d.owner === account?.id));
  const saved = listed && (await getSaved(listed.id).catch(() => null));
  if (!saved || newerVersions.has(saved.info.id)) return saved ?? null;
  if (hasUnsentEdits(saved.info) || (saved.info.cloudUpdatedAt ?? 0) >= cloud.updatedAt || (await keptEdits(saved.info))) return null;
  // A chat is read once, and written as it was read with what is said next: only the newest will do.
  if (saved.bytes.byteLength < CHUNK_MIN_FILE && conversationText(storedSource(saved.info.name, saved.bytes)) !== null) return null;
  return saved;
}

/** Whether the account's version can be merged with what is typed into the copy here. */
function mergesInto(cloud: CloudDocument, { info, bytes }: Copy): boolean {
  const source = storedSource(info.name, bytes);
  return !info.encrypted && !cloud.encrypted && bytes.byteLength < CHUNK_MIN_FILE && !usesTextEngine(source.kind, bytes.byteLength) && !UNMERGED_KINDS.has(kindOfSource(source));
}

/** The copies just opened that the account's list hasn't been looked at for yet (`newerListed`), with what settles once it has: nothing of them is sent before that. */
const listAwaited = new Map<string, Set<Promise<void>>>();
/** A list asked for this recently is new enough. */
const LIST_FRESH_MS = 2_000;

/**
 * A copy was opened as the newest there is, going by the account's list as last seen. Looks again, once: when the list says there is a newer
 * version after all, that is put in as one known of from the start is (`followNewer`), with what was typed meanwhile. `from` is the
 * account's version the copy is, and `base` its contents. (A document with edits from before is left to its upload.)
 */
async function newerListed(doc: OpenDocument, from: number, base: Uint8Array | undefined): Promise<void> {
  const id = doc.localId!;
  await accountKnown;
  if (!account || newerVersions.has(id)) return;
  let settled!: () => void;
  const wait = new Promise<void>((resolve) => (settled = resolve));
  const waits = listAwaited.get(id) ?? new Set();
  listAwaited.set(id, waits.add(wait));
  try {
    const until = performance.now() + STALLED_MS;
    await inTime(library.recent(LIST_FRESH_MS), STALLED_MS);
    // Its room is heard from first: with others in it, it has the newest there is, and what is typed goes there.
    // (By what shows the document now: once its room answered it may have been opened again from there.)
    while (withId(id).some(awaitsRoom) && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 100));
    await saving;
    const info = await getSavedInfo(id).catch(() => null);
    const cloud = library.cloud.find((d) => d.id === info?.cloudId);
    if (!account || !info || !cloud || cloud.updatedAt <= from || info.cloudUpdatedAt !== from) return;
    if (doc.localId !== id || doc.behind || doc.merging || newerVersions.has(id) || withOthers(id) || !sessionShowing(doc)) return;
    const copy = base && { info, bytes: base.slice().buffer };
    // What can't be merged, or is typed into in two places, is as a save made elsewhere: put in unless it was changed here.
    if (!copy || !mergesInto(cloud, copy) || withId(id).length > 1) return void accountSaved(doc, cloud.updatedAt);
    const coming = downloadToOpen({ id: cloud.id, updatedAt: cloud.updatedAt });
    coming.catch(() => {}); // handled where it is waited for
    followNewer(cloud, copy, coming);
  } catch (e) {
    console.warn('the account could not be asked for a newer version', e);
  } finally {
    waits.delete(wait);
    if (!waits.size) listAwaited.delete(id);
    const info = await getSavedInfo(id).catch(() => null);
    if (!waits.size && account && info && hasUnsentEdits(info)) uploads.schedule(id);
    settled();
  }
}

/** The copy here is about to be shown while `coming`, the account's newer version, is on its way: puts it in once it is here. */
function followNewer(cloud: CloudDocument, copy: Copy, coming: Promise<ArrayBuffer>): void {
  const localId = copy.info.id;
  const merges = mergesInto(cloud, copy);
  // The document takes the bytes it is opened with.
  const base = merges ? new Uint8Array(copy.bytes.slice(0)) : null;
  let over!: () => void;
  const newer: NewerVersion = { cloud, localId, from: copy.info.cloudUpdatedAt ?? 0, held: !merges, done: new Promise((resolve) => (over = resolve)) };
  newerVersions.set(localId, newer);
  /** Nothing more is waited for: what is open can be changed, sent and joined as usual. */
  const release = (): void => {
    if (newerVersions.get(localId) === newer) newerVersions.delete(localId);
    over();
  };
  const started = performance.now();
  void (async () => {
    let bytes: ArrayBuffer | null = null;
    try {
      while (!bytes && !cleared && performance.now() - Math.max(started, downloadHeard(cloud.id) ?? 0) < STALLED_MS) bytes = await inTime(coming, 1000);
    } catch (e) {
      console.warn('the newer version could not be downloaded', e);
    }
    if (cleared) return release(); // signed out: nothing is stored any more
    try {
      if (newer.held || !base) await openNewer(newer, bytes, release);
      else await putNewerIn(newer, copy.info.name, base, bytes && new Uint8Array(bytes), release);
    } catch (e) {
      console.warn('the newer version could not be put in', e);
    }
    release();
    const info = await getSavedInfo(localId).catch(() => null);
    const isIn = (info?.cloudUpdatedAt ?? 0) >= cloud.updatedAt;
    // (By what held it too: while it is being deleted it has no copy, and it may stay after all.)
    for (const doc of openDocuments().filter((d) => d.localId === localId || d.heldFor === localId)) {
      const s = sessionShowing(doc);
      if (!s || doc.behind) continue; // opened again in a moment
      if (doc.heldFor) letGo(s);
      if (s === session && status === t('app.fetchingNewer', { name: doc.name })) setStatus(t('app.ready', { name: doc.name }));
      // Not with the older version, which whoever comes there would be given: that joins once it has been saved, as one offline does.
      if (isIn) whenActive(s, 'joinRoomOf', () => joinRoomOf(doc, cloud.id));
    }
    await library.reloadLocal();
    if (info && account && hasUnsentEdits(info)) uploads.schedule(localId);
    // Given up, but it comes after all: put in as a save made elsewhere is, unless it was changed here.
    if (!isIn) void coming.then(() => Promise.all(withId(localId).map((doc) => accountSaved(doc, cloud.updatedAt)))).catch(() => {});
  })();
}

/** What a newer version on its way kept from being changed may be changed again. */
function letGo(s: DocumentSession): void {
  s.doc.heldFor = undefined;
  s.channel.hold(false);
  const { text, sheet, slides, media } = editorsOf(s);
  if (text.active && text.editor) text.editor.readOnly = false;
  if (sheet.active) sheet.readOnly = false;
  if (slides.active) slides.readOnly = false;
  if (media.active) {
    if (s === session) setAudioReadOnly(false);
    else s.audioReadOnly = false;
  }
}

/** The newer version of a document nothing could be typed into: stored, and opened in its place. `bytes` is null when it didn't come. */
async function openNewer({ cloud, localId, from }: NewerVersion, bytes: ArrayBuffer | null, release: () => void): Promise<void> {
  if (bytes) await openFromCloud({ id: cloud.id, name: cloud.name, updatedAt: cloud.updatedAt, wrappedKey: cloud.wrappedKey }, account?.id, { coming: Promise.resolve(bytes) });
  // (Another tab, or the vault sync, may have stored it.)
  const now = await getSavedInfo(localId).catch(() => null);
  if ((now?.cloudUpdatedAt ?? 0) <= from) return;
  mergesStored++; // an open that has read the older one reads it again
  release();
  await Promise.all(withId(localId).filter((doc) => (doc.from ?? from) < now!.cloudUpdatedAt!).map((doc) => openStored(doc)));
}

/** A stored file as the document it is, for a merge: a bare Markdown file, say, is read into one (as opening and saving it would). */
async function asDocument(name: string, bytes: Uint8Array): Promise<Uint8Array> {
  const source = storedSource(name, bytes.slice().buffer);
  return source.kind === 'wdoc' || source.kind === 'docx' ? bytes : worker.journalCopy(source, []);
}

/** The newer version (`bytes`; null when it didn't come) goes into the copy here, which was opened from `base`, and into the open document, with what was typed meanwhile. */
async function putNewerIn(newer: NewerVersion, name: string, base: Uint8Array, bytes: Uint8Array | null, release: () => void): Promise<void> {
  const [from, theirs] = await Promise.all([asDocument(name, base), bytes && asDocument(newer.cloud.name, bytes)]);
  // (Not when it was opened again, or saved in another tab, while it was being done.)
  for (let attempt = 0; attempt < 5; attempt++) if (await tryNewer(newer, from, bytes && theirs && { bytes, document: theirs }, release)) return;
  throw new Error('the copy here kept changing');
}

async function tryNewer({ cloud, localId, from }: NewerVersion, base: Uint8Array, came: { bytes: Uint8Array; document: Uint8Array } | null, release: () => void): Promise<boolean> {
  const { mergeStored } = await import('./formats/merge.ts');
  await saving;
  // From here on saves wait until this is over; the one before is written first.
  const merge = beginMerge(localId);
  let restore: (() => void) | null = null;
  let others: OpenDocument[] = [];
  /** Something typed here went in with it: another pane can't tell that from the outside change (as in `mergeHost`). */
  let typedToo = false;
  try {
    await saving;
    if (withOthers(localId)) return true; // its room answered meanwhile
    const here = await getSaved(localId).catch(() => null);
    // Deleted, another document by now, or encrypted here meanwhile (its upload sorts that out).
    if (!here || here.info.cloudId !== cloud.id || here.info.encrypted) return true;
    /** Another tab, or the vault sync, has put a newer version in the copy already: that is the one to put in the open document. */
    const stored = (here.info.cloudUpdatedAt ?? 0) > from;
    if (!stored && !came) return true;
    const theirs = stored ? await asDocument(here.info.name, new Uint8Array(here.bytes)) : came!.document;
    // (One opened since from the newer version has it.)
    const open = withId(localId).filter((d) => !stored || (d.from ?? from) < here.info.cloudUpdatedAt!);
    const doc = open.find((d) => d === session.doc) ?? open[0];
    const shown = doc && sessionShowing(doc);
    const unsent = !stored && hasUnsentEdits(here.info);
    let mine: Uint8Array | null = null;
    if (doc && shown && doc.unsavedSince) {
      const since = doc.unsavedSince;
      doc.unsavedSince = 0; // what is typed from here on isn't in the bytes asked for
      restore = () => {
        doc.unsavedSince ||= since;
        const still = sessionShowing(doc);
        if (still) saveSoon(still);
      };
      // Asked for before anything else is waited for, as another document may be open there next. Left meanwhile: what was taken as it was left has it all.
      mine = await onScreen(shown).catch(async () => (await (doc.taken as ReturnType<typeof takeSave> | undefined)?.bytes) ?? new Uint8Array(here.bytes.slice(0)));
      // Another tab has saved its own typing in the copy: this one's goes in its place, so that is kept.
      if (unsent && here.info.journal?.session !== doc.journal?.session) await addVersion(localId, new Uint8Array(here.bytes.slice(0)), t('app.versionReplaced'));
    } else if (unsent) mine = new Uint8Array(here.bytes.slice(0));
    typedToo = !!mine;
    const merged = mine && (await mergeStored(...(await hiddenAlike(doc ?? askerOf(here.info), here.info.name, [base, mine, theirs]))));
    if (!merge.begin()) return false;
    // Kept as it was before anything replaces it: by its name when the newer version takes its place, and nothing does unless it is kept.
    if (mine && !merged && !(await addVersion(localId, mine, t('app.versionReplaced')))) throw new Error('what was typed could not be kept');
    if (mine && merged) await addVersion(localId, mine).catch((e: unknown) => console.error(e));
    const seen = { updatedAt: here.info.updatedAt, name: here.info.name };
    let info: SavedInfo | null = here.info;
    if (!stored) info = await saveFromCloudOver({ id: localId, name: cloud.name, bytes: came!.bytes, owner: account?.id, cloudId: cloud.id, cloudUpdatedAt: cloud.updatedAt }, seen);
    else if (merged) info = await saveSavedOver({ id: localId, name: here.info.name, bytes: merged }, seen);
    if (!info) return false;
    // What is on screen is behind the copy from now on: whatever goes wrong next, it is never saved over it.
    const after = withId(localId).filter((d) => !stored || open.includes(d));
    for (const d of after) {
      d.behind = {};
      if (d.agreed) d.agreed = agreedVersion(localId); // the newer one, which what was typed is on top of now
      d.openedFrom = undefined;
    }
    merge.stored = true;
    mergesStored++;
    others = after.filter((d) => d !== doc);
    if (doc && !restore) restore = () => void openStored(doc); // if the next fails
    if (!stored && merged) await saveSaved({ id: localId, name: info.name, bytes: merged });
    restore = null;
    release();
    if (doc && sessionShowing(doc)) {
      try {
        await putOnScreen(doc, merge, mine ?? base, merged ?? theirs, (typed) => giveWay(doc, typed, merge));
      } catch (e) {
        console.error(e);
        if (!doc.unsavedSince) others.push(doc); // opened again from the copy
      }
    }
    if (mine) {
      if (merged) notify(t('app.mergedNotice', { name: info.name }));
      else say(t('app.newerWon', { name: info.name }));
    }
    return true;
  } finally {
    merge.end();
    restore?.();
    for (const other of others) void openStored(other, typedToo ? 'same' : 'changed');
  }
}

/** What was typed while a newer version was being put in changed the same place as it did: the newer version is opened, and what was typed stays in Version History. */
async function giveWay(doc: OpenDocument, onScreen: Uint8Array, merge: Merge): Promise<boolean> {
  // It can't be kept there (no room, say): as any conflict, then.
  if (!(await addVersion(doc.localId!, onScreen, t('app.versionReplaced')).catch(() => null))) return keepTyping(doc, onScreen, merge);
  doc.behind ??= {};
  if (doc.unsavedSince === 0) doc.journal?.clear();
  merge.end();
  await openStored(doc);
  say(t('app.newerWon', { name: doc.name }));
  return true;
}

/** The document in session `s` as it is on screen, as stored: also while its Markdown source shows (the worker has it without what was typed there). */
function onScreen(s: DocumentSession): Promise<Uint8Array> {
  const source = s.markdownSource?.doc === s.doc ? s.markdownSource : null;
  const text = source && editorsOf(s).text.snapshot();
  return source && text ? sourceMerged(source, text) : s.channel.save();
}

/**
 * The room of the document in session `s` answered after it was open, and others are editing it: it is opened again from the room's copy
 * (the worker has it already). What was typed here before that goes into it once it is open (`putTypedIn`).
 */
async function openFromRoom(s: DocumentSession): Promise<void> {
  const doc = s.doc;
  const here = () => sessionShowing(doc) === s;
  doc.roomHas = true;
  if (opensNext(s)) return; // it is being left (`openAgainIfWaiting` if it isn't after all)
  // Through the open path, so in its pane once that has the keyboard: what is typed in another goes on there.
  if (s !== session) return whenActive(s, 'openFromRoom', () => void (here() && openFromRoom(s)));
  const id = doc.localId;
  const ask: OpenAsk = { key: id ? `local:${id}` : `shared:${doc.shared?.id}`, pane: s.id, ...(id && { again: 'same' as const }) };
  try {
    if (doc.shared) {
      const now = await onScreen(s);
      if (!here() || opensNext(s)) return; // left: sent as it was then
      if (doc.changed) {
        const from = await startedFrom(doc, doc.openedFrom ?? null, null);
        ask.typed = { mine: now, bases: known(from), unsure: from.includes(null), version: null, older: false };
        doc.handedOn = true;
      }
      const cloud = sharedDocs.get(doc.shared.id);
      if (!cloud) return void openShared(doc.shared.id, ask);
      // The worker has the room's document: this says only what it is called. (Downloading it could fail, and what was typed is only here.)
      nextOpen(s.id);
      return openSharedBytes(cloud, now.slice().buffer, ask);
    }
    if (!id) return;
    // Saved first: whatever becomes of this, the copy here has what was typed.
    if (doc.unsavedSince) await saveInBrowser(s);
    await saving;
    if (!here()) return;
    const saved = await getSaved(id).catch(() => null);
    // (Also when it has been sent since: the others may have been given their document before that got there.)
    if (saved && (hasUnsentEdits(saved.info) || doc.changed || doc.olderEdits)) {
      const mine = doc.unsavedSince ? await onScreen(s) : new Uint8Array(saved.bytes.slice(0));
      const from = await startedFrom(doc, (await doc.agreed) ?? doc.openedFrom ?? (doc.sentEarly ? null : await agreedVersion(id)), saved.info);
      if (!here()) return;
      const version = await addVersion(id, mine).catch(() => null);
      ask.typed = { mine, bases: known(from), unsure: from.includes(null), version: version?.version ?? null, older: !!doc.olderEdits };
    }
    if (here() && !opensNext(s)) await openLocal(id, ask);
  } catch (e) {
    // It stays on screen, where it can't be changed, rather than losing what was typed.
    console.error(e);
    if (here()) reportError(t('app.saveFailed', { message: (e as Error).message }));
  }
}

/** The versions to merge from; none if what it was opened from isn't known, as what was changed here couldn't be told. */
const known = (bases: readonly (Uint8Array | null)[]): Uint8Array[] => (bases[0] ? bases.filter((base) => base !== null) : []);

/**
 * Puts what was changed in `mine` since any of `bases` into the document in session `s`, on top of what it has by now: the others in its
 * room see it as any edit. 'conflict': they changed the same place; 'unsure': it couldn't be tried, or the document was left. While
 * `coming` says so it is only looked for: someone else is putting it in.
 */
async function mergeInto(s: DocumentSession, mine: Uint8Array, bases: readonly Uint8Array[], coming?: () => boolean): Promise<'in' | 'conflict' | 'unsure'> {
  const doc = s.doc;
  // Looked at before anything is asked of the pane: it answers with the next document's contents once another is open there.
  const here = () => sessionShowing(doc) === s;
  let conflict = false;
  try {
    const { mergeSince } = await import('./formats/merge.ts');
    const from = await Promise.all(bases.map((base) => asDocument(doc.name, base)));
    const typed = await asDocument(doc.name, mine);
    // (Again while the others go on typing.)
    for (let attempt = 0; from.length && here() && attempt < 10; attempt++) {
      // With all the room has: what was typed may have reached it before (then a reload), and would be put in twice.
      const now = await s.channel.snapshot(true);
      if (!here()) break;
      const [theirs, own, ...since] = await hiddenAlike(doc, doc.name, [await asDocument(doc.name, now.bytes), typed, ...from]);
      const merged = await mergeSince(since, own!, theirs!);
      if (merged === 'there') return 'in';
      if (coming?.()) {
        await new Promise((resolve) => setTimeout(resolve, 400));
        attempt--;
        continue;
      }
      conflict = !merged;
      if (!merged || !here()) break;
      const put = await refreshWith(storedSource(doc.name, merged.slice().buffer), now.changes, true, s);
      if (put === true) return 'in';
      if (put === false) break;
    }
  } catch (e) {
    console.error(e);
  }
  return conflict ? 'conflict' : 'unsure';
}

/** How long the one who gave the room its document is left to put in what the account had from here, and how recently that must have been sent. */
const GIVER_PUTS_MS = 8_000;
const JUST_SENT_MS = 30_000;
/** Puts what was typed before the room of the document in session `s` was heard from into the room's copy, now open. */
async function putTypedIn(s: DocumentSession, { mine, bases, unsure, version, older }: TypedEarly): Promise<void> {
  const doc = s.doc;
  const here = () => sessionShowing(doc) === s;
  // The account had taken it, and the room's document is without it: whoever gave the room that document found it there, and is putting
  // it in (`putOvertakenIn`). Both at the same moment, it would be there twice. (Not for ever: a page of 0.71.2 doesn't, or they are gone.)
  const cloudId = doc.shared?.id ?? library.local.find((d) => d.id === doc.localId)?.cloudId;
  const until = performance.now() + GIVER_PUTS_MS;
  const coming = () => {
    const at = cloudId ? sentAt.get(cloudId) : undefined;
    return at !== undefined && performance.now() < until && (at === null || until - at < GIVER_PUTS_MS + JUST_SENT_MS);
  };
  const put = await mergeInto(s, mine, bases, coming);
  if (put === 'in') {
    doc.early = undefined;
    // The room's own copy is saved by the server; this browser's follows.
    if (here()) documentEdited(s);
    return;
  }
  // Left meanwhile: someone else's was kept as it was left (`keepEarly`).
  if (!here() && !doc.localId) return;
  doc.early = undefined;
  // One's own copy may still have it: its upload sees to it, as to any edits.
  if (!here() && doc.localId) {
    const info = await getSavedInfo(doc.localId).catch(() => null);
    if (info && hasUnsentEdits(info)) return;
  }
  try {
    await keepReplaced(doc, mine, version, older, unsure || put === 'unsure');
  } catch (e) {
    return reportError(t('app.saveFailed', { message: (e as Error).message })); // (the storage is full, say)
  }
  // The copy here is the room's from now on, rather than one with edits to send.
  if (doc.localId && here()) documentEdited(s);
}

/**
 * What was typed before a document's room was heard from (`mine`) gives way to what the others have there: it stays in Version History
 * (as `version`, when it is there already). Edits from before this opening (`older`), or that can't be kept there, are a "(conflicted copy)".
 * Someone else's document has no history here: what was typed in the same place as the others is given up, and said. Only when that isn't
 * known to be why (`unsure`: a version they may have started from isn't known, or no merge could be tried) is it a copy of the person's own.
 */
async function keepReplaced(doc: OpenDocument, mine: Uint8Array, version: number | null, older: boolean, unsure: boolean): Promise<void> {
  const id = doc.localId;
  if (!id && !unsure) return say(t('app.newerWonShared', { name: doc.name }));
  if (!id) return void (await keepAsCopy(doc, mine));
  if (!older) {
    version ??= (await addVersion(id, mine).catch(() => null))?.version ?? null;
    if (version !== null) {
      await nameVersion(id, version, t('app.versionReplaced')).catch(() => {});
      return say(t('app.newerWon', { name: doc.name }));
    }
  }
  await keepAsCopy(doc, mine, (await getSavedInfo(id).catch(() => null))?.folderId);
}

/** Keeps `bytes` as a "(conflicted copy)" of the document `doc`, and says so. */
async function keepAsCopy(doc: OpenDocument, bytes: Uint8Array, folderId?: string | null): Promise<string> {
  const { name } = doc;
  const copy = await saveSaved({ name: conflictCopyName(name), bytes: await withoutWithheld({ id: doc.localId ?? undefined, name }, bytes), owner: account?.id, folderId: folderId ?? undefined, ...(await copyOf(doc.localId)) });
  copied(copy, doc.localId);
  library.putLocal(copy);
  if (account) uploads.schedule(copy.id);
  const said = t('app.conflictNotice', { before: name, name: copy.name });
  notify(said);
  return said;
}

/** Before the copy here takes a newer version than the one on screen: what is on screen goes on from that one until the newer is put in. */
async function holdBase(doc: OpenDocument): Promise<void> {
  const base = doc.localId ? await getSyncedBase(doc.localId).catch(() => null) : null;
  if (base && base.cloudUpdatedAt === doc.holds) doc.held = { at: base.cloudUpdatedAt!, bytes: new Uint8Array(base.bytes) };
}

/** The bytes of the account's version `at`, which what is on screen goes on from, if they are known here. */
async function baseOf(doc: OpenDocument, at: number | undefined): Promise<Uint8Array | null> {
  if (at === undefined) return null;
  if (doc.held?.at === at) return doc.held.bytes;
  if (!doc.localId) return doc.openedFrom ?? null;
  const base = await getSyncedBase(doc.localId).catch(() => null);
  return base && base.cloudUpdatedAt === at ? new Uint8Array(base.bytes) : (doc.openedFrom ?? null);
}

/** An open document as the account lists it now. */
async function listedNow(doc: OpenDocument, cloudId: string): Promise<CloudDocument | undefined> {
  return (await (doc.shared ? listShared() : listDocuments())).find((d) => d.id === cloudId) ?? (doc.shared ? findInSharedFolders(cloudId) : undefined);
}

/**
 * The account has another version of an open document than the one it goes on from (`on`): what is on screen takes its place there, so
 * it is kept in the account's history first, and is to be put into the document (`putOvertakenIn`). False: it hasn't after all.
 */
async function overtake(doc: OpenDocument, cloudId: string, on: number | undefined): Promise<boolean> {
  // Its version first, then its bytes: a save in between gives newer bytes, which the next save is refused over again.
  const cloud = await listedNow(doc, cloudId);
  if (!cloud || cloud.updatedAt === on) return false;
  const bytes = new Uint8Array(await downloadDocument(cloudId));
  const base = await baseOf(doc, on);
  // (This page's own save, which hasn't been answered yet, is no one else's.)
  if (!(doc.sending?.bytes && sameBytes(bytes, doc.sending.bytes)) && !(base && sameBytes(bytes, base))) {
    // (One the person has named is kept as it is.)
    const already = (await listCloudVersions(cloudId).catch(() => [])).find((v) => v.version === cloud.updatedAt && v.name !== null);
    const kept = already ?? (await saveCloudVersion(cloudId, t('app.versionReplaced')).catch(() => saveCloudVersion(cloudId).catch(() => null)));
    (doc.overtaken ??= []).push({ cloudId, bytes, base, version: kept?.version ?? null, named: !already });
  }
  doc.holds = cloud.updatedAt;
  doc.held = { at: cloud.updatedAt, bytes };
  return true;
}

/**
 * Someone else comes into the room of a document that was open here alone: the room starts from it as it is here (`bytes`), saved in the
 * account. Never over a version that isn't on screen here without that being put in: it may be what the one coming typed offline, sent
 * a moment ago (docs/architecture/collaboration.md, "Giving the room the document").
 */
async function giveToRoom(doc: OpenDocument, bytes: Uint8Array): Promise<void> {
  // (However long it takes: the room says when it gives up on it.)
  doc.handing = Infinity;
  const gave: NonNullable<OpenDocument['gave']> = (doc.gave = { bytes, in: false });
  /** The room has gone on without it (`roomGone`), or the document was opened again. */
  const over = () => doc.gave !== gave;
  try {
    const info = doc.localId ? await getSavedInfo(doc.localId) : null;
    const cloudId = doc.shared?.id ?? info?.cloudId;
    if (!cloudId) throw new Error('the document is not in the account');
    await doc.resuming;
    for (let tries = 0; ; tries++) {
      const on = doc.holds ?? info?.cloudUpdatedAt;
      const base = await baseOf(doc, on);
      const own = doc.sending?.bytes;
      try {
        // Everyone waits for this: what it goes over is fetched, and put in, after.
        const { updatedAt, replaced } = await giveDocument(cloudId, bytes, on, t('app.versionReplaced'));
        gave.in = true;
        if (replaced) (doc.overtaken ??= []).push({ cloudId, bytes: null, base, version: replaced.version, named: replaced.named, own });
        if (doc.room?.mode !== 'shared') {
          doc.holds = updatedAt;
          doc.held = { at: updatedAt, bytes };
        }
        if (!over()) doc.handing = performance.now();
        else if (replaced) settleOvertaken(doc);
        return;
      } catch (e) {
        if (!(e instanceof CloudError && e.status === 409) || tries >= 4 || over() || !(await overtake(doc, cloudId, on))) throw e;
      }
    }
  } catch (e) {
    if (!over()) {
      doc.handing = undefined;
      // Refused, it is not in the account: the others can't have begun as that.
      if (e instanceof CloudError && e.status < 500) doc.gave = undefined;
    }
    throw e;
  }
}

/** What an open document went over in the account is put into it, wherever it is by now, or kept apart if it isn't open any more. */
function settleOvertaken(doc: OpenDocument): void {
  const s = sessionShowing(doc);
  if (s) void putOvertakenIn(s);
  else void keepOvertaken(doc);
}

/** What a version the account kept says; null when it can't be had. */
async function contentsOf(one: Overtaken): Promise<Uint8Array | null> {
  for (let tries = 0; !one.bytes && one.version !== null && tries < 4; tries++) {
    if (tries) await new Promise((resolve) => setTimeout(resolve, 2000 * tries));
    one.bytes = await downloadCloudVersion(one.cloudId, one.version).then((file) => new Uint8Array(file), () => null);
  }
  return one.bytes;
}

/** Puts the versions that what is on screen in session `s` went over in the account (`overtaken`) into it; what can't be is kept apart, and said. */
async function putOvertakenIn(s: DocumentSession): Promise<void> {
  const doc = s.doc;
  if (doc.puttingIn) return;
  doc.puttingIn = true;
  try {
    for (let one = doc.overtaken?.[0]; one && sessionShowing(doc) === s; one = doc.overtaken?.[0]) {
      const theirs = await contentsOf(one);
      if (doc.overtaken?.[0] !== one || sessionShowing(doc) !== s) return; // left meanwhile, or opened again
      const text = editorsOf(s).text;
      // This page's own save, which no answer had come for, is no one else's; nor is one that changed nothing.
      const own = !!theirs && [one.own, one.base].some((bytes) => bytes && sameBytes(bytes, theirs));
      // (A text file is never merged: only looked at whether it has it all.)
      const put = own || !theirs ? own : !text.active && UNMERGED_KINDS.has(doc.kind) ? false : text.active ? !!one.base && changesKept(linesOf(one.base), linesOf(theirs), linesOf(text.snapshot() ?? new Uint8Array())) : !!one.base && (await mergeInto(s, theirs, [one.base])) === 'in';
      if (doc.overtaken?.[0] !== one) return; // left meanwhile, and kept apart (`keepOvertaken`)
      doc.overtaken.shift();
      if (put) {
        if (sessionShowing(doc) === s && !own) documentEdited(s);
        if (one.version !== null && one.named) void nameCloudVersion(one.cloudId, one.version, null).catch(() => {});
      } else await keepApart(doc, one);
    }
  } finally {
    doc.puttingIn = false;
    if (doc.overtaken && !doc.overtaken.length) doc.overtaken = undefined;
  }
}

/** A version of the account's that couldn't be put into the document that went over it: a copy beside one's own; someone else's has it in its history. */
async function keepApart(doc: OpenDocument, one: Overtaken): Promise<void> {
  const { cloudId, version, named } = one;
  const bytes = await contentsOf(one);
  if ((doc.shared && version !== null) || !bytes) return say(t('app.olderInHistory', { name: doc.name }));
  try {
    const said = await keepAsCopy(doc, bytes, doc.localId ? (await getSavedInfo(doc.localId).catch(() => null))?.folderId : undefined);
    showToast(said, 'info'); // (nothing was done here that would make them look at the status bar)
    if (version !== null && named) void nameCloudVersion(cloudId, version, null).catch(() => {});
  } catch (e) {
    reportError(t('app.saveFailed', { message: (e as Error).message }));
  }
}

/** The document is left before those versions were put into it. */
async function keepOvertaken(doc: OpenDocument): Promise<void> {
  const { overtaken } = doc;
  doc.overtaken = undefined;
  for (const one of overtaken ?? []) await keepApart(doc, one);
}

/** Someone else's document is left while what was typed into it early was still on its way into its room: nothing else has it, so it is a copy of the person's own. */
function keepEarly(doc: OpenDocument): void {
  const { early } = doc;
  doc.early = undefined;
  if (early) void keepAsCopy(doc, early).catch((e: Error) => reportError(t('app.saveFailed', { message: e.message })));
}

/** Downloads a copy of the document as a file of the format it is edited as (an export: only what that format holds). */
async function download(): Promise<void> {
  try {
    // Audio and video: the file as it is. One played from the vault is there already (File › Show in Finder).
    if (mediaView.active) {
      const name = fileName();
      const bytes = mediaBytes();
      if (!bytes) return notify(t('media.vaultOnlyTip'));
      if (await saveFile(name, await bytes, mediaMime(name))) setStatus(t('app.downloaded', { name }));
      return;
    }
    // The large-text editor holds the text, and gives it back in the encoding it came in.
    const large = textView.active ? textView.snapshot() : null;
    // Named now: another document may be open by the time the bytes come back.
    const name = large ? textView.fileName : fileName();
    const type = large ? 'text/plain' : FORMATS[session.doc.kind].mime;
    const kind = session.doc.kind as Format;
    const bytes = large ?? (await editorBytes('file')) ?? (await session.channel.convert(kind, { title: stem(session.doc.name) }));
    if (await saveFile(name, bytes, type)) setStatus(t('app.downloaded', { name }));
  } catch (e) {
    reportError(t('app.downloadFailed', { message: (e as Error).message }));
  }
}

/**
 * File ▸ Print and Print Preview. The document is exported as a PDF (the same export as Download), then printed or opened to look at
 * first, as ui/printPdf.ts does it on each kind of device.
 */
async function print(preview: boolean): Promise<void> {
  // A workbook prints its active sheet as Excel does (its page setup, from the grid itself); anything else as a document.
  // A deck prints a page per slide.
  const sheetPdf = sheetView.active ? sheetView.printPdf() : slidesView.active ? slidesView.printPdf() : null;
  if (!sheetPdf && !(await openAsDocument())) return;
  const name = fileName().replace(/\.[^.]*$/, '') + '.pdf'; // named now: another document may be open by the time the bytes come back
  // A PDF locked with a password prints as it is open, not locked again (the browser would ask for the password to show it).
  const bytes = (sheetPdf ? await sheetPdf : await session.channel.convert('pdf', { title: stem(session.doc.name), unlocked: true })) as Uint8Array;
  try {
    const outcome = await printPdf(name, bytes, preview);
    if (outcome === 'preview') setStatus(t('app.printInPreview'));
    else if (outcome === 'saved') setStatus(t('app.printSavedInstead', { name }));
    else if (outcome === 'blocked') reportError(t('app.allowPopups'));
  } catch (e) {
    reportError(t('app.printFailed', { message: (e as Error).message }));
  }
}

/** Said when a PDF's own pages are shown after its text was edited as something else. */
const outdatedPages = (): string => t('app.outdatedPages');

/** The formats whose files keep a live block as one (Word, ODT, Markdown, HTML, and the app's own); others hold its result only. */
const KEEPS_LIVE: ReadonlySet<string> = new Set(['docx', 'odt', 'md', 'html', 'wdoc']);

/** Said once the document has opened in its new format (what exporting to it leaves out, where that's something). */
function switchedNotice(to: Format, from?: string): string {
  const { label, extensions } = FORMATS[to];
  return t(switchedNoticeKey(to, from) as MessageKey, { label, extension: extensions[0] ?? '' });
}

/**
 * Switches the format the document is edited as (File ▸ Convert To, and the selector in the
 * chrome). It is the same document, saved in the app's own format (.wdoc), which keeps
 * everything it holds whatever it is edited as: switching Word → Markdown → Word gives back the
 * fonts and colors, and a Markdown document keeps its look as Word. Only a download (an export)
 * leaves out what its format can't express. Editing a PDF as anything else reflows its text;
 * the original pages are kept, and shown again as PDF (with a warning once the text is edited).
 */
async function convertTo(to: DocumentKind): Promise<void> {
  // Between the grid's own formats (Excel, CSV, TSV) a workbook stays in the grid: the spreadsheet editor writes it as the other.
  const inGrid = sheetView.active && (to === 'xlsx' || to === 'csv' || to === 'tsv') ? sheetView.saveAs(to) : null;
  if (slidesView.active && to === 'pptx') return;
  // A deck as PDF is its slides, a page each (not its outline), downloaded: the deck stays as it is.
  const deckPdf = slidesView.active && to === 'pdf' ? slidesView.printPdf() : null;
  if (deckPdf) {
    const name = `${stem(session.doc.name)}.pdf`;
    try {
      if (await saveFile(name, await deckPdf, FORMATS.pdf.mime)) setStatus(t('app.downloaded', { name }));
    } catch (e) {
      reportError(t('app.downloadFailed', { message: (e as Error).message }));
    }
    return;
  }
  // Plain text keeps only the words, here as well as in a file: asked first, before a workbook or deck is turned into a document to convert.
  if (convertLosesContent(session.doc.kind, to)) {
    const asked = session.doc;
    const yes = await showChoice(t('app.convertTxtTitle'), h('p', { text: t('app.convertTxtBody') }), [{ label: t('app.convertTxtButton'), value: true, primary: true }], { role: 'alertdialog' });
    focusInput();
    if (yes !== true || session.doc !== asked) return;
  }
  if (!inGrid && !(await openAsDocument({ saved: convertLosesContent(session.doc.kind, to) }))) return;
  const from = session.doc.kind;
  if (to === from) return;
  // A drawing's pictures are made from the drawing itself (at full resolution), as a document's pages are drawn into one.
  if (PICTURE_KINDS.includes(to) && !PICTURE_KINDS.includes(from) && !VECTOR_KINDS.includes(from)) return convertToPicture(to as 'png' | 'jpeg' | 'webp' | 'gif');
  if (VECTOR_KINDS.includes(to) && !VECTOR_KINDS.includes(from)) return convertToDrawing(to as 'svg' | 'svgz');
  if (!isFormat(to) || !isFormat(from)) throw new Error(t('app.unsupportedFormat', { label: FORMATS[isFormat(to) ? from : to].label }));
  // What a room's people edit the document as is the room's, so it stays while others are in it.
  const othersIn = (): boolean => {
    if (!session.doc.room || session.doc.room.mode === 'solo') return false;
    blankStays(session.doc);
    reportError(t('app.leaveRoomToSwitch'));
    return true;
  };
  if (othersIn()) return;
  setStatus(t('app.switching', { label: FORMATS[to].label }));
  const pane = session.id;
  const latest = openTicket();
  // A book is kept as it is: what is made from it to edit is a new document, next to it in its folder. One just added is kept first.
  const keepBook = from === 'epub';
  if (keepBook && (!session.doc.localId || session.doc.unsavedSince)) {
    await saveNow();
    // Another document opened while this one was saved: it is not the one to convert.
    if (!latest()) return;
  }
  // What is made from an encrypted one is encrypted too.
  const beside = keepBook ? await besideOpen(session.doc) : {};
  if (!latest()) return;
  // One converted to plain text loses the rest: not before it is kept, as it is now. (What someone shared stays theirs, as it was.)
  if (!keepBook && convertLosesContent(from, to) && !session.doc.shared) {
    const losing = session.doc;
    const kept = await keepAsVersion(losing, t('app.versionBeforeTxt'), latest);
    if (!latest()) return;
    if (!kept) return blankStays(losing);
    if (othersIn()) return; // someone came in meanwhile
  }
  // Saved now, as the format to edit it as, in place of the document's last save.
  clearTimeout(session.autosaveTimer);
  const doc = session.doc;
  doc.unsavedSince = 0;
  const blank = doc.blank && !keepBook ? 'saved' : undefined;
  // Live blocks stay live in the document; a file of a format with no way to mark them holds only their results (docs/live-blocks.md §3).
  const liveEntry = doc.localId ? library.entries.find((e) => e.local?.id === doc.localId) : undefined;
  const liveLost = !KEEPS_LIVE.has(to) && liveEntry ? liveKeeper.mayHaveLive(liveEntry.key).catch(() => false) : Promise.resolve(false);
  const name = stem(session.doc.name) + FORMATS[to].extensions[0];
  // A document becomes a workbook proper (its first table, a sheet), to edit in the grid; other formats keep the document in the app's own file.
  const toWorkbook = !inGrid && (to === 'xlsx' || to === 'pptx');
  // Plain text is the words alone from here on: kept whole, what was dropped would still be in it, and would come back when it is converted again.
  const bytes = inGrid ?? (toWorkbook || to === 'txt' ? session.channel.convert(to) : session.channel.save(to));
  bytes.catch(() => {});
  const done = saving.then(async () => {
    const kept = keepBook && doc.localId ? ((await getSavedManifest(doc.localId).catch(() => null)) ?? (await getSaved(doc.localId).catch(() => null))) : null;
    // One never saved (the blank a new workbook, deck or PDF is made from) is filed now, in the folder it was made in.
    const folderId = keepBook ? kept?.info.folderId : doc.localId ? undefined : (doc.newFolder ?? undefined);
    return saveSaved({ id: keepBook ? undefined : (doc.localId ?? undefined), name, bytes: await bytes, owner: account?.id ?? (accountResolved ? undefined : doc.making?.owner), folderId, ...beside, blank: doc.sharedOnce ? undefined : blank });
  });
  saving = done.catch(() => null);
  let info: SavedInfo;
  try {
    info = await done;
  } catch (e) {
    if (!keepBook) doc.unsavedSince = performance.now();
    throw e;
  }
  if (!keepBook) doc.localId = info.id;
  void refreshLibrary();
  if (account) scheduleUpload(info.id, 0);
  // Said once it has opened: known before it opens, since some formats (a workbook, a deck, text) open only after a wait.
  let notice = keepBook ? t('app.bookCopied', { name }) : toWorkbook ? t(to === 'pptx' ? 'app.switchedPptx' : 'app.switchedXlsx') : switchedNotice(to, from);
  if (!keepBook && !toWorkbook && (await liveLost)) notice += ` ${t('live.resultsOnly', { extension: FORMATS[to].extensions[0] ?? '' })}`;
  // A PDF locked with a password: what it was converted to isn't locked, and no longer holds the locked PDF (the layout worker's `save`).
  if (doc.pdfPassword !== undefined && to !== 'pdf') notice += ` ${t('dialogs.pdfPassword.unlockedCopy')}`;
  // Another document opened meanwhile: the converted one is saved, in the library, but not opened over it.
  const was = session.id;
  if (!latest() || !backInto(pane)) return blankStays(doc);
  const file = (await bytes).slice().buffer;
  // Plain text is text whatever it begins with.
  const source = to === 'txt' ? ({ kind: 'txt', name, bytes: file } as const) : sourceFromFile(name, file);
  if (!source) throw new Error(t('app.cannotOpenFormat', { label: FORMATS[to].label }));
  address(new URLSearchParams());
  // So it opens without the password; only a PDF still is one (converted back from a document kept beside its locked original).
  open(source, { grid: session.view.grid, localId: info.id, ask: { key: `local:${info.id}`, notice, making: doc.making, blank: !!info.blank, stored: info }, ...(doc.pdfPassword !== undefined && to === 'pdf' && { pdfPassword: doc.pdfPassword }) });
  rememberInUrl(`local:${info.id}`);
  chrome.update({ documentName: session.doc.name, kind: session.doc.kind });
  giveBack(was);
}

/**
 * Keeps the open document as it is now as a version, called `name`: before something that can't be undone. The usual rules (`shouldCheckpoint`)
 * would leave out a document whose last version is minutes old, and its name keeps it when what replaces it is so much smaller that the space
 * for versions shrinks (`byteBudget`). False when it could not be saved first (the person has been told), or isn't the one open any more.
 */
async function keepAsVersion(doc: OpenDocument, name: string, latest: () => boolean): Promise<boolean> {
  let id: string | null;
  // Again while it is typed in meanwhile.
  do {
    id = await saveNow();
    if (!latest()) return false;
  } while (id !== null && doc.unsavedSince);
  if (id === null) return !doc.unsavedSince; // nothing of theirs in it (a sample not changed), or the save failed
  if (doc.blank) return true;
  const kept = await keepVersion(id);
  if (!kept) throw new Error(t('app.noLongerSaved'));
  if (!kept.name) await nameVersion(id, kept.version, name);
  return true;
}

/** A New's conversion didn't happen: the blank it started from stays, and is the new document. */
function blankStays(doc: OpenDocument): void {
  if (!doc.making) return;
  doc.making.needs = 1;
  if (doc.making.current()) uncover(doc.making.pane);
}

/**
 * Convert To a picture format from a document: the pages as they are laid out, one under another, become a picture,
 * saved and opened as a document of its own. The document stays as it is (a picture can't be switched back to text).
 */
async function convertToPicture(to: 'png' | 'jpeg' | 'webp' | 'gif'): Promise<void> {
  const { doc, id: pane } = session;
  if (!gl || !session.loaded || !session.pages.length) {
    blankStays(doc);
    return reportError(t('app.notReadyToConvert'));
  }
  setStatus(t('app.switching', { label: FORMATS[to].label }));
  try {
    const layout = pictureLayout(session.pages.map((p) => ({ width: p.width, height: p.height })), { side: MAX_SIDE, pixels: MAX_PIXELS });
    await Promise.all(session.pages.slice(0, layout.count).map((page) => session.shelf.bring(page)));
    drawPicturesOf(session);
    const canvas = drawPages(gl, renderer, session.pages, layout);
    if (!canvas) throw new Error(t('app.imageTooBig'));
    const name = stem(session.doc.name) + FORMATS[to].extensions[0];
    const latest = openTicket();
    const bytes = await encodeCanvas(canvas, to);
    const { wrappedKey } = await besideOpen(doc);
    const was = session.id;
    if (!latest() || !backInto(pane)) return blankStays(doc);
    const notice = layout.count < session.pages.length ? t('app.pictureShortened', { name, count: layout.count }) : t('app.convertedToPicture', { name });
    newDocumentFolder = folderOfDocument(session.doc);
    open({ kind: 'image', name, bytes: bytes.slice().buffer }, { wrappedKey, ask: { key: null, notice, making: doc.making, blank: doc.blank } });
    keepOpened(); // saved, so it is there in the library next to the document it was made from
    giveBack(was);
  } catch (e) {
    blankStays(doc);
    reportError(t('picture.editFailed', { message: (e as Error).message }));
  }
}

/**
 * Convert To a vector format from another kind of document: its pages, laid out and drawn as vector graphics (text stays
 * text), saved and opened as a drawing of its own. The document stays as it is.
 */
async function convertToDrawing(to: 'svg' | 'svgz'): Promise<void> {
  const { doc, id: pane } = session;
  if (!session.loaded) {
    blankStays(doc);
    return reportError(t('app.notReadyToConvert'));
  }
  setStatus(t('app.switching', { label: FORMATS[to].label }));
  try {
    const name = stem(session.doc.name) + FORMATS[to].extensions[0];
    const latest = openTicket();
    const bytes = await session.channel.convert(to);
    const { wrappedKey } = await besideOpen(doc);
    const was = session.id;
    if (!latest() || !backInto(pane)) return blankStays(doc);
    newDocumentFolder = folderOfDocument(session.doc);
    open({ kind: 'svg', name, bytes: bytes.slice().buffer }, { wrappedKey, ask: { key: null, notice: t('app.convertedToDrawing', { name }), making: doc.making, blank: doc.blank } });
    keepOpened();
    giveBack(was);
  } catch (e) {
    blankStays(doc);
    reportError(t('picture.editFailed', { message: (e as Error).message }));
  }
}

/**
 * The folder a document is in, or is to be filed in once saved (null: the top level). A picture or drawing made from it goes
 * there too: beside it, or, made with New in a folder from a blank that is never kept, in that folder.
 */
function folderOfDocument(doc: OpenDocument): string | null {
  const self = doc.localId ? library.entries.find((e) => e.local?.id === doc.localId) : undefined;
  return self ? folderOf(self, library.folders) : doc.newFolder;
}

// --- Pictures ------------------------------------------------------------------------------
// A picture opens as a document that is one page showing it (see formats/imageDoc.ts). The picture
// tools change its pixels and open the result in place of it: the same saved document, the same
// name. Undo and redo keep the earlier pictures, since the editor's own history is of text.

const PICTURE_HISTORY = 12;
const isPicture = (s: DocumentSession = session): boolean => PICTURE_KINDS.includes(s.doc.kind);
/** A vector drawing is open: a page showing it, looked at as a whole like a picture. */
const isDrawing = (s: DocumentSession = session): boolean => VECTOR_KINDS.includes(s.doc.kind);

// --- A picture of the text, edited in the image editor -------------------------------------------------------------
// The document is saved and put away, the picture opens as a picture of its own (which is never saved), and Done opens the
// document again with the picture it came to in place of the old one.

/** The document a picture was taken from: where to open it again, which picture it was (paragraph and offset), and whether the picture was changed. */
let pictureDetour: { source: string; name: string; at: { paragraph: number; offset: number }; edited: boolean } | null = null;
/** An edited picture waiting for its document to open again, to be put in place of the old one. */
const pictureDetourBar = new DetourBar(
  session.viewport,
  () => void finishPictureDetour(true),
  () => void finishPictureDetour(false),
);

async function editPicture(picture: NonNullable<SelectionUpdate['picture']>): Promise<void> {
  if (!picture.at || pictureDetour || session.doc.detour || refuseWhileWatching() || session.doc.room?.role === 'viewer') return;
  // The document is opened again afterwards, which would take it out of a room.
  if (sharedLive() || session.doc.shared) return reportError(t('picture.detour.unavailable'));
  const doc = session.doc;
  try {
    const bytes = await session.channel.media(picture.part);
    const type = sniffImage(bytes)?.type;
    if (!type) return reportError(t('app.notImage'));
    const id = await saveNow();
    if (!id) return reportError(t('picture.detour.unavailable'));
    if (doc !== session.doc) return;
    const source = `local:${id}`;
    pictureDetour = { source, name: doc.name, at: picture.at, edited: false };
    pictureDetourBar.update(t('picture.detour.message', { name: doc.name }));
    open({ kind: 'image', name: `${t('picture.detour.fileName')}.${type === 'jpeg' ? 'jpg' : type === 'webp' || type === 'gif' ? type : 'png'}`, bytes: bytes.slice().buffer }, { detour: true });
  } catch (e) {
    pictureDetour = null;
    pictureDetourBar.update(null);
    reportError(t('picture.editFailed', { message: (e as Error).message }));
  }
}

/** Back to the document: with the edited picture in place of the old one (`apply`), or as it was. */
async function finishPictureDetour(apply: boolean): Promise<void> {
  const back = pictureDetour;
  if (!back || !session.doc.detour) return;
  const pane = session.id;
  let picture: EditedPicture | undefined;
  try {
    if (apply && back.edited) {
      const bytes = await pictureBytes();
      const size = sniffImage(bytes);
      if (size) picture = { source: back.source, at: back.at, bytes, ext: size.type, aspect: size.width > 0 ? size.height / size.width : 0 };
    }
  } catch (e) {
    reportError(t('picture.editFailed', { message: (e as Error).message }));
    return;
  }
  if (pictureDetour !== back) return; // left meanwhile
  pictureDetour = null;
  pictureDetourBar.update(null);
  openSource(back.source, 'none', { pane, ...(picture && { picture }) });
}

/** The document is open again: its picture is the one selected, and the edited one goes in its place. */
function putEditedPicture(back: EditedPicture, s: DocumentSession): void {
  s.channel.command({ kind: 'select', paragraph: back.at.paragraph, from: back.at.offset, to: back.at.offset + 1 });
  s.channel.replacePicture(back.bytes, back.ext, back.aspect);
  documentEdited(s);
}


/**
 * Gives the Draw layer the open picture's own pixels, without the shapes over it, once per picture: for an animated GIF held on a
 * frame (the Frames panel), that frame's, so a fill or an effect brush shows what it will do to it.
 */
async function loadPictureBase(): Promise<void> {
  const doc = session.doc;
  const frame = isGif() ? (workingFrame() ?? 0) : undefined;
  if (session.baseFor === doc && session.baseFrame === frame) return;
  session.baseFor = doc;
  session.baseFrame = frame;
  try {
    const pixels = await picturePixels(await session.channel.pictureBase(), frame);
    if (doc === session.doc && session.baseFrame === frame) drawLayer.setBase(pixels);
  } catch {
    // Without them a fill is not shown, and the next change of the picture tries again.
    if (session.baseFor === doc) session.baseFor = null;
  }
}

/** The open picture as a file, of the type it is edited as. */
const pictureBytes = (): Promise<Uint8Array> => session.channel.convert(session.doc.kind as Format);

/** For a document changed by opening it again before its first save: it still goes where it was to go, encrypted if it was to be. */
function notSavedYet(doc: OpenDocument): OpenOptions {
  if (doc.localId) return {};
  newDocumentFolder = doc.newFolder;
  return doc.newKey ? { wrappedKey: doc.newKey } : {};
}

/** Opens a picture in place of the open one, with the shapes over it and the person's steps over those, and saves it soon. */
function showPicture(state: PictureState): void {
  const again = notSavedYet(session.doc);
  open({ kind: 'image', name: session.doc.name, bytes: state.bytes.slice().buffer, ...(state.shapes.length && { shapes: state.shapes }) }, { ...again, grid: session.view.grid, localId: session.doc.localId ?? undefined, pictureEdit: true, detour: session.doc.detour });
  if (state.history) session.channel.restoreLayerHistory(state.history);
  documentEdited();
}

/**
 * Changes the picture. Turning, flipping, cropping, resizing and the canvas move the shapes drawn over it with it, so they stay
 * layers; the colour changes (effects, Adjust) are made to the picture as it looks, shapes and all. Either way the picture as it was,
 * with its layers and the steps over them, is kept for Undo.
 */
async function changePicture(edit: ImageEdit): Promise<void> {
  await changedPicture(edit);
}

/** As `changePicture`, saying whether the picture was changed. */
async function changedPicture(edit: ImageEdit): Promise<boolean> {
  if (refuseWhileWatching()) return false;
  const doc = session.doc;
  // An animated GIF paused on a frame in the Frames panel: a change of colours goes to that frame alone, unless All Frames is on.
  const frame = gifFrames.all ? undefined : (workingFrame() ?? undefined);
  try {
    const before = await session.channel.pictureState();
    // A change of its own: what was undone over the shapes before it can't be redone after it.
    if (before.history) before.history.redo = [];
    let after: PictureState;
    if (isFrameEdit(edit)) {
      // Frames copied, deleted or moved: the shapes stay layers, each on the frame it was drawn on.
      const edited = await applyImageEdit(before.bytes, edit);
      after = { bytes: edited.bytes, shapes: frameShapes(before.shapes, edit, gifFrameCount(before.bytes)), history: null };
    } else if (movesShapes(edit)) {
      const size = sniffImage(before.bytes);
      const edited = await applyImageEdit(before.bytes, edit, frame);
      after = { bytes: edited.bytes, shapes: size ? editShapes(before.shapes, edit, size.width, size.height) : before.shapes, history: null };
    } else {
      const flat = before.shapes.length ? (await applyImageEdit(before.bytes, { op: 'draw', shapes: before.shapes })).bytes : before.bytes;
      after = { bytes: (await applyImageEdit(flat, edit, frame)).bytes, shapes: [], history: null };
    }
    if (doc !== session.doc) return false; // another document was opened meanwhile
    session.pictureHistory.undo.push(before);
    if (session.pictureHistory.undo.length > PICTURE_HISTORY) session.pictureHistory.undo.shift();
    session.pictureHistory.redo = [];
    showPicture(after);
    return true;
  } catch (e) {
    reportError(t('picture.editFailed', { message: (e as Error).message }));
    return false;
  }
}

async function stepPicture(direction: 'undo' | 'redo'): Promise<void> {
  if (isPicture() && refuseWhileWatching()) return;
  if (isDrawing() || session.embeddedDrawing) return direction === 'undo' ? vector?.editor.undo() : vector?.editor.redo();
  // What was drawn over the picture since its last change is stepped back over first; then that change (which puts back the
  // shapes as they were, with the steps over them); and so on.
  if (isPicture() && (direction === 'undo' ? session.layerSteps.canUndo : session.layerSteps.canRedo)) return stepShapes(direction);
  const from = direction === 'undo' ? session.pictureHistory.undo : session.pictureHistory.redo;
  const to = direction === 'undo' ? session.pictureHistory.redo : session.pictureHistory.undo;
  const target = from.pop();
  if (!target) return;
  const doc = session.doc;
  try {
    const now = await session.channel.pictureState();
    if (doc !== session.doc) {
      from.push(target);
      return;
    }
    to.push(now);
    showPicture(target);
  } catch (e) {
    from.push(target);
    reportError(t('picture.editFailed', { message: (e as Error).message }));
  }
}

/** What the Draw tools draw with; the colour is CSS, the size a step from thin (0) to extra thick (3). */
const drawStyle: DrawStyle = { ...DEFAULT_DRAW_STYLE };

/** Changes what the Draw tools draw with (the toolbar, the eyedropper, a key); the picked shapes are not restyled, only the next ones. */
function setDrawStyle(change: Partial<DrawStyle>): void {
  Object.assign(drawStyle, change);
  drawStyle.size = Math.min(3, Math.max(0, Math.round(drawStyle.size)));
  requestRender();
}

/** The Draw toolbar's tools, and the commands on the picked shapes and layers. `at` is where the paint bucket was clicked. */
async function pictureAction(op: ImageOp): Promise<void> {
  if (!isPicture()) return;
  if (op === 'sizeUp' || op === 'sizeDown') return setDrawStyle({ size: drawStyle.size + (op === 'sizeUp' ? 1 : -1) });
  if (op === 'layers') return toggleLayers();
  if (op === 'frames') return toggleFrames();
  // With the pane closed it plays: Play (checked) holds it again, on the frame picked, with the pane open to show which.
  if (op === 'playFrames') return paneShowing('frames') ? setFramesPlaying(!gifFrames.playing) : showFrames();
  if (refuseWhileWatching()) return;
  if (FRAME_OPS.has(op)) {
    showFrames();
    return frameAction(op as FrameOp);
  }
  if (op.startsWith('shape:') || op === 'shape') {
    if (op !== 'shape') setDrawStyle({ shape: op.slice(6) as DrawStyle['shape'] });
    cropLayer.cancel();
    if (drawLayer.active) return drawLayer.setTool('shape');
    return drawLayer.start('shape');
  }
  // Commands on the shapes drawn over the picture.
  switch (op) {
    case 'selectAll':
      if (!drawLayer.active) drawLayer.start('move');
      return drawLayer.selectAll();
    case 'deselect':
      return drawLayer.select([]);
    case 'duplicate':
      return drawLayer.duplicate();
    case 'group':
      return drawLayer.group();
    case 'ungroup':
      return drawLayer.ungroup();
    case 'newLayer':
      return drawLayer.newLayer();
    case 'delete':
      return drawLayer.deleteSelection();
    case 'front':
    case 'forward':
    case 'backward':
    case 'back':
      return drawLayer.order(op === 'front' || op === 'forward' ? 'forward' : 'backward', op === 'front' || op === 'back');
  }
  if (op === 'bucket') {
    // The bucket adds a fill layer (see ui/drawLayer.ts): the picture's own pixels are not changed.
    cropLayer.cancel();
    if (drawLayer.active) return drawLayer.setTool('bucket');
    return drawLayer.start('bucket');
  }
  if (op === 'background' || op === 'canvasSize') {
    drawLayer.apply();
    const doc = session.doc;
    try {
      const size = sniffImage(await pictureBytes());
      if (!size || doc !== session.doc) return;
      if (op === 'background') {
        const paint = await showBackgroundDialog(paintOf(drawStyle));
        if (paint) await changePicture({ op: 'background', paint });
      } else {
        const choice = await showPictureCanvasDialog(size.width, size.height, paintOf({ ...drawStyle, fillType: 'solid', fillColor: drawStyle.fillColor ?? '#ffffff' }));
        if (choice && (choice.width !== size.width || choice.height !== size.height)) await changePicture({ op: 'canvas', ...choice });
      }
      focusInput();
    } catch (e) {
      reportError(t('picture.editFailed', { message: (e as Error).message }));
    }
    return;
  }
  if (isDrawTool(op)) {
    cropLayer.cancel();
    if (drawLayer.active) return drawLayer.setTool(op);
    drawLayer.start(op);
    return;
  }
  // Any other tool takes the picture as drawn so far: the shapes are put into it (and are no longer layers).
  drawLayer.apply();
  const page = session.pages[0];
  if (op === 'rotateLeft') return changePicture({ op: 'rotate', turns: 3 });
  if (op === 'rotateRight') return changePicture({ op: 'rotate', turns: 1 });
  if (op === 'rotate180') return changePicture({ op: 'rotate', turns: 2 });
  if (op === 'grayscale' || op === 'sepia' || op === 'invert' || op === 'blur' || op === 'sharpen' || op === 'autoLevels') return changePicture({ op: 'effect', effect: op });
  if (op === 'flipHorizontal') return changePicture({ op: 'flip', axis: 'horizontal' });
  if (op === 'flipVertical') return changePicture({ op: 'flip', axis: 'vertical' });
  const doc = session.doc;
  try {
    const bytes = await pictureBytes();
    const size = sniffImage(bytes);
    if (!size || doc !== session.doc) return;
    if (op === 'crop') {
      if (!page) return;
      cropLayer.start(size.width, size.height, (box) => {
        if (box) void changePicture({ op: 'crop', ...box });
        focusInput();
      });
      return;
    }
    if (op === 'resize') {
      const to = await showResizeDialog(size.width, size.height);
      if (to && (to.width !== size.width || to.height !== size.height)) await changePicture({ op: 'resize', ...to });
    } else {
      const adjustments = await showAdjustDialog(bytes);
      if (adjustments) await changePicture({ op: 'adjust', ...adjustments });
    }
    focusInput();
  } catch (e) {
    reportError(t('picture.editFailed', { message: (e as Error).message }));
  }
}

// --- Text too big to be a document ---------------------------------------------------------------
// A file of many megabytes would need gigabytes as paragraphs (docs/text-files.md), so it opens in a
// viewer over the page instead: the file stays bytes, and only the lines in view are drawn. An empty document
// is opened under it (with the file's name) so that the rest of the app has something to stand on.

async function openLarge(name: string, bytes: Uint8Array, options: { localId?: string; cloudId?: string; shared?: CloudDocument; store?: boolean; ask?: OpenAsk } = {}): Promise<void> {
  intoPane(options.ask);
  // A changed drawing in the text is put back in its document first, so the change is saved with it; then this opens (unless another was asked for meanwhile).
  if (session.embeddedDrawing?.latest != null) {
    const still = openTicket();
    void leaveEmbeddedDrawing(false).then(() => void (still() && openLarge(name, bytes, options)));
    return;
  }
  // The editor is fetched the first time a text file is opened (it is about 60 kB that sessions of Word documents never need).
  const pane = session.id;
  const latest = openTicket();
  try {
    await textView.load();
  } catch (e) {
    notComing(options.ask?.making);
    uncover(pane);
    return reportOpenFailure((e as Error).message);
  }
  if (!latest()) return notComing(options.ask?.making);
  // The person may have gone on to another pane meanwhile: it opens where it was asked for, and they keep the keyboard.
  const was = session.id;
  if (!backInto(pane)) {
    uncover(pane);
    return notComing(options.ask?.making);
  }
  nextOpen();
  // No account id is passed on: the layout worker has no document here, so it joins no room. The text editor joins its own (`joinTextRoom`).
  const { opening } = beginOpen({ kind: 'txt', name, bytes: new ArrayBuffer(0) }, { localId: options.localId, shared: options.shared, ask: options.ask });
  session.channel.close();
  spellDialog.sendLive(); // what is underlined, and the person's words: the worker holds them for text files too
  startIgnored(opening);
  const text = toUtf8WithEncoding(bytes);
  textView.open(name, text.bytes, { encoding: text.encoding, bom: text.bom, original: bytes });
  textView.editor!.readOnly = options.shared?.role === 'viewer' || isHeld(options.localId);
  const big = bytes.length >= LARGE_TEXT_BYTES;
  const notice = (big ? t('textEditor.notice', { name, size: `${(bytes.length / (1 << 20)).toFixed(bytes.length < 10 << 20 ? 1 : 0)} MB` }) : '') + (text.encoding === 'windows-1252' ? `${big ? ' ' : ''}${t('textEditor.latin1Note')}` : '');
  // What opening a document ends with: it is ready, the loading screen goes, and a search hit is gone to.
  session.loaded = true;
  documentReady();
  loadingScreen.hide();
  // What the open was asked to say (a conversion's notice) goes first.
  setStatus([opening.notice, notice].filter(Boolean).join(' ') || t('app.ready', { name }));
  opening.notice = undefined;
  const jump = opening.asked.jump;
  opening.asked = { key: opening.asked.key };
  if (jump && jump.source === session.viewKey) goToHit(jump);
  focusInput();
  // A file that came from somewhere is kept in this browser at once, as a document is (a big one only once it is edited, so looking costs nothing).
  if (options.localId) backfillThumbnail(options.localId);
  else if (!big && !options.shared) keepOpened();
  const cloudId = options.shared?.id ?? (options.localId ? library.local.find((d) => d.id === options.localId)?.cloudId : undefined);
  if (cloudId) void accountKnown.then(() => joinTextRoom(opening, cloudId));
  giveBack(was);
}

// --- Markdown source -------------------------------------------------------------------------------
// View › Markdown Source: a Markdown document's text as its file has it, in the text editor over the document, which stays open
// under it. Going back merges the text into the document (formats/markdownMerge.ts), so what Markdown can't hold (colours, fonts,
// pictures) stays wherever the edit didn't reach, and puts the change in as one step that Undo takes back. While the source shows,
// a save stores the document with the text merged in; the bare text is never saved over it.


/** The document `source` was opened over, with `text` merged in (the document as it was, if it has nothing to merge into). */
async function sourceMerged(source: NonNullable<typeof session.markdownSource>, text: Uint8Array): Promise<Uint8Array> {
  const { mergeMarkdownWdoc } = await import('./formats/markdown.ts');
  return (await mergeMarkdownWdoc(source.base, text)) ?? source.base;
}

async function showMarkdownSource(): Promise<void> {
  const s = session;
  const doc = s.doc;
  if (s.sourceSwitching || session.markdownSource || textView.active || doc.kind !== 'md' || !session.loaded || session.doc.none) return;
  // Others' edits would arrive in the document under the text and be lost when it comes back.
  if (doc.shared || doc.room?.mode === 'shared' || doc.room?.watching) return reportError(t('app.sourceWhileShared'));
  s.sourceSwitching = true;
  try {
    const [, snapshot, file] = await Promise.all([textView.load(), session.channel.snapshot(), session.channel.convert('md')]);
    if (session.doc !== doc || textView.active || sharedLive()) return; // someone joined meanwhile
    const name = fileName();
    session.markdownSource = { doc, base: snapshot.bytes, changes: snapshot.changes, text: new TextDecoder().decode(file), view: { x: session.view.camera.x, y: session.view.camera.y, zoom: session.view.camera.zoom } };
    textView.open(name, file, { encoding: 'utf-8', bom: false, original: null });
    if (screenReaderOn()) announce(t('app.sourceShown'));
  } catch (e) {
    reportError((e as Error).message);
  } finally {
    s.sourceSwitching = false;
  }
  requestRender();
  focusInput();
}

/** Back from the source to the document, with what was changed in it merged in. */
async function leaveMarkdownSource(): Promise<void> {
  // Its own pane's throughout: the person may go to another while the text is merged.
  const s = session;
  const view = editorsOf(s).text;
  const source = s.markdownSource;
  if (!source || s.sourceSwitching) return;
  s.sourceSwitching = true;
  try {
    const doc = source.doc;
    // The merge takes a moment, and the text can still be typed in meanwhile: merged again until it has stopped changing.
    let text = source.text;
    let merged: Uint8Array | null = null;
    for (;;) {
      const bytes = view.snapshot() ?? new Uint8Array(0);
      const now = new TextDecoder().decode(bytes);
      if (now === text) break;
      text = now;
      merged = now === source.text ? null : await sourceMerged(source, bytes);
      if (sessionShowing(doc) !== s || s.markdownSource !== source) return;
    }
    // Put in as edits where it can be (one step for Undo, the view kept), from the document as it was when the source opened.
    // Something else changed it since (another person's edit, a change from outside): merged into it as it is now instead.
    let opened = merged && sourceFromFile(fileName(s), merged.slice().buffer);
    let done: boolean | 'typed' = !opened || source.refused === true;
    for (let tries = 0; opened && done !== true && !source.refused && tries < 3; tries++) {
      const base = tries === 0 ? source : { ...source, ...(await s.channel.snapshot().then((now) => ({ base: now.bytes, changes: now.changes }))) };
      if (tries > 0) {
        merged = await sourceMerged(base, new TextEncoder().encode(text));
        opened = sourceFromFile(fileName(s), merged.slice().buffer);
        if (!opened) break;
      }
      done = await s.channel.refresh(opened, null, base.changes, true).catch(() => false);
      if (sessionShowing(doc) !== s || s.markdownSource !== source) return;
      if (done === false) break;
    }
    // Edited together, the document can't be opened again in its place: the text stays, and a second ask goes back without it.
    if (done !== true && opened && sharedLive(s)) {
      source.refused = true;
      return reportError(t('app.sourceNotMerged'));
    }
    s.markdownSource = null;
    view.close();
    s.view.camera.x = source.view.x;
    s.view.camera.y = source.view.y;
    s.view.camera.zoom = source.view.zoom;
    arrange(s);
    if (screenReaderOn()) announce(t('app.sourceHidden'));
    if (done === true) {
      if (merged) documentEdited(s);
      return;
    }
    if (!opened) return;
    // A change operations can't make (a picture added, say): the merged document is opened in its place, with nothing saved
    // first, since what the worker has is the document without the text.
    const cloudId = doc.localId ? library.local.find((d) => d.id === doc.localId)?.cloudId : undefined;
    doc.unsavedSince = 0;
    const whole = opened;
    const put = (): void => {
      open(whole, { localId: doc.localId ?? undefined, cloudId });
      documentEdited();
    };
    const was = session.id;
    if (!backInto(s.id)) return whenActive(s, 'sourceMerged', put);
    put();
    giveBack(was);
  } catch (e) {
    reportError((e as Error).message);
  } finally {
    s.sourceSwitching = false;
    requestRender();
    if (s === session) focusInput();
  }
}

// --- Workbooks -------------------------------------------------------------------------------------
// A workbook opens in the spreadsheet editor (docs/spreadsheets.md): its cells live in the editor's own worker and are drawn on the
// canvas by it. The memory image kept with a saved workbook (storage/local.ts) opens it without reading the file again.

/** The document a memory image that arrives belongs to (the workbook read last; null for one never saved here). */
let sheetImageFor: OpenDocument | null = null;

async function openSheet(name: string, bytes: Uint8Array, options: OpenOptions = {}): Promise<void> {
  intoPane(options.ask);
  const pane = session.id;
  const latest = openTicket();
  let image: Uint8Array | null = null;
  try {
    await sheetView.load();
    if (options.localId) image = await getImage(options.localId).catch(() => null);
  } catch (e) {
    notComing(options.ask?.making);
    uncover(pane);
    return reportOpenFailure((e as Error).message);
  }
  if (!latest()) return notComing(options.ask?.making);
  // The person may have gone on to another pane meanwhile: it opens where it was asked for, and they keep the keyboard.
  const was = session.id;
  if (!backInto(pane)) {
    uncover(pane);
    return notComing(options.ask?.making);
  }
  nextOpen();
  // Opened again in place of itself (watching, it was saved): it keeps its room.
  const keptRoom = options.keepRoom && session.sheetRoomHandle ? session.doc.room : null;
  const { opening } = beginOpen({ kind: options.delimited ?? 'xlsx', name, bytes: new ArrayBuffer(0) }, { localId: options.localId, shared: options.shared, keepRoom: keptRoom !== null, ask: options.ask });
  session.channel.close();
  sheetImageFor = opening;
  // A workbook opens at its first cell, at 100%: not where the last document was.
  session.view.camera.zoom = Math.min(Math.max(1, session.view.camera.minZoom), session.view.camera.maxZoom);
  session.view.camera.x = 0;
  session.view.camera.y = 0;
  sheetView.open(name, bytes, image, options.delimited, options.sheetLayout);
  sheetView.readOnly = options.shared?.role === 'viewer' || isHeld(options.localId);
  if (keptRoom) {
    opening.room = keptRoom;
    opening.roomRequested = true;
    session.sheetRoomDoc = opening;
    session.sheetRoomHandle?.client.refreshed(options.version);
  } else {
    // In the account: its room, once who is signed in is known.
    const cloudId = options.cloudId ?? options.shared?.id;
    if (cloudId) void accountKnown.then(() => joinSheetRoom(opening, cloudId));
  }
  session.loaded = true;
  documentReady();
  loadingScreen.hide();
  sayReady(opening, name);
  focusInput();
  // A workbook that came from somewhere is kept in this browser at once, as a document is.
  if (!options.localId && !options.shared) keepOpened();
  giveBack(was);
}

// --- Decks -----------------------------------------------------------------------------------------
// A deck opens in the slides editor (docs/slides.md): its slides are drawn on the canvas by it, and it is kept as the .pptx itself.

async function openSlides(name: string, bytes: Uint8Array, options: OpenOptions = {}): Promise<void> {
  intoPane(options.ask);
  const pane = session.id;
  const latest = openTicket();
  try {
    await slidesView.load();
  } catch (e) {
    notComing(options.ask?.making);
    uncover(pane);
    return reportOpenFailure((e as Error).message);
  }
  if (!latest()) return notComing(options.ask?.making);
  // The person may have gone on to another pane meanwhile: it opens where it was asked for, and they keep the keyboard.
  const was = session.id;
  if (!backInto(pane)) {
    uncover(pane);
    return notComing(options.ask?.making);
  }
  nextOpen();
  // Opened again in place of itself (watching, it was saved): it keeps its room.
  const keptRoom = options.keepRoom && session.sheetRoomHandle ? session.doc.room : null;
  const { opening } = beginOpen({ kind: 'pptx', name, bytes: new ArrayBuffer(0) }, { localId: options.localId, shared: options.shared, keepRoom: keptRoom !== null, ask: options.ask });
  session.channel.close();
  opening.openingAs = name;
  try {
    const reading = slidesView.open(name, bytes);
    giveBack(was); // it takes a moment to read
    await reading;
  } catch (e) {
    if (!sessionShowing(opening)) return;
    notComing(options.ask?.making);
    uncover(pane);
    return reportOpenFailure((e as Error).message);
  }
  // Another document was opened while the deck was read, or another pane gone to.
  const now = session.id;
  if (sessionShowing(opening) && !backInto(pane)) return uncover(pane);
  if (session.doc !== opening) return;
  // It could not be read (the editor has said so): nothing more is coming.
  if (!slidesView.active) {
    uncover(pane);
    return giveBack(now);
  }
  opening.openingAs = undefined;
  slidesView.readOnly = options.shared?.role === 'viewer' || isHeld(options.localId);
  // A deck opens with its first slide fitted to the window.
  slidesView.fitFirst(session.view.width, session.view.height);
  if (keptRoom) {
    opening.room = keptRoom;
    opening.roomRequested = true;
    session.sheetRoomDoc = opening;
    session.sheetRoomHandle?.client.refreshed(options.version);
  } else {
    const cloudId = options.cloudId ?? options.shared?.id;
    if (cloudId) void accountKnown.then(() => joinSheetRoom(opening, cloudId));
  }
  session.loaded = true;
  documentReady();
  loadingScreen.hide();
  sayReady(opening, name);
  focusInput();
  syncPagesPanel();
  requestRender();
  // A deck that came from somewhere is kept in this browser at once, as a document is.
  if (!options.localId && !options.shared) keepOpened();
  giveBack(now);
}

/** The most of a big file that opens as an ordinary document: past this the document model costs too much (see docs/text-files.md). */
const MAX_SELECTION_BYTES = 5 * 1024 * 1024;

/**
 * What only a document does (printing, converting to another format): a text file in the text editor is opened as a document first, in place
 * of the file (it is the same file: the editor shows it again when it is opened next). True when there is a document to go on with.
 * `saved`: only once its latest changes are saved (what comes next can't be undone).
 */
async function openAsDocument({ saved: mustSave = false } = {}): Promise<boolean> {
  /** Saves the file as it is. False when it is not to go on: it could not be saved, and has to be. */
  const save = async (doc: OpenDocument): Promise<boolean> => (await saveNow()) !== null || !mustSave || !doc.unsavedSince || !!doc.shared;
  const pane = session.id;
  if (session.markdownSource) {
    await leaveMarkdownSource();
    return !textView.active;
  }
  if (slidesView.active) {
    const before = session.doc;
    const saved = await slidesView.save();
    if (!saved || session.doc !== before) return false;
    if (!(await save(before)) || session.doc !== before) return false; // another pane gone to, or another document opened
    const ready = nextDocumentReady();
    open({ kind: 'pptx', name: before.name, bytes: saved.slice().buffer }, { asDocument: true, localId: before.localId ?? undefined, ask: { key: null, blank: before.blank } });
    await ready;
    return session.id === pane;
  }
  if (sheetView.active) {
    const before = session.doc;
    const saved = await sheetView.save();
    if (!saved || session.doc !== before) return false;
    if (!(await save(before)) || session.doc !== before) return false; // another pane gone to, or another document opened
    const ready = nextDocumentReady();
    const kind = before.kind === 'csv' || before.kind === 'tsv' ? before.kind : 'xlsx';
    open({ kind, name: before.name, bytes: saved.file.slice().buffer }, { asDocument: true, localId: before.localId ?? undefined, ask: { key: null, blank: before.blank } });
    await ready;
    return session.id === pane;
  }
  if (!textView.active) return true;
  const bytes = textView.snapshot();
  if (!bytes || bytes.length > MAX_SELECTION_BYTES) {
    notify(t('textEditor.fileTooBig', { max: '5 MB' }));
    return false;
  }
  const before = session.doc;
  if (!(await save(before)) || session.doc !== before) return false;
  const ready = nextDocumentReady();
  open({ kind: 'txt', name: textView.fileName, bytes: bytes.slice().buffer }, { asDocument: true, localId: before.localId ?? undefined, ask: { key: null, blank: before.blank } });
  await ready;
  return session.id === pane;
}

/** File › Open Selection as Document: the selected lines of a big text file, as a text document that can be formatted and converted. */
function openSelection(): void {
  if (!textView.hasSelection) return notify(t('textEditor.nothingSelected'));
  const text = textView.selectedText;
  const bytes = text === null ? null : new TextEncoder().encode(text);
  if (!bytes || bytes.length > MAX_SELECTION_BYTES) return notify(t('textEditor.selectionTooBig', { max: '5 MB' }));
  newAsk();
  open({ kind: 'txt', name: `${t('textEditor.selectionName', { name: stem(textView.fileName) })}.txt`, bytes: bytes.buffer as ArrayBuffer }, { asDocument: true });
}

// --- Links to other documents ----------------------------------------------------------------
// A link to `doc:Title` (what [[Title]] is in wiki markup) opens the stored document of that title,
// this browser's copy or the account's. With none, it offers to make one, in the format of the
// document the link is in when that is text (so a wiki links to more wiki pages).

/** The formats a new, empty document can be made in from nothing: the text ones. */
const EMPTY_TEXT = new Set<DocumentKind>(['md', 'txt', 'mediawiki', 'textile', 'tex', 'typst', 'adoc', 'rst', 'org', 'html']);

/** Ctrl/Cmd+click on a link: opens a built-in page, a web address in a new tab, or the document a link names. `embed`: it stands for an embed that isn't shown. */
function followLink(url: string, embed = false): void {
  const page = builtInPageAt(url);
  if (page) openSource(page);
  // In the desktop app the system's browser opens it: its web view ignores `window.open`.
  else if (opensLink(url)) void openExternal(url).catch((error: unknown) => reportError((error as Error)?.message ?? String(error)));
  else if (parseDocAddress(url)) {
    const address = parseDocAddress(url)!;
    void openDocumentLink(address.title, address.section, embed);
  }
  // A heading of this document: [text](#heading).
  else if (url.startsWith('#')) {
    let section = url.slice(1);
    try {
      section = decodeURIComponent(section);
    } catch {
      // Not escaped: as written.
    }
    const headings = sectionHeadings(section);
    if (!headings.length) return;
    goToHit({ find: '', place: { headings } });
    focusInput();
  }
  else if (parseTagAddress(url)) searchPanel.show(`#${parseTagAddress(url)}`);
}

/** Opens the document a link names, at the `section` after its `#`: a heading, or a moment of audio or video. `embed`: see `followLink`. */
async function openDocumentLink(title: string, section = '', embed = false): Promise<void> {
  const moment = parseMoment(section);
  await saving;
  let found = findByTitle(title, library.entries, linkPlaces());
  // An embed that isn't shown may be of an encrypted document, whose name is hidden while locked: the key is asked for, and then it is found.
  if (!found && embed && library.entries.some((e) => e.locked) && (await showUnlock())) found = findByTitle(title, library.entries, linkPlaces());
  if (found && moment && isMediaName(found.name)) {
    // A link to a moment of the audio or video already open moves it there; otherwise it opens there.
    if (mediaView.active && sourceOf(found) === session.viewKey) return mediaView.goTo(moment);
  }
  if (found) {
    const source = sourceOf(found);
    const ask: Omit<OpenAsk, 'key'> = moment && isMediaName(found.name) ? { moment } : {};
    const headings = isMediaName(found.name) ? [] : sectionHeadings(section);
    if (headings.length) {
      const jump: Jump = { source, find: '', place: { headings } };
      // Already open: the caret moves there, with nothing opened again.
      if (source === (openingKeys.get(session.id) ?? session.viewKey) && session.loaded) {
        goToHit(jump);
        focusInput();
        return;
      }
      ask.jump = jump;
    }
    return openSource(source, 'push', ask);
  }
  const ask = document.createElement('p');
  ask.textContent = t('app.createLinkedDocument', { title });
  if (!(await showConfirm(t('app.createLinkedTitle'), ask, t('app.createLinkedAction')))) {
    focusInput();
    return;
  }
  const target = splitLink(title, linkPlaces().from);
  if (!target.name) return;
  // `[[Notes/Plan]]` makes the folder Notes (and any inside it) as well as the document, unless they are there already.
  newDocumentFolder = await vaultFolder(target.folders, target.folders.length ? null : newDocumentFolder);
  const extension = FORMATS[session.doc.kind].extensions[0] ?? '.docx';
  const text = EMPTY_TEXT.has(session.doc.kind) ? sourceFromFile(`${target.name}${extension}`, new ArrayBuffer(0)) : null;
  newAsk();
  open(text ?? { kind: 'blank', name: `${target.name}.docx` });
  // Saved at once, so that the link finds it next time.
  documentEdited();
}

// --- Putting a picture in a document ---------------------------------------------------------
// A picture file can be opened (as a picture, to change with the picture tools) or put in the open
// document. Insert ▸ Picture inserts; dropping one on a document asks which was meant.

const PICTURE_FILE = /\.(png|jpe?g|webp|gif|bmp|heic|heif|svg)$/i;
const isPictureFile = (file: File): boolean => PICTURE_FILE.test(file.name) || (file.type.startsWith('image/') && file.type !== 'image/tiff');

/** Where a picture can go in the open document now: in its text, embedded in a Markdown note (as a stored file), or onto a PDF page. */
type PictureTarget = 'text' | 'embed' | 'pdf';
function pictureTarget(): PictureTarget | null {
  if (!session.loaded || isPicture() || isDrawing() || dashboard.visible) return null;
  if (session.annotating) return session.doc.kind === 'pdf' ? 'pdf' : null;
  if (FORMATS[session.doc.kind].images) return 'text';
  return session.doc.kind === 'md' && !session.doc.builtIn && !sharedLive() ? 'embed' : null;
}

/** Whether the point of the screen is on a page of the open document. */
function onPageAt(x: number, y: number): boolean {
  const rect = session.surface.getBoundingClientRect();
  return x >= rect.left && x < rect.right && y >= rect.top && y < rect.bottom && pageAt(x - rect.left, y - rect.top) !== null;
}

async function dropped(drop: Dropped, x: number, y: number): Promise<void> {
  if (drop?.kind === 'file' && isPictureFile(drop.file) && pictureTarget()) {
    const choice = await askDropChoice(drop.file.name, x, y);
    if (choice === undefined) return focusInput();
    if (choice === 'insert') return insertPicture(drop.file, { x, y });
  }
  // Dropped on the document, not a folder: it goes in the top level.
  dropFile(drop, null);
}

/**
 * Opens a dropped file (a ZIP is imported), filed in `folderId` (null: the top level) when it is
 * first saved; several files, or a folder, are imported there.
 */
function dropFile(drop: Dropped, folderId: string | null): void {
  if (!drop) return;
  newDocumentFolder = folderId;
  if (drop.kind === 'import') return void importDropped(drop);
  if (isZipName(drop.file.name)) return void importZip(drop.file);
  openFile(drop.file);
}

/** Whether a link can be dropped on the document at this point of the screen: it is on a page, of a document that holds links. */
function canLinkDropAt(x: number, y: number): boolean {
  if (!session.loaded || session.doc.builtIn || isPicture() || session.annotating || dashboard.visible || !FORMATS[session.doc.kind].links) return false;
  return onPageAt(x, y);
}

/** Whether a picture dropped at this point of the screen can go in the open document. */
const canPictureDropAt = (x: number, y: number): boolean => pictureTarget() !== null && onPageAt(x, y);

/**
 * A document dragged from the Files panel onto the open one. A picture is put in (or, where the document holds links, the choice
 * is asked: the picture or a link to it); any other document becomes a link.
 */
async function dropLibraryDocument(key: string, x: number, y: number): Promise<void> {
  const entry = library.entries.find((e) => e.key === key);
  if (!entry) return;
  const canLink = canLinkDropAt(x, y);
  if (PICTURE_FILE.test(entry.name) && canPictureDropAt(x, y)) {
    if (canLink) {
      const choice = await askDropChoice(entry.name, x, y, ['insert', 'link']);
      if (choice === undefined) return focusInput();
      if (choice === 'link') return linkDroppedDocument(key, x, y);
    }
    return insertLibraryPicture(entry, x, y);
  }
  if (canLink) linkDroppedDocument(key, x, y);
}

/** Puts a picture of the library in the document at the point of the screen: a Markdown note embeds the stored file, the others take a copy. */
async function insertLibraryPicture(entry: LibraryEntry, x: number, y: number): Promise<void> {
  try {
    if (pictureTarget() === 'embed') {
      await embedInNote(entry.name, { x, y });
      if (session.doc.localId) openSource(`local:${session.doc.localId}`, 'replace');
      return;
    }
    const bytes = (entry.local && !opensFromCloud(entry) ? (await getSaved(entry.local.id))?.bytes : null) ?? (entry.cloud ? await downloadDocument(entry.cloud.id) : null);
    if (!bytes) throw new Error(entry.name);
    const picture = new Uint8Array(await pictureFileOf(bytes));
    // Say what was found, so a stored file that holds no picture is not a mystery.
    if (!sniffImage(picture) && !/<svg[\s>]/i.test(new TextDecoder().decode(picture.subarray(0, 2048)))) {
      throw new Error(`${entry.name}: ${picture.length} bytes starting ${[...picture.subarray(0, 8)].map((b) => b.toString(16).padStart(2, '0')).join(' ')}`);
    }
    await insertPicture(new File([picture], entry.name), { x, y });
  } catch (e) {
    reportError(t('picture.insertFailed', { message: (e as Error).message }));
  }
}

/** The picture a stored picture file holds: it is kept as a saved document of its own page (with the shapes drawn over it), so the picture is taken out and the shapes are drawn on it. */
async function pictureFileOf(stored: ArrayBuffer): Promise<ArrayBuffer | Uint8Array<ArrayBuffer>> {
  const bytes = new Uint8Array(stored);
  if (sniffImage(bytes)) return stored;
  const { readWdoc, isWdoc } = await import('./formats/wdoc.ts');
  if (!isWdoc(bytes)) throw new Error(t('app.notImage'));
  const { document: docx, extensions } = await readWdoc(bytes);
  // A drawing is kept as its SVG text.
  if (extensions.svg?.source && !extensions.svg.gzip) return new TextEncoder().encode(extensions.svg.source) as Uint8Array<ArrayBuffer>;
  if (!docx) throw new Error(t('app.notImage'));
  const { readDocument } = await import('./formats/convert.ts');
  const { firstPicture } = await import('./formats/imageDoc.ts');
  const picture = await firstPicture(await readDocument('docx', docx));
  if (!picture) throw new Error(t('app.notImage'));
  const shapes = extensions.img?.shapes ?? [];
  return (shapes.length ? (await applyImageEdit(picture.image.bytes, { op: 'draw', shapes })).bytes : picture.image.bytes) as Uint8Array<ArrayBuffer>;
}

/** A document dragged from the Files panel onto the open one: a link to it where it was dropped, named as `[[Note]]` would. */
function linkDroppedDocument(key: string, x: number, y: number): void {
  const entry = library.entries.find((e) => e.key === key);
  if (!entry) return;
  const documents = placedDocs(librarySnapshot());
  const target = documents.find((d) => d.key === key);
  const rect = session.surface.getBoundingClientRect();
  const hit = pageAt(x - rect.left, y - rect.top);
  if (!target || !hit) return;
  const title = shortestTitle(target, documents, linkPlaces().from ?? []);
  send({ kind: 'pointer', page: hit.page.id, x: hit.x, y: hit.y });
  send({ kind: 'setLink', url: docAddress(title), text: title });
  focusInput();
}

/** Puts a picture file in the document, at `at` (a point on the screen) or else the caret. */
async function insertPicture(file: File, at?: { x: number; y: number }): Promise<void> {
  const target = pictureTarget();
  if (!target) return;
  try {
    let bytes: Uint8Array = new Uint8Array(await file.arrayBuffer());
    let name = file.name;
    // An SVG goes into a Word document as a drawing that can be edited there; in other documents it is drawn to a PNG (they hold pictures), and the other types go in as they are.
    if (target === 'text' && session.doc.kind === 'docx' && !sniffImage(bytes) && /\.svg$/i.test(name)) {
      const svg = new TextDecoder().decode(bytes).replace(/^\uFEFF/, '');
      try {
        return await putDrawing(svg, name.replace(/\.[^.]*$/, ''), at);
      } catch {
        // Not a drawing the editor reads: it goes in as a picture.
      }
    }
    // What the document can't hold as it is (SVG, a HEIC photo) is turned into a PNG or JPEG.
    const sniffed = sniffImage(bytes);
    if (!sniffed || sniffed.type === 'heic') ({ bytes, name } = await toPng(name, bytes));
    const image = sniffImage(bytes);
    if (!image) throw new Error(t('app.notImage'));
    if (target === 'pdf') return await pdfTools.addPicture(new File([bytes as Uint8Array<ArrayBuffer>], name), at);
    if (target === 'embed') return await embedPicture(bytes, name, at);
    if (at) {
      const rect = session.surface.getBoundingClientRect();
      const hit = pageAt(at.x - rect.left, at.y - rect.top);
      if (hit) send({ kind: 'pointer', page: hit.page.id, x: hit.x, y: hit.y });
    }
    // At 96 dpi, in EMUs; the document trims it to the page.
    session.channel.insertImage(bytes, image.type, Math.max(image.width, 1) * 9525, Math.max(image.height, 1) * 9525, name.replace(/\.[^.]*$/, ''));
    focusInput();
  } catch (e) {
    reportError(t('picture.insertFailed', { message: (e as Error).message }));
  }
}

/** Puts a vector drawing (SVG text) in the text at the caret or `at`; with `edit`, starts editing it once it is there. */
async function putDrawing(svg: string, description: string, at?: { x: number; y: number }, edit = false): Promise<void> {
  const vectorSession = await loadVector();
  const picture = await vectorSession.picture(svg);
  if (at) {
    const rect = session.surface.getBoundingClientRect();
    const hit = pageAt(at.x - rect.left, at.y - rect.top);
    if (hit) send({ kind: 'pointer', page: hit.page.id, x: hit.x, y: hit.y });
  }
  if (edit) {
    const known = new Set(session.pages.flatMap((p) => p.images.flatMap((i) => (i.svg ? [i.svg] : []))));
    session.newDrawingSince = known;
    // If it never arrives (not allowed here), another drawing appearing later is not this one.
    setTimeout(() => session.newDrawingSince === known && (session.newDrawingSince = null), 5000);
  }
  // At 96 dpi, in EMUs; the document trims it to the page.
  session.channel.putDrawing({ svg, png: picture.png, width: Math.max(picture.width, 1) * 9525, height: Math.max(picture.height, 1) * 9525, description });
  documentEdited();
  focusInput();
}


/** Insert ▸ Drawing: a blank drawing at the caret, open for drawing. */
function insertDrawing(size: { width?: number; height?: number } = {}): void {
  if (session.doc.kind === 'md') return void insertStoredDrawing(size);
  void loadVector()
    .then((vectorSession) => putDrawing(vectorSession.blank(size.width ?? 480, size.height ?? 320), t('chrome.insert.drawing').replace('&', ''), undefined, true))
    .catch((e: Error) => reportError(t('picture.insertFailed', { message: e.message })));
}

/** Insert ▸ Drawing in a Markdown document: a new drawing of its own is stored and embedded (`![[Drawing.svg]]`), and opened for drawing once it shows. */
async function insertStoredDrawing(size: { width?: number; height?: number } = {}): Promise<void> {
  // The note is opened again to show the drawing, which would take it out of the room.
  if (sharedLive()) return reportError(t('picture.embedNotInRoom'));
  try {
    const vectorSession = await loadVector();
    const { newStoredDrawing } = await import('./formats/vectorDoc.ts');
    const taken = new Set(library.entries.map((e) => e.name.toLowerCase()));
    let name = 'Drawing.svg';
    for (let n = 2; taken.has(name.toLowerCase()); n++) name = `Drawing ${n}.svg`;
    const info = await saveSaved({ name, bytes: await newStoredDrawing(vectorSession.blank(size.width ?? 480, size.height ?? 320)), owner: account?.id, ...(await besideOpen(session.doc)) });
    library.putLocal(info);
    if (account) scheduleUpload(info.id);
    await embedInNote(name);
    if (!session.doc.localId) return;
    // The note opened again (a new session) opens the drawing once it shows: it had none before, so any is the new one.
    const known = new Set<string>();
    setTimeout(() => session.newDrawingSince === known && (session.newDrawingSince = null), 15000);
    openSource(`local:${session.doc.localId}`, 'replace', { newDrawing: known });
  } catch (e) {
    reportError(t('picture.insertFailed', { message: (e as Error).message }));
  }
}

/**
 * Embeds the stored file `name` (`![[name]]`) in the Markdown note in a paragraph of its own, at the point of the screen or else the end,
 * with the caret after it (a paragraph the caret is in shows its Markdown, not the picture), and saves. The note has to be opened
 * again to show the picture.
 */
async function embedInNote(name: string, at?: { x: number; y: number }): Promise<void> {
  const { embedPlaceholder } = await import('./formats/embedMarks.ts');
  const link = embedPlaceholder(name);
  if (!link) throw new Error(name);
  const rect = session.surface.getBoundingClientRect();
  const hit = at && pageAt(at.x - rect.left, at.y - rect.top);
  if (hit) send({ kind: 'pointer', page: hit.page.id, x: hit.x, y: hit.y });
  else send({ kind: 'move', to: 'documentEnd' });
  send({ kind: 'insertParagraph' });
  send({ kind: 'insertContent', content: [link] });
  send({ kind: 'insertParagraph' });
  await saveNow();
}

/** A picture put in a Markdown note: kept as a file of its own beside it and embedded. */
async function embedPicture(bytes: Uint8Array, fileName: string, at?: { x: number; y: number }): Promise<void> {
  // The note is opened again to show the picture, which would take it out of the room.
  if (sharedLive()) return reportError(t('picture.embedNotInRoom'));
  const taken = new Set(library.entries.map((e) => e.name.toLowerCase()));
  const dot = fileName.lastIndexOf('.');
  const stemName = dot > 0 ? fileName.slice(0, dot) : fileName;
  const extension = dot > 0 ? fileName.slice(dot) : '';
  let name = fileName;
  for (let n = 2; taken.has(name.toLowerCase()); n++) name = `${stemName} ${n}${extension}`;
  const info = await saveSaved({ name, bytes: bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer, owner: account?.id, ...(await besideOpen(session.doc)) });
  library.putLocal(info);
  if (account) scheduleUpload(info.id);
  await embedInNote(name, at);
  if (session.doc.localId) openSource(`local:${session.doc.localId}`, 'replace');
}

/** Insert ▸ Picture: choose a file, then put it in the document. */
function pickPicture(): void {
  const input = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/heic,image/heif,.heic,.heif,image/svg+xml' });
  input.addEventListener('change', () => {
    const file = input.files?.[0];
    if (file) void insertPicture(file);
  });
  input.click();
}

// --- Selection and caret ---------------------------------------------------------------

let caretOn = true;
/** What is asked for when a dialog needs it, and who is waiting for the answer. */
const documentInfoWaiting: ((info: DocumentInfo | undefined) => void)[] = [];
const formatDialogs = () => import('./ui/formatDialogs/index.ts');
const askDocumentInfo = (): Promise<DocumentInfo | undefined> =>
  new Promise((resolve) => {
    documentInfoWaiting.push(resolve);
    send({ kind: 'getDocumentInfo', builtIn: FORMATS[session.doc.kind].styles });
  });
/** The last click was a double click: change the equation it lands on, once the selection says which. */
let editMathUntil = 0;
// A key or a right-click after the double click is something else: an equation it picks is not edited.
for (const type of ['keydown', 'contextmenu'] as const) window.addEventListener(type, () => (editMathUntil = 0), true);

function setSelectedPicture(picture: SelectionUpdate['picture']): void {
  session.selectedPicture = picture ?? null;
  awaitingSelection = false;
  const waiting = selectionWaiters;
  selectionWaiters = [];
  for (const resolve of waiting) resolve();
  pictureFrame.update(session.selectedPicture);
  if (pressed && !pressed.settled) settlePress();
  // A double click came before the worker said the first click had picked a picture.
  const wanted = pendingPictureEdit;
  pendingPictureEdit = null;
  if (wanted && session.selectedPicture && !session.selectedPicture.svg && onSelectedPicture(wanted.page, wanted.x, wanted.y)) void editPicture(session.selectedPicture);
}

/** A click was sent and the worker has not yet said what is selected now. */
let awaitingSelection = false;
/** Runs once the worker next says what is selected. */
let selectionWaiters: (() => void)[] = [];
const nextSelection = (): Promise<void> => new Promise((resolve) => selectionWaiters.push(resolve));

/**
 * Puts the selected picture on the clipboard as a PNG (what other apps take), and for a cut takes it out of the document.
 * Whether a picture was selected. The clipboard is given a promise of the picture, so the write starts while the click still counts.
 */
function copySelectedPicture(cut: boolean): boolean {
  const picture = session.selectedPicture;
  if (!picture || textView.active) return false;
  const png = session.channel
    .media(picture.part)
    .then((bytes) => transcode(bytes, 'png'))
    .then((bytes) => new Blob([bytes as Uint8Array<ArrayBuffer>], { type: 'image/png' }));
  navigator.clipboard.write([new ClipboardItem({ 'image/png': png })]).catch((e: Error) => reportError(t('picture.frame.copyFailed', { message: e.message })));
  if (cut) send({ kind: 'delete', direction: 'backward' });
  return true;
}

/** The menu for a picture of the text (a right click on it): it is selected first. */
async function pictureMenu(hit: { page: GpuPage; x: number; y: number }, at: { x: number; y: number }): Promise<boolean> {
  if (!onSelectedPicture(hit.page.id, hit.x, hit.y)) {
    send({ kind: 'pointer', page: hit.page.id, x: hit.x, y: hit.y });
    // Other updates (spelling marks) can arrive first: wait for the one that picks the picture.
    const until = performance.now() + 1500;
    while (!onSelectedPicture(hit.page.id, hit.x, hit.y) && performance.now() < until) await Promise.race([nextSelection(), new Promise((resolve) => setTimeout(resolve, 100))]);
  }
  const picture = session.selectedPicture;
  if (!picture || !onSelectedPicture(hit.page.id, hit.x, hit.y)) return false;
  const label = (key: Parameters<typeof t>[0]) => t(key).replace('&', '');
  showPopupMenu(
    [
      { label: label('chrome.edit.cut'), run: () => copySelectedPicture(true) },
      { label: label('chrome.edit.copy'), run: () => copySelectedPicture(false) },
      { label: label('chrome.pdfEdit.delete'), run: () => send({ kind: 'delete', direction: 'backward' }) },
      'separator',
      { label: t('picture.frame.edit'), run: () => void editPicture(picture), disabled: !!picture.svg || sharedLive() || !!session.doc.shared },
      { label: stripMnemonic(t('a11y.alt.menu')), run: () => void editAltText({ clientX: at.x, clientY: at.y }) },
    ],
    at.x,
    at.y,
    t('picture.detour.fileName'),
    focusInput,
  );
  return true;
}

/** The right-click menu in a table: the Table menu's Insert and Delete commands, run through the same registry. */
/** Synonyms the right-click menu offers for a word: the first few of each meaning. */
const MENU_SYNONYMS = 10;

/** The Edit menu's clipboard commands, which every right-click menu in a file starts with: the same commands, run the same way as from the menu bar, so they work for every kind of file. */
const CLIPBOARD_COMMANDS = ['edit.cut', 'edit.copy', 'edit.paste', 'edit.selectAll'];
/** A document's right-click menu on text: the Format menu's commands for it, in that menu's order, and the Insert menu's that go on it. */
const TEXT_MENU_FORMAT = ['format.font', 'format.paragraph', 'format.bullets', 'format.numbering'];
const TEXT_MENU_INSERT = ['insert.link', 'insert.comment'];
function clipboardItems(): PopupItem[] {
  // Whether something is selected is read now, not at the last frame: the menu often opens straight after a selection changed.
  chrome.update({ ...editingState(), ...(vector && isDrawing() && { vector: vector.state(paneOpen('layers')) }) });
  return commandItems(CLIPBOARD_COMMANDS);
}

/** Menu bar commands as rows of a right-click menu: those the file can't do are left out, those that don't apply now are greyed. */
function commandItems(ids: readonly (string | 'separator')[]): PopupItem[] {
  const { registry } = chrome;
  return ids.flatMap((id): PopupItem[] => {
    if (id === 'separator') return [id];
    const command = registry.get(id);
    // Labelled as in the menu bar: one that opens a dialog keeps its "…".
    // With its shortcut, as in the menu bar, so the keys are found where the command is (Comment's ⌥⌘M).
    return registry.isAvailable(command) ? [{ label: stripMnemonic(registry.labelOf(command)), run: () => void registry.execute(command), disabled: !registry.isEnabled(command), shortcut: command.shortcutText }] : [];
  });
}

/** The right-click menu where a file has nothing more to offer than the Edit menu's clipboard commands; a drawing's adds the Drawing menu's commands for its selection, in that menu's order. */
function clipboardMenu(at: { x: number; y: number }): void {
  const drawing = isDrawing() ? ['separator', 'vector.group', 'vector.ungroup', 'vector.duplicate', 'vector.delete', 'separator', 'vector.front', 'vector.forward', 'vector.backward', 'vector.back'] : [];
  showPopupMenu([...clipboardItems(), ...commandItems(drawing)], at.x, at.y, stripMnemonic(t(isDrawing() ? 'vector.menu' : 'chrome.menu.edit')), focusInput);
}

/** The right-click menu on text with no mistake under the pointer: the clipboard commands, the word's synonyms (with the Thesaurus), and in a table the table's commands. */
function textMenu(at: { x: number; y: number }, word: NonNullable<SelectionUpdate['spell']>['word'], table: boolean, live?: string, change?: 'added' | 'removed'): void {
  const item = (id: string) => ({ label: chrome.registry.get(id).plainLabel, run: () => void chrome.registry.execute(id) });
  const label = (key: Parameters<typeof t>[0]) => stripMnemonic(t(key));
  const editable = FORMATS[session.doc.kind].editable;
  // On a change being shown (docs/track-changes.md): accepting or rejecting it comes first, as in Word.
  const channel = session.channel;
  const changeItems: PopupItem[] = change
    ? [
        { label: t('dialogs.changedSince.accept'), run: () => channel.acceptChange(false) },
        { label: t('dialogs.changedSince.reject'), run: () => channel.rejectChange(false) },
        { label: t('dialogs.changedSince.acceptAll'), run: () => channel.acceptChange(true) },
        { label: t('dialogs.changedSince.rejectAll'), run: () => channel.rejectChange(true) },
        'separator',
      ]
    : [];
  // As in Word: the clipboard, then formatting the text, then the word's synonyms, then what can be put on it (a link, a comment).
  const items: PopupItem[] = [...changeItems, ...clipboardItems(), 'separator', ...(editable ? [...commandItems(TEXT_MENU_FORMAT), 'separator' as const] : [])];
  // A file that can't be edited offers no synonyms to put in: only the clipboard. Nor does a selection of more than the word, when the word is part of it.
  const selected = session.selection.text.trim();
  if (!editable || (word && selected.length > word.text.length && selected.includes(word.text))) word = undefined;
  if (word) {
    const selectWord = () => send({ kind: 'select', paragraph: word.paragraph, from: word.from, to: word.to });
    // The menu opens at once: the synonyms come from the layout worker (which fetches the thesaurus the first time) and fill the submenu when they arrive.
    const none: PopupItem[] = [{ label: t('spelling.thesaurus.none'), run: () => undefined, disabled: true }];
    const synonyms = worker.thesaurus(word.text).then(
      (found): PopupItem[] => {
        const words = [...new Set((found?.meanings ?? []).flatMap((m) => synonymsOf(m).slice(0, 3)))].slice(0, MENU_SYNONYMS).map((s) => inCaseOf(word.text, s));
        if (!words.length) return none;
        return words.map((synonym) => ({
          label: synonym,
          run: () => {
            selectWord();
            send({ kind: 'insertText', text: synonym });
          },
        }));
      },
      () => none,
    );
    items.push(
      { label: t('spelling.synonyms'), items: synonyms, pending: t('spelling.synonymsLoading') },
      {
        label: chrome.registry.get('tools.thesaurus').plainLabel,
        run: () => {
          const selected = nextSelection();
          selectWord();
          void selected.then(() => thesaurusDialog.open());
        },
      },
    );
  }
  if (editable) items.push('separator', ...commandItems(TEXT_MENU_INSERT));
  if (table) {
    items.push('separator');
    items.push(
      { label: label('chrome.table.insert'), items: [item('table.insertRowAbove'), item('table.insertRowBelow'), item('table.insertColumnLeft'), item('table.insertColumnRight')] },
      { label: label('chrome.table.delete'), items: [item('table.deleteRows'), item('table.deleteColumns'), item('table.deleteTable')] },
    );
  }
  // On an equation (the right click picked it): it is edited in the Equation dialog, as Insert › Equation does with it selected.
  if (session.math && FORMATS[session.doc.kind].editable) {
    // With the clipboard commands: a group of its own would hold only it.
    items.splice(items.indexOf('separator', changeItems.length), 0, { label: t('math.editMenu'), run: () => void chromeHost.perform({ kind: 'insertMath' }) });
  }
  // In a live block: it can be turned into ordinary content (docs/live-blocks.md §9).
  if (live) {
    items.push({ label: t('live.field.unlink'), run: () => session.channel.command({ kind: 'stopLive', source: live }) });
  }
  showPopupMenu(items, at.x, at.y, stripMnemonic(t('chrome.menu.edit')), focusInput);
}

/** Where a double click was, when the picture it is on had not been picked yet: it is opened in the image editor once it is. */
let pendingPictureEdit: { page: number; x: number; y: number } | null = null;

/** Whether a point of a page is on the selected picture. */
const onSelectedPicture = (page: number, x: number, y: number): boolean => !!session.selectedPicture && session.selectedPicture.page === page && x >= session.selectedPicture.x && x <= session.selectedPicture.x + session.selectedPicture.width && y >= session.selectedPicture.y && y <= session.selectedPicture.y + session.selectedPicture.height;
let blinkTimer = 0;

/** The selection as HTML, once the layout worker has written it (it follows a moment after the selection settles). */
let selectionHtml: { text: string; html: string } | null = null;
function selectedHtml(): string | undefined {
  return selectionHtml && selectionHtml.text === selectionKey(session.selection) ? selectionHtml.html : undefined;
}

/** A selection the session has taken (`DocumentSession.takeSelection`): what shows it and what waited for it follow. */
function showSelection(update: SelectionUpdate): void {
  selectionHandles.update(update.rects, byFinger && !!update.at && !textView.active);
  showComments(update);
  liveCard.caretIn(update.live?.source ?? null, caretLineOnScreen());
  setSelectedPicture(update.picture ?? null);
  // A double click on an equation edits it. The first click's selection can arrive after the double click: only the one
  // that picks the equation counts.
  if (editMathUntil > performance.now() && session.math) {
    editMathUntil = 0;
    chromeHost.perform({ kind: 'insertMath' });
  }
  updateCursor();
  if (update.jumpMissed) showToast(t(update.jumpMissed === 'heading' ? 'a11y.noHeading' : 'a11y.noTable'), 'info');
  if (update.search) findDialog.report(update.search);
  if (update.spell?.menu) {
    if (spellMenuAt?.caret) spellMenuAt = { ...spellMenuAt, ...caretPoint() };
    if (!update.spell.issue && spellMenuAt && !spellMenuAt.hover) textMenu(spellMenuAt, update.spell.word, !!update.spell.table, update.spell.live, update.spell.change);
    else showSpellMenu(update.spell.issue, spellMenuAt);
    spellMenuAt = null;
  } else if (update.spell) spellDialog.report(update.spell);
  if (update.stats !== undefined) {
    wordCountDialog.report(update.stats);
    propertiesDialog.reportStats(update.stats);
  }
  if (update.docProperties) propertiesDialog.reportProperties(update.docProperties);
  if (update.heading !== undefined) for (const answer of headingWaiting.splice(0)) answer(update.heading);
  if (update.placeMissed) say(t('vault.link.placeMissing'));
  if (update.documentInfo) for (const answer of documentInfoWaiting.splice(0)) answer(update.documentInfo);
  if (update.footerStats !== undefined) {
    if (update.footerStats?.selection) session.footerSelection = update.footerStats;
    else {
      session.footerWords = update.footerStats;
      if (session.footerWords && !session.footerWords.table && session.loaded) noteWords(session.footerWords.words);
    }
    requestRender();
  } else if (footerShown() || session.docWords) refreshFooterSoon();
  formLayer.update(update.fields ?? null);
  pdfTextLayer.update(update.pdfText ?? null);
  pdfTools.update(update.pdfText ?? null, update.pdfObject ?? null);
  if (update.pdfNotice) showToast(t('chrome.pdfEdit.partialRedaction'), 'info');
  if (update.pdfFontNotice) showToast(t('chrome.pdfEdit.fontSubstituted', { fonts: update.pdfFontNotice.join(', ') }), 'info');
  if (editSent) {
    // Timed to the frame that shows it (the render asked for above runs first), from the oldest keystroke not yet answered.
    const sent = editSent;
    const { workerMs: worker, spellMs: spell, waited } = update;
    const answered = performance.now() - sent;
    // The worker had answered at `postedAt`: what the page was busy with until it took the answer up.
    const arrived = clock();
    const page = update.postedAt ? { ms: Math.max(0, arrived - update.postedAt), behind: pageTasksWithin(update.postedAt, arrived) } : undefined;
    editSent = 0;
    requestAnimationFrame(() => {
      const at = performance.now();
      editTimes.record({ at, total: at - sent, worker, spell, waited, answered, page });
      if (debugFlags().edit) updateDebug();
    });
  }
  // Copy and cut read the selected text from `selection` (see the clipboard handlers). The textarea is empty, or in Screen Reader Mode holds the text around the caret.
  const caretPage = update.focus ? session.pages.findIndex((page) => page.id === update.focus!.page) : -1;
  screenReader.selection(update, caretPage >= 0 ? { index: caretPage, count: session.pages.length } : null);
  caretOn = true;
  clearInterval(blinkTimer);
  // A caret that does not blink (Tools › Options, or the system asks for reduced motion) stays on.
  if (update.caret && caretBlinks()) {
    blinkTimer = window.setInterval(() => {
      // An unfocused editor draws no caret, so there's nothing to redraw (focus redraws).
      if (document.activeElement !== input || !document.hasFocus()) return;
      caretOn = !caretOn;
      requestCaretRender();
    }, CARET_BLINK_MS);
  }
  session.view.focusBand = focusing() ? (update.band ?? null) : null;
  outlinePanel.setCaret(update.at ? update.at.focus[0] : null);
  if (session.view.outlineJump !== null && update.focus && update.at?.focus[0] === session.view.outlineJump) {
    // A heading chosen in the outline: it goes near the top of the window, with what follows it below.
    session.view.outlineJump = null;
    const page = session.pagesById.get(update.focus.page);
    if (page) session.view.camera.y = page.y + update.focus.y - (session.view.height / 6) / (session.view.camera.zoom * CSS_PX_PER_POINT);
  } else if (update.reveal && update.focus) reveal(update.focus);
  requestRender();
}

/** The window point just under the caret (where a card over the document opens), or null when there is no caret. */
function caretOnScreen(): { clientX: number; clientY: number } | null {
  const caret = session.selection.caret;
  const page = caret && session.pagesById.get(caret.page);
  if (!caret || !page) return null;
  const rect = session.surface.getBoundingClientRect();
  const scale = session.view.camera.zoom * CSS_PX_PER_POINT;
  return { clientX: rect.left + (page.x + caret.x - session.view.camera.x) * scale, clientY: rect.top + (page.y + caret.y + caret.height - session.view.camera.y) * scale - 14 };
}

/** The caret's line in the window: its left, top and bottom (null when there is no caret). */
function caretLineOnScreen(): { clientX: number; top: number; bottom: number } | null {
  const caret = session.selection.caret;
  const page = caret && session.pagesById.get(caret.page);
  if (!caret || !page) return null;
  const rect = session.surface.getBoundingClientRect();
  const scale = session.view.camera.zoom * CSS_PX_PER_POINT;
  const top = rect.top + (page.y + caret.y - session.view.camera.y) * scale;
  return { clientX: rect.left + (page.x + caret.x - session.view.camera.x) * scale, top, bottom: top + caret.height * scale };
}

// Tools › Options › Accessibility, or the system's colors or motion preference, changed: the caret and pages are drawn again,
// and the thumbnails too when the system's contrast colors came or went.
let drawnForced = JSON.stringify(forcedColors());
onAccessibilityChange(() => {
  const nowForced = JSON.stringify(forcedColors());
  if (nowForced !== drawnForced) {
    drawnForced = nowForced;
    pagesPanel.recolor();
  }
  for (const s of sessions()) s.selection.setCaretWidth(caretPoints());
  if (!caretBlinks()) {
    clearInterval(blinkTimer);
    caretOn = true;
  }
  requestRender();
});

/** Scrolls so a caret (page-relative) is in view, with a margin. */
function reveal(caret: NonNullable<SelectionUpdate['focus']>): void {
  const page = session.pagesById.get(caret.page);
  // Typewriter scrolling: the line being written stays where the person chose (the middle, a third down or near the top).
  if (page) session.view.reveal(page, caret, typewriting() && typewriterFraction(flowOptions().typewriterAt), flowOptions().typewriterCaret);
}

/** Commands that change a PDF's annotations (on its own pages, nothing else changes). */
const ANNOTATION_EDITS = new Set<WireCommand['kind']>(['annotate', 'delete', 'undo', 'redo', 'setFields', 'pdfText', 'pdfStyle', 'pdfMoveText', 'pdfMove', 'pdfShape', 'pdfAddShape', 'pdfAddImage', 'pdfAddText', 'pdfPageOp']);

/** Commands the app sends by itself as a document opens (spelling, word counts): they say nothing about the user having touched it. */
const BACKGROUND_COMMANDS = new Set<WireCommand['kind']>(['spellCheck', 'spellIgnored', 'spellWords', 'countWords', 'getProperties', 'getDocumentInfo', 'getHeading', 'autoFormat', 'autoCorrect', 'liveOwner']);

onAutoFormat((on) => session.channel.command({ kind: 'autoFormat', on }));
onAutoCorrect(() => session.channel.command({ kind: 'autoCorrect', options: autoCorrectOptions(), replacements: autoCorrectReplacements() }));
/** Commands the user caused so far: the saved caret and selection are only put back if there have been none since the document opened. */
let commandsSent = 0;
/** `commandsSent` when the document being opened was asked for. */
let commandsAtOpen = 0;

function send(command: WireCommand, s: DocumentSession = session): void {
  // A drawing in the document is being edited: the document waits.
  if (s.embeddedDrawing) return;
  if (!BACKGROUND_COMMANDS.has(command.kind)) commandsSent++;
  if (command.kind !== 'move' && command.kind !== 'pointer' && command.kind !== 'select' && command.kind !== 'selectAll' && command.kind !== 'find' && command.kind !== 'spellNext' && command.kind !== 'spellWords' && command.kind !== 'spellIgnored' && command.kind !== 'spellCheck' && command.kind !== 'autoFormat' && command.kind !== 'autoCorrect' && command.kind !== 'spellAt' && command.kind !== 'countWords' && command.kind !== 'getProperties' && command.kind !== 'selectWord') {
    editSent ||= performance.now();
    editsSent++;
    if (FORMATS[s.doc.kind].editable || (s.annotating && ANNOTATION_EDITS.has(command.kind))) documentEdited(s);
  }
  s.channel.command(command);
}

// On Android the web view raises the keyboard for a focused text input as soon as it is touched anywhere (even the menu button), and
// any focus made in a tap or click handler raises it too. So there, the document's input is focused only by a tap on the document
// (`focusByTap`): not when a document opens, nor when a dialog or menu hands the focus back.
const ANDROID = /Android/i.test(navigator.userAgent);
let focusAllowed = !ANDROID;

function focusByTap(): void {
  const before = focusAllowed;
  focusAllowed = true;
  try {
    focusInput();
  } finally {
    focusAllowed = before;
  }
}

function focusInput(): void {
  if (!focusAllowed || session.doc.none) return;
  if (textView.active) return textEngine.focus();
  if (sheetView.active) return sheetEngine.focus();
  if (mediaView.active) return mediaEngine.focus();
  if (slidesView.active) return slidesEngine.focus();
  focusTextInput(input);
}

// --- Rendering -------------------------------------------------------------------------

let frameQueued = false;
/** Everything that asked for the queued frame was only the caret blinking. */
let frameCaretOnly = true;

function requestRender(): void {
  frameCaretOnly = false;
  queueFrame();
}

/** A redraw for the caret blinking alone (left out of the debug frame stats). */
function requestCaretRender(): void {
  queueFrame();
}

/** Keeps the view over what the open document shows: each editor has its own bounds. */
function clampView(s: DocumentSession = session): void {
  const width = s.view.width;
  const height = s.view.height;
  // A big text file and a workbook run from their top-left corner however short or narrow they are.
  if ((s.editors.text ?? textView).active) s.view.camera.clampToStart((s.editors.text ?? textView).bounds(), width, height);
  else if (mediaView.active) return;
  else if ((s.editors.sheet ?? sheetView).active) s.view.camera.clampToStart((s.editors.sheet ?? sheetView).bounds(), width, height);
  else if ((s.editors.slides ?? slidesView).active) s.view.camera.clamp((s.editors.slides ?? slidesView).bounds(), width, height, 48);
  else {
    // Flow view: the column is centred and never scrolls sideways (a zoom only scales it until the window is narrower than the column),
    // and the text starts at the top of the view however short it is (with typewriter scrolling it may come down to the typewriter line; Camera.clampFlow).
    if (renderer.flat) {
      if (s.view.pendingView) s.view.camera.x = s.view.bounds.x + s.view.bounds.width / 2 - width / (s.view.camera.zoom * CSS_PX_PER_POINT) / 2;
      // typewriter scrolling brings the first and last lines to its line too, and with the caret kept still across, any point of the column to the middle
      else s.view.camera.clampFlow(s.view.bounds, width, height, s.view.camera.scrollPastEnd, typewriting(s) && typewriterFraction(flowOptions().typewriterAt), undefined, flowOptions().typewriterCaret);
    } else if (!s.view.pendingView) {
      // A restored position may lie past the pages that have arrived so far. A document's pages start at the top of the view however
      // few they are; a picture or a drawing is centred.
      s.view.camera.clamp(s.view.bounds, width, height, undefined, undefined, !isPicture(s) && !isDrawing(s) && !s.view.grid);
    }
  }
}

// A selecting drag that reaches an edge of the view scrolls it, in every editor (see ui/edgeScroll.ts).
scrollDragsAtEdges(session.surface, {
  scroll(dx, dy) {
    const x = session.view.camera.x;
    const y = session.view.camera.y;
    session.view.camera.panBy(dx, dy);
    clampView();
    if (session.view.camera.x !== x || session.view.camera.y !== y) {
      session.view.userMoved = true;
      requestRender();
    }
  },
  selecting() {
    if (!session.loaded || mediaView.active) return false;
    if (vector?.editor.active) return vector.editor.isSelecting;
    if (drawLayer.active) return drawLayer.isSelecting;
    if (sheetView.active) return sheetView.isSelecting;
    if (slidesView.active) return slidesView.isSelecting;
    // A big text file scrolls its own selection past the edges (textEditor/view.ts).
    if (textView.active) return false;
    return selecting && !pressed?.grab;
  },
});

function queueFrame(): void {
  if (frameQueued) return;
  frameQueued = true;
  requestAnimationFrame(render);
}

const frames = new FrameMonitor();
let lastStats: FrameStats | null = null;
let lightTimer = 0;

/** Lights the render light for a moment: a frame itself is too brief to see. */
function flashRenderLight(): void {
  renderLight.classList.add('on');
  clearTimeout(lightTimer);
  lightTimer = window.setTimeout(() => renderLight.classList.remove('on'), 80);
}

type DebugRow = [label: string, value: string];

/** Fills a debug panel with label/value pairs (laid out in aligned columns by the CSS). */
function setDebugRows(el: HTMLElement, rows: DebugRow[]): void {
  el.replaceChildren(
    ...rows.flatMap(([label, value]) => {
      const k = document.createElement('span');
      k.textContent = label;
      const v = document.createElement('span');
      v.textContent = value;
      return [k, v];
    }),
  );
}

/** A debug panel (a heading over label/value pairs). `list`: one pair per row, for long values. */
function debugPanel(title: string, rows: DebugRow[], list = false): HTMLElement {
  const panel = document.createElement('section');
  panel.className = list ? 'debug-panel debug-list' : 'debug-panel';
  const heading = document.createElement('h2');
  heading.textContent = title;
  const stats = document.createElement('div');
  stats.className = 'debug-stats';
  setDebugRows(stats, rows);
  panel.append(heading, stats);
  return panel;
}

const ms = (n: number, digits = 0) => `${n.toFixed(digits)} ms`;

/** The debug panels: render information, then the document's status in parts (View > Debug). */
function updateDebug(): void {
  const flags = debugFlags();
  const panels: HTMLElement[] = [];
  if (flags.status) {
    panels.push(debugPanel('Document', [['status', status], ...(loadTimes ? ([['pages', loadTimes.pages.toLocaleString()], ['glyphs', loadTimes.glyphs.toLocaleString()]] as DebugRow[]) : [])], true));
  }
  if (flags.load && loadTimes) {
    const times = loadTimes;
    panels.splice(
      flags.status ? 1 : 0,
      0,
      debugPanel('Load', [
        ['first page', ms(times.firstPage)],
        ['all', ms(times.total)],
        ['read', ms(times.read)],
        ['embeds', ms(times.embeds)],
        ['room', ms(times.room)],
        ['fonts', ms(times.fonts)],
        ['body', ms(times.body)],
        ['headers', ms(times.headers)],
      ]),
    );
  }
  const edits = flags.edit ? editTimes.summary(performance.now()) : null;
  if (edits) {
    const worst = describeEdit(edits.worst);
    panels.push(
      debugPanel('Edit', [
        ['last', ms(edits.last.total, 1)],
        ['worst', ms(edits.worst.total, 1)],
        ['  waited', worst.waited],
        ['  worker', worst.worker],
        ['  page busy', worst.page],
        ['  drawing', worst.draw],
        [`> ${SLOW_EDIT_MS} ms`, `${edits.slow} of ${edits.count}`],
      ]),
    );
  }
  statusPanelsEl.replaceChildren(...panels);
  const rows: DebugRow[] = [];
  if (flags.pages && lastStats) {
    rows.push(
      ['pages', `${lastStats.visiblePages}/${lastStats.pages.toLocaleString()}`],
      ['glyphs', lastStats.glyphs.toLocaleString()],
      ['draws', String(lastStats.drawCalls)],
    );
  }
  if (flags.cpu) rows.push(['cpu', `${frames.cpuMs.toFixed(2)} ms`]);
  if (flags.fps) rows.push(['fps', String(Math.round(frames.rate))]);
  if (flags.frameTimes) {
    rows.push(['slowest', `${frames.maxCpuMs.toFixed(1)} ms`], ['gap', `${frames.maxGapMs.toFixed(0)} ms`], ['dropped', String(frames.dropped)]);
  }
  setDebugRows(renderStatsEl, rows);
  renderLight.hidden = !flags.fps;
  renderInfoEl.hidden = !rows.length && !flags.fps;
}

onDebugFlagsChange(updateDebug);
// Edit times names what the page was doing when an answer was held up; only while it is shown.
followPageTasks(debugFlags().edit);
onDebugFlagsChange(() => followPageTasks(debugFlags().edit));
// The AI switch (chat/enabled.ts): chats show as chats, or as the notes they are. The menus and panes look again on their own.
{
  let aiWas = debugFlags().ai;
  onDebugFlagsChange(() => {
    if (debugFlags().ai === aiWas) return;
    aiWas = debugFlags().ai;
    updateRelay();
    if (aiWas) void checkConversations();
    library.redraw();
    requestRender();
  });
}
onThemeChange(requestRender);
renderInfoEl.addEventListener('click', () => {
  frames.clear();
  updateDebug();
});

function render(): void {
  pageTask('drawing');
  frameQueued = false;
  const caretOnly = frameCaretOnly;
  frameCaretOnly = true;
  const start = performance.now();
  // The whole canvas to the desk first: each document pane then clears and draws only its own rectangle.
  gl!.disable(gl!.SCISSOR_TEST);
  gl!.viewport(0, 0, canvas.width, canvas.height);
  const [deskR, deskG, deskB] = deskColor();
  gl!.clearColor(deskR, deskG, deskB, 1);
  gl!.clear(gl!.COLOR_BUFFER_BIT);
  // Every document pane on the screen, each in its own rectangle; the stats are the active one's.
  for (const s of sessions()) {
    const drawn = drawView(s);
    if (s === activeSession()) lastStats = drawn;
  }
  const end = performance.now();
  // The caret blinks on an idle document; counting that would make idle read as a steady frame rate.
  if (!caretOnly) {
    frames.record(end, end - start);
    if (debugFlags().fps) flashRenderLight();
  }
  const active = activeSession();
  followChangedSince();
  chrome.update({
    documentName: active.doc.name,
    nothingOpen: !!active.doc.none,
    people: active.doc.room?.people.some((p) => !p.me) ? active.doc.room.people.filter((p) => !p.me) : NO_PEOPLE,
    renamable: renamable(),
    unread: activeUnread(),
    kind: textView.active ? 'largetext' : active.embeddedDrawing ? 'svg' : active.doc.kind,
    pictureSelected: !textView.active && !sheetView.active && !slidesView.active && !!active.selectedPicture,
    zoom: active.view.camera.zoom * pictureZoomScale(active),
    pagesPanel: paneOpen('pages'),
    filesPanel: paneOpen('files'),
    chatPanel: paneOpen(CHAT_PANE),
    chatsPanel: paneOpen(CHATS_PANE),
    footer: footerShown(),
    toolbars: toolbarsShown(),
    rulerVisible: rulerOn,
    collapsePages,
    format: sheetView.active ? sheetView.formatState() : slidesView.active ? slidesView.formatState() : active.selectionFormat,
    ...editingState(),
    formMode: active.annotating ? active.formMode : null,
    painting: active.painting,
    draw: { ...drawStyle, tool: drawLayer.tool, hasSelection: drawLayer.selection.length > 0, layers: paneOpen('layers'), frames: paneOpen('frames'), playing: workingFrame() === null, frameCount: framesPanel.count, frame: Math.min(gifFrames.picked, Math.max(0, framesPanel.count - 1)) },
    vector: vector ? vector.state(paneOpen('layers')) : { ...DEFAULT_STATE.vector, layers: paneOpen('layers') },
    media: mediaState(),
    slidesMaster: slidesView.active && slidesView.masterView,
    inTable: active.inTable,
    formattingMarks,
    markdownSource: active.markdownSource !== null,
    htmlView: htmlViewNow(),
    viewMode: active.view.grid ? 'grid' : active.view.mode,
  });
  placeOverlays(session);
  for (const other of sessions()) {
    if (other === session) continue;
    other.editors.draw?.position();
    other.editors.vector?.position(false);
    other.editors.form?.position();
    other.editors.pdfText?.position();
    other.editors.pdfTools?.position();
  }
  // A pane's having something to show may have changed (Pages for a document with pages, Layers for a picture).
  paneSystem?.refresh();
  syncCovered();
  commentsPanel.position();
  placeCommentConnector();
  syncPagesPanel();
  syncOutlinePanel();
  updateFooter();
  updateRuler();
  const layersShown = paneShowing('layers');
  pictureLayers.setVisible(layersShown && isPicture() && session.loaded);
  syncFrames();
  vector?.position(layersShown);
  // The layers panel takes room from the view: a drawing still fitted to the window is fitted again.
  if (layersShown !== layersWereShown) {
    layersWereShown = layersShown;
    if ((isDrawing() || isPicture()) && session.loaded && !session.view.userMoved) placeCamera();
  }
  updateDebug();
}

/** The one renderer draws `s`'s pictures from here on: those of the pane drawn before have the same names, but are other pictures. */
function drawPicturesOf(s: DocumentSession): void {
  renderer.images = s.images;
  if (s.images) s.images.pixelGrid = isPicture(s);
}

/**
 * Draws a session's view of its document (the app's frame, `render`, calls it for the session shown): what tells the worker about
 * the view (Flow's width, focus mode), then the pages, or the editor that holds the document. Says what was drawn.
 */
function drawView(session: DocumentSession): FrameStats {
  // Where the view is on the canvas (its surface's place under the panes), in device pixels: a pane not on the screen draws nothing.
  const box = session.surface.getBoundingClientRect();
  if (!box.width || !box.height) return { pages: 0, visiblePages: 0, glyphs: 0, drawCalls: 0 };
  const under = canvas.getBoundingClientRect();
  const dpr = session.view.camera.dpr;
  const at: PaneOrigin = { x: Math.round((box.left - under.left) * dpr), y: Math.round((box.top - under.top) * dpr), canvasHeight: canvas.height };
  // Only the active pane has the keyboard, so only it shows a caret.
  const caretVisible = caretOn && document.activeElement === input && document.hasFocus() && session === activeSession();
  let stats: FrameStats;
  syncReflow(false, session);
  syncFocus(session);
  // The renderer is the app's: what it draws with is the session's, given on each draw.
  drawPicturesOf(session);
  renderer.blanks = session.view.gridState.blanks;
  renderer.focusBand = session.view.focusBand;
  renderer.flat = reflowing(session);
  // A lone page has no seam to hide: it keeps its shadow like any page.
  renderer.joined = pagesJoined(session) && session.pages.length > 1;
  const text = session.editors.text;
  if (text?.active) {
    // A big text file: its own bounds, from the top-left corner however short or narrow it is, and drawn by the large-text editor.
    clampView(session);
    const frame = text.draw(pagesDark(), caretOn && document.hasFocus(), forcedColors(), at);
    stats = { pages: frame?.chunks ?? 0, visiblePages: frame?.chunks ?? 0, glyphs: frame?.glyphs ?? 0, drawCalls: frame?.drawCalls ?? 0 };
  } else if (session.editors.media?.active) {
    // Audio or video: the viewer covers the document area with its own elements; nothing is drawn under it.
    stats = { pages: 0, visiblePages: 0, glyphs: 0, drawCalls: 0 };
  } else if (session.editors.sheet?.active) {
    // A workbook: drawn by the spreadsheet editor, from the top-left of its cells.
    clampView(session);
    session.editors.sheet.draw(pagesDark(), forcedColors(), at);
    stats = { pages: 0, visiblePages: 0, glyphs: 0, drawCalls: 0 };
  } else if (session.editors.slides?.active) {
    // A deck: the desk is cleared, and the slides editor paints its slides over it on a canvas of its own.
    const slides = session.editors.slides;
    clampView(session);
    renderer.render(session.view.camera, [], undefined, false, pagesDark(), at);
    slides.draw(pagesDark());
    stats = { pages: slides.slideCount(), visiblePages: 0, glyphs: 0, drawCalls: 0 };
  } else {
    clampView(session);
    renderer.forced = forcedColors();
    // The pages in view and a screen either side keep their glyphs unpacked, or get them back, and are where squiggles are found.
    const range = reach(session);
    session.shelf.keep(session.pages.slice(range.from, range.to));
    session.channel.view(range.from, range.to);
    stats = renderer.render(session.view.camera, session.pages, session.selection, caretVisible, pagesDark(), at);
    if (session.selection.fading) requestRender();
  }
  return stats;
}

/** Puts what is laid over a session's view where its pages now are (form fields, the PDF tools, handles, frames), and the textarea at its caret. */
function placeOverlays(session: DocumentSession): void {
  formLayer.position();
  pdfTextLayer.position();
  pdfTools.position();
  pointerLayer.position();
  selectionHandles.position();
  pictureFrame.position();
  cropLayer.position();
  drawLayer.position();
  commentMarkers.attach(session.viewport);
  commentMarkers.position();
  screenReader.render({ x: session.view.camera.x, y: session.view.camera.y, scale: session.view.camera.zoom * CSS_PX_PER_POINT, width: session.view.width, height: session.view.height }, textView.active ? [] : session.pages);
  // Keep the (invisible) input at the caret, so IME candidate windows appear next to it.
  const caret = session.selection.caret;
  const page = caret && session.pagesById.get(caret.page);
  if (caret && page) {
    const scale = session.view.camera.zoom * CSS_PX_PER_POINT;
    input.style.left = `${(page.x + caret.x - session.view.camera.x) * scale}px`;
    input.style.top = `${(page.y + caret.y - session.view.camera.y) * scale}px`;
    input.style.height = `${caret.height * scale}px`;
  }
}

let lastCanvasHeight = 0;

// The on-screen keyboard. Chrome shrinks the page for it (see the viewport meta in index.html); iOS
// Safari doesn't: it covers the bottom of the page and scrolls the page to show the focused field.
// So the app is sized to the visible part of the window (the CSS variable), and kept from scrolling.
const visual = window.visualViewport;
if (visual) {
  const fitVisual = () => {
    const covered = window.innerHeight - visual.height > 1;
    document.documentElement.style.setProperty('--app-height', covered ? `${visual.height}px` : '100%');
    // Where the keyboard starts, for the sheets and bars fixed to the bottom of the page (iOS leaves them under it).
    document.documentElement.style.setProperty('--keyboard-inset', covered ? `${Math.max(0, window.innerHeight - visual.height - visual.offsetTop)}px` : '0px');
    // The home indicator is under the keyboard, so there is nothing at the bottom to keep clear of (see style.css).
    if (covered) document.documentElement.style.setProperty('--safe-bottom', '0px');
    else document.documentElement.style.removeProperty('--safe-bottom');
    if (covered && (window.scrollY || visual.offsetTop)) window.scrollTo(0, 0);
  };
  visual.addEventListener('resize', fitVisual);
  visual.addEventListener('scroll', fitVisual);
}

/** Sizes a view's camera from its surface's size (`entry`), in exact device pixels. */
function sizeCamera(camera: Camera, entry: ResizeObserverEntry): void {
  const box = entry.devicePixelContentBoxSize?.[0];
  const cssWidth = entry.contentRect.width || 1;
  camera.width = box ? box.inlineSize : Math.round(cssWidth * (window.devicePixelRatio || 1));
  camera.height = box ? box.blockSize : Math.round(entry.contentRect.height * (window.devicePixelRatio || 1));
  // Derive the ratio from the backing store we actually got, so document scale always matches it.
  camera.dpr = camera.width / cssWidth;
}

// Size the canvas (the workspace's, under every pane) in exact device pixels so glyph edges aren't resampled by the compositor.
new ResizeObserver(([entry]) => {
  const box = entry.devicePixelContentBoxSize?.[0];
  canvas.width = box ? box.inlineSize : Math.round((entry.contentRect.width || 1) * (window.devicePixelRatio || 1));
  canvas.height = box ? box.blockSize : Math.round((entry.contentRect.height || 1) * (window.devicePixelRatio || 1));
  // Resizing clears the canvas to (opaque) black: draw now, before this frame is painted, or that black shows for a frame.
  frameCaretOnly = false;
  render();
}).observe(canvas);
// The view's size is its surface's (the document pane's viewport), in device pixels.
new ResizeObserver(([entry]) => {
  const session = sessionOfSurface(entry.target) ?? firstSession();
  sizeCamera(session.view.camera, entry);
  if ((session.view.grid || wordView()) && !session.view.userMoved && session.pages.length) placeCamera();
  // The on-screen keyboard came up over the caret: scroll it back into view.
  if (session.view.camera.height < lastCanvasHeight && document.activeElement === input && session.selection.caret) reveal(session.selection.caret);
  lastCanvasHeight = session.view.camera.height;
  frameCaretOnly = false;
  render();
}).observe(session.surface);

window.addEventListener('focus', requestRender);
window.addEventListener('blur', requestRender);
input.addEventListener('blur', requestRender);

// --- Pointer ---------------------------------------------------------------------------

/** The page under (or nearest to) a CSS point, and the point in its coordinates. */
function pageAt(cssX: number, cssY: number, s: DocumentSession = session): { page: GpuPage; x: number; y: number } | null {
  return s.view.pageAt(s.pages, cssX, cssY);
}

/** Clicks in quick succession at one spot (pointer events don't count them). A finger can't come down on the same spot twice, so taps count from further apart. */
const MULTI_CLICK_MS = 500;
const MULTI_CLICK_PX = 4;
const MULTI_TAP_PX = 24;
/** How far from where two pages meet (CSS pixels) a double click still counts as between them. */
const SEAM_PX = 4;
let lastClick = { time: 0, x: 0, y: 0, count: 0 };

/** Whether a canvas point is between two pages (Print layout), where a double click hides or shows the space between them. */
function seamAt(cssX: number, cssY: number): boolean {
  if (!wordView()) return false;
  const point = session.view.camera.toDocument(cssX, cssY);
  return onSeam(session.pages, point.x, point.y, SEAM_PX / (session.view.camera.zoom * CSS_PX_PER_POINT));
}

/** Whether a press would be the next click of the clicks before it. */
function followsClick(e: Press): boolean {
  const slop = e.touch ? MULTI_TAP_PX : MULTI_CLICK_PX;
  return Math.abs(e.clientX - lastClick.x) <= slop && Math.abs(e.clientY - lastClick.y) <= slop && e.timeStamp - lastClick.time < MULTI_CLICK_MS;
}

function clickCount(e: Press): number {
  const count = followsClick(e) ? lastClick.count + 1 : 1;
  lastClick = { time: e.timeStamp, x: e.clientX, y: e.clientY, count };
  return count;
}

let pan: { x: number; y: number } | null = null;
let selecting = false;
/** Latest drag position, sent once per frame. */
let pendingDrag: { x: number; y: number } | null = null;

/**
 * The parts of a pointer event a press needs, so a touch tap can replay the press it held back. A finger's press (`touch`) puts
 * the caret at the end of the word it lands in; `word` selects that word (a long press).
 */
type Press = Pick<PointerEvent, 'offsetX' | 'offsetY' | 'clientX' | 'clientY' | 'timeStamp' | 'shiftKey' | 'metaKey' | 'ctrlKey'> & { touch?: boolean; word?: boolean };

function press(e: Press): void {
  focusByTap();
  // Putting the caret down is what shows the phone's typing bar (see Chrome.trackTyping).
  document.dispatchEvent(new Event('wm-caret'));
  if (textView.active) {
    textView.press(e.offsetX, e.offsetY, e.shiftKey, e.word ? 2 : clickCount(e));
    return;
  }
  if (sheetView.active) {
    sheetView.press(e.offsetX, e.offsetY, e.shiftKey, clickCount(e), e.metaKey || e.ctrlKey);
    return;
  }
  if (slidesView.active) {
    slidesView.press(e.offsetX, e.offsetY, e.shiftKey, clickCount(e), e.metaKey || e.ctrlKey);
    return;
  }
  // A double click between two pages hides the space between them, or shows it again.
  let counted: number | undefined;
  if (!e.word && seamAt(e.offsetX, e.offsetY)) {
    counted = clickCount(e);
    if (counted === 2) {
      lastClick.count = 0;
      return void toggleCollapsePages();
    }
  }
  const hit = pageAt(e.offsetX, e.offsetY);
  // Editing a PDF: a click picks the text under it to edit there (or, over nothing, puts the text down).
  if (session.annotating && session.formMode === 'edit') {
    if (hit) {
      pdfTextLayer.expectClick(e.clientX, e.clientY);
      send({ kind: 'pdfPick', page: hit.page.id, x: hit.x, y: hit.y });
    } else if (pdfTextLayer.active) send({ kind: 'pdfPutDown' });
    return;
  }
  if (!hit) return;
  // The link is read where the pointer is, before the click moves the caret: with Markdown at the caret on, the caret's paragraph turns into its source and the link is no longer there to find.
  if (e.metaKey || e.ctrlKey) void session.channel.linkAt(hit.page.id, hit.x, hit.y).then((found) => found.url && followLink(found.url, found.embed));
  // A press on a task item's check box only toggles it: no selection, drag or double click (the worker toggles it on a plain click).
  if (overCheckbox && FORMATS[session.doc.kind].editable) {
    lastClick.count = 0;
    send({ kind: 'pointer', page: hit.page.id, x: hit.x, y: hit.y });
    selecting = false;
    pressed = null;
    pictureDrag = null;
    waitingDrag = null;
    return;
  }
  const clicks = e.word ? 1 : (counted ?? clickCount(e));
  // A double click on a vector drawing in the text edits the drawing.
  if (clicks === 2 && !session.embeddedDrawing && FORMATS[session.doc.kind].editable && !isDrawing()) {
    const image = hit.page.images.find((i) => i.svg && hit.x >= i.x && hit.x <= i.x + i.width && hit.y >= i.y && hit.y <= i.y + i.height);
    // A drawing embedded from another document is saved into that document, and this one reopened: that takes it out of a room.
    // The presses inside the drawing don't reach this count, so the run of clicks ends here: a double click soon after leaving it is a double click again.
    if (image?.svg && !(image.embed !== undefined && sharedLive())) {
      lastClick.count = 0;
      return void editEmbeddedDrawing(hit.page.id, image.svg, image.embed);
    }
  }
  // ...and on a picture, in the image editor: the click before it selected the picture.
  if (clicks === 2 && FORMATS[session.doc.kind].editable) {
    if (session.selectedPicture && !session.selectedPicture.svg && onSelectedPicture(hit.page.id, hit.x, hit.y)) return void editPicture(session.selectedPicture);
    if (awaitingSelection) pendingPictureEdit = { page: hit.page.id, x: hit.x, y: hit.y };
  }
  const unit = e.word || clicks === 2 ? 'word' : clicks >= 3 ? 'paragraph' : 'character';
  editMathUntil = clicks === 2 ? performance.now() + 1000 : 0; // any other press ends the double click's wait
  const extend = e.shiftKey && unit === 'character';
  send({ kind: 'pointer', page: hit.page.id, x: hit.x, y: hit.y, extend, unit, snap: e.touch && unit === 'character' && !extend });
  awaitingSelection = true;
  selecting = unit === 'character';
  // Whether this press landed on a picture is known once the worker answers: until then a drag waits.
  pressed = selecting && !e.shiftKey ? { page: hit.page.id, x: hit.x, y: hit.y, clientX: e.clientX, clientY: e.clientY, settled: false, grab: false } : null;
  pictureDrag = null;
  waitingDrag = null;
}

/** The press that is still down: where it was, and, once the worker has answered it, whether it took hold of a picture (a drag then moves the picture instead of selecting text). */
let pressed: { page: number; x: number; y: number; clientX: number; clientY: number; settled: boolean; grab: boolean } | null = null;
/** A selecting drag that came before the worker said what the press hit. */
let waitingDrag: { x: number; y: number } | null = null;
/** A picture being dragged: how far the pointer has gone (CSS pixels). */
let pictureDrag: { dx: number; dy: number } | null = null;
const PICTURE_DRAG_SLOP_PX = 4;

function settlePress(): void {
  const down = pressed;
  if (!down) return;
  down.settled = true;
  down.grab = onSelectedPicture(down.page, down.x, down.y);
  if (down.grab) {
    selecting = false;
    pendingDrag = null;
    waitingDrag = null;
    return;
  }
  const drag = waitingDrag;
  waitingDrag = null;
  const hit = drag && selecting && pageAt(drag.x, drag.y);
  if (hit) send({ kind: 'pointer', page: hit.page.id, x: hit.x, y: hit.y, extend: true });
}

/** The pointer moved with the button down over a picture: the frame follows it. */
function dragPicture(e: PointerEvent): void {
  const down = pressed;
  if (!down) return;
  const dx = e.clientX - down.clientX;
  const dy = e.clientY - down.clientY;
  if (!pictureDrag && Math.hypot(dx, dy) < PICTURE_DRAG_SLOP_PX) return;
  pictureDrag = { dx, dy };
  pictureFrame.shift(dx, dy);
  session.surface.style.cursor = 'move';
}

/** The button went up: a dragged picture is put where the pointer is. */
function dropPicture(e: PointerEvent): void {
  const dragged = pictureDrag;
  const picture = session.selectedPicture;
  const down = pressed;
  pictureDrag = null;
  pressed = null;
  waitingDrag = null;
  pictureFrame.shift(0, 0);
  if (!dragged || !picture || !down) return;
  const hit = pageAt(e.offsetX, e.offsetY);
  if (!hit) return;
  // A floating picture keeps the grip it was taken by; one in line with the text goes to the text at the pointer.
  const x = picture.floating ? hit.x - (down.x - picture.x) : hit.x;
  const y = picture.floating ? hit.y - (down.y - picture.y) : hit.y;
  send({ kind: 'moveDrawing', page: hit.page.id, x, y });
}

// Touch: one finger drags the page, two pinch and pan it, and a tap (a press that never moved) puts the caret down. A long
// press selects the word under the finger, as does a double tap; either way the finger, still down, then drags the selection.
const TOUCH_SLOP_PX = 8;
const LONG_PRESS_MS = 450;
let longPressTimer = 0;
/** The finger down is selecting text: moving it extends the selection instead of panning. */
let touchSelecting = false;
/** The last selection was made with a finger, so its ends get handles. */
let byFinger = false;
/**
 * A handle the finger took: how far the text at that end is from the finger (CSS pixels), and, until the finger first moves,
 * the other end, which the selection is set to start from then. A finger let go without moving was a tap after all.
 */
let grip: { dx: number; dy: number; anchor: [number, number] | null; tap: Press } | null = null;
/** Where the selecting finger is on the canvas (CSS pixels), for scrolling when it is near the top or bottom; null until it first moves (a long press near an edge doesn't scroll). */
let touchPoint: { x: number; y: number } | null = null;
let edgeFrame = 0;
/** Within this far of the top or bottom of the view (CSS pixels), a selecting finger scrolls the document. */
const EDGE_PX = 48;
const touches = new Map<number, { x: number; y: number }>();
let touchTap: Press | null = null;
/** Two or more fingers were down in this gesture: until every finger is up, nothing in it is a tap. */
let touchMulti = false;
let lastMoveAt = 0;
let pinch: { distance: number; x: number; y: number } | null = null;

function pinchState(): { distance: number; x: number; y: number } {
  const [a, b] = [...touches.values()];
  return { distance: Math.hypot(a.x - b.x, a.y - b.y) || 1, x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
}

/**
 * In a book, a finger that sets off sideways is turning a page, not panning (while the page fits the window's width, so
 * there is nothing to pan to sideways): where it started, and whether it went sideways (null until it has moved).
 */
let bookSwipe: { x: number; y: number; sideways: boolean | null } | null = null;
/** How far a finger goes sideways to turn a page (CSS px). */
const SWIPE_PX = 40;

/** The page fits across the window: a sideways swipe can only mean turning it. */
const pageFitsWidth = (): boolean => !!session.pages.length && session.pages[0].width * session.view.camera.zoom * CSS_PX_PER_POINT <= session.view.width + 1;

/** A tap at the left or right third of a book turns its page back or forward (the middle is an ordinary tap: a link, a selection). */
function bookTapTurn(x: number): 1 | -1 | null {
  // Not in Screen Reader Mode: a screen reader's own taps (VoiceOver's double tap on what it has found) land on the page,
  // and must reach what is there rather than turn it. Swipes, the keys and the reading layer still turn pages.
  if (!isBook() || screenReaderOn()) return null;
  const width = session.view.width;
  return x > width * (2 / 3) ? 1 : x < width / 3 ? -1 : null;
}

// A one-finger drag keeps gliding after release, slowing exponentially (velocity in CSS px per ms).
const FLING_MIN_SPEED = 0.05;
const FLING_DECAY_PER_MS = 0.004;
let flingVelocity = { x: 0, y: 0 };
let flingFrame = 0;

function stopFling(): void {
  cancelAnimationFrame(flingFrame);
  flingFrame = 0;
}

function startFling(): void {
  stopFling();
  let last = performance.now();
  const step = (now: number): void => {
    const dt = Math.min(now - last, 50);
    last = now;
    session.view.camera.panBy(-flingVelocity.x * dt, -flingVelocity.y * dt);
    const decay = Math.exp(-FLING_DECAY_PER_MS * dt);
    flingVelocity = { x: flingVelocity.x * decay, y: flingVelocity.y * decay };
    requestRender();
    flingFrame = Math.hypot(flingVelocity.x, flingVelocity.y) > FLING_MIN_SPEED / 5 ? requestAnimationFrame(step) : 0;
  };
  flingFrame = requestAnimationFrame(step);
}

function touchDown(e: PointerEvent): void {
  stopFling();
  flingVelocity = { x: 0, y: 0 };
  // A first finger starts a new gesture; a finger whose release was never seen must not count as a second one.
  if (e.isPrimary) {
    touches.clear();
    touchMulti = false;
  }
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touches.size > 1) touchMulti = true;
  clearTimeout(longPressTimer);
  if (touchSelecting) return;
  bookSwipe = touches.size === 1 && !touchMulti && isBook() && pageFitsWidth() ? { x: e.clientX, y: e.clientY, sideways: null } : null;
  if (touches.size === 1 && !touchMulti) {
    const tap: Press = { offsetX: e.offsetX, offsetY: e.offsetY, clientX: e.clientX, clientY: e.clientY, timeStamp: e.timeStamp, shiftKey: false, metaKey: false, ctrlKey: false, touch: true };
    const handle = selectionHandles.hit(e.offsetX, e.offsetY);
    if (handle) return grabHandle(handle, tap);
    // The second tap of a double tap selects the word at once, so the finger can go on to drag the selection.
    if (lastClick.count > 0 && followsClick(tap)) return startTouchSelect(tap);
    touchTap = tap;
    longPressTimer = window.setTimeout(() => {
      if (touchTap === tap && touches.size === 1) startTouchSelect({ ...tap, word: true });
    }, LONG_PRESS_MS);
  } else {
    touchTap = null;
    pinch = touches.size === 2 ? pinchState() : null;
  }
}

function startTouchSelect(at: Press): void {
  touchTap = null;
  press(at);
  beginTouchSelect();
}

function beginTouchSelect(): void {
  touchSelecting = true;
  selecting = true;
  touchPoint = null;
  cancelAnimationFrame(edgeFrame);
  edgeFrame = requestAnimationFrame(edgeScroll);
}

/** A finger took a selection handle: dragging it moves that end, the other staying put. */
function grabHandle(which: HandleEnd, tap: Press): void {
  const { offsetX: x, offsetY: y } = tap;
  const at = session.selection.at;
  const point = selectionHandles.point(which);
  if (!at || !point) return;
  const anchorFirst = (at.anchor[0] - at.focus[0] || at.anchor[1] - at.focus[1]) <= 0;
  const [first, last] = anchorFirst ? [at.anchor, at.focus] : [at.focus, at.anchor];
  touchTap = null;
  grip = { dx: point.x - x, dy: point.y - y, anchor: which === 'end' ? first : last, tap };
  beginTouchSelect();
}

/** The selection's end follows the finger. */
function dragTouchSelection(): void {
  if (!touchPoint || textView.active) return;
  if (grip?.anchor) {
    const [paragraph, offset] = grip.anchor;
    grip.anchor = null;
    send({ kind: 'select', paragraph, from: offset, to: offset, quiet: true });
  }
  dragSelection(touchPoint.x + (grip?.dx ?? 0), touchPoint.y + (grip?.dy ?? 0));
}

/** While a finger selects near the top or bottom of the view, the document scrolls, faster the nearer the edge, and the selection goes with it. */
function edgeScroll(): void {
  if (!touchSelecting) return;
  edgeFrame = requestAnimationFrame(edgeScroll);
  if (!touchPoint || grip?.anchor) return;
  const speed = edgeSpeed(touchPoint.y, 0, session.view.height, EDGE_PX);
  if (!speed) return;
  session.view.userMoved = true;
  session.view.camera.panBy(0, speed);
  requestRender();
  dragTouchSelection();
}

function touchMove(e: PointerEvent): void {
  const last = touches.get(e.pointerId);
  if (!last) return;
  const dx = e.clientX - last.x;
  const dy = e.clientY - last.y;
  if (touchTap && Math.hypot(e.clientX - touchTap.clientX, e.clientY - touchTap.clientY) > TOUCH_SLOP_PX) touchTap = null;
  touches.set(e.pointerId, { x: e.clientX, y: e.clientY });
  if (touchSelecting) {
    // A handle only moves once the finger has: a finger's tremble on taking it is not a drag.
    const still = grip?.anchor && Math.hypot(e.clientX - grip.tap.clientX, e.clientY - grip.tap.clientY) <= TOUCH_SLOP_PX;
    if (e.isPrimary && !still) {
      touchPoint = { x: e.offsetX, y: e.offsetY };
      dragTouchSelection();
    }
    return;
  }
  if (bookSwipe && touches.size === 1) {
    const sx = e.clientX - bookSwipe.x;
    const sy = e.clientY - bookSwipe.y;
    if (bookSwipe.sideways === null && Math.hypot(sx, sy) > TOUCH_SLOP_PX) bookSwipe.sideways = Math.abs(sx) > Math.abs(sy) * 1.2;
    // Turning a page: the view stays until the finger lifts.
    if (bookSwipe.sideways) {
      touchTap = null;
      clearTimeout(longPressTimer);
      return;
    }
  } else bookSwipe = null;
  if (touchTap) return;
  session.view.userMoved = true;
  const rect = session.surface.getBoundingClientRect();
  if (pinch && touches.size === 2) {
    const now = pinchState();
    session.view.camera.panBy(pinch.x - now.x, pinch.y - now.y);
    session.view.camera.zoomAt(now.x - rect.left, now.y - rect.top, now.distance / pinch.distance);
    pinch = now;
  } else if (touches.size === 1) {
    session.view.camera.panBy(-dx, -dy);
    // Smoothed, so one jittery sample at release doesn't decide the fling.
    const dt = Math.max(e.timeStamp - lastMoveAt, 1);
    flingVelocity = { x: flingVelocity.x * 0.6 + (dx / dt) * 0.4, y: flingVelocity.y * 0.6 + (dy / dt) * 0.4 };
  }
  lastMoveAt = e.timeStamp;
  requestRender();
}

// iOS follows a tap with a synthesized click, and that click takes the focus off the text input (it blurs whatever is focused when the clicked element can't take focus), which closes the keyboard a moment after it opened. Cancelling `touchend` stops the click. iOS also only opens the keyboard for a focus() made inside a touch event, and `pointerup` doesn't always count, so the tap focuses again here.
let tappedAt = -Infinity;
onSurfaces(
  'touchend',
  (e) => {
    if (performance.now() - tappedAt >= 500) return;
    if (e.cancelable) e.preventDefault();
    focusByTap();
  },
  { passive: false },
);

function touchUp(e: PointerEvent): void {
  touches.delete(e.pointerId);
  clearTimeout(longPressTimer);
  if (touchSelecting) {
    if (touches.size > 0) return;
    touchSelecting = false;
    touchMulti = false;
    const unmoved = grip?.anchor ? grip.tap : null;
    grip = null;
    touchPoint = null;
    cancelAnimationFrame(edgeFrame);
    tappedAt = performance.now();
    endPointer();
    if (unmoved && e.type === 'pointerup') press(unmoved);
    return;
  }
  pinch = touches.size === 2 ? pinchState() : null;
  const swipe = bookSwipe;
  if (touches.size === 0) bookSwipe = null;
  if (swipe?.sideways && touches.size === 0) {
    const sx = e.clientX - swipe.x;
    // Right to left goes on, as a page is turned.
    if (e.type === 'pointerup' && Math.abs(sx) >= SWIPE_PX) turnPage(sx < 0 ? 1 : -1);
    touchTap = null;
    touchMulti = false;
    return;
  }
  const turn = touchTap && !touchMulti && touches.size === 0 && e.type === 'pointerup' ? bookTapTurn(touchTap.offsetX) : null;
  if (turn) {
    touchTap = null;
    touchMulti = false;
    tappedAt = performance.now();
    turnPage(turn);
    return;
  }
  if (touches.size === 0 && !touchTap && e.type === 'pointerup' && e.timeStamp - lastMoveAt < 80 && Math.hypot(flingVelocity.x, flingVelocity.y) > FLING_MIN_SPEED) startFling();
  if (touchTap && !touchMulti && touches.size === 0 && e.type === 'pointerup') {
    tappedAt = performance.now();
    press(touchTap);
  }
  touchTap = null;
  if (touches.size === 0) touchMulti = false;
}

onSurfaces('pointerdown', (e) => {
  session.surface.setPointerCapture(e.pointerId);
  byFinger = e.pointerType === 'touch';
  if (e.pointerType === 'touch') {
    e.preventDefault();
    touchDown(e);
    return;
  }
  if (e.button === 1 || (e.button === 0 && e.altKey)) {
    // Middle button (or Alt+drag) pans.
    pan = { x: e.clientX, y: e.clientY };
    e.preventDefault();
    return;
  }
  if (e.button !== 0) return;
  // Control-click on a Mac is a right click: the contextmenu event follows, and the button's release may never arrive, so it is not the start of a selection.
  if (MAC && e.ctrlKey) {
    session.surface.releasePointerCapture(e.pointerId);
    e.preventDefault();
    return;
  }
  e.preventDefault();
  if (overCheckbox) e.stopPropagation();
  press(e);
});

// Where this user's mouse is, for the other people in the document's room (about 20 times a second).
const POINTER_INTERVAL_MS = 50;
let pointerSentAt = 0;
let pointerTimer = 0;
let pointerAt: { x: number; y: number } | null = null;

function shareEnabled(): boolean {
  return (session.doc.room?.people.length ?? 0) > 1;
}

function sendPointer(): void {
  pointerTimer = 0;
  pointerSentAt = performance.now();
  const at = pointerAt;
  const hit = at && pageAt(at.x, at.y);
  session.channel.pointer(hit ? { page: session.pages.indexOf(hit.page), x: hit.x, y: hit.y } : null);
}

function pointerMoved(x: number, y: number): void {
  if (!shareEnabled()) return;
  pointerAt = { x, y };
  if (pointerTimer) return;
  pointerTimer = window.setTimeout(sendPointer, Math.max(0, POINTER_INTERVAL_MS - (performance.now() - pointerSentAt)));
}

onSurfaces('pointerleave', () => {
  if (!shareEnabled()) return;
  pointerAt = null;
  clearTimeout(pointerTimer);
  sendPointer();
});

// Over a link, a tooltip says how to follow it (a plain click only puts the caret there).
interface Hover {
  /** Canvas coordinates, to find the link; window coordinates, to place the tip. */
  x: number;
  y: number;
  clientX: number;
  clientY: number;
}
let hoverAt: Hover | null = null;
let hoverBusy = false;
let hoverInside = false;
/** The pointer is over a link, and the key that follows links (Cmd on a Mac, else Ctrl) is down: the cursor is a hand. */
let overLink = false;
/** The pointer is over the check box of a task list item: a click changes it. */
let overCheckbox = false;
/** The pointer is over the selected picture: a drag moves it. */
let overPicture = false;
/** The pointer is between two pages: a double click hides or shows the space between them. */
let overSeam = false;
let linkKeyDown = false;
function updateCursor(): void {
  // The vector editor sets the cursor itself, from what is under the pointer: in a drawing of its own, and in one inside a document
  // for as long as the document has it (someone else in the room may delete it).
  if (drawingOpen() && (isDrawing() || embeddedRect())) return;
  // The picture tools do the same.
  if (isPicture() && drawLayer.active) return;
  const seam = pagesJoined() ? SEAM_SHOW_CURSOR : SEAM_HIDE_CURSOR;
  const cursor = session.painting ? 'copy' : overPicture && !selecting && !pan ? 'move' : overSeam && !selecting && !pan ? seam : overCheckbox && !selecting && !pan ? 'pointer' : overLink && linkKeyDown && !selecting && !pan ? 'pointer' : '';
  if (session.surface.style.cursor !== cursor) session.surface.style.cursor = cursor;
}
function linkKeyChanged(e: { metaKey: boolean; ctrlKey: boolean }): void {
  linkKeyDown = MAC ? e.metaKey : e.ctrlKey;
  updateCursor();
}
window.addEventListener('keydown', linkKeyChanged, true);
window.addEventListener('keyup', linkKeyChanged, true);
window.addEventListener('blur', () => linkKeyChanged({ metaKey: false, ctrlKey: false }));
/** The document of the link the form was last opened over. */
let linkIn: OpenDocument | null = null;
/** The form that opens over a link: its text and address to change, or to take the link off. */
const linkPopover = new LinkPopover({
  editable: () => (FORMATS[session.doc.kind].editable || (!!FORMATS[session.doc.kind].sheetEditor && !sheetView.readOnly)) && session.doc.shared?.role !== 'viewer' && !session.annotating,
  // A sheet's link to a place in the workbook (#Sheet2!A1) is followed by the sheet.
  open: (url, embed) => (sheetView.active && url.startsWith('#') ? sheetView.followCellLink(url) : followLink(url, embed)),
  focusEditor: focusInput,
  apply: (target, choice) => {
    // The caret goes into the link (the commands run in order), so the change is to that link.
    const shown = linkIn && sessionShowing(linkIn);
    if (!shown || target.page === undefined || target.x === undefined || target.y === undefined) return;
    send({ kind: 'pointer', page: target.page, x: target.x, y: target.y }, shown);
    send(choice ? { kind: 'setLink', url: choice.url, text: choice.text } : { kind: 'removeLink' }, shown);
    focusInput();
  },
});
for (const type of ['keydown', 'wheel']) window.addEventListener(type, () => linkPopover.hideHover(), true);
/** Opens the link form over the document at a window point, and applies what it comes back with to the selection. */
function editLink(draft: LinkDraft, at: { clientX: number; clientY: number }): void {
  const { doc } = session;
  void linkPopover.edit(draft, at).then((choice) => {
    const shown = sessionShowing(doc);
    if (choice !== undefined && shown) send(choice ? { kind: 'setLink', url: choice.url, text: choice.text } : { kind: 'removeLink' }, shown);
    focusInput();
  });
}
/** The form for the selected picture's alt text, opened at a window point (from the keyboard: under the picture). */
const textPopover = new TextPopover();
function editAltText(at?: { clientX: number; clientY: number }): void {
  const picture = session.selectedPicture;
  if (!picture) return reportError(t('a11y.alt.none'));
  const { doc } = session;
  const page = session.pagesById.get(picture.page);
  const rect = session.surface.getBoundingClientRect();
  const scale = session.view.camera.zoom * CSS_PX_PER_POINT;
  const place = at ?? (page ? { clientX: rect.left + (page.x + picture.x - session.view.camera.x) * scale, clientY: rect.top + (page.y + picture.y + picture.height - session.view.camera.y) * scale - 14 } : { clientX: rect.left + 40, clientY: rect.top + 40 });
  void textPopover.edit({ title: t('a11y.alt.title'), field: t('a11y.alt.field'), label: t('a11y.alt.label'), hint: t('a11y.alt.hint') }, picture.description ?? '', place).then((text) => {
    const shown = sessionShowing(doc);
    if (shown && text !== undefined && text !== (picture.description ?? '')) send({ kind: 'describePicture', text }, shown);
    focusInput();
  });
}
function hoverLink(at: Hover): void {
  hoverAt = at;
  if (hoverBusy) return;
  hoverBusy = true;
  requestAnimationFrame(async () => {
    const asked = hoverAt;
    hoverAt = null;
    const hit = asked && session.loaded ? pageAt(asked.x, asked.y) : null;
    const found = hit ? await session.channel.linkAt(hit.page.id, hit.x, hit.y) : null;
    const url = found?.url ?? null;
    hoverBusy = false;
    overLink = url !== null && hoverInside;
    overCheckbox = !!found?.checkbox && hoverInside;
    updateCursor();
    if (asked && hit && hoverInside && url) linkIn = session.doc;
    if (asked && hit && hoverInside && url) linkPopover.show({ url, text: found!.text, embed: found!.embed, page: hit.page.id, x: hit.x, y: hit.y, clientX: asked.clientX, clientY: asked.clientY });
    else linkPopover.leave();
    const moved = hoverAt as Hover | null; // the pointer may have moved while asking
    if (moved && hoverInside) hoverLink(moved);
  });
}

onSurfaces('pointerleave', () => {
  hoverInside = false;
  hoverAt = null;
  overLink = false;
  overCheckbox = false;
  overPicture = false;
  overSeam = false;
  updateCursor();
  linkPopover.leave();
});

onSurfaces('pointermove', (e) => {
  if (e.pointerType === 'touch') return touchMove(e);
  if (e.buttons === 0) spellHoverMoved(e);
  else spellHoverStop();
  pointerMoved(e.offsetX, e.offsetY);
  hoverInside = true;
  const over = session.selectedPicture ? pageAt(e.offsetX, e.offsetY) : null;
  const overBefore = overPicture;
  overPicture = !!over && onSelectedPicture(over.page.id, over.x, over.y) && !pressed?.grab;
  const seamBefore = overSeam;
  overSeam = e.buttons === 0 && !overPicture && seamAt(e.offsetX, e.offsetY);
  if (overPicture !== overBefore || overSeam !== seamBefore) updateCursor();
  linkKeyChanged(e);
  if (sheetView.active) {
    // A workbook: a drag selects or resizes (or pans, with the middle button); the pointer shows what a press would do.
    if (pan) {
      session.view.userMoved = true;
      session.view.camera.panBy(pan.x - e.clientX, pan.y - e.clientY);
      pan = { x: e.clientX, y: e.clientY };
      requestRender();
    } else if (e.buttons) sheetView.drag(e.offsetX, e.offsetY);
    else session.surface.style.cursor = sheetView.cursorAt(e.offsetX, e.offsetY);
    return;
  }
  if (slidesView.active) {
    // A deck: a drag moves, sizes or turns shapes, or selects text (the middle button pans); the pointer shows what a press would do.
    if (pan) {
      session.view.userMoved = true;
      session.view.camera.panBy(pan.x - e.clientX, pan.y - e.clientY);
      pan = { x: e.clientX, y: e.clientY };
      requestRender();
    } else if (e.buttons) slidesView.drag(e.offsetX, e.offsetY, e.shiftKey);
    else session.surface.style.cursor = slidesView.cursorAt(e.offsetX, e.offsetY);
    return;
  }
  if (textView.active) {
    // A big text file: a drag selects (or pans, with the middle button), and there are no links to hover.
    if (pan) {
      session.view.userMoved = true;
      session.view.camera.panBy(pan.x - e.clientX, pan.y - e.clientY);
      pan = { x: e.clientX, y: e.clientY };
      requestRender();
    } else textView.drag(e.offsetX, e.offsetY);
    return;
  }
  if (!pan && !selecting) hoverLink({ x: e.offsetX, y: e.offsetY, clientX: e.clientX, clientY: e.clientY });
  if (pan) {
    session.view.userMoved = true;
    session.view.camera.panBy(pan.x - e.clientX, pan.y - e.clientY);
    pan = { x: e.clientX, y: e.clientY };
    requestRender();
    return;
  }
  if (pressed?.grab) return dragPicture(e);
  if (!selecting) return;
  // Still waiting to hear what the press landed on.
  if (pressed && !pressed.settled) {
    waitingDrag = { x: e.offsetX, y: e.offsetY };
    return;
  }
  dragSelection(e.offsetX, e.offsetY);
});

/** The selection's moving end follows a drag to this canvas point (once a frame). */
function dragSelection(x: number, y: number): void {
  if (!pendingDrag) {
    requestAnimationFrame(() => {
      const drag = pendingDrag;
      pendingDrag = null;
      const hit = drag && pageAt(drag.x, drag.y);
      if (hit && selecting) send({ kind: 'pointer', page: hit.page.id, x: hit.x, y: hit.y, extend: true });
    });
  }
  pendingDrag = { x, y };
}

const endPointer = () => {
  pan = null;
  selecting = false;
  textView.release();
  sheetView.release();
  slidesView.release();
};
onSurfaces('pointerup', (e) => {
  if (e.pointerType === 'touch') return touchUp(e);
  if (pressed?.grab) dropPicture(e);
  pressed = null;
  endPointer();
  // With the Format Painter picked up, what was just selected is painted.
  if (session.painting) send({ kind: 'applyPainter' });
});
onSurfaces('pointercancel', (e) => {
  if (e.pointerType === 'touch') return touchUp(e);
  pictureDrag = null;
  pressed = null;
  pictureFrame.shift(0, 0);
  endPointer();
});

// Trackpad pinch arrives as ctrl+wheel; cmd/ctrl+wheel zooms with a mouse; plain wheel scrolls.
// Browsers don't flag macOS momentum events, so while a scroll is still coasting, cmd only takes
// over once the deltas jump up sharply (fresh wheel/trackpad input); a decaying tail keeps scrolling,
// including its jitter once the view is clamped at a bound.
const WHEEL_GESTURE_GAP_MS = 200;
let wheelZooming = false;
let lastWheelTime = -Infinity;
let lastWheelMagnitude = 0;
// Safari and the desktop app's WebKit view send a trackpad pinch as gesture events (with a running `scale`), not as
// ctrl+wheel; zoom the canvas by the change in scale since the last event.
type GestureEvent = Event & { scale: number; clientX: number; clientY: number };
let gestureScale = 1;
/**
 * Scrolling and zooming a view (docs/panes-stage-4.md, step 5): the wheel, ctrl/cmd+wheel and a trackpad pinch on a pane's surface
 * move that pane's view, whichever pane has the keyboard. `sessionOf`: the session the pane shows when the event comes.
 */
function listenToView(surface: HTMLElement, sessionOf: () => DocumentSession): void {
  surface.addEventListener(
    'wheel',
    (e) => {
      const s = sessionOf();
      e.preventDefault();
      const unit = e.deltaMode === WheelEvent.DOM_DELTA_LINE ? 16 : e.deltaMode === WheelEvent.DOM_DELTA_PAGE ? s.view.height : 1;
      s.view.userMoved = true;
      const zoomKey = e.ctrlKey || e.metaKey;
      const magnitude = Math.hypot(e.deltaX, e.deltaY) * unit;
      const coasting = e.timeStamp - lastWheelTime <= WHEEL_GESTURE_GAP_MS && magnitude <= lastWheelMagnitude * 2 + 8;
      if (!zoomKey) wheelZooming = false;
      else if (wheelZooming || !coasting) wheelZooming = true;
      lastWheelTime = e.timeStamp;
      lastWheelMagnitude = magnitude;
      if (wheelZooming) s.view.camera.zoomAt(e.offsetX, e.offsetY, Math.exp(-e.deltaY * unit * 0.01));
      else s.view.camera.panBy(e.deltaX * unit, e.deltaY * unit);
      requestRender();
    },
    { passive: false },
  );

  surface.addEventListener('gesturestart', (ev) => {
    gestureScale = (ev as GestureEvent).scale || 1;
  });
  surface.addEventListener('gesturechange', (ev) => {
    const s = sessionOf();
    const g = ev as GestureEvent;
    const rect = s.surface.getBoundingClientRect();
    s.view.userMoved = true;
    s.view.camera.zoomAt(g.clientX - rect.left, g.clientY - rect.top, g.scale / gestureScale);
    gestureScale = g.scale;
    requestRender();
  });
}
listenToView(session.surface, () => firstSession());

// A pinch or ctrl/cmd+wheel anywhere else (toolbars, panels, dialogs) would zoom the whole page and break the
// layout; the document's own zoom is the canvas's (above). Safari's pinch is a separate gesture event.
// Keyboard browser zoom (Cmd/Ctrl +/-) is left alone, so it still works as an accessibility tool.
window.addEventListener(
  'wheel',
  (e) => {
    if (e.ctrlKey) e.preventDefault();
  },
  { passive: false },
);
for (const type of ['gesturestart', 'gesturechange', 'gestureend']) document.addEventListener(type, (e) => e.preventDefault());

// --- Keyboard and text input -----------------------------------------------------------

/** An editing key (see ui/textInput.ts) as commands for the document (page keys are the view's: see `viewKey`). */
function editingCommand(key: EditKey | null): WireCommand[] | null {
  if (!key) return null;
  switch (key.kind) {
    case 'move':
      return key.to === 'pageUp' || key.to === 'pageDown' ? null : [{ kind: 'move', to: key.to, extend: key.extend }];
    case 'delete':
      // A Mac's Cmd+Backspace deletes back to the start of the line.
      if (key.unit === 'line') return [{ kind: 'move', to: 'lineStart', extend: true }, { kind: 'delete', direction: 'backward' }];
      return [{ kind: 'delete', direction: key.direction, unit: key.unit }];
    case 'enter':
      return [{ kind: key.shift ? 'insertLineBreak' : 'insertParagraph' }];
    case 'tab':
      // Between a table's cells, or a tab character.
      return [{ kind: 'tab', backward: key.backward }];
    default:
      return [{ kind: key.kind }];
  }
}

/** Scrolls to a page: its top at the top of the view, and the page centered across it. */
function goToPage(index: number): void {
  const page = session.pages[index];
  if (!page) return;
  const pointsPerCss = 1 / (session.view.camera.zoom * CSS_PX_PER_POINT);
  session.view.camera.x = page.x + page.width / 2 - (session.view.width / 2) * pointsPerCss;
  session.view.camera.y = page.y - 16 * pointsPerCss;
  session.view.userMoved = true;
  requestRender();
}

function togglePagesPanel(): void {
  paneSystem?.toggle('pages');
  requestRender();
}

function toggleFooter(): void {
  const on = !footerShown();
  // A mode that holds the status bar keeps the change; the saved choice stays as it was.
  if (!setModeValue('footer', on)) {
    footerOn = on;
    try {
      localStorage.setItem(FOOTER_KEY, footerOn ? 'on' : 'off');
    } catch {
      // Storage unavailable: the choice lasts for this session only.
    }
  }
  if (on) refreshFooter();
  // The bar takes room from the document: the canvas is resized by its observer, and the view is placed again.
  requestRender();
}

function toggleToolbars(): void {
  const on = !toolbarsShown();
  if (!setModeValue('toolbars', on)) {
    toolbarsOn = on;
    try {
      localStorage.setItem(TOOLBARS_KEY, toolbarsOn ? 'on' : 'off');
    } catch {
      // Storage unavailable: the choice lasts for this session only.
    }
  }
  // The toolbars take room from the document: the canvas is resized by its observer, and the view is placed again.
  requestRender();
}

/** Hides or shows the space between pages. */
function toggleCollapsePages(): void {
  collapsePages = !collapsePages;
  try {
    localStorage.setItem(COLLAPSE_KEY, collapsePages ? 'on' : 'off');
  } catch {
    // Storage unavailable: the choice lasts for this session only.
  }
  rearrangeKeepingPlace();
  // The pointer is still on the seam: its arrows now point the other way.
  updateCursor();
}

/** Positions the pages again with what is at the middle of the window staying there, whatever moved the pages. */
function rearrangeKeepingPlace(): void {
  const anchor = pageAt(session.view.width / 2, session.view.height / 2)?.page;
  const was = anchor?.y ?? 0;
  const gap = anchor ? session.view.camera.y - was : 0;
  arrange();
  if (anchor && !textView.active) session.view.camera.y = anchor.y + gap;
  requestRender();
}

function toggleRuler(): void {
  rulerOn = !rulerOn;
  try {
    localStorage.setItem(RULER_KEY, rulerOn ? 'on' : 'off');
  } catch {
    // Storage unavailable: the choice lasts for this session only.
  }
  // The strip takes room from the document: the canvas is resized by its observer, and the view is placed again.
  requestRender();
}

/** Print, Flow or the page grid. Print and Flow are remembered for this kind of file; the grid lasts until another document opens. */
function setViewMode(mode: ViewMode): void {
  // The status bar's buttons and Alt+G come here too: what the View menu doesn't offer for this kind, they don't do.
  if (!formatAllows(FORMATS[session.doc.kind], mode === 'grid' ? { kind: 'toggleGrid' } : { kind: 'viewMode', mode })) return;
  if (mode === 'grid') {
    if (session.view.grid) return;
    session.view.grid = true;
    session.view.gridState.columns = 0;
  } else {
    if (!session.view.grid && mode === session.view.mode) return;
    session.view.grid = false;
    session.view.mode = mode;
    saveViewMode(session.doc.kind, mode);
  }
  session.view.cameraPlaced = false;
  session.view.userMoved = false;
  session.view.pendingView = null;
  syncReflow(true);
  arrange();
}

/** The page grid, or back to the view before it. */
function toggleGrid(): void {
  setViewMode(session.view.grid ? session.view.mode : 'grid');
}

/** View keys: zoom, grid, fit, page scrolling. */
function viewKey(e: KeyboardEvent, s: DocumentSession = session): boolean {
  const mod = e.metaKey || e.ctrlKey;
  const cx = s.view.width / 2;
  const cy = s.view.height / 2;
  const viewHeight = s.view.height / (s.view.camera.zoom * CSS_PX_PER_POINT);
  // A book's pages are turned: Page Down, Space, the right and down arrows go on; Page Up, Shift+Space, left and up go back.
  // Only with the keyboard on the document itself: a focused button, menu or list keeps its keys.
  const onDocument = e.target === input || e.target === session.surface || e.target === document.body;
  if (isBook() && onDocument && !mod && !e.altKey && !modalOpen()) {
    // Shift with an arrow selects text (to copy from the book), as anywhere. In Screen Reader Mode the arrows move the caret,
    // so the screen reader reads the book by character and line; Page Down, Page Up and Space still turn pages.
    const arrow = !e.shiftKey && !screenReaderOn() && (e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0);
    const forward = e.key === 'PageDown' || arrow === 1 || (e.key === ' ' && !e.shiftKey);
    const back = e.key === 'PageUp' || arrow === -1 || (e.key === ' ' && e.shiftKey);
    if (forward || back) {
      turnPage(forward ? 1 : -1);
      return true;
    }
  }
  if (mod && (e.key === '=' || e.key === '+')) s.view.camera.zoomAt(cx, cy, 1.25);
  else if (mod && e.key === '-') s.view.camera.zoomAt(cx, cy, 0.8);
  else if (mod && e.key === '0') s.view.camera.zoomAt(cx, cy, 1 / s.view.camera.zoom);
  else if (e.key === 'PageDown') s.view.camera.y += viewHeight * 0.9;
  else if (e.key === 'PageUp') s.view.camera.y -= viewHeight * 0.9;
  else if (e.altKey && e.code === 'KeyF') s.view.camera.fit(s.view.bounds, s.view.width, s.view.height);
  else if (e.altKey && e.code === 'KeyG') {
    toggleGrid();
    return true;
  } else if (e.altKey && e.code === 'KeyP') {
    togglePagesPanel();
    return true;
  } else return false;
  s.view.userMoved = true;
  requestRender();
  return true;
}

/** Ctrl/Cmd+S: documents save themselves; the habit just saves a little sooner. */
function saveKey(): void {
  if (session.doc.shared) void uploadShared();
  else if (session.doc.unsavedSince || (!session.doc.localId && !session.doc.builtIn)) void saveInBrowser();
  else if (account) void flushUploads();
  else setStatus(t('app.allSaved'));
}

window.addEventListener('keydown', (e) => {
  if (session.painting && e.key === 'Escape') {
    e.preventDefault();
    send({ kind: 'format', action: { kind: 'formatPainter' } });
    return;
  }
  if (dashboard.visible) return; // the dashboard has the keyboard; the document is behind it
  if (session.doc.none) return; // nothing open: no keys for a document
  // Other text boxes (comments, Clip, dialogs) keep their keys; `#input` is the document's own.
  if (e.target instanceof HTMLSelectElement || e.target instanceof HTMLInputElement) return;
  if (e.target instanceof HTMLTextAreaElement && e.target.id !== 'input') return;
  if (e.isComposing) return;
  const inEditableBox = e.target instanceof HTMLElement && e.target.isContentEditable;
  if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 's') {
    e.preventDefault();
    saveKey();
    return;
  }
  // Editing text in a box over a PDF page: the caret keys, selection and the rest are the browser's.
  if (inEditableBox) return;
  // Audio or video: the player has its own keys (media/viewer.ts), and Tab moves through its controls.
  if (mediaView.active) return;
  if (viewKey(e)) {
    e.preventDefault();
    return;
  }
  // A dialog keeps its keys, and Enter or Space on a button reached with the keyboard (in a dialog-like list, the Files sidebar) is its click, not a new paragraph.
  if (e.defaultPrevented || modalOpen()) return;
  if ((e.key === 'Enter' || e.key === ' ') && e.target instanceof HTMLElement && e.target.tabIndex >= 0 && e.target.matches('button, a[href], [role="button"], [role="treeitem"]')) return;
  // Tab moves between a note's own buttons (ui/notice.ts) rather than going to the document.
  if (e.key === 'Tab' && e.target instanceof HTMLElement && e.target.closest('.wm-notice')) return;
  const commands = editingCommand(editKey(e, MAC));
  if (!commands) return;
  e.preventDefault();
  if (document.activeElement !== input) focusInput();
  if (commands.some((command) => command.kind !== 'move' && command.kind !== 'selectAll') && bookRefuses()) return;
  for (const command of commands) send(command);
});

// Typed text, input methods, copy, cut and paste in the hidden textarea (ui/textInput.ts).
attachTextInput(input, {
  insert: (text) => {
    if (!bookRefuses()) send({ kind: 'insertText', text });
  },
  key: (key) => {
    const commands = editingCommand(key) ?? [];
    if (commands.some((command) => command.kind !== 'move' && command.kind !== 'selectAll') && bookRefuses()) return;
    for (const command of commands) send(command);
  },
  // An equation alone has no text, and its HTML comes a moment after it is picked: until then nothing is copied, and Cut deletes nothing.
  copy: () => (session.selection.text || selectedHtml() ? session.selection.text : null),
  copyHtml: selectedHtml,
  copyOther: (cut) => copyDrawing(cut) || copySelectedPicture(cut),
  cut: () => {
    if (hasDocumentSelection()) cutSelection();
  },
  paste: (clip) => {
    if (!bookRefuses()) pasteClipboard(clip);
  },
});

/** HTML larger than this is pasted as plain text (reading it would take too long). */
const MAX_PASTED_HTML = 2_000_000;

/** Pastes what came from the clipboard: formatted if it has formatting and the document can hold it. */
function pasteClipboard(clip: Clipboard, form: 'auto' | 'html' | 'text' = 'auto'): void {
  // A live link pasted into a drawing being edited: a live group, saved, then filled from its source at once.
  const live = isDrawing() && vector?.editor.active && !vector.embedded ? clipboardLiveLink(clip.text ?? '', clip.html ?? '') : null;
  if (live) {
    // Signed as the person's (live/owner.ts).
    return void newBlockBy().then((by) => {
      vector?.editor.addLive(live, by);
      return vector?.settled().then(() => updateLiveNow(live));
    });
  }
  // A live link pasted into a PDF being edited: a text box or picture showing it, filled from its source at once.
  const pdfLive = session.annotating ? clipboardLiveLink(clip.text ?? '', clip.html ?? '', true) : null;
  if (pdfLive) {
    return void newBlockBy().then((by) => {
      if (pdfTools.addLive(pdfLive, by)) void updateLiveNow(pdfLive);
      else pasteFormatted(clip, form);
    });
  }
  // SVG pasted into a drawing (what a drawing copies): its shapes.
  if (drawingOpen() && clip.text && vector?.editor.paste(clip.text)) return;
  pasteFormatted(clip, form);
}

/** Whether a drawing is being edited, on its own or inside a document. */
const drawingOpen = (): boolean => (isDrawing() || !!session.embeddedDrawing) && !!vector?.editor.active;

/** Copy or Cut in a drawing: the picked shapes go on the clipboard as SVG (vector/clipboard.ts). Whether a drawing took it. */
function copyDrawing(cut: boolean): boolean {
  if (!drawingOpen()) return false;
  const svg = vector!.editor.copy(cut);
  // A text being typed in the drawing copies its own text; with nothing picked there is nothing to copy.
  if (svg === null) return !vector!.editor.isTyping;
  navigator.clipboard.writeText(svg).catch((e: Error) => reportError(t('picture.frame.copyFailed', { message: e.message })));
  return true;
}

/** Pastes the clipboard as formatted text, or plain text where formatting can't go. */
function pasteFormatted(clip: Clipboard, form: 'auto' | 'html' | 'text'): void {
  const formatted = FORMATS[session.doc.kind].marks.length > 0;
  const html = !!clip.html && form !== 'text' && formatted && clip.html.length <= MAX_PASTED_HTML;
  if (!html && !clip.text) return;
  // Pasted words are not written today (wordHistory.ts).
  session.docWords?.notWritten(textWords(clip.text ?? ''));
  if (html) send({ kind: 'pasteHtml', html: clip.html!, text: clip.text ?? '' });
  else send({ kind: 'insertText', text: clip.text! });
}

/** Deletes the selection Cut put on the clipboard: its words are not deleted today, so Cut and Paste moves text for nothing. */
function cutSelection(): void {
  session.docWords?.notWritten(-textWords(session.selection.text));
  send({ kind: 'delete', direction: 'backward' });
}

const textWords = (text: string): number => countText([text]).words;

// --- Navigation ------------------------------------------------------------------------

/** The font families offered in font boxes (not the pages or the math one); `withFile`: only those with a font file to embed. */
function fontFamilies(withFile = false): Promise<string[]> {
  return fetch(`${FONT_BASE}manifest.json`)
    .then((r) => r.json() as Promise<{ families: { wordName: string; page?: unknown; math?: unknown; faces: { font?: string }[] }[] }>)
    .then((m) => m.families.filter((f) => !f.page && !f.math && (!withFile || f.faces.some((face) => face.font))).map((f) => f.wordName));
}

/** How long what was typed after New waits for the new document, at most (an editor is fetched the first time it is needed). */
const TYPE_AHEAD_MS = 30_000;

/** The document New was making won't open (its editor didn't load, or another was asked for since): what was typed for it is let go. */
function notComing(making: Making | undefined): void {
  if (making) making.needs = 0;
}

/**
 * Ends holding what was typed after New (`end`, from `TypeAhead.hold`): once the document it is making is open and takes typing, it goes
 * into that one, and never into another. It is let go when that one doesn't come (`making.needs` 0: it could not be made).
 */
async function typeInto(end: (into: boolean) => void, making: Making): Promise<void> {
  const until = performance.now() + TYPE_AHEAD_MS;
  const here = () => session.doc.making === making;
  // A text file and a workbook take no typing until their editor has read them, a moment after they open.
  const open = () => here() && making.opens >= making.needs && session.loaded && !loadingScreen.visible && (textView.editor ?? sheetView.editor)?.takesTyping !== false;
  while (!open() && making.needs && making.current() && performance.now() < until) await new Promise((resolve) => setTimeout(resolve, 10));
  if (!open() || !typeAhead.any) return end(false);
  // The person has gone on to something else (a search box, a dialog): the keyboard is not taken from it.
  if (modalOpen() || (isFormField(document.activeElement) && !isDocumentField(document.activeElement))) return end(false);
  focusInput();
  end(true);
}

/** Something new is on its way to the active pane: covers it, and holds what is typed for it (`ChromeHost.beginNew`). */
function beginNew(): Making {
  const pane = session.id;
  const mine = newAsk(pane, true);
  nextOpen(pane); // a document still on its way there gives way to this one
  const making: Making = { opens: 0, needs: 1, asked: false, pane, current: () => asks.get(pane) === mine && paneSessions.has(pane) };
  news.set(pane, making);
  void typeInto(typeAhead.hold(making), making);
  // The Documents screen, if New was chosen there, goes once the document is here.
  document.dispatchEvent(new Event('wm-caret-off'));
  loadingScreen.show(t('panels.dashboard.newBlank'));
  return making;
}

// Menu bar and toolbars (./ui); chromeHost.ts maps their actions onto this app.
const chromeHost = createChromeHost({
  dashboard: () => dashboard.toggle(),
  closeDocument,
  nothingOpen: () => !!session.doc.none,
  prepareNew: async (folderId, making) => {
    if (folderId !== undefined) {
      newDocumentFolder = folderId;
      return;
    }
    // A document not saved yet: the new one goes where it was going to be filed.
    const localId = session.doc.localId;
    if (!localId) {
      newDocumentFolder = session.doc.newFolder;
      return;
    }
    const { entries, folders } = await loadLocalLibrary(accountForFiles());
    if (making && !making.current()) return; // the folder is chosen for something else now
    const here = entries.find((e) => e.local?.id === localId);
    newDocumentFolder = here ? folderOf(here, folders) : null;
  },
  beginNew,
  uncover,
  onceOpen: async (making, run) => {
    const shown = (): DocumentSession | undefined => {
      const s = paneSessions.get(making.pane);
      return s?.doc.making === making ? s : undefined;
    };
    const until = performance.now() + TYPE_AHEAD_MS;
    // Looked at as soon as any document is ready, so the blank is never left standing, and now and then, in case this New is given up.
    let ready = nextDocumentReady(TYPE_AHEAD_MS, null).then(() => true);
    while (!shown()?.loaded && making.current() && performance.now() < until)
      if (await Promise.race([ready, new Promise<false>((resolve) => setTimeout(() => resolve(false), 50))])) ready = nextDocumentReady(TYPE_AHEAD_MS, null).then(() => true);
    const s = shown();
    if (!s?.loaded) return false;
    // Converting works on the active pane: with the person gone to another, it waits, covered, until they are back.
    await new Promise<void>((resolve) => whenActive(s, 'convertNew', resolve));
    if (!making.current() || session.doc.making !== making) return false;
    await run();
    return true;
  },
  loading: (name) => {
    const pane = session.id;
    const mine = newAsk();
    showLoading(name);
    return { pane, current: () => asks.get(pane) === mine && paneSessions.has(pane), end: () => uncover(pane) };
  },
  view: () => session.view,
  caretInView: () => {
    // The document's own caret (the editors with views of their own keep theirs, and pictures and drawings have none: they zoom
    // about the middle).
    const caret = session.selection.caret;
    const page = caret && session.pagesById.get(caret.page);
    if (!caret || !page || isPicture() || isDrawing() || textView.active || sheetView.active || slidesView.active || mediaView.active) return null;
    const scale = session.view.camera.zoom * CSS_PX_PER_POINT;
    return { x: (page.x + caret.x - session.view.camera.x) * scale, y: (page.y + caret.y + caret.height / 2 - session.view.camera.y) * scale };
  },
  zoomScale: () => pictureZoomScale(),
  pages: () => session.pages,
  bounds: () => (textView.active ? textEngine.bounds() : sheetView.active ? sheetEngine.bounds() : slidesView.active ? slidesEngine.bounds() : session.view.bounds),
  open: (source, options) => {
    const making = options?.making;
    const pane = making?.pane ?? options?.pane;
    const ask: OpenAsk | undefined = pane === undefined ? undefined : { key: null, pane, ...(making && { making }) };
    const was = session.id;
    // The pane it was asked for in, whichever has the keyboard now, and gets it back.
    if (pane !== undefined && !backInto(pane)) {
      uncover(pane);
      return notComing(making);
    }
    address(new URLSearchParams(), true);
    if (making) making.asked = true;
    open(source, { store: options?.store ?? true, ...(ask && { ask }) });
    giveBack(was);
  },
  documentNames: () => library.entries.map((e) => e.name),
  openSample: openSource,
  syncNow,
  share,
  toggleRead,
  download,
  downloadAll,
  importZip,
  importPicked: (files) => importDropped(pickedFolder(files)),
  print,
  showSearchAll: () => searchPanel.show(),
  showFind: (tab) => (textView.active ? textEngine.find(tab) : sheetView.active ? sheetEngine.find(tab) : findDialog.show(tab)),
  showSpelling: () => spellDialog.open(),
  showThesaurus: () => void thesaurusDialog.open(),
  showWordCount: () => wordCountDialog.open(),
  showOptions: () => showOptions(focusInput, optionsCommands()),
  cutSelection,
  paste: async () => {
    const clip = await readClipboard();
    if (clip) pasteClipboard(clip);
  },
  showPasteSpecial: () => {
    void readClipboard()
      .then((clip) => showPasteSpecialDialog(clip).then((form) => (form && clip ? pasteClipboard(clip, form) : undefined)))
      .then(focusInput);
  },
  renameDocument,
  documentRenamer: () => {
    const { doc } = session;
    return (name) => {
      // Opened again in place while the name was typed (a picture turned, say), it is another `OpenDocument`.
      const shown = sessionShowing(doc) ?? (doc.localId === null ? undefined : sessions().find((s) => s.doc.localId === doc.localId));
      if (shown) renameDocument(name, shown);
    };
  },
  showProperties: () => propertiesDialog.open(),
  showVersionHistory: () => {
    // What was typed a moment ago is part of the history it is about to show.
    saveIfEdited();
    void saving.then(() => versionHistoryDialog.open());
  },
  showTrash,
  showVault: () => vaultDialog.open(),
  copyNoteLink: () => void copyNoteLink(),
  canShowInVault,
  showInVault: () => showInVault('open'),
  openEntry: () => {
    const ids = openDocumentIds();
    return library.entries.find((e) => (ids.localId !== null && e.local?.id === ids.localId) || (ids.cloudId !== null && e.cloud?.id === ids.cloudId)) ?? null;
  },
  vaultFolder: () => {
    const service = vaultService;
    if (!service) return null;
    const { root, state, message, report } = service.current;
    return { path: root, held: heldCount(report), problem: state === 'access' || state === 'error' ? (message ?? '') : null, retry: () => void service.retry(), reveal: () => void service.reveal().catch((e: unknown) => say(e instanceof Error ? e.message : String(e))) };
  },
  showUpdates: () => updateDialog.open(),
  showPageSetup: () => {
    if (sheetView.active) return sheetView.pageSetup();
    void showPageSetupDialog(session.sectionPage ?? { width: 12240, height: 15840, landscape: false, top: 1440, bottom: 1440, left: 1440, right: 1440, gutter: 0, header: 720, footer: 720 }).then((choice) => {
      if (choice) send({ kind: 'setPage', ...choice });
      focusInput();
    });
  },
  showParagraphDialog: () => {
    void showParagraphDialog(session.selectionFormat.paragraph ?? {}).then((choice) => {
      if (choice && Object.keys(choice).length > 0) send({ kind: 'format', action: { kind: 'setParagraph', ...choice } });
      focusInput();
    });
  },
  showFontDialog: () => {
    void formatDialogs().then((d) => d.showFontDialog(session.selectionFormat.character ?? {}, chrome.fontNames())).then((font) => {
      if (font && Object.keys(font).length > 0) send({ kind: 'format', action: { kind: 'setFontDetails', font } });
      focusInput();
    });
  },
  showBordersDialog: () => {
    void formatDialogs().then((d) => d.showBordersDialog(session.selectionFormat.borders)).then((borders) => {
      if (borders && Object.keys(borders).length > 0) send({ kind: 'format', action: { kind: 'setBorders', borders } });
      focusInput();
    });
  },
  showTabsDialog: () => {
    void formatDialogs().then((d) => d.showTabsDialog(session.selectionFormat.tabs, session.defaultTabStop)).then((tabs) => {
      if (tabs && JSON.stringify(tabs) !== JSON.stringify(session.selectionFormat.tabs ?? [])) send({ kind: 'format', action: { kind: 'setTabs', tabs } });
      focusInput();
    });
  },
  showListDialog: () => {
    void formatDialogs().then((d) => d.showListDialog(session.selectionFormat.listFormat, !!session.selectionFormat.listFormat)).then((answer) => {
      if (answer) send({ kind: 'format', action: { kind: 'setListFormat', ...answer } });
      focusInput();
    });
  },
  showStylesDialog: () => {
    void Promise.all([formatDialogs(), askDocumentInfo()]).then(([d, info]) => {
      if (!info) return;
      return d.showStylesDialog(info, {
        fonts: chrome.fontNames(),
        defaultTabStop: session.defaultTabStop,
        apply: (style) => send({ kind: 'format', action: style.type === 'character' ? { kind: 'setCharacterStyle', id: style.id } : { kind: 'setStyle', style: style.defined ? style.id : style.name } }),
        save: (style) => {
          send({ kind: 'format', action: { kind: 'saveStyle', style } });
          return askDocumentInfo();
        },
        remove: (id) => {
          send({ kind: 'format', action: { kind: 'deleteStyle', id } });
          return askDocumentInfo();
        },
      });
    }).finally(focusInput);
  },
  showPageNumbersDialog: () => {
    void Promise.all([formatDialogs(), askDocumentInfo()]).then(([d, info]) => (info ? d.showPageNumbersDialog(info.pageNumbers) : undefined)).then((choice) => {
      if (choice) send({ kind: 'format', action: { kind: 'setPageNumbers', ...choice } });
      focusInput();
    });
  },
  showBookmarkDialog: () => {
    void Promise.all([formatDialogs(), askDocumentInfo()]).then(([d, info]) => {
      if (!info) return;
      return d.showBookmarkDialog(info.bookmarks, {
        add: (name) => send({ kind: 'format', action: { kind: 'addBookmark', name } }),
        remove: (name) => send({ kind: 'format', action: { kind: 'deleteBookmark', name } }),
        goTo: (name) => send({ kind: 'format', action: { kind: 'selectBookmark', name } }),
      });
    }).finally(focusInput);
  },
  makeLivePdf: () => void makeLivePdf().catch((e: unknown) => reportError((e as Error).message)),
  showScripts,
  runScript: () => void runScriptByHand().catch((e: unknown) => reportError((e as Error).message)),
  showLiveBlockDialog: () => {
    const folders = library.folders.map((f) => folderPath(library.folders, f.id).map((p) => p.name).join('/')).sort((a, b) => a.localeCompare(b));
    // The files a table can come from, by the name a live block finds them by.
    const tables = [...new Set(library.entries.filter((e) => e.local && /\.(csv|tsv|xlsx|xlsm)$/i.test(e.name)).map((e) => e.name))].sort((a, b) => a.localeCompare(b));
    void formatDialogs()
      .then((d) => d.showLiveBlockDialog(folders, tables))
      .then((choice) => {
        if (!choice) return;
        insertLiveSource(choice.source, choice.inline);
      })
      .finally(focusInput);
  },
  showColumnsDialog: () => {
    void showColumnsDialog(session.sectionColumns ?? { count: 1, space: 720, sep: false, width: 9360 }).then((choice) => {
      if (choice) send({ kind: 'setColumns', ...choice });
      focusInput();
    });
  },
  showSplitDialog: () => {
    void showSplitDialog().then((size) => {
      if (size) send({ kind: 'format', action: { kind: 'table', op: 'splitCells', ...size } });
      focusInput();
    });
  },
  showTableDialog: () => {
    void showTableDialog().then((size) => {
      if (size) send({ kind: 'format', action: { kind: 'insertTable', ...size } });
      focusInput();
    });
  },
  showLinkDialog: () => {
    const selected = session.selection.text;
    if (selected.includes('\n')) return reportError(t('app.linkOneParagraph'));
    // The form opens at the caret, over the document.
    const rect = session.surface.getBoundingClientRect();
    const at = caretOnScreen() ?? { clientX: rect.left + 40, clientY: rect.top + 40 };
    editLink(session.link ? { url: session.link.url, text: session.link.text, existing: true } : { url: '', text: selected, existing: false }, at);
  },
  showMathDialog: () => {
    // The LaTeX parser is only fetched when an equation is asked for.
    void import('./ui/mathDialog.ts')
      .then((m) => m.showMathDialog(session.math))
      .then((equation) => {
        if (!equation) return;
        send({ kind: 'insertContent', content: [equation] });
        focusInput();
      });
  },
  convert: convertTo,
  imageAction: pictureAction,
  sheetAction: (op) => sheetView.sheetOp(op),
  mediaAction: (op) => mediaOp(op),
  copyMomentLink: () => copyMomentLink(),
  openMediaFile: (file) => openMediaFile(file),
  audioAction: (op) => void audioOp(op),
  newRecording: () => newRecording(),
  newChat: () => chats.newChat(),
  toggleChat: () => chats.toggle(),
  toggleChats: () => chats.toggleList(),
  newChatPane: () => chats.newPane(),
  chatsAvailable: aiOn,
  newFolder,
  newProject,
  openToday: () => diary.open().catch((error: unknown) => reportError(t('diary.failed', { message: (error as Error)?.message ?? String(error) }))),
  slidesAction: (op) => slidesView.slidesOp(op),
  engine: kindEngine,
  openSelection,
  openLarge,
  drawStyle: (change) => setDrawStyle(change),
  vectorAction: (op) => (op === 'layers' ? toggleLayers() : vector?.action(op)),
  vectorStyle: (change) => vector?.style(change),
  vectorGradient: (change) => vector?.gradient(change),
  isDrawing: () => isDrawing() || !!session.embeddedDrawing,
  pickPicture,
  insertDrawing: () => insertDrawing(),
  isPicture: () => isPicture() || isDrawing() || !!session.embeddedDrawing,
  stepPicture,
  signIn,
  signOut,
  subscribe,
  manageSubscription,
  clearLocalData,
  // File › Open Recent: the documents opened lately, as the Files sidebar's Recent lists them.
  saved: () => recentEntries().map(({ entry: e }) => ({ id: sourceOf(e), label: e.name.replace(/&/g, '&&'), ...(unread.isUnread(e) && { unread: true }) })),
  history: (direction) => navTargets(direction).map(({ delta, doc }) => ({ delta, label: navLabel(doc) })),
  canGoHistory: (direction) => navTargets(direction).length > 0,
  goHistory: navGo,
  documents: listedDocuments,
  send,
  annotating: () => session.annotating,
  setFormMode,
  author: commentAuthor,
  editPdfNote: () => {
    // At the selection (or the selected note), over the page; the note goes where the text it is on starts.
    const note = session.lastSelection?.pdfNote;
    const focus = session.selection.focus;
    const page = focus && session.pagesById.get(focus.page);
    const rect = session.surface.getBoundingClientRect();
    const scale = session.view.camera.zoom * CSS_PX_PER_POINT;
    const at = page ? { clientX: rect.left + (page.x + focus.x - session.view.camera.x) * scale, clientY: rect.top + (page.y + focus.y + focus.height - session.view.camera.y) * scale } : { clientX: rect.left + 40, clientY: rect.top + 40 };
    void textPopover.edit({ title: t('app.note.title'), field: t('app.note.field'), label: t('app.note.label') }, note ?? '', at).then((text) => {
      if (text !== undefined && text !== note) send({ kind: 'annotate', annotation: 'note', text });
      focusInput();
    });
  },
  startComment: () => {
    commentsPanel.startDraft();
    // The pane may only now have something to show: once it is drawn, the new box gets the keyboard.
    paneSystem?.show('comments', { focus: true });
  },
  selectedText: () => session.selection.text,
  selectedHtml,
  copyPicture: (cut) => copyDrawing(cut) || (!textView.active && copySelectedPicture(cut)),
  copyLiveLink: copyDocumentLiveLink,
  focusEditor: focusInput,
  notify: reportError,
  toggleGrid,
  togglePagesPanel,
  toggleFilesPanel,
  toggleFooter,
  toggleToolbars,
  toggleRuler,
  toggleCollapsePages,
  altText: () => editAltText(),
  setViewMode,
  toggleFormattingMarks: () => {
    formattingMarks = !formattingMarks;
    try {
      localStorage.setItem(MARKS_KEY, formattingMarks ? 'on' : 'off');
    } catch {
      // Storage unavailable: the choice lasts for this session only.
    }
    worker.setMarks(formattingMarks);
  },
  toggleMarkdownSource: () => (session.markdownSource ? leaveMarkdownSource() : showMarkdownSource()),
  setHtmlView: (view) => setHtmlView(view),
  markdownSource: () => session.markdownSource !== null,
  leaveMarkdownSource,
  viewChanged: () => {
    session.view.userMoved = true;
    requestRender();
  },
  fonts: () => fontFamilies(),
  samples: () => [
    { id: 'welcome', label: t('app.sampleWelcome') },
    { id: 'fonts', label: t('app.sampleFonts') },
    { id: 'war-and-peace', label: t('app.sampleWarAndPeace') },
    ...corpusNames.map((name) => ({ id: `corpus:${name}`, label: name.replace(/&/g, '&&') })),
  ],
});
/** Whether the document has something selected, text or not: a picture or an equation on its own counts, so it can be cut and copied. */
const hasDocumentSelection = (): boolean => session.selection.text.length > 0 || session.selection.selected || (!!session.selectedPicture && !textView.active);

/**
 * What the open editor can undo and redo, and whether something is selected: read every frame, and again just before a command runs
 * (see ChromeOptions.liveState), because a key pressed right after an edit can arrive before the next frame.
 */
function editingState(): Pick<ChromeState, 'canUndo' | 'canRedo' | 'hasSelection' | 'media'> {
  const engine = kindEngine();
  return {
    // Whether audio is being edited, so Select All and Paste work at once.
    media: mediaState(),
    hasSelection: engine ? engine.hasSelection : drawingOpen() ? (vector?.editor.selection.length ?? 0) > 0 : hasDocumentSelection(),
    canUndo: engine ? engine.canUndo : isDrawing() && sharedLive() && isVectorFormat(session.doc.kind as Format) ? session.vectorSteps.canUndo : isDrawing() || session.embeddedDrawing ? (vector?.editor.canUndo ?? false) : isPicture() ? session.layerSteps.canUndo || session.pictureHistory.undo.length > 0 : session.canUndo,
    canRedo: engine ? engine.canRedo : isDrawing() && sharedLive() && isVectorFormat(session.doc.kind as Format) ? session.vectorSteps.canRedo : isDrawing() || session.embeddedDrawing ? (vector?.editor.canRedo ?? false) : isPicture() ? session.layerSteps.canRedo || session.pictureHistory.redo.length > 0 : session.canRedo,
  };
}

const chrome = mountChrome(document.getElementById('chrome')!, { host: chromeHost, isAdmin: () => signedIn?.isAdmin === true, showUnimplemented: import.meta.env.DEV, liveState: editingState, panes: () => paneSystem });

typeAhead.leaves = (e) => {
  if (['F6', 'F10', 'Escape'].includes(e.key)) return true;
  // A menu's letter (Alt+F). On a Mac, Option types characters.
  if (e.altKey && !e.ctrlKey && !e.metaKey && !MAC && !e.getModifierState('AltGraph') && [...e.key].length === 1) return true;
  if ((e.ctrlKey || e.metaKey) && !e.altKey && ['n', 'o', 'w'].includes(e.key.toLowerCase())) return true;
  return ['file.back', 'file.forward', 'file.today', 'tools.commandPalette'].some((id) => {
    const { shortcutParsed } = chrome.registry.get(id);
    return !!shortcutParsed && matches(shortcutParsed, e);
  });
};

// Edit ▸ Find, Replace and Go To.
const findDialog = new FindDialog(document.body, {
  find: (query, backward, refine) => send({ kind: 'find', ...query, backward, ...(refine && { refine }) }),
  replace: (query, replacement) => {
    const put = replacementFor(session.selection.text, { text: query.text, caseSensitive: query.matchCase, wholeWord: query.wholeWord, regex: query.regex }, replacement);
    if (put !== null) send(put ? { kind: 'insertText', text: put } : { kind: 'delete', direction: 'backward' });
    send({ kind: 'find', ...query });
  },
  replaceAll: (query, replacement) => send({ kind: 'replaceAll', ...query, with: replacement }),
  selectedText: () => session.selection.text,
  pageCount: () => session.pages.length,
  pageIndex: () => {
    const center = session.view.camera.toDocument(session.view.width / 2, session.view.height / 2);
    const page = nearestPage(session.pages, center.x, center.y);
    return page ? session.pages.indexOf(page) : 0;
  },
  goToPage,
  commentCount: () => session.comments.length,
  goToComment: (index) => {
    const comment = session.comments[index];
    if (comment) send({ kind: 'selectComment', id: comment.id });
  },
  focusEditor: focusInput,
  // A PDF shown as its pages is found in, not replaced in.
  canReplace: () => !session.annotating,
});

// File ▸ Properties.
const propertiesDialog = new PropertiesDialog({ send, focusEditor: focusInput });

// File ▸ Version History: the versions this browser and (for a document in the account) the account kept of the open document.
/** Tells the person something short, in the status bar and a toast. */
function say(text: string, kind: ToastKind = 'error'): void {
  setStatus(text);
  showToast(text, kind);
}

/** The open document as history knows it, or null if it has never been saved (the welcome document, say). */
function historyTarget(): HistoryTarget | null {
  if (session.doc.shared) return { localId: null, cloudId: session.doc.shared.id };
  if (!session.doc.localId) return null;
  const local = library.entries.find((e) => e.local?.id === session.doc.localId)?.local;
  return { localId: session.doc.localId, cloudId: account ? (local?.cloudId ?? null) : null };
}

/**
 * Where a document made from a version kept here goes, and its key, when the version's document is encrypted, or in an encrypted folder: encrypted
 * too and beside it, as the account does (`restoreCloudVersion`), or a readable copy would be kept here and sent to the account
 * (docs/encrypted-folders.md). Nothing for an ordinary document. Asks for the key if it is locked, and throws if it stays so.
 */
async function besideEncrypted(target: HistoryTarget): Promise<{ wrappedKey?: string; folderId?: string }> {
  const before = await getSavedInfo(target.localId!);
  if (!before) throw new Error(t('history.gone')); // deleted meanwhile
  // It may have been encrypted, or moved, on another device since the last look. With no answer soon (offline, a poor connection), what is known here
  // decides. Deleted there, its copy here goes with the look: the version, read already, still opens.
  if (target.cloudId) await Promise.race([refreshLibrary().catch(() => undefined), new Promise((resolve) => setTimeout(resolve, 5000))]);
  return besideCopy((await getSavedInfo(target.localId!)) ?? before, target.cloudId);
}

/**
 * The same for what is made from an open document as a file of its own (its PDF copy, a picture of it, a picture put in it): what is known here
 * decides, without asking the account (which doesn't let another device encrypt a document that is open here online).
 */
async function besideOpen(doc: OpenDocument): Promise<{ wrappedKey?: string; folderId?: string }> {
  const from = doc.localId ? await getSavedInfo(doc.localId) : null;
  if (from) return besideCopy(from, from.cloudId ?? null);
  // Not saved yet: encrypted by the key it is to have, or the folder it is to go in.
  const folderId = isEncryptedFolder(doc.newFolder) ? doc.newFolder! : undefined;
  if (doc.encrypted && !doc.newKey && !folderId) throw new Error(t('encryption.copyLocked'));
  return { ...(doc.newKey && { wrappedKey: doc.newKey }), ...(folderId && { folderId }) };
}

/** Whether an entry is encrypted, or will be with its folder. */
/** Whether an ordinary document may show nothing of this one. */
const isHidden = (entry: LibraryEntry): boolean => keptEncrypted(entry) || isEncryptedEntry(entry);
const keptEncrypted = (entry: LibraryEntry): boolean => !!(entry.encrypted || entry.local?.encrypted || entry.cloud?.encrypted) || isEncryptedFolder(folderOf(entry, library.folders));

/** Where what is made from the saved document `from` goes, and its key (see `besideEncrypted`). */
async function besideCopy(from: SavedInfo, cloudId: string | null): Promise<{ wrappedKey?: string; folderId?: string }> {
  const entry = library.entries.find((e) => e.local?.id === from.id);
  const folderId = (entry ? folderOf(entry, library.folders) : from.folderId) ?? undefined;
  const wrappedKey = (cloudId ? encryptedDocumentKey(cloudId) : null) ?? (from.encrypted ? from.wrappedKey : undefined);
  if (!wrappedKey && !isEncryptedFolder(folderId)) return {};
  // In an encrypted folder without a key of its own (not converted yet), the new document gets one as it is saved (storage/local.ts).
  const open = wrappedKey ? (await opens(wrappedKey)) || ((await showUnlock()) && (await opens(wrappedKey))) : await ensureKey();
  if (!open) throw new Error(t('encryption.copyLocked'));
  return { ...(wrappedKey ? { wrappedKey } : {}), ...(folderId ? { folderId } : {}) };
}

/** Makes a new document from a kept version and opens it; the document the version is of stays as it is. */
async function openVersion(target: HistoryTarget, entry: HistoryEntry): Promise<string> {
  // Encrypted on another device since the list of versions was opened, the document was put away behind it: its copy here has its name.
  const named = async () => {
    const showing = target.localId ? session.doc.localId === target.localId : session.doc.shared?.id === target.cloudId;
    const name = showing ? session.doc.name : target.localId && (await getSavedName(target.localId).catch(() => null));
    return restoredName(name || t('app.newDocumentName'), entry.version, getLocale());
  };
  if (entry.source === 'account') {
    const name = await named();
    // The account copies it as it is, with what the note showed of documents that are encrypted by now: then the copy is made here instead.
    await library.recent(LISTED_MS);
    const cleaned = anyEncrypted() ? await readableCopies.toSend({ id: target.localId ?? undefined, cloudId: target.cloudId!, name }, async () => new Uint8Array(await downloadCloudVersion(target.cloudId!, entry.version)), true) : null;
    if (cleaned) {
      const from = library.entries.find((e) => e.cloud?.id === target.cloudId);
      const info = await saveSaved({ name, bytes: cleaned, owner: account?.id, folderId: (from && folderOf(from, library.folders)) ?? undefined, copyOf: target.cloudId!, unsure: true });
      copied(info, target.localId, true);
      library.putLocal(info);
      if (account) scheduleUpload(info.id);
      openSource(`local:${info.id}`);
      return name;
    }
    const made = await restoreFromAccount(target, entry, name, copyOutside(target.localId, true));
    await refreshLibrary();
    void openCloud(made.id);
    return name; // `made.name` is as the account keeps it: sealed, for an encrypted document
  }
  const read = () => deviceVersionBytes(target.localId!, entry.version);
  const bytes = await read().catch(async (error: unknown) => {
    if (!(error instanceof LockedError)) throw error;
    // Kept from before the person set up the key they have now, say: it opens with the one they had then (`LocalVersion.wrappedKey`).
    if (!(await showUnlockVersion(entry.wrappedKey))) throw new Error(t('encryption.versionLocked'));
    return read().catch((again: unknown) => {
      throw again instanceof LockedError ? new Error(t('encryption.versionLocked')) : again;
    });
  });
  if (!bytes) throw new Error(t('history.gone'));
  const beside = await besideEncrypted(target); // (asks for the key, which the name may need)
  const name = await named();
  const made = beside.wrappedKey || beside.folderId ? bytes : await withoutWithheld({ id: target.localId!, name }, new Uint8Array(bytes));
  const info = await saveSaved({ name, bytes: made, owner: account?.id, ...beside, ...(await copyOf(target.localId)) });
  copied(info, target.localId, true);
  library.putLocal(info);
  if (account) scheduleUpload(info.id);
  openSource(`local:${info.id}`);
  return name;
}

const versionHistoryDialog = new VersionHistoryDialog({
  target: historyTarget,
  canEdit: () => session.doc.shared?.role !== 'viewer',
  openVersion,
  tell: say,
  focusEditor: focusInput,
});

/** A name as it shows: a sealed one opened while its key is unlocked, else "Encrypted document" (docs/encrypted-folders.md). */
async function shownName(name: string, key: string | undefined): Promise<string> {
  if (!isSealedName(name)) return name;
  knowKey(key);
  return openSealedName(name).catch(() => t('encryption.lockedDocument'));
}

// File ▸ Trash: what was deleted from this browser and from the account.
const trashDeps: TrashDeps = {
  hasAccount: () => account !== null,
  // A document made while signed out can be brought back by whoever is signed in now (it is adopted, like the guest documents at sign-in).
  // An encrypted document's name shows opened while its key is unlocked, else as "Encrypted document" (docs/encrypted-folders.md).
  listDevice: async () =>
    Promise.all(
      (await listTrashedSaved())
        .filter(({ info }) => info.owner === undefined || info.owner === account?.id)
        .map(async ({ info, deletedAt }): Promise<TrashItem> => ({ source: 'device', id: info.id, name: info.encryptedThere && !(await opens(info.encryptedThere)) ? t('encryption.lockedDocument') : await shownName(info.name, info.wrappedKey), encrypted: !!(info.encrypted || info.encryptedThere), size: info.size, deletedAt, purgeAt: deletedAt + TRASH_MS })),
    ),
  listAccount: async () =>
    Promise.all((await listTrash()).map(async (d): Promise<TrashItem> => ({ source: 'account', id: d.id, name: await shownName(d.name, d.wrappedKey), encrypted: !!d.encrypted, size: d.size, deletedAt: d.deletedAt, purgeAt: d.purgeAt }))),
  async restore(item) {
    if (item.source === 'account') {
      await restoreFromTrash(item.id);
      return;
    }
    const info = await restoreTrashedSaved(item.id, account?.id);
    if (!info) throw new Error(t('trash.gone'));
    library.putLocal(info);
    if (account) scheduleUpload(info.id);
  },
  async purge(item) {
    if (item.source === 'device') await purgeTrashedSaved(item.id);
    else await purgeTrash(item.id);
  },
  async read(item) {
    if (item.source === 'account') return downloadTrashed(item.id);
    const found = await getTrashedSaved(item.id);
    if (!found) throw new Error(t('trash.gone'));
    return found.bytes;
  },
};
const trashStore = new TrashStore(trashDeps);
// Trash in the Files sidebar and in File › Open: one list, the same commands.
const trashActions = new TrashActions({ store: trashStore, restored: () => void refreshLibrary(), tell: say });

/** File › Trash: Trash in the Files sidebar while it shows (and File › Open doesn't), otherwise in File › Open. */
function showTrash(): void {
  if (paneShowing('files') && !dashboard.visible) filesPanel.showTrash();
  else dashboard.showTrash();
}
// File ▸ Vault Folder (the desktop app only): a folder on this computer that keeps a copy of the account's documents. The sync
// code is about 11 kB, too small to be worth a chunk of its own (see AGENTS.md); it only runs in the desktop app.
let vaultService: VaultService | null = null;
const vaultDialog = new VaultDialog({
  get service() {
    return vaultService;
  },
  tell: say,
  askHeld: (files) => void askAboutHeld(files, heldFiles),
  putAway: putAllAway,
  focusEditor: focusInput,
});

// The desktop app's own updates: told in the update note at the same times as a new site (updateNotice.ts), and looked for on demand
// by Help › Check for Updates. Installing saves what is open first.
const updateService: UpdateService | null = isDesktopApp() ? UpdateService.create(desktopUpdater()) : null;
/** An update of the app is being put in by itself (Update automatically): it restarts when done, so edits are saved without waiting. */
let appInstalling = false;
async function installAppUpdate(): Promise<void> {
  if (!updateService) return;
  saveIfEdited();
  await saving.catch(() => {});
  await updateService.install();
}
const updateDialog = new UpdateDialog({ service: updateService, install: installAppUpdate, focusEditor: focusInput });

// Updating by itself (Tools › Options › Update automatically, the desktop app): once the app is left alone and nothing is in flight.
if (isDesktopApp()) {
  const lastActivity = watchActivity(window);
  const host: AutoUpdateHost = {
    now: Date.now,
    minutes: autoUpdateMinutes,
    lastActivity,
    busy: () => {
      const docs = openDocuments();
      if (docs.some((doc) => doc.unsavedSince) || savesInFlight) return 'saving';
      // Something typed and not sent: a comment, or a field (a link, a name, Find...) with text in it.
      const field = document.activeElement;
      if (commentsPanel.hasDraft || (isFormField(field) && ((field as HTMLInputElement).value ?? field?.textContent ?? '').trim() !== '')) return 'typing';
      if (!uploads.settled || sharedUploads || docs.some((doc) => doc.shared?.dirty)) return 'uploading';
      if (vaultService?.current.progress) return 'syncing';
      if (audioEditor?.recording || audioEditor?.playing || [...document.querySelectorAll<HTMLMediaElement>('audio, video')].some((media) => !media.paused)) return 'playing';
      if (modalOpen()) return 'dialog';
      // Reloading locks an unlocked session; the idle lock does that first unless it is turned off.
      if (isUnlocked()) return 'unlocked';
      return null;
    },
    // The app's own update is the one the note's check last found (every 10 minutes); the site's small build.json is asked each time.
    pending: () => updateToOffer(__BUILD_ID__, updateService ? async () => updateService.offer !== null : undefined),
    apply: async (update) => {
      if (update === 'site') return reloadForUpdate();
      // The download can take a while and the restart can't be stopped once it is going: the note says it is coming, and every edit
      // made meanwhile is saved at once.
      appInstalling = true;
      updateNotice?.installing();
      try {
        await installAppUpdate();
      } finally {
        appInstalling = false;
      }
    },
    lastUpdate: storedLastUpdate,
    noteUpdate: storeLastUpdate,
  };
  setInterval(() => void autoUpdateTick(host).catch(() => undefined), AUTO_UPDATE_TICK_MS);
}

const VAULT_ASKED_KEY = 'word.vaultAsked';

/** The open pages a newer version is being fetched for, and the version each was last tried with, and when it may be again: one that failed is tried again, less and less often. */
const followedPages = new Set<OpenDocument>();
const followedWith = new WeakMap<OpenDocument, { version: number; next: number; wait: number }>();
const FOLLOW_AGAIN_MS = 5_000;
const FOLLOW_AGAIN_MAX_MS = 5 * 60_000;
/**
 * A page has no room to hear of a save made elsewhere from: the account's list tells of it. Its copy here is brought up to date, and the page
 * shows it if its bytes are others (renamed only, it stays as it is).
 */
async function followPage(s: DocumentSession): Promise<void> {
  const { doc } = s;
  if (!account || doc.kind !== 'page' || !s.loaded || !doc.localId || doc.shared || doc.unsavedSince !== 0 || doc.behind || followedPages.has(doc)) return;
  const entry = library.entries.find((e) => e.local?.id === doc.localId);
  const cloud = entry?.cloud;
  if (!cloud || cloud.updatedAt <= (doc.holds ?? 0)) return;
  const last = followedWith.get(doc);
  const same = last?.version === cloud.updatedAt;
  if (same && performance.now() < last.next) return;
  const wait = same ? Math.min(last.wait * 2, FOLLOW_AGAIN_MAX_MS) : FOLLOW_AGAIN_MS;
  const again = () => void setTimeout(() => sessionShowing(doc) === s && void followPage(s), wait);
  followedPages.add(doc);
  followedWith.set(doc, { version: cloud.updatedAt, next: performance.now() + wait / 2, wait });
  try {
    const { info, bytes, usedBrowserCopy } = await openFromCloud(cloud, account.id);
    // Offline, it is the copy there was; and one with changes the account hasn't got stays as it is.
    if (usedBrowserCopy) return;
    if ((info.cloudUpdatedAt ?? 0) < cloud.updatedAt) return again();
    library.putLocal(info);
    if (sessionShowing(doc) !== s) return;
    doc.holds = info.cloudUpdatedAt;
    s.editors.page?.replaced(entry.key, new Uint8Array(bytes));
  } catch (e) {
    console.warn('the newer version of a page could not be fetched', e);
    again();
  } finally {
    followedPages.delete(doc);
  }
}
library.subscribe(() => sessions().forEach((s) => void followPage(s)));

/**
 * A sync changed documents: the list is read again, and the open document, if a file in the folder just replaced it (or it
 * was renamed or deleted there), is opened again from what is stored. One with edits not yet saved
 * (or one other people are editing at once) is left as it is: it is saved or merged the ordinary way, and the next sync decides.
 */
async function vaultChanged(touched: string[]): Promise<void> {
  await refreshLibrary();
  // A source changed elsewhere (another device, an agent editing the vault): what depends on it is updated now (docs/live-blocks.md §6).
  for (const id of touched) {
    const entry = library.entries.find((e) => e.local?.id === id || e.cloud?.id === id);
    if (entry?.local) sourceSaved(entry.local.id);
  }
  void liveKeeper.flush();
  await Promise.all(openDocuments().map((doc) => refreshIfTouched(doc, touched)));
}

/** An open document the vault sync changed (`touched`: ids on either side) gets what it has now, unless it is being edited. */
async function refreshIfTouched(doc: OpenDocument, touched: string[]): Promise<void> {
  // (A newer version already on its way into it goes first.)
  if (doc.localId) await newerVersions.get(doc.localId)?.done;
  if (!doc.localId || doc.shared || doc.unsavedSince !== 0 || doc.room?.mode === 'shared') return;
  const entry = library.entries.find((e) => e.local?.id === doc.localId);
  const cloudId = entry?.cloud?.id ?? entry?.local?.cloudId;
  if (!touched.includes(doc.localId) && !(cloudId && touched.includes(cloudId))) return;
  // The account's copy has the file's text now: make this browser's copy that, unless it has edits the account hasn't got.
  if (account && entry?.cloud) await openFromCloud(entry.cloud, account.id).catch(() => {});
  if (doc.unsavedSince === 0 && !(await refreshFromStore(doc))) await openStored(doc);
}

/** Whether a pane shows a document that what is stored can be put into in place. */
const takesStored = (s: DocumentSession): boolean =>
  s.loaded && !editorsOf(s).text.active && !s.annotating && !isPicture(s) && !isDrawing(s) && !s.embeddedDrawing && !s.view.grid;

/**
 * Puts what is stored for the open document into it in place, as edits (see the worker's `refresh`): only what changed is laid out again,
 * the caret and the view stay on the text they were on, and the new text is highlighted for a moment. False when it has to be opened again;
 * 'typed' when it was edited here meanwhile (those edits win, and nothing was put in).
 */
async function refreshFromStore(doc: OpenDocument, quiet = false): Promise<boolean | 'typed'> {
  // Still opening (a vault sync or the account's save arriving at launch): waited for, or the document would be opened all over again.
  if (!session.loaded && doc === session.doc) await nextDocumentReady(30_000, null);
  const s = sessionShowing(doc);
  if (!s) return true;
  if (!doc.localId || !takesStored(s)) return false;
  const saved = await getSaved(doc.localId).catch(() => null);
  // Renamed too: opened again, so everything that shows its name has the new one.
  if (!saved || sessionShowing(doc) !== s || saved.info.name !== doc.name) return false;
  const source = storedSource(saved.info.name, saved.bytes);
  if (usesTextEngine(source.kind, saved.bytes.byteLength)) return false;
  const said = saved.bytes.byteLength < CHUNK_MIN_FILE ? [new Uint8Array(saved.bytes.slice(0))] : [];
  const put = await refreshWith(source, undefined, quiet, s);
  // In, and the document is the saved copy now: its journal follows that copy, and holds nothing (the outside change put in included).
  // Done before anything else can run, so an edit made just after is kept on top of it (docs/edit-journal.md).
  if (put === true && sessionShowing(doc)) {
    doc.journal?.replaced(saved.info.updatedAt);
    doc.blank = !!saved.info.blank;
    doc.stored = saved.info;
    doc.on = { at: saved.info.updatedAt, bases: said };
    if (doc.room?.mode !== 'shared') doc.holds = saved.info.cloudUpdatedAt;
    doc.held = undefined;
    doc.behind = undefined;
    doc.reopen = false;
    if (doc.agreed) doc.agreed = agreedVersion(doc.localId); // it has that version now
    doc.openedFrom = undefined;
  }
  return put || !sessionShowing(doc);
}

/** Puts `source` (the open document's new content) into it in place, keeping the view on the text at its top; false if it can't be. */
function refreshWith(source: DocumentSource, changes?: number, quiet = false, s: DocumentSession = session): Promise<boolean | 'typed'> {
  const top = pageAt(s.view.width / 2, 0, s);
  return s.channel.refresh(source, top && { page: top.page.id, x: top.x, y: top.y }, changes, false, quiet);
}

/** Starts (or restarts, after signing in or out) keeping the vault folder in step. */
let vaultWatched = false;
async function connectVault(): Promise<void> {
  vaultService ??= VaultService.create(() => account?.id ?? null, {
    settled: flushUploads,
    changed: (touched) => void vaultChanged(touched),
    outside: fileFromOutside,
    cameIn: (localId) => pageMemory.setImported(localId),
    replaced: (pairs) => unread.carryOver(pairs),
    conflicted: (conflicts) => conflicts.forEach(({ name, copy }) => notify(t('app.conflictNotice', { before: name, name: copy }))),
    stillWritten: (name) => reportError(t('vault.stillWritten', { name }), 'info'),
    held: (files) => askAboutHeldUnasked(files, heldFiles),
    notEncrypted: (files, message) => reportError(t('encryption.heldFailed', { count: files.length, message: message.replace(/\.$/, '') })),
    leftInVault: (left) => void (puttingAway || tellLeft(left)),
    openLocalIds: () => openDocuments().flatMap((doc) => (doc.localId ? [doc.localId] : [])),
    inPlace: (files) => library.setVaultEntries(vaultMediaEntries((vaultMedia = files))),
    // The convert worker's script went with a deploy while this page was open: only reloading into the new version brings it back.
    oldBuild: async (message) => {
      if (!(await isChunkOfOldBuild(message, __BUILD_ID__))) return false;
      void updateNotice?.show();
      return true;
    },
  });
  if (vaultService && !vaultWatched) {
    vaultWatched = true;
    let last = vaultService.current.state;
    let kept = vaultService.current.root;
    vaultService.subscribe(({ state, message, root }) => {
      if (root !== kept) stillInVault = null; // it said what was left in the other one
      kept = root;
      // Said once when a problem starts, not on every retry: the Vault Folder dialog and the save panel keep showing it.
      if ((state === 'access' || state === 'error') && last !== state) notify(t(state === 'access' ? 'vault.problem.access' : 'vault.problem.error', { message: message ?? '' }));
      last = state;
    });
  }
  await vaultService?.start();
  // First launch with no folder: start with the default one (GolemDocs in the home folder), then show the Vault Folder dialog once
  // (it explains the folder and has Choose or Change), signed in or not. Closing it is an answer; File ▸ Vault Folder is
  // still there. Per device, so not in SYNCED_KEYS: a device that was asked before keeps no folder if it chose none.
  if (!vaultService || vaultService.current.root || vaultService.fixed) return;
  try {
    if (localStorage.getItem(VAULT_ASKED_KEY)) return;
    localStorage.setItem(VAULT_ASKED_KEY, 'yes');
  } catch {
    return; // no storage: better never asked than asked on every launch
  }
  await vaultService.useDefault().catch((error: unknown) => notify(t('vault.problem.error', { message: (error as Error).message ?? String(error) })));
  vaultDialog.open();
}


// Tools ▸ Word Count.
const wordCountDialog = new WordCountDialog({ send, focusEditor: focusInput, words: () => session.docWords });

// Tools ▸ Spelling and Grammar. The words the user adds to the dictionary are kept in this browser.
const USER_WORDS_KEY = 'word.userDictionary.v1';
const userWords = (): string[] => {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(USER_WORDS_KEY) ?? '[]');
    return Array.isArray(saved) ? saved.filter((w): w is string => typeof w === 'string') : [];
  } catch {
    return [];
  }
};
const addUserWord = (word: string): void => {
  try {
    localStorage.setItem(USER_WORDS_KEY, JSON.stringify([...new Set([...userWords(), word])]));
  } catch {
    // Storage unavailable: the word is accepted for this session only.
  }
};
/**
 * The keys a document's ignored words are kept under, best first: its account's id for it when it has one (the same on every device),
 * then its id in this browser. None while it is unsaved (the welcome document, or a new one before its first save): it is ignored for as long as it is open.
 */
function ignoredKeys(doc: OpenDocument): string[] {
  if (doc.builtIn) return [];
  const cloudId = doc.shared?.id ?? library.local.find((d) => d.id === doc.localId)?.cloudId;
  return [...(cloudId ? [`cloud:${cloudId}`] : []), ...(doc.localId ? [`local:${doc.localId}`] : [])];
}

/** A document has opened: what was ignored in it before is ignored again (the layout worker keeps each document's, from nothing). */
function startIgnored(doc: OpenDocument, s: DocumentSession = session): void {
  doc.ignored = ignoredKeys(doc).reduce((all, key) => {
    const saved = loadIgnored(key);
    return withIgnored(all, saved.words, saved.rules);
  }, doc.ignored);
  send({ kind: 'spellIgnored', ...doc.ignored }, s);
}

/** Writes what is ignored in the document where it is kept (once it has an id to be kept under). */
function rememberIgnored(doc: OpenDocument): void {
  const [key] = ignoredKeys(doc);
  if (key) saveIgnored(key, doc.ignored);
}

/** Ignore All and Ignore Rule: in the open document from now on, and the next time it is opened. */
function ignoreInDocument(words: string[], rules: string[]): void {
  session.doc.ignored = withIgnored(session.doc.ignored, words, rules);
  rememberIgnored(session.doc);
  send({ kind: 'spellIgnored', ...session.doc.ignored });
  // What counts as a mistake changed: a plain text file in the text editor is checked again.
  textView.spellReset();
}

const spellDialog: SpellDialog = new SpellDialog(document.body, {
  ignore: ignoreInDocument,
  send: (command) => {
    // A plain text file is checked by the text editor (the layout worker still holds the dictionaries and the words that were added or ignored).
    if (textView.active) {
      if (command.kind === 'spellNext') {
        void textView.spellNext(command.from, command.grammar).then((issue) => spellDialog.report({ issue }));
        return;
      }
      if (command.kind === 'insertText') return textEngine.insert(command.text);
      if (command.kind === 'replaceAll') {
        void textView.editor?.replaceFile({ text: command.text, caseSensitive: command.matchCase ?? false, wholeWord: command.wholeWord ?? false, regex: false }, command.with);
        return;
      }
    }
    send(command);
    // What counts as a mistake changed: a plain text file in the text editor is checked again.
    if (command.kind === 'spellCheck' || command.kind === 'spellWords') textView.spellReset();
  },
  selectedText: () => (textView.active ? (textView.selectedText ?? '') : session.selection.text),
  userWords,
  addUserWord,
  focusEditor: focusInput,
});

// Tools ▸ Thesaurus: the selected word, or the word at the caret (which is selected, so Replace can type over it).
const thesaurusDialog = new ThesaurusDialog(document.body, {
  pickWord: async () => {
    if (textView.active) {
      if (!textView.selectedText) textView.selectWord();
      return textView.selectedText ?? '';
    }
    // The selection shown here lags the keys pressed before Shift+F7 (moving the caret off a selection, say): it is read once the
    // worker has answered every one of them, or a word that is no longer selected would be looked up.
    await worker.ping().catch(() => {});
    if (!session.selection.text) {
      // Updates for earlier commands (moving the caret) may come first: wait for the word, for a second at most.
      const until = performance.now() + 1000;
      send({ kind: 'selectWord' });
      while (!session.selection.text && performance.now() < until) await Promise.race([nextSelection(), new Promise((resolve) => setTimeout(resolve, 100))]);
    }
    return session.selection.text;
  },
  selectedText: () => (textView.active ? (textView.selectedText ?? '') : session.selection.text),
  lookUp: (word) => worker.thesaurus(word),
  replace: (text) => (textView.active ? textEngine.insert(text) : send({ kind: 'insertText', text })),
  focusEditor: focusInput,
});

// Right click on an underlined word: change it, or ignore it.
const spellMenu = new SpellMenu({
  ignore: ignoreInDocument,
  send: (command) => {
    // In a plain text file the problem is selected: the suggestion types over it.
    if (textView.active && command.kind === 'insertText') textEngine.insert(command.text);
    else send(command);
    if (command.kind === 'spellWords') textView.spellReset();
  },
  addUserWord,
  focusEditor: focusInput,
});
/** File › New Folder: the Files pane is shown if it is not, then a folder starts there, ready to be named. */
function newFolder(): void {
  if (!paneShowing('files')) paneSystem?.show('files', { focus: false });
  filesPanel.newFolderHere();
}
/** File › New Project: as New Folder, with a Project.md in the folder (docs/ai-chat.md, Projects). */
function newProject(): void {
  if (!paneShowing('files')) paneSystem?.show('files', { focus: false });
  filesPanel.newProjectHere();
}
// --- Today's diary entry (diary.ts) ------------------------------------------------------------------

/** How long the entry is looked for in the vault folder and the account before one is made, at most (a connection that never answers). */
const DIARY_LOOK_MS = 5000;
/** The same for one that is in the vault folder, which a sync is about to take in: making another would give the day two. */
const DIARY_TAKE_IN_MS = 20_000;
/** How long the account may take to make the entry's folder; after that the entry is made without, and filed later. */
const DIARY_FOLDER_MS = 3000;
/** How long another tab looking for it is waited for. */
const DIARY_TURN_MS = 8000;
/** How long the account's settings are waited for before the folder is asked for. */
const DIARY_SETTINGS_MS = 3000;
/** How long an open may show nothing (uncovered, and not loaded) before it counts as failed: a damaged file. */
const DIARY_FAILED_MS = 5000;
/** How long an entry just opened may refuse text (its room or a newer version is being heard from) before the text is offered instead. */
const DIARY_REFUSED_MS = 8000;

/** How long the entry may take to take the words before it says that they wait. */
const DIARY_SLOW_MS = 500;

const pause = (ms: number): Promise<void> => new Promise((resolve) => setTimeout(resolve, ms));
/** What `work` gives, or undefined when it fails or takes longer. */
const within = <T>(ms: number, work: Promise<T>): Promise<T | undefined> => Promise.race([work.catch(() => undefined), pause(ms).then(() => undefined)]);

/** Puts text at the end of what a pane shows, wherever the keyboard is; false if it can't be changed now, null if it never can (a PDF, a sheet). */
async function appendText(s: DocumentSession, text: string): Promise<boolean | null> {
  const was = session.id;
  if (s.doc.shared?.role === 'viewer') return null;
  if (!backInto(s.id)) return false;
  try {
    if (textView.active) return textView.editor?.append(text) ?? false;
    if (sheetView.active || slidesView.active || mediaView.active || pageView.active || isBook() || isPicture() || isDrawing() || s.doc.kind === 'pdf') return null;
  } finally {
    giveBack(was);
  }
  commandsSent++; // the caret is put somewhere: not where it was left
  const doc = s.doc;
  // The worker says which it is, however late: past the time it is given it refuses the text itself. No answer comes from one that has stopped.
  let waiting = true;
  const gone = (async () => {
    while (waiting && sessionShowing(doc) && !doc.failed) await pause(100);
    if (waiting && !doc.failed) await pause(2000);
    return false;
  })();
  const done = await Promise.race([s.channel.appendText(text, Date.now() + DIARY_REFUSED_MS).catch(() => false), gone]);
  waiting = false;
  const now = sessionShowing(doc);
  if (done && text && now) documentEdited(now);
  return done;
}

/** Offers back what was typed and has nowhere to go, once the person has stopped typing; one after another. */
let offering: Promise<void> = Promise.resolve();
function offerText(text: () => string, forNew = false): void {
  offering = offering.then(async () => {
    await typeAhead.paused();
    const words = text();
    const at = document.activeElement;
    if (words.trim()) await showHeldText(words, forNew, (dialog) => typeAhead.settle(dialog, undefined, true));
    if (!dashboard.visible) focusInput();
    else if (at instanceof HTMLElement && !isDocumentField(at)) at.focus();
  });
}

/** One press of File › Today's Diary Entry, in the active pane. What is typed there from now on is held until the entry takes it. */
function beginDiary(): DiaryTurn {
  const pane = session.id;
  let mine = newAsk(pane, true);
  nextOpen(pane); // a document still on its way there gives way to this one
  const current = (): boolean => asks.get(pane) === mine && paneSessions.has(pane);
  const here = (): boolean => session.id === pane;
  const making: Making = { opens: 0, needs: 1, asked: false, pane, current, owner: accountForFiles()?.id };
  news.set(pane, making);
  // Held until the turn ends, however long that takes. Let go of (the person went on in another pane, or to another document), it is kept here.
  let words = '';
  const typing = { asked: false, pane };
  const replay = typeAhead.hold(typing, (text) => void (words += text), (text) => offerText(() => text, true));
  // Pressed in a search box or a list: what is typed next is for the entry. In the document's own input, so that dead keys and input methods work.
  const from = document.activeElement;
  if (!isDocumentField(from) && !modalOpen()) focusTextInput(input);
  /** Nothing opened: the keyboard goes back to where it was on the Documents screen, not to the document behind it. */
  const backToDocuments = (): void => {
    if (!dashboard.visible || !isDocumentField(document.activeElement)) return;
    if (from instanceof HTMLElement && from !== document.body && !isDocumentField(from) && from.isConnected) from.focus();
    else (document.activeElement as HTMLElement).blur();
  };
  let ended = false;
  const uncovered = (): void => {
    if (paneSessions.get(pane)?.editors.loading?.visible) uncover(pane);
  };
  const finish = (): void => {
    if (ended) return;
    ended = true;
    notComing(making);
    const offered = words.trim() || typeAhead.holds(typing);
    if (!offered || !here()) {
      if (waitingFor) waitingFor.hide();
      if (current()) uncovered();
    }
    // Still held as long as the person types on: it is the rest of the same words. It says so meanwhile.
    if (offered) {
      const s = paneSessions.get(pane);
      if (s && current() && here()) sayWaiting(s);
      offerText(() => {
        if (waitingFor && current()) {
          waitingFor.hide();
          uncovered();
        }
        const text = words + typeAhead.take(typing);
        if (here()) backToDocuments();
        return text;
      });
    } else {
      typeAhead.take(typing);
      if (here()) backToDocuments();
      if (current() && here() && !dashboard.visible) focusInput();
    }
  };
  /** The entry is there and can't take the words yet: covered, saying that they wait, so nothing is typed unseen. */
  let waitingFor: LoadingScreen | null = null;
  const sayWaiting = (s: DocumentSession): void => {
    const { loading } = s.editors;
    if (!loading) return;
    waitingFor = loading;
    if (!loading.visible) loading.show(t('diary.title'), true);
    loading.update(t('diary.waiting'));
  };
  /** Waits for what was asked for to open in the pane; null when something else took its place, or it can't be opened. */
  const opened = async (isIt: (s: DocumentSession) => boolean, coming: (s: DocumentSession) => boolean): Promise<DocumentSession | null> => {
    let given = performance.now();
    for (;;) {
      const s = paneSessions.get(pane);
      if (!s || !current()) return null;
      const covered = !!s.editors.loading?.visible;
      if (isIt(s) && s.loaded && !covered) return s;
      // (Between one step of an open and the next, neither may show for a moment.)
      if (covered) given = performance.now();
      else if (performance.now() - given > (coming(s) ? DIARY_FAILED_MS : 1000)) return null;
      await pause(10);
    }
  };
  /** Puts what was typed at the end of the entry, and the caret after it (`caret`: with nothing typed too), then lets go of the keyboard. */
  const deliver = async (s: DocumentSession, caret: boolean): Promise<void> => {
    const { doc } = s;
    const until = performance.now() + DIARY_REFUSED_MS;
    // The worker may be slow even to say that it can't.
    let asking = true;
    const slow = window.setInterval(() => {
      const showing = sessionShowing(doc);
      if (asking && showing && (words || typeAhead.holds(typing)) && performance.now() > until - DIARY_REFUSED_MS + DIARY_SLOW_MS) sayWaiting(showing);
    }, 100);
    for (;;) {
      const typed = words || typeAhead.any;
      if (!typed && !caret) break;
      const showing = sessionShowing(doc) ?? (current() ? paneSessions.get(pane) : undefined);
      if (!showing || showing.doc.failed) break;
      // A newer version of it is about to come in, and where both changed the same place it wins: the words wait for it.
      const newer = !!typed && (!!showing.doc.behind || !!showing.doc.merging || (!!showing.doc.localId && newerVersions.has(showing.doc.localId)));
      const ready = !newer && showing.loaded && (await appendText(showing, ''));
      if (ready === null) break;
      if (!ready && typed) sayWaiting(showing);
      if (ready) {
        asking = false;
        waitingFor?.hide(); // before the holding ends: a key pressed on a covered document goes nowhere
        const text = words + typeAhead.take(typing);
        words = text && !(await appendText(showing, text)) ? text : '';
        break;
      }
      if (!typed || performance.now() > until) break;
      await pause(50);
    }
    window.clearInterval(slow);
    finish();
  };
  return {
    current,
    here,
    cover: (on) => {
      const s = paneSessions.get(pane);
      if (!s || !current()) return;
      if (!on) return void s.editors.loading?.hide();
      if (here()) document.dispatchEvent(new Event('wm-caret-off'));
      if (!s.editors.loading?.visible) s.editors.loading?.show(t('diary.title'));
    },
    end: finish,
    open: async (entry) => {
      notComing(making);
      const shown = entry.local && sessions().find((s) => s.doc.localId === entry.local!.id && !opensNext(s));
      if (shown) {
        uncovered();
        if (here()) {
          activate(shown, { quiet: true });
          dashboard.hide();
          focusInput();
        }
        return deliver(shown, false);
      }
      const was = session.id;
      const before = paneSessions.get(pane)?.doc;
      if (!backInto(pane)) return finish();
      libraryHost.open(entry, { pane, meanwhile: true });
      mine = asks.get(pane)!;
      giveBack(was);
      const s = await opened((x) => x.doc !== before, (x) => opensNext(x) || x.doc !== before);
      if (s) await deliver(s, true);
      else finish();
    },
    make: async (path, parentId) => {
      const place = findDiaryEntry(path, library.entries, library.folders);
      await chromeHost.perform({ kind: 'new', folderId: parentId, docKind: path.kind, name: path.name, making });
      const s = await opened((x) => x.doc.making === making && making.opens >= making.needs, () => making.needs > 0);
      if (!s) return finish();
      const { doc } = s;
      const takes = (): boolean => (textView.editor ?? sheetView.editor)?.takesTyping !== false;
      const failed = performance.now() + DIARY_FAILED_MS;
      while (here() && !takes() && current() && performance.now() < failed) await pause(10);
      // In a PDF, a picture or a drawing the keys would pick tools.
      const typedInto = takes() && !isPicture(s) && !isDrawing(s) && doc.kind !== 'pdf';
      // Blank, so every key can be typed again as it was pressed; unless the person has gone on to something else meanwhile.
      if (typedInto && !words && typeAhead.any && here() && current() && !modalOpen() && !(isFormField(document.activeElement) && !isDocumentField(document.activeElement))) {
        focusInput();
        replay(true);
      }
      if (words || typeAhead.any) await deliver(s, false);
      else finish();
      // Under way until it is listed, so asking again finds it.
      const until = performance.now() + TYPE_AHEAD_MS;
      while (sessionShowing(doc) && !doc.localId && performance.now() < until) await pause(50);
      await saving;
      if (!doc.localId) return;
      const owner = accountForFiles(); // (who is signed in may not be heard yet)
      if (owner && place.at === 'none' && place.missing.length) {
        keepUnfiled([...unfiledEntries(), { id: doc.localId, owner: owner.id, at: parentId, folders: path.folders, name: path.name }]);
        showToast(t('diary.unfiled', { folder: path.folders.join('/') }), 'info');
        if (folderCame) void fileDiary(); // it came while the entry was being made
      }
      // Saved for whoever was signed in last, before the server said who is: looked at again once it has.
      const savedFor = (await getSavedInfo(doc.localId))?.owner;
      if (savedFor && (!accountResolved || savedFor !== account?.id)) {
        madeEarlyHere.add(doc.localId);
        keepEarlyEntries([...earlyEntries().filter((e) => e.id !== doc.localId), { id: doc.localId, owner: savedFor, folders: path.folders, name: path.name }]);
        if (accountResolved) {
          const early = await releaseEarly();
          await refreshLibrary();
          placeEarly(early);
          void fileDiary();
        }
      }
      while (sessionShowing(doc) && !library.entries.some((e) => e.local?.id === doc.localId) && performance.now() < until) await pause(50);
    },
  };
}

/** The account has answered with a folder for an entry since it was given up waiting for. */
let folderCame = false;

/** File › Today's Diary Entry. */
const diary = new DiaryOpener({
  now: () => new Date(),
  pattern: diaryPattern,
  settings: async () => void (await within(DIARY_SETTINGS_MS, accountKnown.then(() => settingsIn))),
  // What is typed as it opens is held with the rest, for the entry.
  ask: () => askDiaryPattern(async (dialog) => void (await typeAhead.settle(dialog))),
  paused: () => typeAhead.paused(),
  notSynced: () => showToast(t('diary.notSynced'), 'info'),
  library: () => ({ entries: library.entries, folders: library.folders, unfiled: unfiledEntries().filter((u) => u.owner === (accountForFiles()?.id ?? null)) }),
  unlocked: isUnlocked,
  unlock: () => showUnlock(),
  stillLocked: () => showToast(t('diary.locked'), 'info'),
  several: (count) => showToast(t('diary.several', { count: String(count) }), 'info'),
  made: () => {
    if (!accountForFiles() && lapsedAccount()) showToast(t('diary.lapsed'), 'info');
  },
  begin: beginDiary,
  refresh: async (path, fresh) => {
    const user = accountForFiles();
    let answered = !user;
    // A list asked for a moment ago (as the page opened, say) will do; other tabs' copies are read again.
    const listed = (fresh || !user ? refreshLibrary() : library.recent(2000).then(() => library.reloadLocal())).then(() => (answered ||= !library.problem));
    // A file put in the vault folder a moment ago (by an agent, say) isn't in the library until a sync takes it in.
    const vault = fresh ? null : vaultService;
    const there = async (): Promise<boolean> => (await within(DIARY_LOOK_MS, vault?.has((file) => isDiaryFile(path, file)) ?? Promise.resolve(false))) ?? false;
    const missing = (): boolean => findDiaryEntry(path, library.entries, library.folders).at === 'none';
    let [onDisk] = await Promise.all([there(), within(DIARY_LOOK_MS, listed)]);
    if (onDisk && missing()) {
      await within(DIARY_TAKE_IN_MS, vault!.syncAfterCurrent().then(refreshLibrary));
      onDisk = missing() && (await there());
    }
    return { answered, onDisk };
  },
  folders: async (missing, parentId) => {
    if (!accountForFiles()) return vaultFolder(missing, parentId);
    folderCame = false;
    let late = false;
    const making = vaultFolder(missing, parentId);
    making.then(() => {
      if (!late) return;
      folderCame = true;
      void fileDiary();
    }, () => undefined);
    const folder = await within(DIARY_FOLDER_MS, making);
    late = folder === undefined;
    return folder ?? null;
  },
  alone: async (work) => {
    if (!navigator.locks) return work();
    let started = false;
    const mine = (): Promise<void> => ((started = true), work());
    try {
      await navigator.locks.request('golem-diary', { signal: AbortSignal.timeout(DIARY_TURN_MS) }, mine);
    } catch (e) {
      if (started) throw e;
      await work(); // another tab has it, and is stuck
    }
  },
});

/** Now that it is known who is signed in: entries made for an account that isn't, or has no sync, become this browser's own (`Early`). */
async function releaseEarly(): Promise<Early[]> {
  const entries = earlyEntries();
  const released: Early[] = [];
  const kept: Early[] = [];
  for (const entry of entries) {
    if (entry.owner === account?.id) continue;
    // One left by an earlier page may be someone else's than whoever is here now: it stays its account's, unless that one is signed in
    // without sync.
    if (entry.owner !== signedIn?.id && !madeEarlyHere.has(entry.id)) {
      kept.push(entry);
      continue;
    }
    try {
      await releaseToGuest(entry.owner, entry.id);
      released.push(entry);
    } catch {
      return released; // tried again the next time the page opens
    }
  }
  if (entries.length) keepEarlyEntries(kept);
  // (Someone else is signed in: what was made in this page is theirs, as anything made here before that is.)
  if (released.length && account) await adoptGuestDocuments(account.id).catch(() => []);
  return released;
}

/** The folder a released entry was in is the account's. It is today's wherever it shows, and goes in a folder of the same name. */
function placeEarly(released: readonly Early[]): void {
  for (const { id, folders, name } of released) {
    const entry = library.entries.find((e) => e.local?.id === id);
    if (entry) keepUnfiled([...unfiledEntries().filter((u) => u.id !== id), { id, owner: account?.id ?? null, at: folderOf(entry, library.folders), folders, name }]);
  }
  if (released.length && !account && lapsedAccount()) showToast(t('diary.lapsed'), 'info');
}

/** Entries made while their folder couldn't be are put in it, now the account answers. */
let filingDiary: Promise<void> | null = null;
function fileDiary(): Promise<void> {
  return (filingDiary ??= fileDiaryNow()
    .catch(() => undefined) // offline again: tried as the connection comes back
    .finally(() => (filingDiary = null)));
}
async function fileDiaryNow(): Promise<void> {
  for (const unfiled of unfiledEntries()) {
    if (unfiled.owner !== (account?.id ?? null) || library.problem) continue;
    const done = (): void => keepUnfiled(unfiledEntries().filter((u) => u.id !== unfiled.id));
    await library.reloadLocal();
    const entry = library.entries.find((e) => e.local?.id === unfiled.id);
    // Deleted, or moved or renamed by the person: it is where they want it.
    if (!entry || (!entry.locked && !waitsWhereMade(unfiled, entry, library.folders))) {
      done();
      continue;
    }
    const place = findDiaryEntry({ ...unfiled, kind: 'md' }, library.entries, library.folders);
    if (entry.locked || place.at === 'locked') continue; // which folder is its own can't be told until it is unlocked
    const to = await vaultFolder(unfiled.folders);
    if (to === unfiled.at) done();
    // An ordinary document is only encrypted when the person says so: it stays where it is, and is still found there.
    else if (!crossesEncryption([{ kind: 'doc', entry }], to)) {
      await moveEntries([entry], to);
      done();
      await refreshLibrary();
    }
  }
}

/** A new project's notes, copied from `AI/Project Template.md` when the vault has one. */
const PROJECT_TEMPLATE = 'AI/Project Template.md';
/** Writes a new project's Project.md in `folderId`: the vault's template when there is one, else the built-in one. */
async function fillProject(folderId: string): Promise<void> {
  const template = library.entries.find((e) => vaultPath(e).toLowerCase() === PROJECT_TEMPLATE.toLowerCase());
  const bytes = template ? await storedBytes(template).catch(() => null) : null;
  const text = bytes ? new TextDecoder().decode(bytes) : `${t('chat.project.template')}\n`;
  const info = await saveSaved({ name: 'Project.md', bytes: new TextEncoder().encode(text), owner: account?.id, folderId });
  library.putLocal(info);
  void refreshLibrary();
  if (account) scheduleUpload(info.id);
}
function toggleFilesPanel(): void {
  paneSystem?.toggle('files');
}

/** Where the menu being asked for goes, and, when the pointer only rests on the mistake, the point to select it at if a suggestion is chosen. */
type SpellMenuAt = { x: number; y: number; hover?: { page: number; px: number; py: number }; /** Asked for at the caret (the menu key): it opens under the caret as the answer finds it. */ caret?: boolean };
let spellMenuAt: SpellMenuAt | null = null;

/** The menu for a mistake the layout worker found at a point: after a right click, or because the pointer rested there. */
function showSpellMenu(issue: SpellIssue | null, at: SpellMenuAt | null): void {
  if (!at) return;
  if (!at.hover) {
    if (issue) spellMenu.show(issue, at.x, at.y);
    return;
  }
  // The pointer rested here: a right-click menu that is open is left alone; the mistake menu follows the pointer from one mistake to the next, and goes when it is on none.
  if (spellMenu.isOpen && !spellMenu.isHover) return;
  if (!issue) return spellMenu.close(false);
  if (spellMenu.isHover && spellMenu.issue?.text === issue.text && spellMenu.issue.message === issue.message) return;
  const { page, px, py } = at.hover;
  const select = () => void (textView.active ? textView.spellIssueAt(px, py) : send({ kind: 'spellAt', page, x: px, y: py }));
  spellMenu.show(issue, at.x, at.y + SPELL_HOVER_BELOW_PX, { select });
}

// The pointer resting on a squiggle opens the same menu after a pause (it does not move the caret or select the word, so typing is not in its way).
const SPELL_HOVER_DELAY_MS = 600;
/** The menu opens this far under the pointer, so it does not cover the word. */
const SPELL_HOVER_BELOW_PX = 18;
/** The pointer may cross this much space between the word and its menu without the menu going. */
const SPELL_HOVER_BRIDGE_PX = 32;
let spellHoverTimer = 0;

function spellHoverStop(): void {
  window.clearTimeout(spellHoverTimer);
  spellHoverTimer = 0;
}

/** The pointer moved over the document with no button down: look for a mistake under it once it is still. */
function spellHoverMoved(e: PointerEvent): void {
  spellHoverStop();
  if (spellMenu.isOpen && !spellMenu.isHover) return;
  // On the menu (or the way to it): it stays.
  if (spellMenu.isHover && spellMenu.near(e.clientX, e.clientY, SPELL_HOVER_BRIDGE_PX)) return;
  if (!spellMenu.isHover && !spellDialog.checkingLive) return;
  const at = { x: e.clientX, y: e.clientY, ox: e.offsetX, oy: e.offsetY };
  spellHoverTimer = window.setTimeout(() => {
    spellHoverTimer = 0;
    // Only while the editor has the keyboard (not while the person types in a dialog), and nothing else is in the way.
    const editing = textView.active ? textView.hasFocus : document.activeElement === input;
    if (!editing || session.annotating || !session.loaded) return;
    if (textView.active) {
      void textView.spellIssueAt(at.ox, at.oy, false).then((issue) => showSpellMenu(issue, { x: at.x, y: at.y, hover: { page: 0, px: at.ox, py: at.oy } }));
      return;
    }
    const hit = pageAt(at.ox, at.oy);
    if (!hit) return void (spellMenu.isHover && spellMenu.close(false));
    spellMenuAt = { x: at.x, y: at.y, hover: { page: hit.page.id, px: hit.x, py: hit.y } };
    send({ kind: 'spellAt', page: hit.page.id, x: hit.x, y: hit.y, select: false });
  }, SPELL_HOVER_DELAY_MS);
}
onSurfaces('pointerleave', spellHoverStop);
onSurfaces('pointerdown', spellHoverStop, true);
window.addEventListener('keydown', spellHoverStop, true);

onSurfaces('contextmenu', (e) => {
  // The menu takes the pointer: a press that was under way is over, and the editor keeps the keyboard.
  endPointer();
  if (sheetView.active || slidesView.active) {
    e.preventDefault();
    (sheetView.active ? sheetView : slidesView).contextMenu(e.clientX, e.clientY, e.offsetX, e.offsetY);
    return;
  }
  const at = { x: e.clientX, y: e.clientY };
  if (textView.active) {
    // A plain text file: a mistake's menu, from the text editor's own marks, else the clipboard's.
    e.preventDefault();
    if (!spellDialog.checkingLive) return clipboardMenu(at);
    void textView.spellIssueAt(e.offsetX, e.offsetY).then((issue) => (issue ? spellMenu.show(issue, at.x, at.y) : clipboardMenu(at)));
    return;
  }
  // A drawing: the shape under the pointer is picked first, so the menu acts on it.
  if (isDrawing() && vector?.editor.active) vector.editor.pickAt(e.clientX, e.clientY);
  // A drawing, a picture, a PDF's form and notes, or off the pages: the clipboard's menu, for what is selected.
  const hit = session.annotating || isPicture() || isDrawing() ? null : pageAt(e.offsetX, e.offsetY);
  if (!hit) {
    if (!session.loaded || session.doc.none) return;
    e.preventDefault();
    return clipboardMenu(at);
  }
  // A picture of the text has its own menu (a mistake under a picture is not shown, so it is the picture's).
  if (FORMATS[session.doc.kind].editable && !isPicture() && !isDrawing() && hit.page.images.some((i) => hit.x >= i.x && hit.x <= i.x + i.width && hit.y >= i.y && hit.y <= i.y + i.height)) {
    e.preventDefault();
    focusInput();
    void pictureMenu(hit, at).then((shown) => {
      if (!shown) {
        spellMenuAt = at;
        send({ kind: 'spellAt', page: hit.page.id, x: hit.x, y: hit.y, check: spellDialog.checkingLive });
      }
    });
    return;
  }
  e.preventDefault();
  // A file that can't be edited and isn't being checked has nothing to ask the worker: the clipboard's menu.
  if (!spellDialog.checkingLive && !FORMATS[session.doc.kind].editable) return clipboardMenu(at);
  // A mistake under the pointer has its menu; otherwise the clipboard's, with a word's synonyms and a table's commands (the worker says which).
  focusInput();
  spellMenuAt = at;
  send({ kind: 'spellAt', page: hit.page.id, x: hit.x, y: hit.y, check: spellDialog.checkingLive });
});

// The same menu from the keyboard: the menu key or Shift+F10 in the document opens it for the word at the caret, under it,
// with the keyboard in the menu (its synonyms, the Thesaurus, a mistake's suggestions, a table's commands).
function caretMenu(): boolean {
  if (sheetView.active || slidesView.active || !session.loaded || session.doc.none) return false;
  // Where there is no caret to put it under (a plain text file, a drawing, a picture, a PDF's form): the clipboard's menu, at the document's corner.
  if (!session.selection.caret || textView.active || session.annotating || isPicture() || isDrawing() || (!spellDialog.checkingLive && !FORMATS[session.doc.kind].editable)) {
    clipboardMenu(caretPoint());
    return true;
  }
  // The worker answers about its own caret, which keys typed just before may have moved beyond the one shown here.
  spellMenuAt = { ...caretPoint(), caret: true };
  send({ kind: 'spellAt', page: session.selection.caret.page, x: 0, y: 0, caret: true, check: spellDialog.checkingLive });
  return true;
}
/** Under the caret, in the window. */
function caretPoint(): { x: number; y: number } {
  const caret = session.selection.caret;
  const page = caret && session.pagesById.get(caret.page);
  const rect = session.surface.getBoundingClientRect();
  if (!caret || !page) return { x: rect.left + 40, y: rect.top + 40 };
  const scale = session.view.camera.zoom * CSS_PX_PER_POINT;
  return { x: rect.left + (page.x + caret.x - session.view.camera.x) * scale, y: rect.top + (page.y + caret.y + caret.height - session.view.camera.y) * scale };
}
input.addEventListener('keydown', (e) => {
  if (e.key === 'F10' && e.shiftKey && !e.ctrlKey && !e.metaKey && !e.altKey && caretMenu()) e.preventDefault();
});
// A plain text file has its own editor and textarea: the menu key or Shift+F10 there opens the clipboard's menu.
window.addEventListener(
  'keydown',
  (e) => {
    if (!textView.active || !textView.hasFocus || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key !== 'ContextMenu' && !(e.key === 'F10' && e.shiftKey)) return;
    e.preventDefault();
    e.stopPropagation();
    clipboardMenu(caretPoint());
  },
  true,
);
// The menu key sends a `contextmenu` to the focused textarea; the browser's own menu for it would offer nothing useful.
input.addEventListener('contextmenu', (e) => {
  if (e.button === 2) return;
  if (caretMenu()) e.preventDefault();
});

// The dashboard of all documents (File ▸ Dashboard). Opening a document from it goes through the
// same paths as File ▸ Open Recent.
/** What the Documents screen and the Files Sidebar both ask of the app: one copy, so the two can't drift apart. */
/** Chats opened with Open as Document, by their ids: they open as documents, not in the chat panel, for the rest of this session. */
const asDocumentIds = new Set<string>();

const libraryHost = {
  unsent: (entry: LibraryEntry) => (entry.local && account ? uploads.failures.get(entry.local.id) : undefined) ?? null,
  // What the person hasn't seen yet (docs/unread.md), for the Files pane and the Documents screen.
  unread: {
    active: () => account !== null && unread.state.kept,
    isUnread: (entry: Pick<LibraryEntry, 'cloud' | 'vault'>) => unread.isUnread(entry),
    folders: () => foldersWithUnread(unread.state, library.folders, library.entries),
    mark: (entries: Pick<LibraryEntry, 'cloud'>[], read: boolean) =>
      read ? unread.markReadByHand(entries.flatMap((e) => (e.cloud ? [{ id: e.cloud.id, version: e.cloud.updatedAt }] : []))) : unread.markUnread(entries.flatMap((e) => (e.cloud ? [e.cloud.id] : []))),
    markAll: () => unread.markAllRead(),
    entryUpdates: (entry: Pick<LibraryEntry, 'cloud' | 'vault'>) => entryUpdates(unread.state, entry, library.folders),
    folderUpdates: (folder: Folder) => updatesOf(unread.state, folder.id, folder.parentId, library.folders),
    setTracked: setUpdatesTracked,
  },
  isChat: (entry: LibraryEntry) => aiOn() && isChatEntry(entry),
  openAsDocument: (entry: LibraryEntry) => {
    for (const id of [entry.local?.id, entry.cloud?.id]) if (id) asDocumentIds.add(id);
    libraryHost.open(entry);
  },
  // File › Open and the Files pane both offer it on a folder of the account (docs/folder-sharing.md).
  shareFolder: (folder: Folder) => showFolderShareDialog({ id: folder.id, name: folder.name }),
  canShowInVault,
  showInVault: (item: { doc: LibraryEntry } | { folder: Folder }) => void showInVault(item),
  open: (entry: LibraryEntry, ask: Omit<OpenAsk, 'key'> = {}) => {
    // A locked encrypted document opens by being unlocked first (docs/encrypted-folders.md).
    if (entry.locked) {
      void showUnlock().then((unlocked) => {
        const fresh = unlocked ? library.entries.find((e) => e.key === entry.key) : undefined;
        if (fresh && !fresh.locked) libraryHost.open(fresh, ask);
      });
      return;
    }
    newDocumentFolder = null;
    newAsk(ask.pane, ask.meanwhile); // the one already open too, which openSource takes for a reopening of the app's own
    showLoading(entry.name);
    // Someone else's (Recent lists those shared with the person): opened as the Documents screen opens it, from what is known of it.
    if (isSharedWithMe(entry)) sharedDocs.set(entry.cloud!.id, entry.cloud!);
    openSource(sourceOf(entry), 'push', ask);
    // Its versions finish converting, if that was cut short.
    if (entry.encrypted && entry.cloud?.wrappedKey && isUnlocked()) void finishVersions(entry.cloud.id, entry.cloud.wrappedKey).catch(() => undefined);
  },
  warm: (entry: LibraryEntry) => {
    if (entry.cloud && !isSharedWithMe(entry) && opensFromCloud(entry)) prefetchFromCloud({ id: entry.cloud.id, updatedAt: entry.cloud.updatedAt });
  },
  newDocument: (folderId: string | null, docKind?: DocumentKind) => {
    void Promise.resolve(chromeHost.perform({ kind: 'new', folderId, docKind })).then(focusInput);
  },
  importFile: (folderId: string | null) => void chromeHost.perform({ kind: 'import', folderId }),
  importFolder: (folderId: string | null) => void chromeHost.perform({ kind: 'importFolder', folderId }),
  dropFile,
  // What was deleted is in the trash now: a trash that has been looked at is listed again.
  // A vault-only file (audio or video too big for the account) is never deleted from here: it is in Finder's hands.
  delete: (entries: LibraryEntry[], folderIds?: string[]) => deleteListed(entries, folderIds),
  trash: trashActions,
  share: (id: string, name: string) => {
    const entry = library.entries.find((e) => e.cloud?.id === id);
    showShareDialog({ name, people: { id }, ...(entry && { liveSources: liveKeeper.tableSources(entry.key).catch(() => []), pageReads: pageReadsOf(entry) }) });
  },
  rename: renameListed,
  // Whose documents to list: before the plan is known, the account last signed in here (a head start).
  account: accountForFiles,
  signedIn: () => signedIn,
};

/** Deletes listed documents and folders (to the account's trash or this browser's), as Files and the Documents screen do. */
function deleteListed(entries: LibraryEntry[], folderIds?: string[]): Promise<void> {
  return deleteEverywhere(entries.filter((e) => !e.vault), folderIds).finally(() => {
    if (trashStore.loaded) void trashStore.refresh();
  });
}

/**
 * The chat's move_note and delete_note (chat/host.ts): a document or folder moved, renamed or sent to Trash as the Files sidebar does
 * it, so the links to it follow (folderOps' link keeper). What crosses into or out of an encrypted folder is left to the person, who is
 * asked about keys there; audio or video kept only in the vault folder is moved in the file manager.
 */
const chatPlaces = {
  async move(item: PlaceItem, names: readonly string[], name: string): Promise<PlaceOutcome> {
    if (item.kind === 'doc' && item.entry.vault) return 'vault';
    const to = names.length ? await vaultFolder(names) : null;
    if (crossesEncryption([item], to)) return 'encrypted';
    if (item.kind === 'folder') {
      const { folder } = item;
      const change = { ...(name !== folder.name && { name }), ...(to !== folder.parentId && { parentId: to }) };
      if (Object.keys(change).length) await updateFolder(accountForFiles() !== null, folder, change);
    } else {
      // Moved first and listed again, then renamed: each change's links are written from the library as it then is.
      if (folderOf(item.entry, library.folders) !== to) {
        await moveEntries([item.entry], to);
        await refreshLibrary();
      }
      const entry = library.entries.find((e) => e.key === item.entry.key) ?? item.entry;
      if (name !== entry.name) await renameListed(entry, name);
    }
    await refreshLibrary();
    return 'done';
  },
  async trash(item: PlaceItem): Promise<PlaceOutcome> {
    if (item.kind === 'doc') {
      if (item.entry.vault) return 'vault';
      await deleteListed([item.entry]);
    } else await removeFolderTree(library.folders, library.entries, [item.folder], (entries, folderIds) => deleteListed(entries, folderIds));
    await refreshLibrary();
    return 'done';
  },
};

/** Renames a listed document to `name` (a whole file name): an open one, in any pane, through its editor, so it is saved under it; any other as it is kept. */
async function renameListed(entry: LibraryEntry, name: string): Promise<void> {
  // The list shows the new name as soon as this has been called, before the change is made.
  const before = librarySnapshot();
  const keys = openedAs(entry);
  const shows = (s: DocumentSession) => {
    const ids = documentIds(s.doc);
    return (s.viewKey !== null && keys.includes(s.viewKey)) || (ids.localId !== null && entry.local?.id === ids.localId) || (ids.cloudId !== null && entry.cloud?.id === ids.cloudId);
  };
  const shown = () => [activeSession(), ...sessions()].find(shows);
  // An .xml takes another extension only as a text file: as Markdown, say, a DocBook book would be nothing but its markup.
  if (isXmlName(entry.name) && !isXmlName(name) && !shown() && !(await isPlainXml(entry))) {
    const kept = renamedFileName(entry.name, name, false);
    if (!kept) return;
    name = kept;
  }
  const linksAfter = keepLinks({ kind: 'rename', key: entry.key, name }, before);
  const open = shown();
  if (open) {
    const kept = renameDocument(name, open) !== null;
    if (kept) await saveNow(open);
    linksAfter(kept);
    if (!kept) throw new Error(t('app.renameRefused'));
    return;
  }
  // It may be on its way to a pane, already read under its old name: `beginOpen` gives it this one.
  const renamed = { from: [...keys.flatMap((key) => renamedUnopened.get(key)?.from ?? []), entry.name], name, saved: false };
  for (const key of keys) renamedUnopened.set(key, renamed);
  try {
    await saving; // the last save of it, just after leaving it, still has the old name
    await renameEntry(entry, name);
    renamed.saved = true;
    linksAfter();
    if (entry.cloud) {
      // Opened from now on, it is under the new name, though the account hasn't been listed again.
      const listed = library.cloud.find((d) => d.id === entry.cloud!.id);
      if (listed && !listed.encrypted) library.putCloud({ ...listed, name });
      // Downloaded while the account was being told: a copy that wasn't here to be renamed.
      const copy = entry.local ? undefined : (await listSaved()).find((d) => d.cloudId === entry.cloud!.id);
      if (copy && renamed.from.includes(copy.name)) {
        await setSavedName(copy.id, name);
        await library.reloadLocal();
      }
    }
  } catch (e) {
    linksAfter(false); // (nothing, once they were written)
    for (const key of keys) if (renamedUnopened.get(key) === renamed) renamedUnopened.delete(key);
    throw e;
  }
}

/** Whether a listed .xml file is plain text, as far as its bytes can be had: not one of the documents written in XML, nor one kept as a document. */
async function isPlainXml(entry: LibraryEntry): Promise<boolean> {
  try {
    const bytes = (entry.local && !opensFromCloud(entry) ? (await getSaved(entry.local.id))?.bytes : null) ?? (entry.cloud ? await downloadDocument(entry.cloud.id) : null);
    return !!bytes && sourceFromFile(entry.name, bytes)?.kind === 'txt';
  } catch {
    return false;
  }
}

/** What a listed document may be opened as (`openSource`). */
const openedAs = (entry: LibraryEntry): string[] => [...(entry.local ? [`local:${entry.local.id}`] : []), ...(entry.cloud ? [`cloud:${entry.cloud.id}`] : [])];

/** The open document's ids: in this browser, and in the account (its own copy's, or one shared with this user). */
const openDocumentIds = (): { localId: string | null; cloudId: string | null } => documentIds(activeSession().doc);
const documentIds = (doc: OpenDocument): { localId: string | null; cloudId: string | null } => ({
  localId: doc.localId,
  cloudId: doc.shared?.id ?? library.local.find((d) => d.id === doc.localId)?.cloudId ?? null,
});

const dashboard = new Dashboard(document.body, {
  ...libraryHost,
  canOpenToSide: () => severalPanes(),
  openToSide: (entry) => openToSide(entry),
  currentDocument: openDocumentIds,
  settleThumbnail: () => {
    session.thumbnailQuiet.flush();
    return session.thumbnailDrawing;
  },
  openShared: (doc) => {
    sharedDocs.set(doc.id, doc);
    openSource(`shared:${doc.id}`);
  },
  openInSharedFolder,
  newInSharedFolder: (share, folderId, docKind) => void newInSharedFolder(share, folderId, docKind).then(focusInput),
  importIntoSharedFolder,
  // In the desktop app: whether the vault keeps a copy of a shared folder (vaultShared.ts); the next sync makes or removes it.
  vaultCopy: desktopBridge()
    ? {
        get: (share) => ({ keep: keepsCopy(share), excluded: excludedFolders(share) }),
        set: (share, choice) => {
          setKeepsCopy(share, choice.keep);
          if (choice.excluded) setExcludedFolders(share, choice.excluded);
          void vaultService?.syncNow();
        },
      }
    : undefined,
  closed: focusInput,
  contentMatches: async (query) => {
    const docs = await searchableNow();
    // Copies kept here are indexed in the background a few seconds after a change; a search doesn't wait for that.
    await searchLibrary.sync(docs, { remote: false }).catch(() => {});
    return new Set((await searchLibrary.search(query, docs)).hits.map((h) => h.key));
  },
}, library);

// Signed out, documents live only in this browser: offer to clear them (for shared computers).
const sharedDeviceNotice = new SharedDeviceNotice(document.body, () => void clearLocalData());
// A sign-in that ran out: says the documents are safe, and offers to sign in again.
const signInExpiredNotice = new SignInExpiredNotice(document.body, () => void signIn(), () => {
  forgetLapsedAccount();
  sharedDeviceNotice.update({ signedIn: signedIn !== null });
});

// A new release: offer What's New (once per version, unless turned off).
const newVersionNotice = new NewVersionNotice(document.body, () => openSource('changelog'));
// The site updated while this page was open: offer a reload, once what is open is saved.
updateNotice = new UpdateNotice(
  document.body,
  __BUILD_ID__,
  () => void reloadForUpdate(),
  updateService
    ? {
        check: async () => {
          const offer = await updateService.check();
          return offer !== null && !updateService.snoozed(offer.version);
        },
        version: () => updateService.offer?.version,
        snooze: () => updateService.offer && updateService.snooze(updateService.offer.version),
        install: installAppUpdate,
      }
    : undefined,
);

// --- Searching every document ------------------------------------------------------------------
// Each document has an index kept in this browser (see search/searchLibrary.ts); the panel searches
// those. Copies kept here are indexed in the background; the rest (documents only the account has,
// and what others shared) when someone searches.

// Documents are opened and tokenized in a worker of their own, never on the page.
const indexWorker = new IndexWorker(() => new Worker(new URL('./search/indexWorker.ts', import.meta.url), { type: 'module', name: 'search-index' }));
const searchLibrary = new SearchLibrary({ list: listSearchIndexes, put: putSearchIndex, remove: deleteSearchIndexes }, (bytes) => indexWorker.build(bytes));
const searchSources: SourceDeps = { local: async (id) => (await getSaved(id))?.bytes, download: downloadDocument, index: downloadIndex };
const searchableNow = () => searchableDocuments(library.entries, signedIn ? library.shared : [], searchSources);

/**
 * How long after the library changes the background indexing starts (editing usually goes on). It takes over from any under way, so
 * while the Search panel shows it does what the panel asked for too: the documents only the account has.
 */
const SEARCH_INDEX_DELAY_MS = 5000;
let searchIndexTimer: number | undefined;
library.subscribe(() => {
  window.clearTimeout(searchIndexTimer);
  searchIndexTimer = window.setTimeout(() => void searchLibrary.sync(searchableNow(), { remote: searchPanel.showing, retry: false }).catch((e) => console.error('indexing failed', e)), SEARCH_INDEX_DELAY_MS);
});

/** Selects the start of `jump.paragraph` in the open document and finds `jump.find` from there. */
function goToHit(jump: Omit<Jump, 'source'>): void {
  if (jump.place) {
    const { line, text, headings } = jump.place;
    // A text file's lines are its own; a note shown as a document is looked for by what the line shows, or by its heading.
    if (textView.active) {
      if (line) textView.editor?.goToLine(line);
      else if (headings?.length) send({ kind: 'find', text: headings[0], matchCase: false });
      return;
    }
    if (text || headings?.length) send({ kind: 'goToPlace', ...(text && { text }), ...(headings?.length && { headings }) });
    return;
  }
  if (jump.paragraph === undefined) return;
  // A text file's paragraphs are its lines.
  if (textView.active) return textView.editor?.goToLine(jump.paragraph + 1);
  send({ kind: 'select', paragraph: jump.paragraph, from: 0, to: 0 });
  if (jump.find) send({ kind: 'find', text: jump.find, matchCase: false });
}

/** Every document the user can open (as for Search, what is shared with them too), for the command palette. */
function listedDocuments(): ListedDocument[] {
  const place = (e: LibraryEntry) => folderPath(library.folders, folderOf(e, library.folders)).map((f) => f.name).join(' / ');
  const own = new Set(library.entries.flatMap((e) => (e.cloud ? [e.cloud.id] : [])));
  // The one already open (or on its way) stays as it is: opening it again would only reload it.
  const opening = (source: string, name: string, isOpen: boolean) => () => {
    if (source === (openingKeys.get(session.id) ?? session.viewKey) || isOpen) return stayHere();
    newDocumentFolder = null;
    showLoading(name);
    openSource(source);
  };
  return [
    ...library.entries.map((e) => ({ name: e.name, folder: place(e), open: opening(sourceOf(e), e.name, !!e.local && e.local.id === session.doc.localId) })),
    ...(signedIn ? library.shared : []).filter((d) => !own.has(d.id)).map((d) => ({ name: d.name, folder: '', open: opening(`shared:${d.id}`, d.name, false) })),
  ];
}

// --- Links into the vault --------------------------------------------------------------------
// golemdocs://open?vault=…&file=…&heading=…&line=… (desktop/vaultLink.ts): the shell keeps each link it is opened with
// (desktop/src-tauri/src/link.rs) and the page takes them here, finds the document the file is in the vault's memory, and
// opens it at the place the link names.

/** The vault's memory of which document each file is (`ManifestEntry`), read without starting a sync. */
async function vaultEntries(root: string): Promise<{ id: string; path: string }[]> {
  const text = await vaultMemory(root).load().catch(() => null);
  try {
    const state = text ? (JSON.parse(text) as { entries?: { id: string; path: string }[] }) : null;
    return Array.isArray(state?.entries) ? state.entries : [];
  } catch {
    return [];
  }
}

/** The library entry for a document the vault's memory names (an account id signed in, this browser's id signed out). */
const entryForVaultId = (id: string): LibraryEntry | undefined => library.entries.find((e) => e.cloud?.id === id || e.local?.id === id);

/** Opens what a `golemdocs://` link (or a file in the vault opened with the app) names, or says why it can't. */
async function openVaultLink(text: string): Promise<void> {
  const link = parseLink(text);
  if (!link) return say(t('vault.link.bad'));
  const service = vaultService;
  // Started with the app: the folder is known a moment after the page connects.
  for (let i = 0; i < 20 && service && !service.current.root; i++) await new Promise((r) => setTimeout(r, 100));
  const root = service?.current.root;
  if (!service || !root) return say(t('vault.link.noVault'));
  if (!vaultMatches(link.vault, root)) return say(t('vault.link.otherVault', { vault: link.vault ?? '', name: folderName(root) }));
  const path = pathInVault(link.file, root);
  if (!path) return say(t('vault.link.outside', { file: link.file, name: folderName(root) }));
  let known = false;
  const find = async () => {
    const found = findInManifest(await vaultEntries(root), path);
    known = !!found;
    return found ? entryForVaultId(found.id) : undefined;
  };
  let entry = await find();
  // A file made a moment ago is in the folder but not yet a document: one sync makes it one.
  if (!entry && (service.current.state === 'idle' || service.current.state === 'waiting' || service.current.state === 'syncing')) {
    await service.syncNow().catch(() => {});
    entry = await find();
  }
  // A sync under way (syncNow leaves it to finish), or one that has just made it a document the library has yet to list.
  for (let i = 0; i < 50 && !entry && (known || service.current.state === 'syncing'); i++) {
    await new Promise((r) => setTimeout(r, 100));
    entry = await find();
  }
  if (!entry) return say(t('vault.link.missing', { file: path }));
  let place: Jump['place'];
  if (link.heading) place = { headings: [link.heading] };
  if (link.line) {
    // What the line shows, read from the file itself: a note is a document here, and its paragraphs are not its lines.
    const source = await desktopBridge()
      ?.read(path)
      .then((bytes) => new TextDecoder().decode(bytes))
      .catch(() => null);
    const shown = source?.split(/\r?\n/)[link.line - 1];
    place = { line: link.line, ...(shown && shownText(shown) && { text: shownText(shown) }), headings: [...(link.heading ? [link.heading] : []), ...(source ? headingsAbove(source, link.line) : [])] };
  }
  const source = sourceOf(entry);
  const jump: Jump = { source, find: '', ...(place && { place }) };
  if (source === (openingKeys.get(session.id) ?? session.viewKey) && session.loaded) {
    goToHit(jump);
    focusInput();
    return;
  }
  libraryHost.open(entry, place ? { jump } : {});
}

/** Takes the links the shell is holding, now, when it says there are more, and when the window comes back; opens the last one (each replaces the one before). */
function watchLinks(bridge: { pending(): Promise<string[]> }): void {
  let looking = false;
  const look = async (): Promise<void> => {
    if (looking) return;
    looking = true;
    try {
      const links = await bridge.pending().catch(() => []);
      const last = links.at(-1);
      if (last) await openVaultLink(last);
    } finally {
      looking = false;
    }
  };
  addEventListener('golem-link', () => void look());
  addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') void look();
  });
  void look();
}

/** File › Copy Link to Note: a `golemdocs://` link to the open document, at the heading the caret is under, if any. */
/** Whether Show in Finder applies: a vault folder kept on this computer (a phone's is in iCloud, with no file manager to show). */
function canShowInVault(): boolean {
  return !!vaultService?.current.root && !vaultService.fixed;
}

/** Show in Finder: the open document, a listed one or a folder, selected in the file manager (its folder if not written yet). */
async function showInVault(item: 'open' | { doc: LibraryEntry } | { folder: Folder }): Promise<void> {
  const service = vaultService;
  const root = service?.current.root;
  if (!service || !root) return;
  let target: Parameters<typeof revealPath>[2];
  if (item !== 'open' && 'folder' in item) target = { folderId: item.folder.id };
  else {
    const open = item === 'open' ? openDocumentIds() : null;
    const entry = item === 'open' ? library.entries.find((e) => (open!.localId && e.local?.id === open!.localId) || (open!.cloudId && e.cloud?.id === open!.cloudId)) : item.doc;
    const ids = [open?.localId, open?.cloudId, entry?.local?.id, entry?.cloud?.id];
    target = { ids, folderId: entry ? folderOf(entry, library.folders) : null };
  }
  try {
    await service.revealItem(revealPath(await vaultEntries(root), library.folders, target));
  } catch (e) {
    say(e instanceof Error ? e.message : String(e));
  }
}

async function copyNoteLink(): Promise<void> {
  const root = vaultService?.current.root;
  const open = openDocumentIds();
  const ids = [open.localId, open.cloudId].filter((id): id is string => !!id);
  const found = root && ids.length ? (await vaultEntries(root)).find((e) => ids.includes(e.id)) : undefined;
  if (!root || !found) return say(t('vault.link.notInVault'));
  const heading = textView.active || !session.loaded ? null : await askHeading();
  const link = makeLink({ vault: folderName(root), file: found.path, ...(heading && { heading }) });
  try {
    await copyText(link);
    say(t(heading ? 'vault.link.copiedHeading' : 'vault.link.copied', { heading: heading ?? '' }));
  } catch {
    say(t('vault.link.copyFailed'));
  }
}

const headingWaiting: ((heading: string | null) => void)[] = [];
/** The heading the caret is under (null: none), from the layout worker; given up on after a second. */
function askHeading(): Promise<string | null> {
  return new Promise((resolve) => {
    const timer = setTimeout(() => resolve(null), 1000);
    headingWaiting.push((heading) => {
      clearTimeout(timer);
      resolve(heading);
    });
    send({ kind: 'getHeading' });
  });
}

/** Opens the document a search result is for, at the paragraph that matched. */
function openSearchHit(hit: SearchHit, find: string): void {
  const entry = library.entries.find((e) => e.key === hit.key);
  const shared = entry ? undefined : library.shared.find((d) => d.id === hit.key);
  const source = entry ? sourceOf(entry) : shared ? `shared:${shared.id}` : null;
  if (!source) return;
  // A PDF's "paragraphs" in the index are its pages: there is no caret to put in one.
  const jump = { source, ...(hit.paragraph !== undefined && !/\.pdf$/i.test(hit.name) && { paragraph: hit.paragraph }), find };
  if (source === session.viewKey && session.loaded) {
    stayHere();
    goToHit(jump);
    focusInput();
    return;
  }
  if (entry) libraryHost.open(entry, { jump });
  else if (shared) {
    sharedDocs.set(shared.id, shared);
    showLoading(shared.name);
    openSource(source, 'push', { jump });
  }
}

const searchPanel = new SearchPanel({
  documents: async () => searchableNow(),
  search: (text, docs) => searchLibrary.search(text, docs),
  tags: (docs) => searchLibrary.tags(docs),
  sync: (docs) => searchLibrary.sync(docs),
  onProgress: (listener) => searchLibrary.subscribe(listener),
  onDocuments: (listener) => library.subscribe(listener),
  open: (hit, find) => {
    showDocumentPane();
    openSearchHit(hit, find);
  },
  focusEditor: focusInput,
  reveal: () => void paneSystem?.show('search'),
});

// The handles at the ends of a selection made with a finger (see ui/selectionHandles.ts).
const makeSelectionHandles = (viewport: HTMLElement, camera: Camera, of: () => DocumentSession): SelectionHandles =>
  new SelectionHandles(viewport, { camera, page: (id) => of().pagesById.get(id), order: (id) => of().pages.indexOf(of().pagesById.get(id)!) });
// Other people's mouse pointers (see ui/pointerLayer.ts).
const makePointerLayer = (viewport: HTMLElement, camera: Camera, of: () => DocumentSession): PointerLayer => new PointerLayer(viewport, { camera, page: (index) => of().pages[index] });
// The frame around the picture selected in the text (see ui/pictureFrame.ts).
const makePictureFrame = (viewport: HTMLElement, camera: Camera, of: () => DocumentSession): PictureFrame =>
  new PictureFrame(viewport, {
    camera,
    page: (id) => of().pagesById.get(id),
    resized: (box, framed) => send({ kind: 'resizeDrawing', width: box.width, height: box.height, ...(framed.floating && { page: framed.page, x: box.x, y: box.y }) }, of()),
  });
const makeWatchBanner = (viewport: HTMLElement): WatchBanner => new WatchBanner(viewport, () => void takeOverEditing());
/** The active pane's overlays (each document pane has its own, `DocumentSession.editors`; `activate` switches them). */
let selectionHandles = makeSelectionHandles(session.viewport, session.view.camera, firstSession);
let pointerLayer = makePointerLayer(session.viewport, session.view.camera, firstSession);
let pictureFrame = makePictureFrame(session.viewport, session.view.camera, firstSession);
let watchBanner = makeWatchBanner(session.viewport);
Object.assign(firstSession().editors, { handles: selectionHandles, pointers: pointerLayer, frame: pictureFrame, watch: watchBanner });

/** Shows who holds the open document, if someone else does (see WatchBanner). */
function showWatch(): void {
  const room = session.doc.room;
  watchBanner.update({ watching: room?.watching ?? false, holder: room?.holder ?? null, canTakeOver: room?.role !== 'viewer' && room?.mode !== 'offline' });
  // A watched PDF can't be changed: its tools panel is put away rather than left over the page.
  formLayer.setWatching(room?.watching ?? false);
}
// Cropping a picture (see ui/cropLayer.ts).
const makeCropLayer = (viewport: HTMLElement, camera: Camera, of: () => DocumentSession): CropLayer => new CropLayer(viewport, { camera, page: () => of().pages[0] });
let cropLayer = makeCropLayer(session.viewport, session.view.camera, firstSession);
firstSession().editors.crop = cropLayer;
// Text files too big to be documents (see textEditor/view.ts).
/** A document pane's large-text editor (plain text files, a Markdown source), on its viewport and camera. */
function makeTextEditor(viewport: HTMLElement, camera: Camera): TextEditor {
  return new TextEditor(viewport, {
    camera,
    gl: gl!,
    atlases,
    fontBase: FONT_BASE,
    locale: getLocale,
    render: () => requestRender(),
    viewKey: (e) => viewKey(e),
    spell: {
      enabled: (name) => (isProseName(name) ? spellDialog.liveChecks : null),
      check: (texts, sample, what, at) => worker.spellText(texts, sample, what, at),
      redraw: () => requestRender(),
    },
  });
}
/** The active pane's text editor: each document pane has its own (`DocumentSession.editors.text`); `activate` switches it. */
let textView: TextEditor = makeTextEditor(session.viewport, session.view.camera);
firstSession().editors.text = textView;
/** The text editor as the chrome sees it (see documentEngine.ts). */
const textEngine: DocumentEngine = {
  get canUndo() {
    return textView.canUndo;
  },
  get canRedo() {
    return textView.canRedo;
  },
  get hasSelection() {
    return textView.hasSelection;
  },
  snapshot: () => textView.snapshot(),
  bounds: () => textView.bounds(),
  undo: () => textView.undo(),
  redo: () => textView.redo(),
  selectAll: () => textView.selectAll(),
  insert: (text) => textView.editor?.insert(text),
  copy: async () => {
    const text = await textView.copy();
    if (text !== null) setStatus(t('textEditor.copied', { count: text.split('\n').length.toLocaleString() }));
  },
  cut: () => textView.cut().catch((e) => reportError((e as Error).message)),
  paste: () => textView.paste().catch((e) => reportError((e as Error).message)),
  find: (tab) => (tab === 'goTo' ? textView.goTo() : textView.find(tab === 'replace')),
  focus: () => textView.focus(),
};
wireTextEditor(textView, firstSession);
// What the large-text editor shows, as text, for the end-to-end tests (it is drawn by the GPU, so the page has no text to read).
Object.assign(window, {
  textEditor: {
    state: () => textView.debugState(),
    text: () => new TextDecoder().decode(textView.editor?.flatten() ?? new Uint8Array(0)),
    pointOf: (line: number, col: number) => textView.pointOf({ line, col }),
    numberPoint: (line: number) => textView.numberPoint(line),
  },
});

/**
 * What a pane's text editor tells the app: each pane's, against the session that pane shows now (`of`), so an edit in a pane that
 * isn't the active one is still marked edited, saved and sent to its room.
 */
function wireTextEditor(view: TextEditor, of: () => DocumentSession): void {
  view.onEdit = () => {
    const s = of();
    s.textRoomHandle?.refresh();
    documentEdited(s);
    requestRender();
  };
  // Cmd+S in the editor: it has the keyboard, so its pane is the active one.
  view.onSave = () => saveKey();
  view.onState = () => requestRender();
}

/** A picture file the person picks (Insert › Picture on a slide or a sheet), or null. */
function pickImageFile(): Promise<File | null> {
  return new Promise((resolve) => {
    const picker = Object.assign(document.createElement('input'), { type: 'file', accept: 'image/png,image/jpeg,image/webp,image/gif,image/bmp,image/heic,image/heif,.heic,.heif' });
    picker.addEventListener('change', () => resolve(picker.files?.[0] ?? null));
    picker.addEventListener('cancel', () => resolve(null));
    picker.click();
  });
}
/** A document pane's spreadsheet editor (workbooks, CSV and TSV files), on its viewport and camera. */
function makeSheetEditor(viewport: HTMLElement, camera: Camera): SheetEditor {
  return new SheetEditor(viewport, {
    camera,
    gl: gl!,
    atlases,
    fontBase: FONT_BASE,
    locale: getLocale,
    render: () => requestRender(),
    viewKey: (e) => viewKey(e),
    notify: (message) => reportError(message),
    openFailed: (message) => {
      const s = sessions().find((x) => x.viewport === viewport);
      if (s) s.doc.failed = true;
      void reportOpenFailure(message);
    },
    appKey: () => false,
    author: () => commentAuthor(),
    pickImage: () => pickImageFile(),
    // Insert › Hyperlink and the card over a linked cell: the same form as a document's links.
    links: {
      edit: (draft, at) => linkPopover.edit(draft, at),
      show: (target) => linkPopover.show(target),
      leave: () => linkPopover.leave(),
      open: (url) => followLink(url),
    },
    // A live link pasted into the sheet: saved, then filled from its source at once.
    liveAdded: (source) => void updateLiveNow(source),
    blockBy: newBlockBy,
  });
}
/** The active pane's spreadsheet editor: each document pane has its own (`DocumentSession.editors.sheet`); `activate` switches it. */
let sheetView: SheetEditor = makeSheetEditor(session.viewport, session.view.camera);
firstSession().editors.sheet = sheetView;
/** The spreadsheet editor as the chrome sees it (see documentEngine.ts). */
const sheetEngine: DocumentEngine = {
  get canUndo() {
    return sheetView.canUndo;
  },
  get canRedo() {
    return sheetView.canRedo;
  },
  get hasSelection() {
    return sheetView.hasSelection;
  },
  snapshot: () => null,
  bounds: () => sheetView.bounds(),
  undo: () => sheetView.undo(),
  redo: () => sheetView.redo(),
  selectAll: () => sheetView.selectAll(),
  insert: (text) => sheetView.insert(text),
  copy: () => sheetView.copy(),
  copyLiveLink: () => sheetView.copyLiveLink(fileName()),
  cut: () => sheetView.cut(),
  paste: () => sheetView.paste(),
  find: (tab) => sheetView.find(tab === 'replace'),
  focus: () => sheetView.focus(),
  format: (action) => sheetView.formatAction(action),
  link: () => sheetView.editLink(),
};
wireSheetEditor(sheetView, firstSession);

/** What a pane's spreadsheet editor tells the app, against the session that pane shows now (`of`). */
function wireSheetEditor(view: SheetEditor, of: () => DocumentSession): void {
  view.onEdit = () => {
    documentEdited(of());
    requestRender();
  };
  view.onState = () => requestRender();
  view.onImage = (image) => {
    // The image of the file just read is kept with the saved copy it came from, so the next open maps it.
    const doc = sheetImageFor;
    if (doc && doc === of().doc && doc.localId) void saveImage(doc.localId, image).catch(() => undefined);
  };
}
// --- Audio and video (media/, docs/media.md) -------------------------------------------------------------------------
// Played in the media viewer over the document area, never edited. A file small enough is kept like any other (saved here and
// in the account, synced with the vault); a larger one plays from where it is: the file that was opened, or the vault.

const MEDIA_CAPTIONS_KEY = 'golem.mediaCaptions';
const MEDIA_POSITIONS_KEY = 'golem.mediaPositions';
const MAX_MEDIA_POSITIONS = 200;

/** A document pane's audio and video player, on its viewport. */
function makeMediaViewer(viewport: HTMLElement): MediaViewer {
  return new MediaViewer(viewport, {
    changed: () => requestRender(),
    moved: () => requestRender(),
    position: (seconds, duration) => rememberMediaPosition(seconds, duration),
    captionsOn: () => {
      try {
        return localStorage.getItem(MEDIA_CAPTIONS_KEY) === 'on';
      } catch {
        return false;
      }
    },
    setCaptionsOn: (on) => {
      try {
        localStorage.setItem(MEDIA_CAPTIONS_KEY, on ? 'on' : 'off');
      } catch {
        /* not remembered: captions start off next time */
      }
    },
    canEdit: () => editableAudio() && !session.audioReadOnly,
    edit: () => void audioOp('edit'),
  });
}
/** The active pane's player: each document pane has its own (`DocumentSession.editors.media`); `activate` switches it. */
let mediaView: MediaViewer = makeMediaViewer(session.viewport);
firstSession().editors.media = mediaView;

/** The media viewer as the chrome sees it (see documentEngine.ts): nothing to select, undo or type into, but for audio being edited. */
const mediaEngine: DocumentEngine = {
  get canUndo() {
    return audioEditor?.canUndo ?? false;
  },
  get canRedo() {
    return audioEditor?.canRedo ?? false;
  },
  get hasSelection() {
    return audioEditor?.hasSelection ?? false;
  },
  snapshot: () => null,
  bounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  undo: () => audioEditor?.undo(),
  redo: () => audioEditor?.redo(),
  selectAll: () => audioEditor?.selectAll(),
  insert: () => {},
  copy: async () => audioEditor?.copy(),
  cut: async () => audioEditor?.cut(),
  paste: async () => audioEditor?.paste(),
  find: () => {},
  focus: () => (audioEditor ?? mediaView).focus(),
};

/** The audio editor, while the open audio is edited, and the open it is being fetched for. Its file can't be changed while another session holds it, or by someone who may only look. */
let audioEditor: AudioEditor | null = null;
let audioOpening: OpenDocument | null = null;

/** Whether the open file is audio that can be edited: one kept here. */
function editableAudio(): boolean {
  return mediaView.active && session.doc.kind === 'audio' && !!session.mediaInput?.blob && !session.doc.inPlace;
}

function setAudioReadOnly(on: boolean): void {
  session.audioReadOnly = on;
  if (audioEditor) audioEditor.readOnly = on;
  mediaView.refresh();
  requestRender();
}

function mediaState(): ReturnType<typeof mediaView.state> {
  const state = mediaView.state();
  if (!state) return null;
  const editor = audioEditor;
  return { ...state, ...(editor && { playing: editor.playing }), canEdit: editableAudio() && !session.audioReadOnly, editing: !!editor, selected: !!editor?.hasSelection, readOnly: session.audioReadOnly || !!editor?.working, recording: !!editor?.recording, spectrogram: !!editor?.spectrogramShown, unsaved: !!editor?.unsaved };
}

/** The open audio or video's file, as edited (but for a lossy file's edits, which are saved only when asked); null when it is not kept here. Asked for now, so a document opened next doesn't change it. */
/** The editor that holds the open document when it isn't the layout worker's (see documentEngine.ts), or null when it is. */
function kindEngine(): DocumentEngine | null {
  return textView.active ? textEngine : sheetView.active ? sheetEngine : slidesView.active ? slidesEngine : mediaView.active ? mediaEngine : pageView.active ? pageEngine : null;
}

/**
 * The open document's bytes when an editor other than the layout worker's holds it, or null when the worker does (it is asked
 * itself: `session.channel.save()`, `saveMarked()`, `convert()`). `stored` is as it is kept here (a workbook with its grid's layout, a page
 * as it came), `file` as it is downloaded. Asked for now, while that editor still has the document.
 */
function editorBytes(purpose: 'stored' | 'file', s: DocumentSession = session): Promise<Uint8Array> | null {
  return editorSave(purpose, s)?.bytes ?? null;
}

/** `editorBytes`, with the workbook's memory image when it is a workbook (kept with the file it was made from). */
function editorSave(purpose: 'stored' | 'file', s: DocumentSession = session): { bytes: Promise<Uint8Array>; image?: Promise<Uint8Array> } | null {
  const { text: textEditor, sheet, slides, page } = editorsOf(s);
  if (textEditor.active) {
    const text = traced('snapshot', () => textEditor.snapshot());
    return text ? { bytes: Promise.resolve(text) } : null;
  }
  const saved = sheet.save();
  if (saved) return { bytes: saved.then((saved) => (purpose === 'file' ? saved.file : saved.stored)), image: saved.then((saved) => saved.image, () => new Uint8Array(0)) };
  // Audio and video are kept as the files themselves; a page shown as a page is never changed here, so it is kept as it came.
  const bytes = slides.save() ?? mediaBytes(s) ?? (purpose === 'stored' && page?.active && page.stored ? Promise.resolve(page.stored) : null);
  return bytes ? { bytes } : null;
}

function mediaBytes(s: DocumentSession = session): Promise<Uint8Array<ArrayBuffer>> | null {
  const { media } = editorsOf(s);
  if (!media.active || !s.mediaInput?.blob) return null;
  const input = s.mediaInput;
  // The audio editor is only ever the active pane's.
  const audio = s === session ? audioEditor : null;
  if (audio?.dirty && !audio.lossy) {
    const type = mediaMime(media.name);
    return audio.save().then((bytes) => {
      // What plays when editing is done, unless it was edited again (that is saved, and kept, later).
      input.edited = new Blob([bytes], { type });
      return bytes;
    });
  }
  return (input.edited ?? input.blob!).arrayBuffer().then((b) => new Uint8Array(b));
}

/** The Playback menu's commands: the editor's, while the audio is edited. */
function mediaOp(op: MediaOp): void {
  if (!audioEditor) return mediaView.op(op);
  if (op === 'playPause') audioEditor.playPause();
  else if (op === 'start') audioEditor.jumpToStart();
  else if (op === 'back' || op === 'forward') audioEditor.jump(op === 'back' ? -10 : 10);
}

async function audioOp(op: AudioOp): Promise<void> {
  if (audioEditor) return op === 'edit' ? finishAudioEditing() : audioEditor.op(op);
  if (op === 'edit') await editAudio();
}

/** Edits the open audio. `selectAll`: a new recording, to be recorded over. */
async function editAudio(selectAll = false): Promise<void> {
  if (audioEditor || audioOpening || !editableAudio() || session.audioReadOnly) return;
  const doc = (audioOpening = session.doc);
  const input = session.mediaInput!;
  const name = mediaView.name;
  const still = (): boolean => session.doc === doc && session.mediaInput === input && !session.audioReadOnly;
  try {
    const { AudioEditor, CantEdit } = await import('./media/edit/audioEditor.ts');
    const bytes = new Uint8Array(await (input.edited ?? input.blob!).arrayBuffer());
    const labels = await readLabelFile(doc, name);
    if (!still()) return;
    try {
      const editor = await AudioEditor.open(
        session.viewport,
        name,
        bytes,
        mediaView.currentTime,
        { encrypted: !!doc.encrypted, owner: account?.id, labels, selectAll },
        {
          edited: () => {
            if (session.doc === doc) documentEdited();
          },
          labelsEdited: (text) => writeLabelFile(doc, name, text),
          changed: () => requestRender(),
          notify: (message) => reportError(message),
          save: () => void saveLossyAudio(),
          done: () => void finishAudioEditing(),
          draftKey: () => (doc.shared ? null : doc.localId),
        },
        still,
      );
      if (!editor) return;
      audioEditor = editor;
    } catch (e) {
      if (!(e instanceof CantEdit)) throw e;
      return reportError(t(e.reason === 'long' ? 'media.audio.tooLong' : 'media.audio.cantEdit', { name }));
    }
    mediaView.covered = true;
    focusInput();
  } catch (e) {
    reportError((e as Error).message);
  } finally {
    if (audioOpening === doc) audioOpening = null;
    requestRender();
  }
}

/** Plays the open audio's file in place of what was opened, as it was edited. */
function showEditedAudio(at: number): void {
  const input = session.mediaInput!;
  const name = mediaView.name;
  URL.revokeObjectURL(input.url);
  input.blob = input.edited!;
  input.url = URL.createObjectURL(input.blob);
  const captions = input.captions;
  input.captions = [];
  mediaView.open({ name, kind: 'audio', url: input.url, size: input.blob.size, resumeAt: at });
  for (const url of captions) URL.revokeObjectURL(url);
  watchCaptions(session.doc, name, { localId: session.doc.localId ?? undefined });
}

/** Back to the player, with the sound as edited. */
async function finishAudioEditing(): Promise<void> {
  const editor = audioEditor;
  const input = session.mediaInput;
  if (!editor || !input?.blob) return;
  await editor.finishRecording();
  if (audioEditor !== editor) return;
  if (editor.unsaved) {
    const body = h('p', { text: t(editor.savesCopy ? 'media.audio.askCopy' : 'media.audio.askSave', { name: mediaView.name }) });
    const choice = await showChoice(t('media.audio.save'), body, [
      { label: t('media.audio.dontSave'), value: 'discard' },
      { label: t('media.audio.save'), value: 'save' },
    ]);
    if (audioEditor !== editor || choice === null) return focusInput();
    if (choice === 'discard') editor.discardDraft();
    else if (!(await saveLossyAudio()) || audioEditor !== editor) return;
  }
  const at = editor.currentTime;
  const edited = !editor.lossy && editor.dirty;
  if (edited) {
    const type = mediaMime(mediaView.name);
    const bytes = await editor.save().catch((e: unknown) => void reportError((e as Error).message));
    if (!bytes || audioEditor !== editor || session.mediaInput !== input) return;
    input.edited = new Blob([bytes], { type });
    if (session.doc.unsavedSince) void saveInBrowser();
  }
  audioEditor = null;
  editor.close();
  if (input.edited && input.edited !== input.blob) showEditedAudio(at);
  else mediaView.covered = false;
  focusInput();
  requestRender();
}

/** Saves a lossy file's edits: an MP3 as itself, encoded once; any other as a new FLAC beside it, which opens. Resolves true when it is done. */
async function saveLossyAudio(): Promise<boolean> {
  const editor = audioEditor;
  const input = session.mediaInput;
  if (!editor?.unsaved || !input?.blob) return false;
  const doc = session.doc;
  const name = mediaView.name;
  try {
    const bytes = await editor.save();
    if (audioEditor !== editor) return false;
    if (!editor.savesCopy) {
      input.edited = new Blob([bytes], { type: mediaMime(name) });
      await editor.keptInFile(bytes);
      if (session.doc === doc) documentEdited();
      setStatus(t('media.audio.saved', { name }));
      return true;
    }
    const self = doc.localId ? library.entries.find((e) => e.local?.id === doc.localId) : undefined;
    const folderId = self ? folderOf(self, library.folders) : doc.newFolder;
    const taken = new Set(library.entries.filter((e) => folderOf(e, library.folders) === folderId).map((e) => e.name.toLowerCase()));
    const stem = name.replace(/\.[^.]*$/, '');
    // A name of its own when there are labels: a `.vtt` goes by its file's name, and the original's must stay as it is.
    const labels = editor.labelText;
    if (labels !== null) taken.add(`${stem}.flac`.toLowerCase()).add(`${stem}.vtt`.toLowerCase());
    const info = await saveSaved({ name: uniqueName(`${stem}.flac`, taken), bytes, owner: account?.id, ...(folderId && { folderId }), ...(await besideOpen(doc)) });
    library.putLocal(info);
    if (account) scheduleUpload(info.id);
    editor.discardDraft();
    if (labels !== null) writeLabelFile(doc, info.name, labels);
    setStatus(t('media.audio.savedCopy', { name: info.name }));
    if (session.doc === doc) openSource(`local:${info.id}`);
    return false; // another document is open now
  } catch (e) {
    reportError((e as Error).message);
    return false;
  }
}

/** The `.vtt` of this name beside a media file, whose cues are its labels. */
function labelEntry(doc: OpenDocument, name: string): { name: string; entry: LibraryEntry | undefined; folderId: string | null } {
  const vtt = `${name.replace(/\.[^.]*$/, '')}.vtt`;
  const self = doc.localId ? library.entries.find((e) => e.local?.id === doc.localId) : undefined;
  const folderId = self ? folderOf(self, library.folders) : doc.newFolder;
  return { name: vtt, folderId, entry: library.entries.find((e) => !e.vault && e.name.toLowerCase() === vtt.toLowerCase() && folderOf(e, library.folders) === folderId) };
}

/** A file's bytes, readable: an encrypted one that is only in the account comes sealed. Null when it can't be read (locked, say). */
async function openedBytes(entry: LibraryEntry): Promise<ArrayBuffer | Uint8Array | null> {
  const stored = await storedBytes(entry).catch(() => null);
  return stored && isSealed(new Uint8Array(stored)) ? openSealedFile(new Uint8Array(stored)).catch(() => null) : stored;
}

async function readLabelFile(doc: OpenDocument, name: string): Promise<string | null> {
  if (doc.shared) return null;
  const { entry } = labelEntry(doc, name);
  if (!entry) return null;
  const stored = await openedBytes(entry);
  if (!stored) return null;
  const converter = new ConvertWorker(startConvertWorker);
  try {
    const bytes = (await import('./formats/wdoc.ts')).isWdoc(new Uint8Array(stored)) ? await converter.toFile(new Uint8Array(stored), entry.name) : new Uint8Array(stored);
    return bytes && new TextDecoder().decode(bytes);
  } finally {
    converter.stop();
  }
}

/** Label writes, one after another: each waits a moment, and only the last of them is written. */
let labelWrites: Promise<void> = Promise.resolve();
const labelsWaiting = new Map<OpenDocument, string>();

function writeLabelFile(doc: OpenDocument, name: string, text: string): void {
  // Someone else's folder: nothing can be put beside the file.
  if (doc.shared) return reportError(t('media.audio.labelsShared'));
  const waiting = labelsWaiting.has(doc);
  labelsWaiting.set(doc, text);
  if (waiting) return;
  labelWrites = labelWrites.then(async () => {
    await new Promise((resolve) => setTimeout(resolve, 600));
    const latest = labelsWaiting.get(doc)!;
    labelsWaiting.delete(doc);
    const converter = new ConvertWorker(startConvertWorker);
    try {
      const { entry, name: vtt, folderId } = labelEntry(doc, name);
      const previous = entry && (await openedBytes(entry));
      // (Written as new ones, they would lose the labels there.)
      if (entry && !previous && keptEncrypted(entry)) throw new Error(t('encryption.copyLocked'));
      const bytes = await converter.fromFile(new TextEncoder().encode(latest), vtt, previous ? new Uint8Array(previous) : undefined);
      const owner = account?.id;
      if (entry?.cloud && !entry.local) await saveFromCloud({ id: entry.cloud.id, cloudId: entry.cloud.id, cloudUpdatedAt: entry.cloud.updatedAt, name: entry.name, owner, bytes, ...(folderId && { folderId }), wrappedKey: encryptedDocumentKey(entry.cloud.id) ?? undefined });
      const info = await saveSaved({ id: entry?.local?.id ?? entry?.cloud?.id, name: entry?.name ?? vtt, bytes, owner, ...(!entry && folderId && { folderId }), ...(!entry && (await besideOpen(doc))) });
      library.putLocal(info);
      if (owner) scheduleUpload(info.id);
    } catch (e) {
      reportError((e as Error).message);
    } finally {
      converter.stop();
    }
  });
}

/** File › New Audio Recording: a moment of silence, opened in the editor with all of it selected, for what is recorded to take its place. */
async function newRecording(): Promise<void> {
  const pane = session.id;
  const mine = newAsk();
  const taken = new Set(library.entries.map((e) => e.name.toLowerCase()));
  const { writeWav } = await import('./media/edit/audioEditor.ts');
  const bytes = writeWav({ rate: 48000, format: 'pcm16', channels: [new Float32Array(4800)] });
  if (asks.get(pane) !== mine || !backInto(pane)) return; // something else was asked for meanwhile
  address(new URLSearchParams(), true);
  openMedia(uniqueName(`${t('media.audio.recordingName')}.wav`, taken), 'audio', { blob: new Blob([bytes], { type: 'audio/wav' }) });
  await editAudio(true);
}

/** The vault's files that play in place, as its last sync reported them. */
let vaultMedia: readonly { path: string; size: number; mtimeMs: number }[] = [];
// Placed again whenever the folders change: the sync that reports a file may have just made its folder, which the library lists only later.
let vaultMediaFolders: unknown = null;
library.subscribe(() => {
  if (!vaultMedia.length || library.folders === vaultMediaFolders) return;
  vaultMediaFolders = library.folders;
  library.setVaultEntries(vaultMediaEntries(vaultMedia));
});

/** The vault's audio and video too big for the account, as library entries in the folders of the same names (on this computer only). */
function vaultMediaEntries(files: readonly { path: string; size: number; mtimeMs: number }[]): LibraryEntry[] {
  const byPath = new Map(library.folders.map((f) => [folderPath(library.folders, f.id).map((p) => p.name.toLowerCase()).join('/'), f.id]));
  return files.map((file) => {
    const slash = file.path.lastIndexOf('/');
    let folder = slash < 0 ? null : (byPath.get(file.path.slice(0, slash).toLowerCase()) ?? null);
    // Its folder's name can't be told while it is locked: it is somewhere in the encrypted folder above it, never at the top level.
    for (let at = slash; folder === null && at > 0; at = file.path.lastIndexOf('/', at - 1)) {
      const above = byPath.get(file.path.slice(0, at).toLowerCase());
      if (above && isEncryptedFolder(above)) folder = above;
    }
    return { key: `vault:${file.path}`, name: file.path.slice(slash + 1), size: file.size, updatedAt: file.mtimeMs, local: null, cloud: null, state: 'local-only', folderId: folder, vault: { path: file.path } };
  });
}


/** Puts the open audio or video away and lets go of its blobs (and so of the memory they hold). */
function closeMedia(): void {
  if (!mediaView.active && !session.mediaInput) return;
  audioEditor?.close();
  audioEditor = null;
  audioOpening = null;
  mediaView.close();
  if (session.mediaInput) {
    if (session.mediaInput.blob) URL.revokeObjectURL(session.mediaInput.url);
    for (const url of session.mediaInput.captions) URL.revokeObjectURL(url);
  }
  session.mediaInput = null;
}

/** Where this audio or video was left on this device, to start there again (per device: positions don't follow the account). */
function mediaPositions(): Record<string, number> {
  try {
    const parsed = JSON.parse(localStorage.getItem(MEDIA_POSITIONS_KEY) ?? '{}') as unknown;
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function rememberMediaPosition(seconds: number, duration: number): void {
  // The key it was opened under: by the time it is closed, the next document's is the session's `viewKey`.
  const key = session.mediaInput?.key;
  if (!key) return;
  const positions = mediaPositions();
  delete positions[key];
  // Near the start or the end there is nothing to come back to.
  if (seconds > 5 && (!duration || seconds < duration - 5)) positions[key] = Math.round(seconds);
  const kept = Object.entries(positions).slice(-MAX_MEDIA_POSITIONS);
  try {
    localStorage.setItem(MEDIA_POSITIONS_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    /* not remembered */
  }
}

/**
 * Opens audio or video in the media viewer. Synchronous up to showing it, as `open` is, so what runs after an open (a room, kept
 * edits) sees the new document; its captions are read from the library afterwards.
 */
function openMedia(name: string, kind: 'audio' | 'video', input: { blob: Blob } | { url: string; size: number }, options: OpenOptions & { vaultPath?: string } = {}): void {
  intoPane(options.ask);
  // A changed drawing in the text first, as in `open` (a file from the computer or the vault folder comes straight here).
  if (session.embeddedDrawing?.latest != null) {
    const still = openTicket();
    const pane = session.id;
    void leaveEmbeddedDrawing(false).then(() => {
      if (still() && backInto(pane)) openMedia(name, kind, input, options);
    });
    return;
  }
  nextOpen();
  // Opened again in place of itself (watching, it was saved): it keeps its room.
  const keptRoom = options.keepRoom && session.sheetRoomHandle ? session.doc.room : null;
  const { opening } = beginOpen({ kind, name, bytes: new ArrayBuffer(0) }, { ...options, keepRoom: keptRoom !== null });
  session.channel.close();
  const blob = 'blob' in input ? input.blob : null;
  const url = blob ? URL.createObjectURL(blob) : (input as { url: string }).url;
  const size = blob ? blob.size : (input as { size: number }).size;
  session.mediaInput = { blob, url, captions: [], key: session.viewKey };
  // Too big to keep, or a vault file the account doesn't have: it plays from where it is and is saved nowhere.
  opening.inPlace = !!options.vaultPath || playsInPlace(name, size);
  // What is only played has no room (see joinRoomOf); audio that can be edited has one.
  const moment = opening.asked.moment ?? null;
  const resumeAt = session.viewKey ? mediaPositions()[session.viewKey] : undefined;
  mediaView.open({ name, kind, url, size, moment, resumeAt });
  session.audioReadOnly = opening.shared?.role === 'viewer' || isHeld(options.localId);
  if (keptRoom) {
    opening.room = keptRoom;
    opening.roomRequested = true;
    session.audioReadOnly ||= !!(keptRoom.watching || keptRoom.catchingUp);
    session.sheetRoomDoc = opening;
    session.sheetRoomHandle?.client.refreshed(options.version);
  } else if (!editableAudio()) opening.roomRequested = opening.roomless = true;
  else {
    const cloudId = options.cloudId ?? options.shared?.id;
    if (cloudId) void accountKnown.then(() => joinSheetRoom(opening, cloudId));
  }
  mediaView.refresh();
  session.loaded = true;
  documentReady();
  loadingScreen.hide();
  sayReady(opening, name);
  // Too big to keep, opened from the computer: said once, so nobody looks for it in Files later.
  if (opening.inPlace && !options.vaultPath) say(t('media.playsInPlace', { name }));
  focusInput();
  watchCaptions(opening, name, options);
  // A file that came from somewhere (the computer, the account) is kept in this browser at once, as a document is.
  if (!options.localId && !options.shared && !opening.inPlace) documentEdited();
}

/** A picked or dropped audio or video file: played from the file itself, never read whole unless it is small enough to keep. */
function openMediaFile(file: File): void {
  const kind = sourceFromFile(file.name, new ArrayBuffer(0))?.kind;
  if (kind !== 'audio' && kind !== 'video') return;
  newAsk();
  address(new URLSearchParams(), true);
  openMedia(file.name, kind, { blob: file });
}

/** A vault file too big to keep (listed in Files as on this computer only): played through the desktop shell's ranged address. */
async function openVaultMedia(path: string, ask: OpenAsk = { key: `vault:${path}` }): Promise<void> {
  intoPane(ask);
  const pane = session.id;
  const name = path.slice(path.lastIndexOf('/') + 1);
  const kind = sourceFromFile(name, new ArrayBuffer(0))?.kind;
  const bridge = desktopBridge();
  if (!bridge || (kind !== 'audio' && kind !== 'video')) return reportOpenFailure(t('media.notOnThisComputer', { name }));
  const latest = openTicket();
  const url = await bridge.mediaUrl(path).catch(() => null);
  if (!latest()) return;
  if (url === null) {
    uncover(pane);
    return reportOpenFailure(t('media.updateApp', { name }));
  }
  const entry = library.entries.find((e) => e.vault?.path === path);
  openMedia(name, kind, { url, size: entry?.size ?? 0 }, { vaultPath: path, ask });
}

/**
 * The `.vtt` and `.srt` files beside the open audio or video (`talk.vtt`, `talk.en.vtt`), read from the library and given to the
 * player. Looked for again whenever the library changes while it is open: the page may still be reading the library, a caption
 * file dropped just before may not be saved yet, and an agent may write one into the vault while it plays.
 */
function watchCaptions(doc: OpenDocument, name: string, options: OpenOptions & { vaultPath?: string }): void {
  const find = () => library.entries.find((e) => (options.vaultPath ? e.vault?.path === options.vaultPath : ((options.localId ?? doc.localId) && e.local?.id === (options.localId ?? doc.localId)) || (options.cloudId && e.cloud?.id === options.cloudId)));
  const known = !!(options.vaultPath || options.localId || options.cloudId);
  let seen = '';
  const look = () => {
    if (session.doc !== doc) return void stop();
    const self = find();
    // The library is still being read (the page has just loaded): wait until it lists this file.
    if (known && !self) return;
    const folder = self ? folderOf(self, library.folders) : (doc.newFolder ?? null);
    const beside = library.entries.filter((e) => !e.vault && folderOf(e, library.folders) === folder);
    const files = captionFilesFor(name, beside.map((e) => e.name));
    const key = files.map((f) => `${f.name}@${beside.find((e) => e.name === f.name)!.updatedAt}`).join('|');
    if (key === seen) return;
    seen = key;
    void loadCaptions(doc, files, beside);
  };
  const stop = library.subscribe(look);
  look();
}

async function loadCaptions(doc: OpenDocument, files: ReturnType<typeof captionFilesFor>, beside: LibraryEntry[]): Promise<void> {
  const tracks: CaptionTrack[] = [];
  let converter: ConvertWorker | null = null;
  try {
    for (const file of files) {
      const entry = beside.find((e) => e.name === file.name)!;
      let bytes: Uint8Array | null = null;
      try {
        bytes = entry.local ? new Uint8Array((await getSaved(entry.local.id))?.bytes ?? new ArrayBuffer(0)) : entry.cloud ? new Uint8Array(await downloadDocument(entry.cloud.id)) : null;
        // A caption file that came from the vault is kept as a text document: written out as the file again.
        if (bytes && (await import('./formats/wdoc.ts')).isWdoc(bytes)) bytes = await (converter ??= new ConvertWorker(startConvertWorker)).toFile(bytes, file.name);
      } catch {
        bytes = null;
      }
      if (!bytes?.length) continue;
      let text = new TextDecoder().decode(bytes);
      if (isSrtName(file.name) || !/^﻿?WEBVTT/.test(text)) text = srtToVtt(text);
      tracks.push({ url: URL.createObjectURL(new Blob([text], { type: 'text/vtt' })), language: file.language });
    }
  } finally {
    converter?.stop();
  }
  if (session.doc !== doc || !session.mediaInput) {
    for (const track of tracks) URL.revokeObjectURL(track.url);
    return;
  }
  for (const url of session.mediaInput.captions) URL.revokeObjectURL(url);
  session.mediaInput.captions = tracks.map((track) => track.url);
  mediaView.setCaptions(tracks);
}

/** Edit › Copy Link to This Moment: `[[talk.mp4#t=12:30]]`, which opens the file at that time from any note. */
async function copyMomentLink(): Promise<void> {
  if (!mediaView.active) return;
  const at = mediaView.currentTime;
  const target = `${fileName()}#${momentFragment({ start: Math.floor(at) })}`;
  const html = `<a href="${docAddress(target).replace(/&/g, '&amp;').replace(/"/g, '&quot;')}">${fileName().replace(/&/g, '&amp;').replace(/</g, '&lt;')} (${formatClock(at)})</a>`;
  try {
    await writeClipboardRich(`[[${target}]]`, html);
    say(t('media.linkCopied', { time: formatClock(at) }));
    announce(t('media.linkCopied', { time: spokenTime(at) }));
  } catch {
    reportError(t('vault.link.copyFailed'));
  }
}

// --- HTML pages (pages/, docs/html-pages.md) ---------------------------------------------------------------------------
// An HTML file shown as the page it makes, in a sandboxed frame over the document area. Nothing in it is edited there: Document
// and Source open it to change it. It reads the vault through the same paths as live blocks and scripts.

/** Whether a source is an HTML file (kept as uploaded, or as a document since it was edited as one). */
const isHtmlSource = (source: DocumentSource): source is DocumentSource & { name: string; bytes: ArrayBuffer } =>
  (source.kind === 'html' || source.kind === 'wdoc') && 'name' in source && 'bytes' in source && /\.(html?|xhtml)$/i.test(source.name);

/** A page's HTML from its stored bytes: the file as it came, or written from the document it was kept as. */
async function pageHtmlOf(stored: Uint8Array, name: string): Promise<string> {
  if (stored[0] === 0x50 && stored[1] === 0x4b) {
    const { toVaultFile } = await import('./desktop/vaultCodec.ts');
    const file = await toVaultFile(stored, name).catch(() => null);
    if (file) return new TextDecoder().decode(file);
  }
  return new TextDecoder().decode(stored).replace(/^\uFEFF/, '');
}

/** The library's key for what is being opened: its browser copy's, else the account's. */
function pageKeyOf(options: OpenOptions): string | null {
  if (options.localId) return library.entries.find((e) => e.local?.id === options.localId)?.key ?? options.localId;
  return options.cloudId ?? options.shared?.id ?? null;
}

/** Whether a document, by its key in the library, is encrypted (one not kept anywhere isn't). */
const isHiddenKey = (key: string | null): boolean => key !== null && library.entries.some((e) => e.key === key && isHidden(e));

/** The page results last sent to the account, by document, so an unchanged page isn't sent again. */
const keptPageResults = new Map<string, string>();
/** What is on its way of each page's results: one after another, so that what is taken out isn't put back by what was sent before. */
const pageWrites = new Map<string, Promise<unknown>>();
function inPageOrder<T>(cloudId: string, work: () => Promise<T>): Promise<T> {
  const run = (pageWrites.get(cloudId) ?? Promise.resolve()).then(work, work);
  pageWrites.set(cloudId, run);
  void run.catch(() => undefined).then(() => pageWrites.get(cloudId) === run && pageWrites.delete(cloudId));
  return run;
}

/** Takes the results kept for a page's readers out of the account: it read what is encrypted. Whether they are gone. */
function dropPageResults(cloudId: string): Promise<boolean> {
  return inPageOrder(cloudId, async () => {
    if (keptPageResults.get(cloudId) === '') return true;
    const response = await fetch(`/api/documents/${encodeURIComponent(cloudId)}/page`, { method: 'DELETE' }).catch(() => null);
    if (response?.ok) keptPageResults.set(cloudId, '');
    return !!response?.ok;
  });
}

/** What pages are looked at for: whether an address, or one of the documents it means, is what is asked about. */
type PageWanted = (entry: LibraryEntry | null, title: string) => boolean;

/**
 * Whether a page shows what is wanted, by its embeds' `addresses` and, for one with scripts, the paths it `read` (their text holds what blocks
 * show, never what embeds do). Null when it can't be told now.
 */
async function pageShows(page: LibraryEntry, { addresses, read = [] }: { addresses: readonly string[]; read?: readonly string[] }, wanted: PageWanted, sources?: Parameters<typeof liveKeeper.embedsLeadTo>[3]): Promise<boolean | null> {
  if (read.length) {
    const paths = library.entries.filter((e) => wanted(e, '')).map(vaultPath);
    if (readsAny(read, paths) || read.some((path) => !path.endsWith('/') && wanted(null, path))) return true;
  }
  return liveKeeper.embedsLeadTo(addresses, page, wanted, sources);
}

/**
 * The results of the person's pages that show any of these go, by path or key: documents encrypted now, and those that showed them. Whether
 * that is done. The account is asked only about a page whose source, as the search index has it, doesn't tell what it reads (one with scripts).
 * One of them that is open is shown again, so its readers have it without that.
 */
async function clearPageResults(paths: readonly string[], keys: readonly string[], still: () => boolean): Promise<boolean> {
  // (Not known to be signed in yet, or signed out: its pages can't be asked about now.)
  if (!account) return !library.entries.some((e) => e.cloud || e.local?.cloudId);
  const pages = library.entries.filter((e) => e.cloud && (e.cloud.role ?? 'owner') === 'owner' && !e.locked && !isHidden(e) && /\.(html?|xhtml)$/i.test(e.name));
  if (!pages.length) return true;
  const lines = await searchLibrary.linesOf(pages.map((e) => searchableEntry(e, searchSources)));
  const gone = new Set(paths.map((p) => p.toLowerCase()));
  const { salt, hashes } = takeOut.hiddenTitles();
  // (By its name too: it may have been moved, or be known by nothing else while it is locked.)
  const wanted: PageWanted = (entry, title) => (entry ? keys.includes(entry.key) || gone.has(vaultPath(entry).toLowerCase()) : hashes.includes(titleHash(title, salt)));
  const sources: NonNullable<Parameters<typeof pageShows>[3]> = new Map();
  let done = true;
  for (const page of pages) {
    if (!still()) return false;
    const { id } = page.cloud!;
    let addresses = addressesIn(lines.get(page.key));
    let read: readonly string[] = [];
    if (!addresses || addresses.some((address) => address.startsWith('@') || /\.ts\b/i.test(address))) {
      const results = await keptResultsOf(id);
      if (results === undefined) done = false;
      if (!results) continue;
      addresses = addressesOf(results);
      read = results.read ?? [];
    }
    const shows = await pageShows(page, { addresses, read }, wanted, sources);
    if (shows === null) done = false;
    if (!shows) continue;
    if (!still() || !(await dropPageResults(id))) done = false;
    else for (const s of sessions()) void s.editors.page?.again(page.key);
  }
  return done;
}

/** What is kept in the account of what a page showed: null for nothing, undefined when that can't be told now. */
async function keptResultsOf(cloudId: string): Promise<Partial<PageResults> | null | undefined> {
  const response = await fetch(`/api/documents/${encodeURIComponent(cloudId)}/page`).catch(() => null);
  if (response?.ok) return (await response.json().catch(() => undefined)) as Partial<PageResults> | undefined;
  return response?.status === 404 ? null : undefined;
}

/** What this device remembers about pages: always here, since it decides how an HTML file opens. */
const pageMemory = new PageMemory(localStorage);

/** Page view's chunk (pages/entry.ts), loaded the first time a page is shown as a page. */
let pageChunk: Promise<typeof import('./pages/entry.ts')> | null = null;
/** The active pane's page view, once one has been needed there (`DocumentSession.editors.page`, one per pane). */
const pageController = (): PageController | undefined => session.editors.page;

/** The active pane's page view, built (on its viewport) the first time that pane shows a page. */
async function loadPageView(): Promise<PageController> {
  const s = session;
  const { PageController, askReads, confirmLink, confirmMine } = await (pageChunk ??= import('./pages/entry.ts'));
  return (s.editors.page ??= new PageController(s.viewport, pageHost({ askReads, confirmLink, confirmMine }), pageMemory));
}

/** Page view as the rest of the app sees it, whether or not its chunk is loaded yet. */
const pageView = {
  get active(): boolean {
    return pageController()?.active ?? false;
  },
  /** The stored bytes of the page shown (what a save keeps: page view never changes them). */
  get stored(): Uint8Array | null {
    return pageController()?.stored ?? null;
  },
  /** Its bar and frame (only while a page is shown). */
  get view(): PageController['view'] {
    return pageController()!.view;
  },
  memory: pageMemory,
  /** How an HTML file opens: as it was last shown on this device, else as a page when it is one. */
  viewFor: (key: string | null, html: string): 'page' | 'document' | 'source' => openingView(html, key ? pageMemory.view(key) : null),
  open: async (spec: { key: string | null; name: string; path: string; stored: Uint8Array; origin: Omit<PageOrigin, 'hash' | 'markedHash'> }, wanted: () => boolean): Promise<void> => {
    const controller = await loadPageView();
    // Left while its code came (nothing was there yet for `close` to tell): shown now, it would be saved over the document opened since.
    if (wanted()) await controller.open(spec);
  },
  close: (): void => pageController()?.close(),
  saved: (key: string): void => pageController()?.saved(key),
  keyed: (key: string): void => pageController()?.keyed(key),
  state: () => pageController()?.state() ?? { active: false, name: null, trust: null, scripts: false, allowed: false, asks: [], path: null, read: [], embeds: {} },
};

type PageDialogs = Pick<typeof import('./pages/entry.ts'), 'askReads' | 'confirmLink' | 'confirmMine'>;

/** What page view is given of the app. */
function pageHost(dialogs: PageDialogs): PageHost {
  return {
    // This browser's copies and the account's: a page reads either (`storedBytes`).
    documents: () => library.entries.filter((e) => e.local || e.cloud).map((e) => ({ key: e.key, path: vaultPath(e) })),
    async read(key) {
      const entry = library.entries.find((e) => e.key === key);
      const bytes = entry ? await storedBytes(entry) : null;
      return bytes ? new Uint8Array(bytes) : null;
    },
    async readFor(key, fromKey) {
      if (!isHiddenKey(fromKey) && !isHiddenKey(key)) return readOrdinary(key);
      const entry = library.entries.find((e) => e.key === key);
      const bytes = entry ? await storedBytes(entry) : null;
      return bytes ? new Uint8Array(bytes) : null;
    },
    async file(path) {
      const wanted = path.toLowerCase();
      const entry = library.entries.find((e) => (e.local || e.cloud) && vaultPath(e).toLowerCase() === wanted);
      const stored = entry ? await storedBytes(entry) : null;
      if (entry && stored) {
        const bytes = new Uint8Array(stored);
        // Kept as a document (a Markdown note, say): the file it is on disk.
        if (bytes[0] === 0x50 && bytes[1] === 0x4b && !/\.(docx|xlsx|pptx|odt|epub|zip)$/i.test(entry.name)) {
          const { toVaultFile } = await import('./desktop/vaultCodec.ts');
          return (await toVaultFile(bytes, entry.name).catch(() => null)) ?? bytes;
        }
        return bytes;
      }
      // A file the account doesn't keep (a stylesheet, a script): read from the vault folder, on a computer that has one.
      const bridge = desktopBridge();
      if (!bridge || !(await bridge.root().catch(() => null))) return null;
      return bridge.read(path).catch(() => null);
    },
    html: (stored, name) => pageHtmlOf(stored, name),
    async embed(address, fromKey) {
      const from = fromKey ? liveDocuments().find((e) => e.key === fromKey) : undefined;
      // (An ordinary page's results are kept readable in the account, and its files are ordinary ones: it is given what an ordinary note is.)
      const result = await liveKeeper.produce(address, from, !isHiddenKey(fromKey));
      return { result, paths: liveKeeper.sourcesFor(address, from).map(vaultPath) };
    },
    produce: (address, fromKey) => liveKeeper.produce(`/${address.replace(/^\/+/, '')}`, undefined, !isHiddenKey(fromKey)),
    async store(file) {
      const wanted = file.path.toLowerCase();
      const entry = library.entries.find((e) => (e.local || e.cloud) && vaultPath(e).toLowerCase() === wanted);
      await storeVaultDocument(file.path, file.after, entry?.key ?? null);
    },
    logged(page, files) {
      scriptState.ran({ path: page.path, name: page.name, by: 'page', ok: true, changed: files.map((f) => ({ path: f.path, made: f.before === null })) }, files);
      setStatus(t('pages.ran', { name: page.name, count: files.length }));
    },
    openPath(path) {
      const wanted = path.toLowerCase();
      const entry = library.entries.find((e) => vaultPath(e).toLowerCase() === wanted);
      if (entry) openSource(sourceOf(entry));
    },
    openLink: (href) => followLink(href),
    confirmLink: (name, href) => dialogs.confirmLink(name, href),
    askReads: (name, folders) => dialogs.askReads(name, folders),
    confirmMine: (name, asks) => dialogs.confirmMine(name, asks),
    setView: (view) => void setHtmlView(view),
    turn: () => takeOut.turn,
    async keepResults(key, results: PageResults, turn) {
      const entry = library.entries.find((e) => e.key === key);
      const cloudId = entry?.cloud?.id ?? entry?.local?.cloudId;
      // Only the owner's results go to the page's viewers, and never what it read of an encrypted document: kept here, it would be
      // plain text on the server, for anyone the page is shared with (docs/html-pages.md §5).
      if (!account || !entry || !cloudId || (entry.cloud?.role && entry.cloud.role !== 'owner') || entry.encrypted) return true;
      const encryptedPaths = library.entries.filter((e) => isHidden(e) && (e.local || e.cloud)).map((e) => vaultPath(e));
      if (readsAny(results.read, encryptedPaths)) {
        await dropPageResults(cloudId);
        return true;
      }
      // Made before a document was encrypted, it may hold that one's text: made again, unless it shows none of what is encrypted.
      if (turn !== takeOut.turn && (await pageShows(entry, { addresses: addressesOf(results), read: results.read }, (e) => !!e && isHidden(e))) !== false) return false;
      const body = JSON.stringify(results);
      const now = takeOut.turn;
      return inPageOrder(cloudId, async () => {
        if (takeOut.turn !== now) return false;
        if (keptPageResults.get(cloudId) === body) return true;
        const response = await fetch(`/api/documents/${encodeURIComponent(cloudId)}/page`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body });
        if (response.ok) keptPageResults.set(cloudId, body);
        return true;
      });
    },
    // (Its file too: a downloaded one may have been put over it.)
    origin: async (key, stored) => {
      const entry = library.entries.find((e) => e.key === key);
      const [from, downloaded] = await Promise.all([pageOriginOf(key, stored), entry ? vaultDownloaded(vaultPath(entry)) : false]);
      return { ...from, downloaded };
    },
    setOutside: tellOutside,
    status: (text) => setStatus(text),
    error: (text) => reportError(text),
  };
}

/** Whether the vault's file is marked as downloaded; null when the shell can't tell (too old) or the question failed: counted as downloaded, so foreign until marked (trustOf). */
async function vaultDownloaded(path: string): Promise<boolean | null> {
  const bridge = desktopBridge();
  if (!bridge || (await bridge.root().catch(() => null)) === null) return false;
  return bridge.downloaded(path).catch(() => null);
}

/** Tells the account whether a page came from outside (`PageHost.setOutside`). */
async function tellOutside(key: string, outside: boolean, hash: string): Promise<boolean> {
  const entry = library.entries.find((e) => e.key === key);
  const cloudId = entry?.cloud?.id ?? entry?.local?.cloudId;
  if (!account || !cloudId || (entry?.cloud?.role && entry.cloud.role !== 'owner')) return false;
  const copy = entry?.local ? await getSavedInfo(entry.local.id).catch(() => null) : null;
  // An encrypted page's bytes in the account are sealed, and those are what it can compare: the seal of the very page that was shown.
  if (entry?.encrypted && !outside) {
    const sealed = new Uint8Array(await downloadDocument(cloudId));
    if (!isSealed(sealed) || (await fingerprint(await openSealedFile(sealed))) !== hash) return false;
    hash = await fingerprint(sealed);
  }
  const response = await fetch(`/api/documents/${encodeURIComponent(cloudId)}/outside`, { method: 'PUT', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ outside, hash }) });
  if (!response.ok) return false;
  if (copy) await setSavedUnsure(copy, outside).catch((e: unknown) => console.error(e));
  // What the account now says, until the catalogue is read again.
  if (entry?.cloud) entry.cloud.byOther = outside;
  return true;
}

/** Whether a file the vault is about to send is a downloaded page, its mark not accepted for document `id` (`VaultHost.outside`): the account is told with the save. */
async function fileFromOutside(path: string, id?: string): Promise<boolean> {
  if (!/\.(html?|xhtml)$/i.test(path) || (await vaultDownloaded(path)) !== true) return false;
  const key = id && library.entries.find((e) => e.cloud?.id === id || e.local?.id === id)?.key;
  return !key || !pageMemory.acceptedDownload(key);
}

/** How long a page waits for the account's list before it opens by what was last heard. */
const ORIGIN_WAIT_MS = 2500;

/**
 * What the account says now of where a page came from; null for one it doesn't have (nor what it is a copy of). The list here can be older
 * than the bytes just read, and say that a page someone else (or the connector for AI apps) has replaced since is the person's own; and a
 * copy just made isn't in it yet. When the account can't be asked, or takes long: what was last heard, if it is of this version (`listedOrigin`).
 */
async function pageOriginOf(key: string, stored: Uint8Array, opened?: string): Promise<{ role: 'owner' | 'editor' | 'viewer'; byOther: boolean; mine: boolean } | null> {
  const late = new Promise<'late'>((resolve) => window.setTimeout(() => resolve('late'), ORIGIN_WAIT_MS));
  // A page open when the app was reloaded is here before it is known who is signed in, and so whom to ask.
  await Promise.race([accountKnown, late]);
  const entry = library.entries.find((e) => e.key === key);
  const kept = async (): Promise<SavedInfo | null> => (await getSavedInfo(entry?.local?.id ?? key).catch(() => null)) ?? (await listSaved().catch(() => [])).find((d) => d.cloudId !== undefined && d.cloudId === (opened ?? key)) ?? null;
  let before = await kept();
  const own = opened ?? entry?.cloud?.id ?? before?.cloudId;
  // (Its copy here may still be of the version before the one on screen.)
  const isStored = !own || (await copyStored(own));
  if (own) before = await kept();
  const id = own ?? before?.copyOf;
  if (!id) return null;
  // What the list says counts for the copy here too, until another comes (`SavedInfo.unsure`).
  const answer = (now: CloudDocument | undefined, heard: readonly (ListedPage | null | undefined)[], version: number | undefined) => {
    if (own && now && before && isStored) void setSavedUnsure(before, !!now.byOther).catch((e: unknown) => console.error(e));
    return listedOrigin(now, heard, version, !own);
  };
  const list = account ? listDocuments().catch(() => undefined) : undefined;
  const all = await Promise.race([list, late]);
  if (all && all !== 'late') return answer(all.find((d) => d.id === id), [], undefined);
  // Until it answers after all: the page is shown again if it turns out to be another's, or the person's own.
  if (all === 'late') {
    const hash = await fingerprint(stored);
    void list!.then((came) => came && sessions().forEach((s) => s.editors.page?.settle(key, hash, answer(came.find((d) => d.id === id), [], undefined))));
  }
  const version = !isStored || before?.unsure ? undefined : own ? before?.cloudUpdatedAt : 0;
  return answer(undefined, [entry?.cloud?.id === id ? entry.cloud : null, lastHeard(account ?? lapsedAccount(), id)], version);
}

/** What a copy of this browser's document `localId` is a copy of in the account (`SavedInfo.copyOf`), for saving the copy. */
const copyOf = async (localId: string | null | undefined): Promise<{ copyOf?: string; unsure?: boolean }> => {
  const of = localId ? await getSavedInfo(localId).catch(() => null) : null;
  const id = of?.cloudId ?? of?.copyOf;
  return id ? { copyOf: id, ...(of?.unsure && { unsure: true }) } : {};
};
/** A copy made here of a document that came from outside on this device came from outside too; and one of an `older` version of it, though it was marked as the person's own since. */
function copied(copy: SavedInfo, from: string | null | undefined, older = false): void {
  if (copyOutside(from, older)) pageMemory.setImported(copy.id);
}
/** Whether this device knows that a copy of this browser's document `from` came from outside (`PageMemory.copyOutside`). */
function copyOutside(from: string | null | undefined, older: boolean): boolean {
  const key = from && (library.entries.find((e) => e.local?.id === from)?.key ?? from);
  return !!key && pageMemory.copyOutside(key, older);
}

/** Page view as the chrome sees it (see documentEngine.ts): nothing to select, undo or type into. */
const pageEngine: DocumentEngine = {
  canUndo: false,
  canRedo: false,
  hasSelection: false,
  snapshot: () => null,
  bounds: () => ({ x: 0, y: 0, width: 0, height: 0 }),
  undo: () => {},
  redo: () => {},
  selectAll: () => {},
  insert: () => {},
  copy: async () => {},
  cut: async () => {},
  paste: async () => {},
  find: () => {},
  focus: () => pageView.view.focus(),
};

/**
 * Opens an HTML file as a page. Synchronous up to beginning the open, as `open` is; the page is put together (its files inlined, its
 * embeds filled) and shown once that is done. Where it came from decides what it may do (docs/html-pages.md §1).
 */
function openPage(source: DocumentSource & { name: string }, options: OpenOptions, stored: Uint8Array): void {
  intoPane(options.ask);
  const pane = session.id;
  const latest = openTicket();
  const { name, opening } = beginOpen(source, { ...options, pageChecked: true });
  session.doc.kind = 'page';
  opening.openingAs = name;
  session.channel.close();
  // Nothing in it is edited here, so no room is ever asked for (see joinRoomOf).
  opening.roomRequested = opening.roomless = true;
  const key = pageKeyOf(options);
  const entry = key ? library.entries.find((e) => e.key === key) : undefined;
  const path = entry ? vaultPath(entry) : name;
  // Opened from the computer (or dropped): it came from outside the vault.
  const imported = !options.localId && !options.cloudId && !options.shared;
  void (async () => {
    const downloaded = entry ? await vaultDownloaded(path) : false;
    const from = key && !options.shared ? await pageOriginOf(key, stored, options.cloudId) : null;
    if (!latest()) return;
    // The person may have gone on to another pane meanwhile: the page is shown where it was asked for (each pane has its own page view), and they keep the keyboard.
    const was = session.id;
    if (!backInto(pane)) return uncover(pane);
    const showing = pageView.open({ key, name, path, stored, origin: { role: options.shared?.role ?? from?.role, byOther: from?.byOther === true, mine: from?.mine === true, imported: imported || (key ? pageView.memory.imported(key) : false), downloaded } }, () => sessionShowing(opening) !== undefined);
    giveBack(was);
    await showing;
    opening.openingAs = undefined;
    if (!latest()) return;
    const now = session.id;
    if (sessionShowing(opening) && !backInto(pane)) return uncover(pane);
    if (session.doc !== opening) return;
    session.loaded = true;
    documentReady();
    loadingScreen.hide();
    // A page a conversion made says what the conversion left out (handed to the open, see convertTo).
    const notice = opening.notice;
    opening.notice = undefined;
    setStatus(notice ?? t('app.ready', { name }));
    // A file that came from the computer is kept in this browser at once, as a document is.
    if (imported) documentEdited();
    giveBack(now);
  })().catch((e: unknown) => {
    if (!latest()) return;
    uncover(pane);
    void reportOpenFailure((e as Error).message);
  });
}

/** How the open HTML file is shown: as a page, a document or its source; null when it isn't one. */
function htmlViewNow(): 'page' | 'document' | 'source' | null {
  if (pageView.active) return 'page';
  if (session.doc.none || session.doc.builtIn || session.markdownSource || !/\.(html?|xhtml)$/i.test(session.doc.name)) return null;
  return textView.active ? 'source' : 'document';
}

/** HTML Source's bar (the page's name and the Page / Source switch, as page view has), while one shows. */
let sourceBar: HTMLElement | null = null;

/** Puts the Page / Source bar over the text editor once an HTML file shows there as its source. */
function showSourceBar(name: string): void {
  if (!textView.active || htmlViewNow() !== 'source' || session.doc.name !== name) return;
  const bar = pageBar((view) => void setHtmlView(view));
  bar.setName(name);
  bar.setView('source');
  sourceBar = bar.el;
  textView.editor?.setHeader(bar.el);
}

/** View › HTML as Page, as Document, Source: saves what was changed, then opens the file again shown that way (and remembers it). */
async function setHtmlView(view: 'page' | 'document' | 'source'): Promise<void> {
  if (htmlViewNow() === view) return;
  const { doc } = session;
  await saveNow();
  if (session.doc !== doc) return;
  const id = session.doc.localId;
  if (!id) return;
  const key = library.entries.find((e) => e.local?.id === id)?.key ?? id;
  pageView.memory.setView(key, view);
  await openLocal(id, { key: `local:${id}`, htmlView: { key, view } });
}


/** For File › Share: the documents a page showed parts of when its results were last kept (empty when it isn't a page). */
async function pageReadsOf(entry: LibraryEntry): Promise<string[]> {
  const cloudId = entry.cloud?.id ?? entry.local?.cloudId;
  if (!cloudId || !/\.(html?|xhtml)$/i.test(entry.name)) return [];
  const results = await keptResultsOf(cloudId);
  return [...new Set((results?.read ?? []).filter((p) => typeof p === 'string').map((p) => p.replace(/\/$/, '').split('/').pop() || p))];
}

// What page view shows, for the end-to-end tests and agents.
Object.assign(window, { pageViewer: { state: () => pageView.state() } });

// --- The AI chat (docs/ai-chat.md) ------------------------------------------------------------------------------------------------
// A panel docked on the right, beside whatever is open (chat/mount.ts, until panes land: docs/panes.md). Each chat is a conversation
// file (Markdown that says `kind: conversation`) in AI/Conversations, read and written as the vault's files are, apart from the open
// document.

/** What Tools › Options runs of the menus' commands (its View tab's toolbar settings). */
function optionsCommands(): Parameters<typeof showOptions>[1] {
  return {
    label: (id) => chrome.registry.get(id).plainLabel,
    checked: (id) => chrome.registry.isChecked(chrome.registry.get(id)),
    run: (id) => void chrome.registry.execute(id, { refocus: false }),
  };
}

/** A conversation's text, when the source is one: Markdown kept as text (never as a document) that says so in its front matter. */
function conversationText(source: DocumentSource): string | null {
  if (source.kind !== 'md' || !('bytes' in source)) return null;
  const bytes = new Uint8Array(source.bytes);
  // Front matter starts the file: anything else is read no further.
  if (bytes[0] !== 0x2d && !(bytes[0] === 0xef && bytes[3] === 0x2d)) return null;
  const text = new TextDecoder().decode(bytes);
  return isConversation(text) ? text : null;
}

/**
 * Copies saved before whether they are a conversation was kept with each save: each `.md` is read once (only its start matters) and
 * the answer kept, then the lists are drawn again. Runs as the library changes, so a file renamed to `.md` is looked at too.
 */
const conversationChecked = new Set<string>();
let checkingConversations = false;
async function checkConversations(): Promise<void> {
  // With AI off a chat is the note it is: nothing reads it to find out it's a chat (it's looked at when AI turns on).
  if (checkingConversations || !aiOn()) return;
  checkingConversations = true;
  let found = false;
  try {
    for (const entry of library.entries) {
      const local = entry.local;
      if (!local || local.conversation !== undefined || local.encrypted || local.encryptedThere || !/\.md$/i.test(entry.name) || conversationChecked.has(local.id)) continue;
      conversationChecked.add(local.id);
      const bytes = await storedBytes(entry).catch(() => null);
      if (!bytes) continue;
      const chat = isConversationFile(entry.name, new Uint8Array(bytes));
      await setSavedConversation(local.id, chat);
      found ||= chat;
    }
  } finally {
    checkingConversations = false;
  }
  if (found) await library.reloadLocal();
}

/**
 * The document open beside the chat, as the chat reaches it (chat/host.ts): the one in the document pane last used, whichever editor
 * shows it. What is handed back keeps to that pane's session, so a turn's edits land in the document it read even if another pane
 * becomes active meanwhile.
 */
function openChatDocument(): ChatDocument | null {
  return chatDocumentOf(session);
}

/** Every document open in a pane, as the chat reaches it: an edit to one of them is made in its pane, never to the file under it. */
function openChatDocuments(): ChatDocument[] {
  return sessions().flatMap((s) => chatDocumentOf(s) ?? []);
}

/** The document a pane's session shows, as the chat reaches it. */
function chatDocumentOf(s: DocumentSession): ChatDocument | null {
  const doc = s.doc;
  if (doc.none || !doc.name) return null;
  const entry = doc.localId ? library.entries.find((e) => e.local?.id === doc.localId) : undefined;
  const base = { entry, name: doc.name };
  const e = editorsOf(s);
  if (e.text.active) {
    const text = e.text;
    const flat = () => new TextDecoder().decode(text.editor?.flatten() ?? new Uint8Array(0));
    return {
      ...base,
      kind: 'text',
      selection: () => text.editor?.selectedText ?? '',
      text: async () => flat(),
      replaceText: async (find, replace) => (await text.editor?.replaceFile({ text: find, caseSensitive: true, wholeWord: false, regex: false }, replace)) ?? 0,
    };
  }
  if (e.slides.active) {
    const slides = e.slides;
    return { ...base, kind: 'other', selection: () => '', text: async () => slides.text() };
  }
  if (e.sheet.active || e.media.active || e.page?.active) return { ...base, kind: 'other', selection: () => '', text: async () => null };
  const markdown = async () => new TextDecoder().decode(await s.channel.convert('md'));
  return {
    ...base,
    kind: 'flow',
    selection: () => s.selection.text ?? '',
    text: markdown,
    markdown,
    outline: () => s.channel.outline(),
    select: (at) => send({ kind: 'select', ...at }, s),
    pasteHtml: (html, text) => send({ kind: 'pasteHtml', html, text }, s),
    delete: () => send({ kind: 'delete', direction: 'backward' }, s),
    ping: () => worker.ping(),
    outsideChanges: (begin) => s.channel.outsideChanges(begin),
  };
}

const { host: chatHostApp, readChat } = chatHost({
  library,
  openDocument: openChatDocument,
  openDocuments: openChatDocuments,
  storedBytes,
  store: storeVaultDocument,
  refresh: refreshLibrary,
  rename: renameListed,
  search: async (query) => (await searchLibrary.search(query, searchableNow())).hits,
  // Brought up to date first (as updateLinks does), so a document saved a moment ago is counted; what needs the network waits.
  links: async () => {
    const docs = await searchableNow();
    await searchLibrary.sync(docs, { remote: false });
    return searchLibrary.links(docs);
  },
  places: chatPlaces,
  log: (line) => void desktopBridge()?.log?.(line),
  llm: aiBridge,
  user: () => account?.name ?? account?.email?.split('@')[0] ?? guestName(),
  options: () => showOptions(focusInput, optionsCommands(), 'ai'),
  copy: (text) => void copyText(text),
});

// The chat is a pane (Window › Chat): registered here, made by the pane system when a layout has it.
const chats = chatPane({ host: chatHostApp, panes: () => paneSystem });

/** A conversation file opened from the vault: shown in the chat panel, and the document that was open stays open. */
function openConversation(options: OpenOptions, text: string): void {
  const key = options.localId ? (library.entries.find((e) => e.local?.id === options.localId)?.key ?? options.localId) : (options.cloudId ?? null);
  openingKeys.delete(session.id);
  // The address goes back to the document still shown; when there is none yet (the app started on a chat), nothing is opened
  // beside it, as when the app starts with nothing.
  if (session.doc.localId) rememberInUrl(`local:${session.doc.localId}`);
  else if (!session.doc.name && !session.doc.none) openSource('none', 'replace');
  uncover(options.ask?.pane ?? session.id); // the document there stays
  if (key) void chats.openChat(key, text);
}

// For the end-to-end tests and agents: the chat shown, and its file as saved.
Object.assign(window, {
  chatView: {
    state: () => chats.state(),
    states: () => chats.states(),
    file: async () => {
      const key = chats.state()?.key;
      return key ? readChat(key) : null;
    },
  },
});

// The list of chats follows the library (a new chat's first save, another device's chat arriving).
library.subscribe(() => {
  chats.refresh();
  if (!isUnlocked()) lockChats();
  void checkConversations();
});

// What the media viewer shows, for the end-to-end tests and agents.
Object.assign(window, {
  mediaViewer: {
    state: () => ({
      active: mediaView.active,
      name: mediaView.name,
      kind: mediaView.active ? session.doc.kind : null,
      currentTime: mediaView.currentTime,
      duration: mediaView.duration,
      video: mediaView.showsVideo,
      failed: mediaView.failed,
      inPlace: !!session.doc.inPlace,
      ...mediaState(),
      canUndo: mediaEngine.canUndo,
    }),
  },
});

// What the spreadsheet editor shows, for the end-to-end tests (it is drawn by the GPU, so the page has no cells to read).
Object.assign(window, {
  sheetEditor: {
    state: () => sheetView.debugState(),
    pointOf: (row: number, col: number) => sheetView.pointOf(row, col),
    cell: (row: number, col: number) => sheetView.cell(row, col),
    screenOf: (x: number, y: number) => sheetView.screenOf(x, y),
    columnEdge: (col: number) => sheetView.columnEdge(col),
  },
});
/** A document pane's slides editor (decks), on its viewport and camera. */
function makeSlidesEditor(viewport: HTMLElement, camera: Camera): SlidesEditor {
  return new SlidesEditor(viewport, {
    camera,
    fontBase: FONT_BASE,
    render: () => requestRender(),
    viewKey: (e) => viewKey(e),
    appKey: () => false,
    notify: (message) => reportError(message),
    openFailed: (message) => {
      notComing(session.doc.making);
      void reportOpenFailure(message);
    },
    pickImage: () => pickImageFile(),
    pickDeck: () =>
      new Promise((resolve) => {
        const picker = Object.assign(document.createElement('input'), { type: 'file', accept: '.pptx,.potx,.pptm,.potm,.thmx' });
        picker.addEventListener('change', () => resolve(picker.files?.[0] ?? null));
        picker.addEventListener('cancel', () => resolve(null));
        picker.click();
      }),
  });
}
/** The active pane's slides editor: each document pane has its own (`DocumentSession.editors.slides`); `activate` switches it. */
let slidesView: SlidesEditor = makeSlidesEditor(session.viewport, session.view.camera);
firstSession().editors.slides = slidesView;
/** The slides editor as the chrome sees it (see documentEngine.ts). */
const slidesEngine: DocumentEngine = {
  get canUndo() {
    return slidesView.canUndo;
  },
  get canRedo() {
    return slidesView.canRedo;
  },
  get hasSelection() {
    return slidesView.hasSelection;
  },
  snapshot: () => null,
  bounds: () => slidesView.bounds(),
  undo: () => slidesView.undo(),
  redo: () => slidesView.redo(),
  selectAll: () => slidesView.selectAll(),
  insert: (text) => slidesView.insert(text),
  copy: () => slidesView.copy(),
  cut: () => slidesView.cut(),
  paste: () => slidesView.paste(),
  find: () => undefined,
  focus: () => slidesView.focus(),
  format: (action) => slidesView.formatAction(action),
};
wireSlidesEditor(slidesView, firstSession);

/** What a pane's slides editor tells the app, against the session that pane shows now (`of`): Pages follows the active pane only. */
function wireSlidesEditor(view: SlidesEditor, of: () => DocumentSession): void {
  view.onEdit = () => {
    const s = of();
    documentEdited(s);
    if (s === session) pagesPanel.refresh();
    requestRender();
  };
  view.onState = () => {
    if (of() === session) syncPagesPanel();
    requestRender();
  };
}
// What the slides editor shows, for the end-to-end tests (its slides are painted on a canvas).
Object.assign(window, {
  slidesEditor: {
    state: () => slidesView.debugState(),
    screenOf: (name: string) => slidesView.screenOf(name),
  },
});

// The vector editor (see ui/vectorSession.ts): a chunk of its own, fetched when the first drawing is opened.
/** The active pane's vector editor, once that pane has shown a drawing (each pane loads its own: `DocumentSession.editors.vector`). */
let vector: VectorSession | null = null;

/** Whether a session's document is a drawing others are editing too: its changes go to the room. */
const editedTogether = (s: DocumentSession): boolean => isDrawing(s) && isVectorFormat(s.doc.kind as Format) && sharedLive(s);

/** The document each changed drawing was opened again as, in its place. */
const drawingReopened = new WeakMap<OpenDocument, OpenDocument>();

/** Opens a changed drawing's file in place of the drawing (`doc`, in `pane`) and saves it soon. The person may have gone to another pane, and keeps the keyboard there. */
function reopenDrawing(pane: string, doc: OpenDocument, bytes: Uint8Array): void {
  // Changed twice in a row: it has been opened again since.
  for (let next = drawingReopened.get(doc); next; next = drawingReopened.get(doc)) doc = next;
  const was = session.id;
  if (paneSessions.get(pane)?.doc !== doc || !backInto(pane)) return void keepDrawing(doc, bytes);
  open({ kind: 'svg', name: doc.name, bytes: bytes.slice().buffer }, { ...notSavedYet(doc), grid: session.view.grid, localId: doc.localId ?? undefined, pictureEdit: true });
  drawingReopened.set(doc, session.doc);
  documentEdited();
  giveBack(was);
}

/** A drawing left before its last change could be opened in its place: the change goes into its saved copy. */
async function keepDrawing(doc: OpenDocument, bytes: Uint8Array): Promise<void> {
  if (doc.shared) return keepSharedDrawing(doc.shared.id, bytes);
  const done = saving.then(async () => {
    if (cleared) return null;
    const { newStoredDrawing, rewriteStoredDrawing, svgText } = await import('./formats/vectorDoc.ts');
    const { text } = await svgText(bytes);
    const saved = doc.localId ? await getSaved(doc.localId) : null;
    if (doc.localId && !saved) return null; // deleted meanwhile
    const file = saved ? ((await rewriteStoredDrawing(new Uint8Array(saved.bytes), text)) ?? bytes) : await newStoredDrawing(text);
    const info = await saveSaved({ id: saved?.info.id, name: saved?.info.name ?? doc.name, bytes: file, owner: account?.id, ...(!saved && (await besideOpen(doc))) });
    doc.localId = info.id;
    library.putLocal(info);
    if (account) scheduleUpload(info.id);
    return info.id;
  });
  saving = done.catch(() => null);
  await done.catch((e: unknown) => reportError(t('app.saveFailed', { message: (e as Error).message })));
}

/** As `keepDrawing`, for one shared with the person: it has no copy here, so the change goes into the account's, or they are told it didn't. */
async function keepSharedDrawing(id: string, bytes: Uint8Array): Promise<void> {
  try {
    // After what was sent as it was left.
    await inTurn([`shared:${id}`], async () => {
      const { rewriteStoredDrawing, svgText } = await import('./formats/vectorDoc.ts');
      const { text } = await svgText(bytes);
      const stored = new Uint8Array(await downloadDocument(id));
      putDocInCatalogue(await saveDocument(id, (await rewriteStoredDrawing(stored, text)) ?? bytes));
    });
    library.refreshSoon();
  } catch (e) {
    reportError(t('app.saveFailed', { message: (e as Error).message }));
  }
}

/** The active pane's vector editor, loaded (on its viewport, camera and surface) the first time that pane shows a drawing. */
async function loadVector(): Promise<VectorSession> {
  const s = session;
  // Each open makes the pane a new session: the editor asks for the one the pane shows now.
  const pane = paneOf(s);
  s.editors.vectorLoading ??= import('./ui/vectorSession.ts').then(({ createVectorSession }) => {
    const made = createVectorSession({
      camera: s.view.camera,
      canvas: s.surface,
      viewport: s.viewport,
      layersParent: layersBody,
      isActive: () => activeSession() === pane(),
      page: () => (pane().embeddedDrawing ? embeddedRect(pane()) : pane().pages[0]),
      changed: () => requestRender(),
      // The editor changed the drawing: its file is opened in place of the open one (the same saved document, the same name), then saved soon.
      // A drawing edited together sends each change to the room as changes to its nodes, and undoes through the room.
      sceneCommitted: (scene, base) => {
        pagesPanel.refresh(); // the thumbnail shows the drawing as it is now (see thumbnailPixels), whichever way it is saved
        // The pane's document, not the active one: text being typed is put in when the person clicks in another pane, which has the keyboard by then.
        const shown = pane();
        if (!editedTogether(shown)) return false;
        ensureUids(scene);
        shown.channel.setVectorScene(scene, base);
        documentEdited(shown);
        return true;
      },
      step: (direction) => {
        const shown = pane();
        if (!editedTogether(shown)) return false;
        shown.channel.stepVector(direction);
        return true;
      },
      reopener: () => {
        const { id, doc } = pane();
        return (bytes) => reopenDrawing(id, doc, bytes);
      },
      notice: (message) => setStatus(message),
      focusEditor: focusInput,
      toggleLayers,
    });
    s.editors.vector = made;
    if (pane() === session) vector = made;
    return made;
  });
  return s.editors.vectorLoading;
}


/** Where the embedded drawing is, in points of the view. */
function embeddedRect(s: DocumentSession = session): { x: number; y: number; width: number; height: number } | undefined {
  const e = s.embeddedDrawing;
  if (!e) return undefined;
  let page = s.pagesById.get(e.page);
  let image = page?.images.find((i) => i.svg === e.svg);
  if (!image) {
    // The pages were laid out again: it is on another one.
    page = s.pages.find((p) => p.images.some((i) => i.svg === e.svg));
    image = page?.images.find((i) => i.svg === e.svg);
    if (page) e.page = page.id;
  }
  return page && image ? { x: page.x + image.x, y: page.y + image.y, width: image.width, height: image.height } : undefined;
}

async function editEmbeddedDrawing(pageId: number, svg: string, embed?: string): Promise<void> {
  const s = session;
  const doc = s.doc;
  const here = (): boolean => sessionShowing(doc) === s;
  try {
    const vectorSession = await loadVector();
    const bytes = await s.channel.media(svg);
    if (!here() || s.embeddedDrawing) return;
    const width = s.pagesById.get(pageId)?.images.find((i) => i.svg === svg)?.width ?? 0;
    s.embeddedDrawing = { svg, page: pageId, latest: null, width, ...(embed !== undefined && { embed }) };
    await vectorSession.openEmbedded(
      bytes,
      {
        changed: (text) => {
          if (s.embeddedDrawing) s.embeddedDrawing.latest = text;
          requestRender();
        },
        leave: () => void leaveEmbeddedDrawing(true, s),
      },
      () => here() && s.embeddedDrawing !== null,
    );
    if (!here()) return;
    drawingDetourFor = s;
    drawingDetourBar.update(t('vector.detour.message', { name: doc.name }));
    if (s === session) focusInput();
  } catch {
    s.embeddedDrawing = null;
    drawingDetourBar.update(null);
    if (here()) s.editors.vector?.closeEmbedded();
  }
  requestRender();
}

/** Puts a new version of the stored drawing an embed (`![[body]]`) names in its document, in the library. Whether it did. */
async function saveEmbeddedDrawing(body: string, svg: string, { doc }: DocumentSession): Promise<boolean> {
  // (One in someone else's note is theirs, whatever this person has under its name.)
  if (doc.shared) return false;
  const entry = findByTitle(embedTitle(body), library.entries.filter((e) => e.key !== doc.localId), linkPlaces());
  if (!entry || entry.state === 'conflict') return false;
  try {
    const found = entry.cloud && opensFromCloud(entry) ? await openFromCloud(entry.cloud, account?.id) : entry.local ? await getSaved(entry.local.id) : null;
    if (!found) return false;
    const bytes = await (await import('./formats/vectorDoc.ts')).rewriteStoredDrawing(new Uint8Array(found.bytes), svg);
    if (!bytes) return false;
    const info = await saveSaved({ id: found.info.id, name: found.info.name, bytes, owner: account?.id });
    library.putLocal(info);
    if (account) scheduleUpload(info.id);
    return true;
  } catch (e) {
    reportError((e as Error).message);
    return false;
  }
}

/** Embedded drawings being put back in their documents, by session. */
const leavingDrawing = new Map<DocumentSession, Promise<void>>();

/** The session whose drawing the bar below is about. */
let drawingDetourFor: DocumentSession = session;
/** Says a drawing of the document is being edited, with Done (the same as Escape or a press outside it) and Cancel (the drawing stays as it was). */
const drawingDetourBar = new DetourBar(
  session.viewport,
  () => void leaveEmbeddedDrawing(true, drawingDetourFor),
  () => {
    if (drawingDetourFor.embeddedDrawing) drawingDetourFor.embeddedDrawing.latest = null;
    void leaveEmbeddedDrawing(true, drawingDetourFor);
  },
);

/** Done with the embedded drawing of session `s`: if it changed, the document gets the new version (and is opened again to show it, unless `reopen` is false: another document is opening). */
function leaveEmbeddedDrawing(reopen = true, s: DocumentSession = session): Promise<void> {
  let leaving = leavingDrawing.get(s);
  if (!leaving) leavingDrawing.set(s, (leaving = putBackDrawing(reopen, s).finally(() => leavingDrawing.delete(s))));
  return leaving;
}

async function putBackDrawing(reopen: boolean, s: DocumentSession): Promise<void> {
  const e = s.embeddedDrawing;
  const vectorSession = s.editors.vector;
  if (!e || !vectorSession) return;
  // Its own document throughout: the person may go to another pane meanwhile.
  const { doc } = s;
  const here = (): boolean => sessionShowing(doc) === s;
  try {
    if (e.latest !== null) {
      const picture = await vectorSession.picture(e.latest);
      // Sizes in EMUs: the drawing keeps its width in the text and its shape follows the drawing's.
      const width = Math.round((e.width || picture.width) * 12700);
      const height = Math.round((width * picture.height) / Math.max(picture.width, 1));
      // A drawing embedded from another document (`![[...]]`) is that document's: the change goes into it, and this one is opened again to show it.
      if (e.embed !== undefined && (await saveEmbeddedDrawing(e.embed, e.latest, s))) {
        if (!reopen || !here()) return;
        if (doc.localId) {
          await saveNow(s);
          // Opened again through the open path, so once its pane has the keyboard.
          whenActive(s, 'drawingPutBack', () => here() && openSource(`local:${doc.localId}`, 'replace'));
          return;
        }
        s.channel.putDrawing({ svg: e.latest, png: picture.png, width, height }, e.svg);
        return;
      }
      if (!here()) return;
      s.channel.putDrawing({ svg: e.latest, png: picture.png, width, height }, e.svg);
      documentEdited(s);
    }
  } catch (error) {
    reportError((error as Error).message);
  } finally {
    s.embeddedDrawing = null;
    if (drawingDetourFor === s) drawingDetourBar.update(null);
    if (here()) vectorSession.closeEmbedded();
    if (s === session) focusInput();
    requestRender();
  }
}

// --- A drawing edited together --------------------------------------------------------------------------------------------
// Everyone in a room edits a drawing at once: each change goes to the room as changes to its nodes (`sceneCommitted` in
// loadVector), and what others change comes back as the drawing as it now stands (`vectorScene`).

/** Starts editing the open drawing: reads its SVG from the document. A drawing that comes back after a change is the editor's already. */
async function showDrawing(): Promise<void> {
  const s = session;
  const doc = s.doc;
  // Asked again after each wait: started once its pane shows another document, the editor would save the drawing over that one.
  const here = (): boolean => sessionShowing(doc) === s;
  try {
    const vectorSession = await loadVector();
    if (vectorSession.editor.active || !here()) return;
    const bytes = await s.channel.convert(doc.kind as Format);
    if (!here()) return;
    await vectorSession.open(bytes, here);
    // A drawing edited together: the editor is given the drawing with the ids its nodes have in the room.
    if (here() && s.latestVectorScene) vectorSession.syncScene(s.latestVectorScene);
  } catch {
    // The page's own picture of the drawing stays.
  }
  settle(doc);
  requestRender();
}

// The drawing's or the picture's shapes as a list beside it: the Layers pane (see ui/layersPanel.ts, docs/panes.md).
let layersWereShown = false;
function toggleLayers(): void {
  paneSystem?.toggle('layers');
  requestRender();
}

// An animated GIF's frames as a strip of thumbnails under it: the Frames pane (see ui/framesPanel.ts). Picking a frame holds the
// animation on it, and then the tools and colour changes work on that frame alone (unless All Frames is on).
const gifFrames: { picked: number; playing: boolean; all: boolean; of: object | null; busy: boolean; closedKept?: boolean } = { picked: 0, playing: false, all: false, of: null, busy: false };
const FRAME_OPS = new Set<ImageOp>(['duplicateFrame', 'deleteFrame', 'frameEarlier', 'frameLater', 'frameTiming']);
const isGif = (s: DocumentSession = session): boolean => s.doc.kind === 'gif';

/** The frame of an animated GIF being worked on: the Frames pane shows it, paused on it; null while it plays (or isn't a GIF). */
function workingFrame(): number | null {
  if (!isGif() || !session.loaded || !paneShowing('frames') || gifFrames.playing) return null;
  return Math.max(0, Math.min(gifFrames.picked, framesPanel.count - 1));
}

const framesPanel = new FramesPanel({
  bytes: () => session.channel.pictureBase(),
  picked: () => gifFrames.picked,
  pick: (index) => {
    gifFrames.picked = index;
    gifFrames.playing = false;
    frameShownChanged();
  },
  playing: () => gifFrames.playing,
  setPlaying: (on) => setFramesPlaying(on),
  allFrames: () => gifFrames.all,
  setAllFrames: (on) => {
    gifFrames.all = on;
    requestRender();
  },
  run: (op) => void frameAction(op),
  move: (from, to) => void moveFrame(from, to),
  focusEditor: focusInput,
});

function toggleFrames(): void {
  // Opened, it holds the animation on the frame picked, ready to be worked on.
  if (!paneOpen('frames')) gifFrames.playing = false;
  paneSystem?.toggle('frames');
  frameShownChanged();
}

function setFramesPlaying(on: boolean): void {
  gifFrames.playing = on;
  frameShownChanged();
}

/** The frame shown changed: the shapes on it show (and what was picked on the last one is let go), and the picture is drawn again. */
function frameShownChanged(): void {
  drawLayer.frameChanged();
  syncFrames();
  if (isPicture() && session.loaded) void loadPictureBase();
  requestRender();
}

/** Shows the Frames pane, held on the frame picked (a frame command from a menu, with the pane closed, works on what it then shows). */
function showFrames(): void {
  if (paneShowing('frames')) return;
  gifFrames.playing = false;
  paneSystem?.show('frames', { focus: false });
  frameShownChanged();
}

/** Shows the open GIF's frames in the pane and holds its animation on the frame being worked on. */
function syncFrames(): void {
  const gif = isGif() && session.loaded;
  // Another picture opened (not this one changed, which opens it again with the same history): it starts on its first frame.
  const of = gif ? session.pictureHistory : null;
  if (of && of !== gifFrames.of) {
    // It plays, until a frame is picked to work on.
    Object.assign(gifFrames, { of, picked: 0, playing: true });
    void openFramesByDefault();
  }
  const shown = gif && paneShowing('frames');
  // Showing again (from a menu), it opens with the next animated GIF once more.
  if (shown) rememberFramesClosed(false);
  framesPanel.setVisible(shown);
  // Read even while hidden: the frame commands of the menus count and time the frames by it.
  framesPanel.sync(gif ? session.doc : null);
  if (framesPanel.count && gifFrames.picked >= framesPanel.count) gifFrames.picked = framesPanel.count - 1;
  const pin = workingFrame();
  for (const s of sessions()) {
    const want = s === session ? pin : null;
    if (s.images && s.images.pinnedFrame !== want) {
      s.images.pinnedFrame = want;
      requestRender();
    }
  }
}

/** Set (on this device: it is about the screen's layout) once the person closes the Frames pane: then it no longer opens by itself. */
const FRAMES_CLOSED_KEY = 'golem.framesPaneClosed';

function rememberFramesClosed(closed: boolean): void {
  if (gifFrames.closedKept === closed) return;
  gifFrames.closedKept = closed;
  try {
    if (closed) localStorage.setItem(FRAMES_CLOSED_KEY, '1');
    else localStorage.removeItem(FRAMES_CLOSED_KEY);
  } catch {
    // Storage blocked: it opens by itself in this page only.
  }
}

/** An animated GIF opened: its Frames pane opens under it, unless the person closed it before. A still GIF shows none. */
async function openFramesByDefault(): Promise<void> {
  try {
    if (!paneSystem || paneOpen('frames') || localStorage.getItem(FRAMES_CLOSED_KEY)) return;
  } catch {
    // Storage blocked: as if never closed.
  }
  const doc = session.doc;
  const count = gifFrameCount(await session.channel.pictureBase());
  if (doc !== session.doc || count < 2 || paneOpen('frames')) return;
  paneSystem?.show('frames', { focus: false });
  syncFrames();
  requestRender();
}

/** The Frames panel's commands, on the frame picked. */
async function frameAction(op: FrameOp): Promise<void> {
  // One change of the frames at a time (a key held down repeats): each works on the frames the last one left.
  if (!isGif() || gifFrames.busy) return;
  gifFrames.busy = true;
  try {
    await frameActionNow(op);
  } finally {
    gifFrames.busy = false;
  }
}

async function frameActionNow(op: FrameOp): Promise<void> {
  drawLayer.apply();
  const count = gifFrameCount(await session.channel.pictureBase());
  const index = Math.max(0, Math.min(gifFrames.picked, count - 1));
  switch (op) {
    case 'duplicateFrame':
      if (await changedPicture({ op: 'duplicateFrame', index })) pickFrame(index + 1, t('picture.frames.duplicated', { number: index + 2 }));
      return;
    case 'deleteFrame':
      if (count < 2) return;
      if (await changedPicture({ op: 'deleteFrame', index })) pickFrame(Math.min(index, count - 2), t('picture.frames.deleted', { number: index + 1 }));
      return;
    case 'frameEarlier':
    case 'frameLater':
      return moveFrameNow(index, index + (op === 'frameEarlier' ? -1 : 1), count);
    case 'frameTiming': {
      const doc = session.doc;
      const delay = framesPanel.delayOf(index) ?? 10;
      const loops = framesPanel.loops;
      const plays = loops === undefined ? 1 : loops === 0 ? 0 : loops + 1;
      const timing = await showFrameTimingDialog(index, gifFrameTime(delay), plays);
      if (!timing || doc !== session.doc) return focusInput();
      const loopsNow = timing.plays === 0 ? 0 : timing.plays === 1 ? undefined : timing.plays - 1;
      await changePicture({ op: 'frameDelay', frames: timing.all ? 'all' : [index], delay: Math.round(timing.ms / 10), ...(loopsNow !== loops && { loops: loopsNow ?? null }) });
      return focusInput();
    }
  }
}

/** Moves a frame to `to` (its place once moved), and keeps it picked. */
async function moveFrame(from: number, to: number): Promise<void> {
  if (!isGif() || gifFrames.busy) return;
  gifFrames.busy = true;
  try {
    await moveFrameNow(from, to, gifFrameCount(await session.channel.pictureBase()));
  } finally {
    gifFrames.busy = false;
  }
}

async function moveFrameNow(from: number, to: number, count: number): Promise<void> {
  if (from < 0 || from >= count || to < 0 || to >= count || to === from) return;
  if (await changedPicture({ op: 'moveFrame', from, to })) pickFrame(to, t('picture.frames.moved', { number: to + 1 }));
}

function pickFrame(index: number, message: string): void {
  gifFrames.picked = index;
  frameShownChanged();
  announce(message);
}

// Drawing on a picture (see ui/drawLayer.ts).
function makeDrawLayer(viewport: HTMLElement, camera: Camera, surface: HTMLElement, of: () => DocumentSession): DrawLayer {
  const made: DrawLayer = new DrawLayer(viewport, {
    camera,
    canvas: surface,
    page: () => of().pages[0],
    style: () => drawStyle,
    setStyle: (change) => setDrawStyle(change),
    sample: async (at): Promise<string | null> => samplePicture(await of().channel.pictureBase(), made.shapes, at, of() === session ? (workingFrame() ?? undefined) : undefined),
    changed: () => requestRender(),
    shapesChanged: (shapes, base) => changeShapes(shapes, base, of()),
    undo: () => stepShapes('undo', of()),
    frameShown: () => (of() === session ? workingFrame() : null),
    drawOnFrame: () => !gifFrames.all,
  });
  return made;
}
/** The active pane's Draw layer (each pane has its own: `DocumentSession.editors.draw`). */
let drawLayer = makeDrawLayer(session.viewport, session.view.camera, session.surface, firstSession);
firstSession().editors.draw = drawLayer;

/** The shapes drawn over the picture changed (from `base`, when drawn here): the worker keeps them, and the picture is saved with them. */
function changeShapes(shapes: Shape[], base: Shape[] | undefined, s: DocumentSession): void {
  s.channel.setShapes(shapes, base);
  // Something new drawn after an undo of a change to the picture: that change can't be redone over it.
  s.pictureHistory.redo = [];
  documentEdited(s);
}

/** Undo or redo of the person's own changes to the shapes; saved like any change. */
function stepShapes(direction: 'undo' | 'redo', s: DocumentSession = session): void {
  s.channel.stepShapes(direction);
  documentEdited(s);
}

// The picture's shapes as layers in a list beside it (see ui/pictureLayersPanel.ts); it shares the vector panel's open or closed setting.
const makePictureLayers = (draw: DrawLayer): PictureLayersPanel =>
  new PictureLayersPanel(layersBody, draw, {
    focusEditor: focusInput,
    background: () => void pictureAction('background'),
    canvasSize: () => void pictureAction('canvasSize'),
  });
/** The active pane's picture layers list; the other panes' are hidden, so the Layers pane shows the active document. */
let pictureLayers = makePictureLayers(drawLayer);
firstSession().editors.pictureLayers = pictureLayers;

// The thumbnails of the pages beside the document; for a PDF's pages, drag them into order or delete them (see ui/pagesPanel.ts).
// A deck's slides are its pages here: the slide strip, where slides are put in order and deleted too.
const pagesPanel = new PagesPanel({
  go: (index) => (slidesView.active ? slidesView.go(index) : goToPage(index)),
  draw: (page, width, height) => (slidesView.active ? slidesView.thumbnailPixels(slidesView.stripPages().indexOf(page as never), width, height) : thumbnailPixels(page as GpuPage, width, height)),
  move: (index, to) => (slidesView.active ? slidesView.moveSlide(index, to) : changePages(index, { op: 'move', to })),
  remove: (index) => (slidesView.active ? slidesView.deleteSlide(index) : changePages(index, { op: 'delete' })),
  focusEditor: focusInput,
  // A picture or drawing zoomed in: the view's middle to that point of it (its thumbnail's view box, set in syncPagesPanel).
  pan: (index, fx, fy) => {
    const page = session.pages[index];
    if (!page) return;
    const k = session.view.camera.zoom * CSS_PX_PER_POINT;
    session.view.camera.x = page.x + fx * page.width - session.view.width / k / 2;
    session.view.camera.y = page.y + fy * page.height - session.view.height / k / 2;
    clampView();
    session.view.userMoved = true;
    requestRender();
  },
});

// In Flow the pages panel shows the whole document as a map instead, with its headings written large (see ui/flowMap.ts).
/** Scrolling the active pane's view from a map: to a place (points), or by the wheel (CSS pixels). */
const mapScrolls = {
  scrollTo: (top: number) => {
    session.view.camera.y = top;
    clampView();
    session.view.userMoved = true;
    requestRender();
  },
  scrollBy: (cssDy: number) => {
    session.view.camera.panBy(0, cssDy);
    clampView();
    session.view.userMoved = true;
    requestRender();
  },
};
const flowMap = new FlowMap({
  draw: (piece, width, height) => thumbnailPixels(piece as GpuPage, width, height),
  ...mapScrolls,
  focusEditor: focusInput,
});
pagesPanel.attachMap(flowMap.el);
// A text file has no pages: the Overview pane shows its map instead, every character a mark (see textEditor/textMap.ts).
const textMap = new FlowMap(
  {
    draw: (piece, width, height) => textView.mapPixels(piece, width, height, { dark: pagesDark(), forced: forcedColors() }),
    ...mapScrolls,
    focusEditor: focusInput,
  },
  { label: () => t('panels.pages.textMap') },
);
pagesPanel.attachMap(textMap.el);
// A workbook: its sheet drawn small in bands down it, with a box over the cells in view that moves both ways (sheet/view.ts).
const sheetMap = new FlowMap(
  {
    draw: (piece, width, height) => sheetView.mapPixels(piece, width, height, pagesDark(), forcedColors()),
    scrollTo: (top, left) => sheetView.scrollMapTo(top, left),
    scrollBy: (cssDy, cssDx) => sheetView.scrollMapBy(cssDy, cssDx),
    focusEditor: focusInput,
  },
  { label: () => t('panels.pages.sheetMap') },
);
pagesPanel.attachMap(sheetMap.el);
// Audio or video: its time down the panel, as a waveform or a strip of frames, the box at the play position (media/mediaMap.ts).
const mediaMap = new FlowMap(
  {
    draw: (piece, width, height) => mediaMapPixels(piece, width, height),
    scrollTo: (top) => (audioEditor ?? mediaView).seekTo(top),
    scrollBy: (cssDy) => (audioEditor ?? mediaView).seekTo(mediaMapTime() + Math.sign(cssDy) * MEDIA_MAP_STEP_S),
    focusEditor: focusInput,
  },
  { label: () => t('panels.pages.mediaMap'), valueText: () => spokenTime(mediaMapTime()) },
);
pagesPanel.attachMap(mediaMap.el);
/** How far the arrow keys and the wheel over the media map move the play position. */
const MEDIA_MAP_STEP_S = 5;
/** The media map's pieces, kept while the file, its length, its waveform and its pictures' size stay the same. */
let mediaPieces: { key: string; pieces: MapPiece[] } | null = null;
/** The hidden copy of the video its frames are taken from, for the file it was made for. */
let frameStrip: { url: string; strip: FrameStrip } | null = null;

/** What the media map draws: the player's file, or while it is edited the sound as edited (its key changes with every edit). */
function mediaMapSource(): { url: string; peaks: Float32Array | null; video: { width: number; height: number } | null; duration: number } | null {
  if (audioEditor) {
    const { peaks, version } = audioEditor.mapWave();
    return { url: `edited:${version}`, peaks, video: null, duration: audioEditor.duration };
  }
  const source = mediaView.mapSource;
  return source && { ...source, duration: mediaView.duration };
}

/** Where the media map's box is: the play position, or the editor's cursor. */
const mediaMapTime = (): number => (audioEditor ?? mediaView).currentTime;

function currentMediaPieces(): MapPiece[] {
  const source = mediaMapSource();
  const duration = source?.duration ?? 0;
  if (!source || !duration) return [];
  // Sound fits the panel's height, so its pieces follow the panel's size.
  const panel = { width: mediaMap.el.clientWidth, height: mediaMap.el.clientHeight };
  const key = `${source.url}|${duration}|${!!source.peaks}|${source.video ? `${source.video.width}x${source.video.height}` : `${panel.width}x${panel.height}`}`;
  if (mediaPieces?.key !== key) mediaPieces = { key, pieces: mediaMapPieces(duration, source.video, panel) };
  return mediaPieces.pieces;
}

function mediaMapPixels(piece: MapPiece, width: number, height: number): Uint8ClampedArray<ArrayBuffer> | null | undefined {
  const source = mediaMapSource();
  if (!source) return null;
  if (source.video) {
    if (frameStrip?.url !== source.url) {
      frameStrip?.strip.close();
      frameStrip = { url: source.url, strip: new FrameStrip(source.url, () => {}) };
    }
    return frameStrip.strip.frame(piece, width, height);
  }
  const forced = forcedColors();
  const dark = pagesDark();
  const colors = forced
    ? { page: forced.page, wave: forced.text, tick: forced.text }
    : { page: dark ? darkPageColor(0xffffff) : 0xffffff, wave: MEDIA_WAVE_RGB, tick: dark ? darkPageColor(0xa3abbf) : 0xa3abbf };
  return drawSoundPiece(source.peaks, source.duration, piece, width, height, colors);
}
/** The waveform's colour in the map: the player's own (viewer.ts, waveImage). */
const MEDIA_WAVE_RGB = 0x5b8def;

// The document's headings beside it, to see its shape and move around it (View › Outline; see ui/outlinePanel.ts).
const outlinePanel = new OutlinePanel({
  go: (paragraph) => {
    session.view.outlineJump = paragraph;
    send({ kind: 'select', paragraph, from: 0, to: 0 });
    focusInput();
  },
  focusEditor: focusInput,
});
let outlineTimer = 0;
/** When the headings were last asked for, while the answer is awaited. */
let outlineAsked: number | null = null;

/** The outline panel applies to this document: one of paragraphs, shown as text (not a PDF's own pages, a picture, a workbook...). */
const outlineApplies = (): boolean =>
  !session.doc.none && !session.annotating && !isPicture() && !isDrawing() && !textView.active && !sheetView.active && !slidesView.active && !mediaView.active && !pageView.active;

/** The outline has something to show: it is turned on (View › Outline, a Flow option) and the document has paragraphs. */
const outlineAvailable = (): boolean => flowOptions().outline && outlineApplies() && session.loaded;

/** Shows the outline panel or not, as chosen and as the document allows; asks for the headings when it comes into view. */
function syncOutlinePanel(): void {
  const shown = paneShowing('outline') && outlineAvailable();
  if (shown === outlinePanel.visible) return;
  outlinePanel.setVisible(shown);
  if (shown) refreshOutlineSoon(0);
}

/**
 * The headings are asked for again once the document has been still for a moment (after an edit, a new layout or a new document),
 * for the outline panel and Flow's map, whichever shows.
 */
function refreshOutlineSoon(delay = 400): void {
  if (!outlinePanel.visible && !flowMap.visible) return;
  clearTimeout(outlineTimer);
  outlineTimer = window.setTimeout(() => {
    // An answer that never came (the document closed meanwhile) doesn't hold the outline up for good.
    if (outlineAsked !== null && performance.now() - outlineAsked < 5000) return refreshOutlineSoon(delay);
    const asked = (outlineAsked = performance.now());
    void session.channel.headings(flowMap.visible).then((headings) => {
      if (outlineAsked !== asked) return;
      outlineAsked = null;
      if (outlinePanel.visible) outlinePanel.setHeadings(headings ?? []);
      if (flowMap.visible) flowMap.setHeadings(headings ?? []);
    });
  }, delay);
}
onThemeChange(() => {
  // The thumbnails and the map turn dark or light with Dark Pages.
  pagesPanel.recolor();
  flowMap.recolor();
  textMap.recolor();
  sheetMap.recolor();
  mediaMap.recolor();
});
drawLayer.onUpdate(() => pagesPanel.refresh()); // a picture's shapes are in its thumbnail

/**
 * A page's thumbnail: the page as laid out, with what is painted over it while it is edited (a picture's shapes, the drawing being
 * edited, which the laid-out page only catches up with when the drawing is opened again).
 */
function thumbnailPixels(page: GpuPage, width: number, height: number): Uint8ClampedArray<ArrayBuffer> | null | undefined {
  // Its glyphs are packed away (it is far from the view): drawn once they are back.
  if (page.shelved) {
    void session.shelf.bring(page);
    return undefined;
  }
  drawPicturesOf(session);
  const pixels = gl ? traced('pagesPanelThumbnail', () => readPage(gl!, renderer, page, width, height, pagesDark(), forcedColors())) : null;
  if (page !== session.pages[0] || (!isPicture() && !isDrawing())) return pixels;
  const thumb = document.createElement('canvas');
  thumb.width = width;
  thumb.height = height;
  const ctx = thumb.getContext('2d');
  if (!ctx) return pixels;
  if (pixels) ctx.putImageData(new ImageData(pixels, width, height), 0, 0);
  return paintEdits(ctx, width, height) ? ctx.getImageData(0, 0, width, height).data : pixels;
}

/** Paints what is drawn over the first page while it is edited (a picture's shapes, the drawing being edited) into a picture of that page; false when nothing is. */
function paintEdits(ctx: CanvasRenderingContext2D, width: number, height: number, s: DocumentSession = session): boolean {
  if (isDrawing(s)) return !!s.editors.vector?.paintThumbnail(ctx, width, height);
  return isPicture(s) && !!s.editors.draw?.paintOver(ctx, width, height);
}

/** Whether the active pane's document (or what `source` names) is a listed one. */
const isEntry = (entry: LibraryEntry, source: string | null | undefined): boolean => !!source && (source === sourceOf(entry) || openedAs(entry).includes(source));

/**
 * Whether the active pane shows a listed document already, live and as it opens by itself, or is opening it: asked for again, it stays as it
 * is. In any doubt it doesn't count, and is opened again. (Whether its copy here has changed since, in another tab, takes a look at the
 * store: `changedInStore`.)
 */
function alreadyOpen(entry: LibraryEntry): boolean {
  const { doc } = session;
  const covered = loadingScreen.visible;
  const coming = openingKeys.get(session.id);
  if (coming !== undefined) return covered && isEntry(entry, coming);
  if (!isEntry(entry, session.viewKey) || doc.failed || doc.behind || doc.roomHas) return false;
  // A file played from the vault: nothing tells whether it has changed there.
  if (entry.vault || (mediaView.active && mediaView.failed)) return false;
  // Shown otherwise than it opens by itself.
  if (doc.passing || session.embeddedDrawing || session.markdownSource || session.view.grid || (slidesView.active && slidesView.sorter)) return false;
  // Its room is lost, or (someone else's, which has no copy here) there is none to bring what others change.
  if (doc.room?.mode === 'offline' || (doc.shared && session.loaded && !doc.room)) return false;
  // Changed elsewhere, and not together with this session (nor is that on its way into it).
  if (entry.state === 'cloud-ahead' && doc.room?.mode !== 'shared' && !(doc.localId && newerVersions.has(doc.localId))) return false;
  return session.loaded ? !covered || newPending() : covered || session.pages.length > 0;
}

/** Whether the copy of an open document kept here is another than the one it shows: saved or renamed in another tab, which nothing tells this one of. */
async function changedInStore(doc: OpenDocument): Promise<boolean> {
  if (!doc.localId || doc.room?.mode === 'shared') return false;
  let now: SavedInfo | null;
  do {
    await saving;
    now = await getSavedInfo(doc.localId)
      .then((info) => info && openInfo(info))
      .catch(() => null);
  } while (savesInFlight);
  return !now || now.updatedAt !== doc.stored?.updatedAt || (now.name !== doc.stored.name && now.name !== doc.name);
}

// The account's folders and documents as a tree, left of everything else (see ui/filesPanel.ts).
const filesPanel = new FilesPanel({
  ...libraryHost,
  // On a phone one pane shows at a time: opening a document brings the document's forward.
  open: (entry: LibraryEntry) => {
    showDocumentPane();
    if (entry.locked || !alreadyOpen(entry)) return libraryHost.open(entry);
    stayHere();
    dashboard.hide();
    // Marked unread while open, it is read now, as when it is opened.
    // (Not while the version that made it unread is on its way: it hasn't been shown, and puts itself in, over whatever is stored here.)
    const { doc } = session;
    const waiting = !!doc.localId && newerVersions.has(doc.localId);
    if (!waiting && libraryHost.unread.active() && libraryHost.unread.isUnread(entry)) libraryHost.unread.mark([entry], true);
    focusInput();
    if (!waiting && !openingKeys.has(session.id)) void changedInStore(doc).then((changed) => changed && session.doc === doc && alreadyOpen(entry) && libraryHost.open(entry));
  },
  opensIn: (entry, el) => !session.doc.settled && session.viewport.contains(el) && (isEntry(entry, session.viewKey) || isEntry(entry, session.doc.asked.key)),
  canOpenToSide: () => severalPanes(),
  openToSide,
  current: openDocumentIds,
  focusEditor: focusInput,
  projects: { available: aiOn, fill: fillProject },
  recent: {
    entries: () => recentEntries(),
    refresh: () => void recent.load(),
    remove: (entries) => recent.remove(entries.map((e) => ({ ...(e.local && { local: e.local.id }), ...(e.cloud && { cloud: e.cloud.id }) }))),
    clear: () => recent.clear(),
  },
}, library);
recent.subscribe(() => filesPanel.recentChanged());
unread.subscribe(() => {
  filesPanel.unreadChanged();
  dashboard.unreadChanged();
  chrome.update({ unread: activeUnread() });
});

/** On a narrow window (one pane at a time), the document's pane is brought forward: a document was opened from another pane. */
function showDocumentPane(): void {
  if (narrow().matches) paneSystem?.reveal('document', false);
}

/** A font or picture has loaded: the document redraws, and so do the thumbnails drawn without it. */
function assetLoaded(): void {
  requestRender();
  pagesPanel.refresh();
  flowMap.refresh();
}

/** A PDF's page `index` is deleted or moved (the editing in progress is put down first). */
function changePages(index: number, op: { op: 'delete' } | { op: 'move'; to: number }): void {
  const page = session.pages[index];
  if (!page || !session.annotating) return;
  send({ kind: 'pdfPutDown' });
  send({ kind: 'pdfPageOp', page: page.id, ...op });
}

let panelCamera = '';

// --- Status bar ------------------------------------------------------------------------

const footer = new Footer(document.getElementById('footer')!, {
  // A deck's views are its slides and the Slide Sorter (its Page Grid); a workbook shows none.
  view: (mode) => {
    if (slidesView.active) {
      if ((mode === 'grid') !== slidesView.sorter) chrome.registry.execute('slides.sorter');
    } else if (!sheetView.active) setViewMode(mode);
  },
  goTo: () => chrome.registry.execute('edit.goTo'),
  wordCount: () => chrome.registry.execute('tools.wordCount'),
  zoom: (anchor) => chrome.showZoomList(anchor),
  canvasSize: () => chrome.registry.execute('vector.canvasSize'),
  wrap: () => textView.toggleWrap(),
  modes: (anchor) => chrome.showModeList(anchor),
  label: (action) => (action === 'zoom' ? t('chrome.control.zoom') : action === 'canvasSize' ? chrome.registry.get('vector.canvasSize').plainLabel : chrome.registry.get(action === 'goTo' ? 'edit.goTo' : 'tools.wordCount').plainLabel),
});
/** The status bar names the mode that is on, or No Mode; pressing it lists the modes to switch to. */
function showModeInFooter(): void {
  const mode = activeMode();
  footer.setMode(mode && modeName(mode));
}
showModeInFooter();

// --- Word history (wordHistory.ts) ---------------------------------------------------------

/** The kinds whose writing is kept: documents of flowing text. Not a book, a PDF, a table, a picture or a plain text file. */
const WORD_HISTORY_KINDS: ReadonlySet<DocumentKind> = new Set<DocumentKind>(['docx', 'odt', 'rtf', 'md', 'html', 'mhtml', 'tex', 'adoc', 'rst', 'org', 'mediawiki', 'textile', 'typst', 'docbook', 'jats', 'fb2']);

/** Where the open document's history is kept: by its account id once it has one, else by this browser's id. */
function wordPlace(): WordPlace {
  const cloudId = session.doc.shared?.id ?? (session.doc.localId ? library.local.find((d) => d.id === session.doc.localId)?.cloudId : undefined) ?? session.docWordsCloudId;
  return { key: cloudId ? `cloud:${cloudId}` : session.doc.localId ? `local:${session.doc.localId}` : null, cloudId: cloudId ?? null };
}

/** A document opened: its word history, when its writing is kept (not one only read here, or the app's own documents). */
function startWordHistory(options: OpenOptions): void {
  session.docWords?.close();
  session.docWords = null;
  session.docWordsCloudId = options.cloudId ?? options.shared?.id ?? null;
  const doc = session.doc;
  if (doc.builtIn || doc.none || doc.detour || doc.inPlace || doc.shared?.role === 'viewer' || !WORD_HISTORY_KINDS.has(doc.kind)) return;
  const words = new DocumentWords(wordPlace(), browserWordStore, () => account !== null && !doc.encrypted);
  words.onChange(requestRender);
  session.docWords = words;
}

/** The open document's words now. */
function noteWords(words: number): void {
  if (!session.docWords) return;
  void session.docWords.moved(wordPlace()); // first saved here, or first uploaded, since it was opened
  session.docWords.count(words);
}

/** What the status bar says of the words written lately, when it is set to (null: the document's words). */
function writtenForFooter(): { period: 'today' | 'week' | 'month' | 'year'; words: number } | null {
  const period = footerWordPeriod();
  if (period === 'total' || !session.docWords || !session.footerWords || session.footerWords.table || isBook()) return null;
  return { period, words: periodWords(period, session.docWords.history(), session.footerWords.words, session.docWords.today()) };
}

onFooterWordPeriodChange(requestRender);

/** A new day begins the status bar's words written today (and, some days, this week, month or year) with nothing typed to count. */
function renderAtMidnight(): void {
  const now = new Date();
  const next = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1, 0, 0, 1);
  window.setTimeout(() => {
    if (session.docWords && footerWordPeriod() !== 'total') requestRender();
    renderAtMidnight();
  }, next.getTime() - now.getTime());
}
renderAtMidnight();

/**
 * Asks the worker for the counts, once the typing has stopped for a moment. Only an edit puts the count off: the updates that follow
 * one (spelling marks, the caret) don't, or the count lagged a second or more behind the typing.
 */
function refreshFooterSoon(): void {
  const now = performance.now();
  if (editsSent === footerEdits && footerDue > now) return;
  footerEdits = editsSent;
  footerDue = now + 300;
  window.clearTimeout(session.footerTimer);
  session.footerTimer = window.setTimeout(refreshFooter, 300);
}

function refreshFooter(): void {
  if ((!footerShown() && !session.docWords) || !session.loaded || isPicture() || isDrawing() || textView.active) return;
  send({ kind: 'countWords', whole: true, footer: true });
  if (session.selection.text.length > 0) send({ kind: 'countWords', footer: true });
  else session.footerSelection = null;
}

/** Dragging a margin on a ruler: the selection's section gets the new margins (points in, twips out). */
function setMargins(margins: Partial<Record<'left' | 'right' | 'top' | 'bottom', number>>): void {
  if (!session.sectionPage) return;
  const twips = Object.fromEntries(Object.entries(margins).map(([side, points]) => [side, Math.round(points * 20)]));
  send({ kind: 'setPage', ...session.sectionPage, ...twips, scope: 'section' });
  focusInput();
}

const ruler = new Ruler(document.getElementById('ruler')!, false, {
  margins: (near, far) => setMargins({ left: near, right: far }),
  indents: ({ left, right, firstLine }) => {
    const by = Math.round(Math.abs(firstLine - left) * 20);
    const special = by === 0 ? 'none' : firstLine > left ? 'firstLine' : 'hanging';
    send({ kind: 'format', action: { kind: 'setParagraph', left: Math.round(left * 20), right: Math.round(right * 20), special, by } });
    focusInput();
  },
});
const verticalRuler = new Ruler(document.getElementById('vruler')!, true, {
  margins: (near, far) => setMargins({ top: near, bottom: far }),
});

/** The indents of the selected paragraphs, in points (what the ruler's markers show). */
function rulerIndents(): { left: number; right: number; firstLine: number } {
  const { left = 0, right = 0, special, by = 0 } = session.selectionFormat.paragraph ?? {};
  const first = special === 'firstLine' ? by : special === 'hanging' ? -by : 0;
  return { left: left / 20, right: right / 20, firstLine: (left + first) / 20 };
}

/** The rulers measure the page in view, so they are shown for pages that print: not in Flow, the page grid, a PDF or a picture. */
function updateRuler(): void {
  const center = session.view.camera.toDocument(session.view.width / 2, session.view.height / 2);
  const page = rulerOn && !session.doc.none && !textView.active && !reflowing() && !session.view.grid && !session.annotating && !isPicture() ? nearestPage(session.pages, center.x, center.y) : null;
  ruler.setVisible(page !== null);
  verticalRuler.setVisible(page !== null);
  if (!page) return;
  // The margins are the selection's section's: they apply to the page in view when it has the same size.
  const setup = session.sectionPage;
  const same = setup && [setup.width, setup.height].some((twips) => Math.abs(twips / 20 - page.width) < 1);
  const pxPerPoint = session.view.camera.zoom * CSS_PX_PER_POINT;
  const box = session.surface.getBoundingClientRect();
  ruler.draw(
    {
      length: session.view.width,
      pxPerPoint,
      start: session.view.camera.x,
      page: { start: page.x, length: page.width },
      margins: same ? { near: setup.left / 20, far: setup.right / 20 } : null,
      indents: rulerIndents(),
    },
    // The ruler runs the width of the document's pane, from the vertical ruler's left: the view starts that far along it.
    box.left - document.getElementById('ruler')!.getBoundingClientRect().left,
  );
  verticalRuler.draw(
    {
      length: session.view.height,
      pxPerPoint,
      start: session.view.camera.y,
      // With the margins hidden only the body is there to measure.
      page: page.shown ? { start: shownTop(page), length: shownBottom(page) - shownTop(page) } : { start: page.y, length: page.height },
      margins: same && !page.shown ? { near: setup.top / 20, far: setup.bottom / 20 } : null,
    },
    0,
  );
}

/**
 * The loading screen covers the active pane's document, in sight. (Out of sight, with another pane filling a narrow window or
 * maximized, that pane stays as it is: cleared, the window would be blank with nothing to say why.)
 */
const documentCovered = (): boolean => loadingScreen.covering && session.viewport.getClientRects().length > 0;

/**
 * While the loading screen covers the active pane's document, what shows that document beside it (the Overview, Outline, Comments,
 * Layers and Frames panes, the status bar's facts) is empty too (loadingScreen.css). They are left as they were, so they
 * are back at once if the other document doesn't come. The keyboard doesn't stay on what is out of sight.
 */
function syncCovered(): void {
  const covered = documentCovered();
  const { classList } = document.getElementById('workspace')!;
  if (classList.contains('wm-document-covered') === covered) return;
  const { activeElement } = document;
  classList.toggle('wm-document-covered', covered);
  if (covered && activeElement && getComputedStyle(activeElement).visibility === 'hidden') focusInput();
}

/** Shows or hides the bar and says what it says, for the kind of document open. */
function updateFooter(): void {
  const visible = footerShown();
  footer.setVisible(visible);
  if (!visible) return;
  if (session.doc.none) {
    // Nothing open: no page, words or zoom to tell, and no views to switch between.
    footer.update({ kind: session.doc.kind, page: null, zoom: session.view.camera.zoom, words: null, selection: null, picture: null, view: 'print', canFlow: false, text: null, none: true });
    return;
  }
  if (textView.active) {
    footer.update({ kind: session.doc.kind, page: null, zoom: session.view.camera.zoom, words: null, selection: null, picture: null, view: 'print', canFlow: false, text: textView.footerInfo() });
    return;
  }
  if (mediaView.active) {
    footer.update({ kind: session.doc.kind, page: null, zoom: session.view.camera.zoom, words: null, selection: null, picture: null, view: 'print', canFlow: false, text: null });
    return;
  }
  if (slidesView.active) {
    // The slide in hand, of how many.
    const info = slidesView.footerInfo();
    footer.update({ kind: session.doc.kind, page: info && { current: info.slide, count: info.count }, zoom: session.view.camera.zoom, words: null, selection: null, picture: null, view: slidesView.sorter ? 'grid' : 'print', canFlow: false, text: null });
    return;
  }
  if (sheetView.active) {
    // The sheet's size, as a CSV document's was shown.
    const size = sheetView.size;
    const words = size && { pages: 0, words: 0, charactersWithSpaces: 0, charactersWithoutSpaces: 0, paragraphs: 0, lines: 0, selection: false, table: size };
    footer.update({ kind: session.doc.kind, page: null, zoom: session.view.camera.zoom, words, selection: null, picture: null, view: 'print', canFlow: false, text: null, noViews: true });
    return;
  }
  let picture = null;
  if (isDrawing() && session.pages[0]) {
    // The page is the drawing's size at 96 dpi.
    picture = { width: Math.round((session.pages[0].width * 96) / 72), height: Math.round((session.pages[0].height * 96) / 72) };
  } else if (isPicture()) {
    picture = pictureSize(session);
  }
  const center = session.view.camera.toDocument(session.view.width / 2, session.view.height / 2);
  const here = reflowing() ? null : nearestPage(session.pages, center.x, center.y);
  footer.update({
    kind: session.doc.kind,
    page: here ? { current: session.pages.indexOf(here) + 1, count: session.pages.length } : null,
    zoom: session.view.camera.zoom * pictureZoomScale(),
    // A book says how far through it the reader is, not how many words it has.
    words: isBook() ? null : session.footerWords,
    written: writtenForFooter(),
    ...(isBook() && session.loaded && { progress: bookProgress() }),
    selection: session.selection.text.length > 0 ? session.footerSelection : null,
    picture,
    view: session.view.grid ? 'grid' : reflowing() ? 'flow' : 'print',
    canFlow: !session.annotating && !isPicture() && !isDrawing(),
    text: null,
    noViews: isPicture() || isDrawing(),
  });
}

/**
 * The document has pages to show thumbnails of: a deck's slides, or laid-out pages (not a plain text file); in Flow, the map of
 * them (see syncPagesPanel). While a document opens it has none yet: a panel already showing stays, empty, rather than closing and
 * opening again.
 */
function pagesAvailable(): boolean {
  if (session.doc.none) return false;
  if (slidesView.active || textView.active || sheetView.active) return true;
  if (mediaView.active) return mediaView.duration > 0 && !mediaView.failed;
  return !textView.active && (session.pages.length > 0 || (loadingScreen.visible && !pagesPanel.el.hidden));
}

/** Keeps the pages panel in step with the document: shown or not, editable or not, and marking the page in view. */
function syncPagesPanel(): void {
  // Only a picture's or drawing's thumbnail has a view box (set below): never a slide's or a page's left from one.
  if (!isPicture() && !isDrawing()) pagesPanel.setViewBox(0, null);
  if (slidesView.active) {
    pagesPanel.setMapMode(false);
    flowMap.setVisible(false);
    textMap.setVisible(false);
    sheetMap.setVisible(false);
    mediaMap.setVisible(false);
    // A deck: the slide strip, always in step with the slides and marking the one in hand.
    const shown = paneShowing('pages') && pagesAvailable();
    pagesPanel.setVisible(shown);
    if (!shown) return;
    const strip = slidesView.stripPages();
    if (strip !== panelStrip) {
      panelStrip = strip;
      pagesPanel.setPages(strip);
    }
    // Master view's pages are masters and layouts, which are not deleted or moved from the strip.
    pagesPanel.setEditable(!slidesView.readOnly && !slidesView.masterView);
    pagesPanel.setCurrent(slidesView.currentIndex);
    return;
  }
  panelStrip = null;
  const shown = paneShowing('pages') && pagesAvailable();
  // A text file: its map (every character a mark), with the box over the rows in view.
  // What has no pages shows a map of its own: a text file's, a workbook's (at most one of them at a time).
  const text = shown && textView.active;
  const sheet = shown && sheetView.active;
  const media = shown && !text && !sheet && mediaView.active;
  textMap.setVisible(text);
  sheetMap.setVisible(sheet);
  mediaMap.setVisible(media);
  // A video's frames are taken only while its map shows.
  if (!media && frameStrip) {
    frameStrip.strip.close();
    frameStrip = null;
  }
  if (media) {
    pagesPanel.setMapMode(true);
    pagesPanel.setVisible(true);
    flowMap.setVisible(false);
    mediaMap.setPages(currentMediaPieces());
    mediaMap.setView(mediaMapTime(), 0);
    return;
  }
  if (text) {
    pagesPanel.setMapMode(true);
    pagesPanel.setVisible(true);
    flowMap.setVisible(false);
    textMap.setPages(textView.mapPieces());
    textMap.setView(session.view.camera.y, session.view.height / (session.view.camera.zoom * CSS_PX_PER_POINT));
    return;
  }
  // A workbook: its sheet's map, with the box over the cells in view.
  if (sheet) {
    pagesPanel.setMapMode(true);
    pagesPanel.setVisible(true);
    flowMap.setVisible(false);
    const { pieces, width } = sheetView.mapPieces();
    sheetMap.setPages(pieces);
    const view = sheetView.mapView();
    if (view) {
      sheetMap.setView(view.top, view.height);
      sheetMap.setAcross({ left: view.left, width: view.width, total: width });
    }
    return;
  }
  // In Flow the panel shows the map of the whole document instead of its pages.
  const map = shown && reflowing() && !sheetView.active && !mediaView.active && !pageView.active;
  pagesPanel.setMapMode(map);
  pagesPanel.setVisible(shown);
  if (map !== flowMap.visible) {
    flowMap.setVisible(map);
    if (map) refreshOutlineSoon(0);
  }
  if (map) flowMap.setView(session.view.camera.y, session.view.height / (session.view.camera.zoom * CSS_PX_PER_POINT));
  if (!shown || map) return;
  pagesPanel.setEditable(session.annotating);
  // A picture or drawing zoomed in: a box on its thumbnail over the part in view (none while all of it shows).
  const picture = isPicture() || isDrawing() ? session.pages[0] : undefined;
  if (picture) {
    const k = session.view.camera.zoom * CSS_PX_PER_POINT;
    const box = { x: (session.view.camera.x - picture.x) / picture.width, y: (session.view.camera.y - picture.y) / picture.height, width: session.view.width / k / picture.width, height: session.view.height / k / picture.height };
    const whole = box.x <= 0.001 && box.y <= 0.001 && box.x + box.width >= 0.999 && box.y + box.height >= 0.999;
    pagesPanel.setViewBox(0, whole ? null : box);
  }
  const view = `${session.view.camera.x}/${session.view.camera.y}/${session.view.camera.zoom}/${session.pages.length}`;
  if (view === panelCamera) return;
  panelCamera = view;
  const center = session.view.camera.toDocument(session.view.width / 2, session.view.height / 2);
  const page = nearestPage(session.pages, center.x, center.y);
  pagesPanel.setCurrent(page ? session.pages.indexOf(page) : -1);
}

/** The slides last given to the pages panel (the editor keeps the same list until the slides change). */
let panelStrip: readonly { width: number; height: number }[] | null = null;

// A PDF's form fields, over its pages: filled in or arranged (see ui/formLayer.ts).
function setFormMode(mode: FormMode): void {
  if (mode !== 'edit') send({ kind: 'pdfPutDown' });
  session.formMode = mode;
  formLayer.setMode(mode);
  pdfTools.setMode(mode);
  requestRender();
  if (mode === 'fill') focusInput();
}

function makeFormLayer(viewport: HTMLElement, camera: Camera, surface: HTMLElement, of: () => DocumentSession): FormLayer {
  return new FormLayer(viewport, {
    camera,
    canvas: surface,
    isActive: () => activeSession() === of(),
    page: (id) => of().pagesById.get(id),
    pageAt: (x, y) => {
      const hit = pageAt(x, y, of());
      return hit && { page: hit.page, x: hit.x, y: hit.y };
    },
    change: (fields, merge) => send({ kind: 'setFields', fields, merge }, of()),
    notify: setStatus,
    setMode: setFormMode,
    liveAdded: (source) => void updateLiveNow(source),
    blockBy: newBlockBy,
  });
}
/** The active pane's form layer (each pane has its own: `DocumentSession.editors.form`). */
let formLayer = makeFormLayer(session.viewport, session.view.camera, session.surface, firstSession);
firstSession().editors.form = formLayer;

// A PDF page's own text, edited in place (see ui/pdfTextLayer.ts).
function makePdfTextLayer(viewport: HTMLElement, camera: Camera, surface: HTMLElement, of: () => DocumentSession): PdfTextLayer {
  return new PdfTextLayer(viewport, {
    camera,
    canvas: surface,
    page: (id) => of().pagesById.get(id),
    setText: (text) => send({ kind: 'pdfText', text }, of()),
    putDown: () => send({ kind: 'pdfPutDown' }, of()),
    move: (dx, dy) => send({ kind: 'pdfMoveText', dx, dy }, of()),
  });
}
/** The active pane's PDF text layer (each pane has its own: `DocumentSession.editors.pdfText`). */
let pdfTextLayer = makePdfTextLayer(session.viewport, session.view.camera, session.surface, firstSession);
firstSession().editors.pdfText = pdfTextLayer;

// Tools for a PDF page's content: add text, pictures and shapes, and move, restyle or delete them (see ui/pdfEditTools.ts).
/** A pane's PDF tools, put in its form layer. */
function makePdfTools(viewport: HTMLElement, camera: Camera, surface: HTMLElement, form: FormLayer, of: () => DocumentSession): PdfEditTools {
  const tools = new PdfEditTools(viewport, {
    camera,
    canvas: surface,
    isActive: () => activeSession() === of(),
    page: (id) => of().pagesById.get(id),
    pageAt: (x, y) => {
      const hit = pageAt(x, y, of());
      return hit && { page: hit.page, x: hit.x, y: hit.y };
    },
    send: (command) => send(command, of()),
    notify: setStatus,
    // Only families with a font file: the PDF's text is drawn with it.
    families: () => fontFamilies(true),
  });
  form.toolsSlot.append(tools.el);
  return tools;
}
/** The active pane's PDF tools (each pane has its own: `DocumentSession.editors.pdfTools`). */
let pdfTools = makePdfTools(session.viewport, session.view.camera, session.surface, formLayer, firstSession);
firstSession().editors.pdfTools = pdfTools;

/** Who new comments are from. */
function commentAuthor(): string {
  return signedIn?.name ?? signedIn?.email ?? guestName();
}

// Comments in their pane, beside the document by default, each level with its text; edits to them are ordinary (undoable) edits.
/** How far the viewport's top is below the comments pane's: a place in the view, in the pane. */
const commentsShift = (): number => session.viewport.getBoundingClientRect().top - commentsPanel.el.getBoundingClientRect().top;
const commentsPanel = new CommentsPanel({
  select: (id) => {
    send({ kind: 'selectComment', id });
    focusInput();
  },
  edit: (id, text) => send({ kind: 'editComment', id, text }),
  remove: (id) => send({ kind: 'deleteComment', id }),
  reply: (id, text) => send({ kind: 'replyComment', id, text, author: commentAuthor() }),
  resolve: (id, resolved) => send({ kind: 'resolveComment', id, resolved }),
  add: (text) => send({ kind: 'addComment', text, author: commentAuthor() }),
  place: (pageId, y) => {
    const page = session.pagesById.get(pageId);
    return page ? (page.y + y - session.view.camera.y) * session.view.camera.zoom * CSS_PX_PER_POINT + commentsShift() : null;
  },
  placeCaret: () => {
    const caret = session.selection.caret;
    const page = caret && session.pagesById.get(caret.page);
    return caret && page ? (page.y + caret.y - session.view.camera.y) * session.view.camera.zoom * CSS_PX_PER_POINT + commentsShift() : null;
  },
  viewTop: commentsShift,
  focusEditor: focusInput,
  openLink: (href) => followLink(href),
  seen: (id) => seeCommentThreads([id]),
});
// While the Comments pane is closed, a marker beside each commented line, which shows its thread when pointed at (see ui/commentMarkers.ts).
const commentMarkers = new CommentMarkers(session.viewport, {
  get camera() {
    return session.view.camera;
  },
  page: (id) => session.pagesById.get(id),
  wanted: () => !paneShowing('comments') && !textView.active && !sheetView.active && !slidesView.active,
  open: (id) => {
    send({ kind: 'selectComment', id });
    paneSystem?.show('comments', { focus: false });
    focusInput();
  },
  point: (id) => {
    if (session.selection.lookAtComment('pointed', id)) requestRender();
  },
  openLink: (href) => followLink(href),
  seen: (ids) => seeCommentThreads(ids),
});

// --- Unread comments (ui/commentUnread.ts, docs/unread.md) ---
// Which of the open document's comments the person hasn't seen: the account's record (`UnreadStore`), by the account's id for the
// document (`unreadDocId`). In development, `window.useMemoryCommentRecord()` puts in one kept in memory instead, for trying it out.
let commentRecord: { source: CommentSeenSource; docId: () => string | undefined } = { source: NO_COMMENT_RECORD, docId: () => undefined };
let stopCommentRecord = commentRecord.source.subscribe(() => refreshComments());
function useCommentRecord(source: CommentSeenSource, docId: () => string | undefined): void {
  stopCommentRecord();
  commentRecord = { source, docId };
  stopCommentRecord = source.subscribe(() => refreshComments());
  refreshComments();
}
if (import.meta.env.DEV) Object.assign(window, { useMemoryCommentRecord: () => useCommentRecord(memoryCommentRecord(), () => session.viewKey || undefined) });
// The account's record (unread.ts): kept per document by its id in the account, so nothing is unread in a document that isn't there.
useCommentRecord(unread, () => unreadDocId(activeSession().doc));

/** What the record was last told the comments were, per document: told again only when they change. */
let trackedComments = '';
/** The document whose comments the record was last told of: told again when its last comment goes, so it is no longer held unread. */
let trackedDoc: string | undefined;

/** The comments that are in a resolved thread: never new (they are hidden, and have no marker), so they don't hold a document unread. */
function inResolvedThread(comments: readonly CommentInfo[]): Set<string> {
  const byId = new Map(comments.map((c) => [c.id, c]));
  const out = new Set<string>();
  for (const c of comments) {
    let root: CommentInfo | undefined = c;
    for (let hops = 0; root?.parentId && hops < 100; hops++) root = byId.get(root.parentId);
    if (c.resolved || root?.resolved) out.add(c.id);
  }
  return out;
}
/** The comments of a selection update, each saying whether it is unread, to the Comments pane and the margin markers. */
function showComments(update: SelectionUpdate): void {
  const docId = commentRecord.docId();
  let comments: CommentInfo[] = update.comments;
  if (docId && (comments.length || trackedDoc === docId)) {
    const resolved = inResolvedThread(comments);
    const open = resolved.size ? comments.filter((c) => !resolved.has(c.id)) : comments;
    const tracked = JSON.stringify([docId, open.map((c) => [c.id, c.author, c.date, c.text])]);
    if (tracked !== trackedComments) {
      trackedComments = tracked;
      trackedDoc = docId;
      commentRecord.source.trackComments(docId, open);
    }
    const unread = commentRecord.source.unreadComments(docId, open);
    if (unread.size) comments = comments.map((c) => (unread.has(c.id) ? { ...c, unread: true } : c));
  }
  commentsPanel.update(comments, update.activeComment);
  commentMarkers.update(comments);
}
/** Shows again which comments are unread (the record changed: seen here, or on another device). */
function refreshComments(): void {
  if (session.lastSelection) showComments(session.lastSelection);
  paneSystem?.refresh();
}
/** Marks every comment of these threads (their first comments' ids) seen. */
function seeCommentThreads(ids: readonly string[]): void {
  const docId = commentRecord.docId();
  const comments = session.lastSelection?.comments;
  if (!docId || !comments) return;
  const rootOf = threadRoots(comments);
  const list = comments.filter((c) => ids.includes(rootOf(c).id));
  if (list.length) commentRecord.source.markCommentsSeen(docId, list);
}

// The line from the thread open in the Comments pane to its text (see ui/commentConnector.ts).
const commentConnector = new CommentConnector();
function placeCommentConnector(): void {
  const open = paneShowing('comments') && !documentCovered() && !textView.active && !sheetView.active && !slidesView.active ? commentsPanel.openCard() : null;
  const root = open?.root;
  // Its text is drawn stronger too, even with the caret elsewhere (a comment just posted opens with the caret past its text).
  if (session.selection.lookAtComment('open', root?.id ?? null)) requestRender();
  const page = root && root.page !== null ? session.pagesById.get(root.page) : undefined;
  if (!open || !root || !page || root.x === undefined || root.width === undefined || root.height === undefined) return commentConnector.draw(null);
  const surface = session.surface.getBoundingClientRect();
  const view = session.viewport.getBoundingClientRect();
  const { camera } = session.view;
  const scale = camera.zoom * CSS_PX_PER_POINT;
  const at = (x: number, y: number): [number, number] => [surface.left + (page.x + x - camera.x) * scale, surface.top + (page.y + y - camera.y) * scale];
  const [left, top] = at(root.x, root.y);
  const [right, bottom] = at(root.x + root.width, root.y + root.height);
  // Only while its text is in the document's view, and the line meets the card where the pane shows it.
  const card = open.card.getBoundingClientRect();
  const pane = commentsPanel.el.getBoundingClientRect();
  const meets = card.top + 14;
  if (bottom < view.top || top > view.bottom || right < view.left || left > view.right || meets < pane.top || meets > pane.bottom) return commentConnector.draw(null);
  const pageLeft = Math.max(at(0, 0)[0], view.left);
  const pageRight = Math.min(at(page.width, 0)[0], view.right);
  const text = { left: Math.max(left, view.left), top, right: Math.min(right, view.right), bottom };
  commentConnector.draw(connectorPoints(text, { left: pageLeft, right: pageRight }, card));
}

// --- Getting around from the keyboard (ui/focusRegions.ts) -----------------------------------------------------

/** The document's own F6 stops: a workbook's formula bar, cells and sheet tabs, a deck's, a player, an HTML page, or the text. */
/** A document pane's F6 stops (the active pane's by default): the document, or the parts of the editor holding it. */
function documentRegions(s: DocumentSession = session): Region[] {
  const { text, sheet, slides, media, page } = s.editors;
  const documentRegion: Region = {
    el: s.viewport,
    focus: () => {
      activate(s);
      focusByTap();
      return document.activeElement === input || (!!text?.active && document.activeElement !== document.body);
    },
  };
  // A workbook's own parts (formula bar, cells, sheet tabs) stand in for the document.
  // Audio or video: the player, its controls with it (the audio editor while it is open, in the active pane).
  const mediaRegion: Region | null = media?.active ? { el: (s === session ? audioEditor?.el : undefined) ?? media.el, focus: () => (activate(s), mediaEngine.focus(), true) } : null;
  // An HTML page: its bar and its frame. Only while one shows: its controller is made with the first page.
  const pageRegion: Region | null = page?.active ? { el: page.view.el, focus: () => (activate(s), page.view.focus(), true) } : null;
  // HTML Source: its Page / Source bar, then the text.
  const sourceRegion: Region | null = s === session && sourceBar?.isConnected && text?.active ? { el: sourceBar, focus: () => (sourceBar!.querySelector<HTMLElement>('[tabindex="0"]')?.focus(), true) } : null;
  return sheet?.active ? sheet.regions() : slides?.active ? slides.regions() : mediaRegion ? [mediaRegion] : pageRegion ? [pageRegion] : sourceRegion ? [sourceRegion, documentRegion] : [documentRegion];
}

/** F6 and Shift+F6: the menu bar, the toolbars, each pane (the document's own stops, the side panes) and the status bar, in turn. */
function focusRegions(): Region[] {
  const panel = (el: HTMLElement): Region => ({ el, focus: () => focusFirst(el) });
  // The notes at the bottom of the window (a new version, reload, sign-in ran out), while they show (ui/notice.ts).
  const notices = [...document.querySelectorAll<HTMLElement>('.wm-notice:not([hidden])')].map(panel);
  return [...chrome.regions(), ...(paneSystem?.regions() ?? documentRegions()), panel(footer.el), ...notices];
}

// --- Panes (see docs/panes.md) -------------------------------------------------------------------------------

/** Each other document pane's resize observer, by pane id: disconnected when the pane closes. */
const paneObservers = new Map<string, ResizeObserver>();

// The document panes, each showing its own session (the first pane's is `main`).
registerDocumentPane({
  get: (id) => paneSessions.get(id ?? 'main'),
  create: (pane) => makePaneSession(pane),
  renamable: (id) => {
    const s = paneSessions.get(id);
    // Not a pane with nothing open (a new pane's placeholder has no name yet, before it is marked as none).
    return !!s && !s.doc.none && !!s.doc.name && renamable(s);
  },
  rename: (id, name) => {
    const s = paneSessions.get(id);
    if (!s) return;
    // Renamed from its header, it is the document being worked on: the window's title and the menus follow it.
    activate(s, { focus: false });
    renameDocument(name, s);
  },
  splits: () => severalPanes(),
  menu: (id) => {
    const s = paneSessions.get(id);
    if (!s || s.doc.none || !s.doc.name) return [];
    const kind = s.markdownSource ? 'md' : s.doc.kind;
    return [
      chrome.convertMenu(kind, (to) => {
        // Converted from its tab, it is the document being worked on (convertTo works on the active one).
        activate(s, { focus: false });
        // activate does nothing while a pane is in the audio editor: never convert another document instead.
        if (session !== s) return;
        chrome.registry.perform({ kind: 'convert', to }, FORMATS[to].label);
      }),
    ];
  },
  release: (id) => {
    const s = paneSessions.get(id);
    if (!s || id === 'main') return;
    // Closed: nothing opens in it again after a restart.
    rememberPaneDoc(id, null);
    openRequests.delete(id);
    openingKeys.delete(id);
    // What it has unsaved is kept first: the bytes are asked for now, while the worker and the pane's editors still have them
    // (the worker answers a request sent before the document is closed).
    rememberView(s);
    const saved = saveIfEdited(s);
    keepEarly(s.doc);
    void keepOvertaken(s.doc);
    // Its workbook's or text file's room is left, as when another document opens in it: otherwise the room still counts it, and
    // the next pane to open the file watches this one, gone, as if it were another device.
    leaveTextRoom(s);
    leaveSheetRoom(s);
    const wasActive = s === session;
    if (wasActive) {
      // The active pane closed: the first one has the keyboard again.
      const first = firstSession();
      session = first;
      useEditorsOf(first);
      first.viewport.append(input);
      screenReader.follow(first.channel, first.doc.name);
      if (first.lastSelection) showSelection(first.lastSelection);
      pagesPanel.setPages(first.pages);
      flowMap.setPages(first.pages);
    }
    paneSessions.delete(id);
    typeAhead.dropFor(id); // a New on its way there: what is typed now is for the pane that is left
    waitingForPane.delete(id);
    if (wasActive) runWaiting(session);
    stopListeningOnSurface(s.surface);
    paneObservers.get(id)?.disconnect();
    paneObservers.delete(id);
    // Let go of once its save is done (one waiting for a merge needs the worker still; a workbook's is made by its editor's own
    // worker): its editors, with a workbook's worker and textures, then the session and its channel.
    void saved
      .catch(() => undefined)
      .finally(() => {
        const e = s.editors;
        for (const editor of [e.text, e.sheet, e.slides, e.media]) editor?.close();
        s.dispose();
      });
    requestRender();
  },
});

/** Another document pane's session (docs/panes-stage-4.md, step 7): its own elements, surface, camera and channel to the worker. */
function makePaneSession(id: string): DocumentSession {
  const dom = makeDocumentPane();
  dom.el.addEventListener('focusin', () => {
    const shown = paneSessions.get(id);
    if (shown) activate(shown, { focus: false });
  });
  const surface = document.createElement('div');
  surface.className = 'wm-surface';
  dom.viewport.append(surface);
  const s = new DocumentSession(
    { id, el: dom.el, viewport: dom.viewport, surface, focus: () => (documentRegions(paneSessions.get(id))[0]?.focus() ?? false), regions: () => documentRegions(paneSessions.get(id)), redraw: () => requestRender(), gl: gl!, atlases, channel: worker.channel() },
    noDocument(),
  );
  // Each open in the pane makes it a new session: what is built for the pane asks for the one it shows now.
  const now = paneOf(s);
  s.images = new ImageRenderer(gl!, { bytes: (part) => now().channel.media(part) }, assetLoaded, requestRender);
  s.editors.text = makeTextEditor(dom.viewport, s.view.camera);
  s.editors.sheet = makeSheetEditor(dom.viewport, s.view.camera);
  s.editors.slides = makeSlidesEditor(dom.viewport, s.view.camera);
  wireTextEditor(s.editors.text, now);
  wireSheetEditor(s.editors.sheet, now);
  wireSlidesEditor(s.editors.slides, now);
  s.editors.media = makeMediaViewer(dom.viewport);
  Object.assign(s.editors, {
    loading: makeLoadingScreen(dom.viewport),
    nothing: makeNothingOpenScreen(dom.viewport),
    handles: makeSelectionHandles(dom.viewport, s.view.camera, now),
    pointers: makePointerLayer(dom.viewport, s.view.camera, now),
    frame: makePictureFrame(dom.viewport, s.view.camera, now),
    watch: makeWatchBanner(dom.viewport),
    crop: makeCropLayer(dom.viewport, s.view.camera, now),
  });
  s.editors.draw = makeDrawLayer(dom.viewport, s.view.camera, surface, now);
  s.editors.pictureLayers = makePictureLayers(s.editors.draw);
  s.editors.pictureLayers.setVisible(false);
  s.editors.form = makeFormLayer(dom.viewport, s.view.camera, surface, now);
  s.editors.pdfText = makePdfTextLayer(dom.viewport, s.view.camera, surface, now);
  s.editors.pdfTools = makePdfTools(dom.viewport, s.view.camera, surface, s.editors.form, now);
  s.view.camera.scrollPastEnd = scrollPastEndOn();
  listenToView(surface, now);
  listenOnSurface(surface);
  listenToSelection(s);
  const observer = new ResizeObserver(([entry]) => {
    const shown = now();
    sizeCamera(shown.view.camera, entry);
    if (shown.pages.length && !shown.view.userMoved) placeCamera(shown);
    requestRender();
  });
  observer.observe(surface);
  paneObservers.set(id, observer);
  paneSessions.set(s.id, s);
  // What it shows first: what it had open before a restart, once the first pane's document is open (the first opens first), or
  // the No Document screen, unless something is already on its way to it (Open to the Side).
  // What's New was once a document a pane could hold; it is a dialog now, so such a pane comes back empty.
  const kept = paneDoc(id) === 'changelog' ? null : paneDoc(id);
  if (kept)
    void nextDocumentReady(60_000, null).then(() => {
      if (!paneSessions.has(id)) return;
      openSource(kept, 'none', { pane: id });
      // Brought back, it doesn't keep the keyboard the open gave it: that stays with the first pane, as before the restart.
      void nextDocumentReady(60_000).then(() => session.id === id && activate(firstSession(), { quiet: true }));
    });
  else
    queueMicrotask(() => {
      if (!paneSessions.has(id) || openRequests.has(id)) return;
      const before = session;
      openSource('none', 'none', { pane: id });
      // An empty pane brought back after a restart doesn't take the keyboard from the document (a new split already has it).
      if (before !== s && session.id === id && paneSessions.has(before.id)) activate(paneSessions.get(before.id)!, { focus: false, quiet: true });
    });
  return s;
}

/**
 * Several document panes (docs/panes-stage-4.md): Split Right and Split Down on a document make another document pane, and a
 * document can be opened to the side. Not on a narrow window, which shows one pane at a time.
 */
function severalPanes(): boolean {
  return !!paneSystem && !narrow().matches;
}

/** The id the pane system knows a session's pane by (the first pane's is `document`; another's session takes its pane's id). */
const paneIdOf = (s: DocumentSession): string => (s === firstSession() ? 'document' : s.id);

/** Open to the Side: the document in a new document pane to the right of the one with the keyboard, which then has it. */
function openToSide(entry: LibraryEntry): void {
  // A chat has no document pane to open in: it opens in a chat pane as always.
  if (aiOn() && isChatEntry(entry)) return libraryHost.open(entry);
  if (!severalPanes() || !paneSystem) return;
  const pane = paneSystem.show('document', { another: true, besidePane: paneIdOf(session), edge: 'right', focus: false });
  const s = pane ? paneSessions.get(pane) : undefined;
  if (!pane || !s) return;
  // The new pane first, so the loading screen shown before the open begins is its own.
  activate(s, { focus: false });
  libraryHost.open(entry, { pane });
}


const sidePane = (spec: Omit<PaneKind, 'create'> & { view: (host: PaneHost) => PaneView }): void => registerPaneKind({ ...spec, single: true, create: (host) => spec.view(host) });
sidePane({
  id: 'files',
  title: () => t('panels.files.label'),
  min: { width: 140, height: 120 },
  size: 200,
  home: [{ beside: 'document', edge: 'left' }],
  view: (host) => {
    filesPanel.titleChanged = () => host.changed();
    return { el: filesPanel.el, lead: filesPanel.lead, actions: filesPanel.actions, title: () => filesPanel.title(), focus: () => focusFirst(filesPanel.el), setVisible: (v) => filesPanel.setVisible(v) };
  },
});
sidePane({
  id: 'pages',
  title: () => t('panels.pages.label'),
  min: { width: 100, height: 120 },
  size: 168,
  available: pagesAvailable,
  home: [{ beside: 'document', edge: 'left' }],
  // Shown and hidden with the document, as it draws (syncPagesPanel); a wider pane has bigger thumbnails.
  // F6 reaches Flow's map itself when it shows.
  view: () => ({ el: pagesPanel.el, focus: () => pagesPanel.focusMap() || focusFirst(pagesPanel.el), setVisible: () => requestRender(), resized: () => pagesPanel.refresh() }),
});
sidePane({
  id: 'outline',
  title: () => t('panels.outline.label'),
  min: { width: 140, height: 120 },
  size: 220,
  available: outlineAvailable,
  home: [{ beside: 'document', edge: 'left' }],
  // Closing the pane turns the outline off (View › Outline is a Flow option, kept with the account).
  closed: () => setFlowOption('outline', false),
  view: () => ({ el: outlinePanel.el, focus: () => outlinePanel.focus() || focusFirst(outlinePanel.el), setVisible: () => syncOutlinePanel() }),
});
sidePane({
  id: 'comments',
  title: () => t('panes.kind.comments'),
  min: { width: 200, height: 120 },
  size: 280,
  available: () => commentsPanel.hasContent,
  home: [{ beside: 'document', edge: 'right' }],
  view: () => ({ el: commentsPanel.el, title: () => (documentCovered() ? t('panes.kind.comments') : commentsPanel.title()), focus: () => commentsPanel.focus() || focusFirst(commentsPanel.el), setVisible: () => requestRender(), resized: () => commentsPanel.position() }),
});
sidePane({
  id: 'search',
  title: () => t('panes.kind.search'),
  min: { width: 220, height: 160 },
  size: 300,
  home: [{ beside: 'files' }, { beside: 'document', edge: 'left' }],
  view: () => ({ el: searchPanel.el, focus: () => searchPanel.focus(), setVisible: (v) => searchPanel.setVisible(v) }),
});
sidePane({
  id: 'layers',
  title: () => t('panes.kind.layers'),
  min: { width: 180, height: 120 },
  size: 220,
  available: () => (isPicture() && session.loaded) || !!vector?.editor.active,
  home: [{ beside: 'document', edge: 'right' }],
  view: () => ({
    el: layersBody,
    // The tree's row with the keyboard.
    focus: () => {
      const row = [...layersBody.querySelectorAll<HTMLElement>('.wm-layers:not([hidden]) [role="treeitem"][tabindex="0"]')][0];
      if (!row) return focusFirst(layersBody);
      row.focus();
      return document.activeElement === row;
    },
    setVisible: () => requestRender(),
  }),
});

sidePane({
  id: 'frames',
  title: () => t('panes.kind.frames'),
  min: { width: 200, height: 110 },
  size: 140,
  available: () => isGif() && session.loaded,
  home: [{ beside: 'document', edge: 'bottom' }],
  closed: () => rememberFramesClosed(true),
  view: () => ({ el: framesPanel.el, focus: () => framesPanel.focus(), setVisible: () => frameShownChanged() }),
});

/** The layout of a browser that has none yet: the panels' old settings (open or not, how wide) where it had them. */
function initialPanes(): Layout {
  const stored = (key: string): string | null => {
    try {
      return localStorage.getItem(key);
    } catch {
      return null;
    }
  };
  const width = (key: string, fallback: number): number => Number(stored(key)) || fallback;
  const on = (key: string, wide: string): boolean => (stored(key) ? stored(key) === 'on' : matchMedia(wide).matches);
  const parts: [string, number][] = [];
  if (on('word.filesPanel', '(min-width: 1100px)')) parts.push(['files', width('word.filesWidth', 200)]);
  parts.push(['outline', width('word.outlineWidth', 220)]);
  parts.push(['document', 800]);
  // The Overview (the 'pages' pane) sits to the right of the document, next to its scrollbar.
  if (on('word.pagesPanel', '(min-width: 900px)')) parts.push(['pages', width('word.pagesWidth', 168)]);
  parts.push(['comments', 280]);
  if (stored('word.layersPanel') !== 'off') parts.push(['layers', 220]);
  return {
    type: 'split',
    direction: 'row',
    children: parts.map(([kind]) => ({ type: 'group', id: `g-${kind}`, panes: [{ id: kind, kind }], active: 0 })),
    sizes: parts.map(([, size]) => size),
  };
}

paneSystem = new PaneSystem({
  root: document.getElementById('workspace')!,
  storageKey: 'word.panes',
  initial: initialPanes,
  changed: () => {
    chrome.update({ filesPanel: paneOpen('files'), pagesPanel: paneOpen('pages'), chatPanel: paneOpen(CHAT_PANE), chatsPanel: paneOpen(CHATS_PANE) });
    requestRender();
  },
});
// The Mac window's title row hidden (Tools › Options): the panes name the document and hold its save indicator and the account.
// Not in full screen, the app's or the Mac's own (where the window's buttons are gone too): no headers beyond what the panes need without the bar.
const followTitleRow = (): void => {
  const extras = isFullScreen() || fillsScreen() ? null : chrome.titleRowExtras();
  paneSystem?.setWindowBar(extras && { extras, chip: chrome.titleRowChip(), inset: MAC_WINDOW_BUTTONS });
};
followTitleRow();
chrome.onTitleRowChange(followTitleRow);
onFullScreenChange(followTitleRow);
onFillsScreenChange(followTitleRow);
// View › Outline turned on (here or on another computer): its pane comes back if it was closed.
onFlowOptionsChange(() => {
  if (flowOptions().outline && !paneOpen('outline')) paneSystem?.show('outline', { focus: false });
});

window.addEventListener(
  'keydown',
  (e) => {
    if (e.key !== 'F6' || e.ctrlKey || e.metaKey || e.altKey || modalOpen()) return;
    e.preventDefault();
    e.stopPropagation();
    cycleRegions(focusRegions(), document.activeElement, e.shiftKey);
  },
  true,
);

// A closed dialog gives the keyboard back to what had it before (the browser does that). If that is gone (a menu row,
// a card that closed), it goes to the document rather than to nothing. `close` does not bubble, hence the capture.
document.addEventListener(
  'close',
  (e) => {
    if (!(e.target instanceof HTMLDialogElement)) return;
    setTimeout(() => {
      const active = document.activeElement;
      if ((!active || active === document.body) && !modalOpen()) focusInput();
    });
  },
  true,
);

// The first thing Tab reaches: straight to the document, past the menus and toolbars.
{
  const skip = h('a', { class: 'wm-sr-only', text: t('a11y.skip'), attrs: { href: '#viewport' } });
  skip.addEventListener('click', (e) => {
    e.preventDefault();
    focusByTap();
  });
  document.body.prepend(skip);
}

window.addEventListener('dragover', (e) => {
  e.preventDefault();
  // A document from the Files panel is dropped as a link, where the document can hold one.
  if (e.dataTransfer && isDocumentDrag(e.dataTransfer)) e.dataTransfer.dropEffect = canLinkDropAt(e.clientX, e.clientY) || canPictureDropAt(e.clientX, e.clientY) ? 'link' : 'none';
});
window.addEventListener('drop', (e) => {
  e.preventDefault();
  if (isDocumentDrag(e.dataTransfer)) {
    const key = droppedDocumentKey(e.dataTransfer);
    if (key) void dropLibraryDocument(key, e.clientX, e.clientY);
    return;
  }
  const drop = takeDropped(e.dataTransfer);
  if (drop) void dropped(drop, e.clientX, e.clientY);
});

/** The session shown in document pane `pane` (a pane system id; the first pane's is `document`), or the active one when it names none. */
function paneSession(pane?: string): DocumentSession {
  if (pane === undefined) return session;
  const s = pane === 'document' ? firstSession() : paneSessions.get(pane);
  if (!s) throw new Error(`no document pane "${pane}"`);
  return s;
}

// The automation API (`window.golem`, see automation.ts): how agents and tests drive the app and read what it shows.
installAutomation({
  registry: chrome.registry,
  panes: () => paneSystem,
  wordHistory: async (pane) => {
    const words = paneSession(pane).docWords;
    if (!words) return null;
    await words.ready();
    return { today: words.today(), days: words.history() };
  },
  loaded: (pane) => paneSession(pane).loaded,
  status: () => status,
  openTimes,
  selection: () => ({ text: session.selection.text, caret: session.selection.caret }),
  outline: (pane) => {
    const s = paneSession(pane);
    const e = editorsOf(s);
    return e.text.active || e.sheet.active || e.slides.active || e.media.active || e.page?.active ? Promise.resolve(null) : s.channel.outline();
  },
  text: async (pane) => {
    const s = paneSession(pane);
    const e = editorsOf(s);
    if (e.text.active) return new TextDecoder().decode(e.text.editor?.flatten() ?? new Uint8Array(0));
    if (e.sheet.active) throw new Error('golem.doc.text: a workbook has no text; read its cells with sheetEditor.cell(row, col)');
    if (e.slides.active) return e.slides.text();
    if (e.media.active) throw new Error('golem.doc.text: audio and video have no text; read the player with mediaViewer.state()');
    if (e.page?.active) throw new Error('golem.doc.text: a page is shown in its own frame; read it with pageViewer.state()');
    return new TextDecoder().decode(await s.channel.convert('txt'));
  },
  markdown: async (pane) => {
    const s = paneSession(pane);
    const e = editorsOf(s);
    if (e.text.active || e.sheet.active || e.slides.active || e.media.active || e.page?.active) throw new Error(`golem.doc.markdown: a ${s.doc.kind} file can't be written as Markdown`);
    return new TextDecoder().decode(await s.channel.convert('md'));
  },
  select: (paragraph, from, to, pane) => send({ kind: 'select', paragraph, from, to }, paneSession(pane)),
  open: (source, pane) => openSource(source, 'push', pane === undefined ? {} : { pane: paneSession(pane).id }),
  opensBegun: () => opensBegun,
  ping: () => worker.ping(),
  storeVault: (path, bytes) => storeVaultDocument(path, bytes, null),
  vaultFolders: () => library.folders.map((f) => ({ id: f.id, path: folderPath(library.folders, f.id).map((p) => p.name).join('/') })),
  async readVault(path) {
    const entry = library.entries.find((e) => vaultPath(e) === path);
    const bytes = entry ? await storedBytes(entry) : null;
    return bytes ? new TextDecoder().decode(bytes) : null;
  },
});

// Lower-level hooks the end-to-end tests read (camera, pages, editors' state); agents should prefer `window.golem`.
Object.assign(window, { camera: session.view.camera, requestRender, render, openSource, refreshWith, send, pageAt, library });
Object.defineProperties(window, {
  pages: { get: () => session.pages },
  loaded: { get: () => session.loaded },
  status: { get: () => status },
  room: { get: () => session.doc.room },
  pictureShapes: { get: () => drawLayer.shapes },
  selectionState: { get: () => ({ caret: session.selection.caret, focus: session.selection.focus, text: session.selection.text, others: session.selection.others, squiggles: session.selection.squiggleCount, commentMarks: session.selection.commentMarkCount, strongCommentMarks: session.selection.strongCommentMarkCount, removedMarks: session.selection.removedCount, addedMarks: session.selection.addedRects, at: session.selection.at, fading: session.selection.fading }) },
});

// Back and Forward: the document and the Documents screen the address names.
window.addEventListener('popstate', () => {
  const params = new URLSearchParams(location.search);
  const doc = wantedDoc(params);
  if (doc && doc !== addressDoc()) {
    const name = library.local.find((d) => `local:${d.id}` === doc)?.name;
    // The address is the first pane's, whichever pane has the keyboard.
    if (session !== firstSession()) activate(firstSession());
    if (name) showLoading(name);
    openSource(doc, 'none', { pane: firstSession().id });
  }
  // The Documents screen's own steps (a folder gone into, Trash) come back to the place each was for.
  if (history.state?.dashboard) dashboard.restore(history.state as DashboardState);
  else if (dashboard.visible) dashboard.dismiss(false);
});

{
  const params = new URLSearchParams(location.search);
  const doc = wantedDoc(params);
  // Coming back from signing in on the dashboard: open it again.
  if (params.get('dashboard') === '1') {
    params.delete('dashboard');
    if (doc) params.set('doc', doc);
    setUrl(params);
    void dashboard.show();
  }
  // Who is signed in shows at once; whether they have sync (and so the account's documents and
  // rooms) waits for their plan, in connect().
  void accountLookup.then((user) => {
    signedIn = user;
    userKnown = true;
    chrome.accountChanged();
    showSync();
  });
  firstConnect = connect(accountLookup);
  void sweepJournals().catch(() => {});
  // The phone apps: files opened in or shared to the app arrive here (desktop/incoming.ts), once the library is ready.
  const incoming = incomingBridge();
  if (incoming) void Promise.resolve(firstConnect).catch(() => {}).then(() => watchIncoming(incoming, (files) => dropFile(droppedFromFiles(files), null)));
  // The desktop app: golemdocs:// links and vault files it was opened with (desktop/vaultLink.ts).
  const links = linkBridge();
  if (links) void Promise.resolve(firstConnect).catch(() => {}).then(() => watchLinks(links));
  // Back from signing in to subscribe, or from paying at Polar.
  const subscribing = params.get('subscribe') === '1';
  const subscribed = params.get('subscribed') === '1';
  if (subscribing || subscribed) {
    params.delete('subscribe');
    params.delete('subscribed');
    if (doc) params.set('doc', doc);
    setUrl(params);
    void firstConnect.then(() => (subscribed ? afterCheckout() : signedIn ? subscribe() : undefined));
  }
  // What's New (/changelog) is a dialog: the app carries on with what it would open anyway, with the dialog over it.
  if (doc === 'changelog') {
    params.delete('doc');
    setUrl(params);
    showChangelog();
  }
  if (doc && doc !== 'changelog') openSource(doc, 'replace');
  // Nothing asked for: carry on with the document last open here (else the newest saved one);
  // someone with no documents yet is welcomed with what Golem Docs is.
  else {
    const early = earlySaved;
    void (async () => {
      if (early && (await early.saved)) return openSource(`local:${early.id}`, 'replace');
      try {
        const saved = await listSaved();
        const last = lastDoc();
        // Closed (File › Close) when last here: still nothing open. Only a first visit, with nothing saved, is welcomed.
        if (last === 'none' && saved.length) return openSource('none', 'replace');
        const id = saved.some((d) => `local:${d.id}` === last) ? last : [...saved].sort((a, b) => b.updatedAt - a.updatedAt)[0]?.id;
        openSource(id ? (id.startsWith('local:') ? id : `local:${id}`) : 'welcome', 'replace');
      } catch {
        openSource('welcome', 'replace');
      }
    })();
  }
}
