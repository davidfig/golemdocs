// The app's own Markdown and passage editing, for the connector to change notes with (note.ts, write.ts), and where the vault keeps a document, for links to it (links.ts). They run without a browser, but
// their types reach into code that doesn't, so the server's type check sees only appFormats.d.ts. Keep the two in step.
export { editText } from '../../../client/src/chat/docEdit.ts';
export { isConversation, isConversationFile } from '../../../client/src/chat/conversation.ts';
export { makeWebLink } from '../../../client/src/desktop/vaultLink.ts';
export { folderPaths, pathKey, safeName } from '../../../client/src/desktop/vaultPlan.ts';
export { splitFrontMatter } from '../../../client/src/formats/frontMatter.ts';
export { documentToMarkdown, markdownHeadings, markdownToDocument, mergeMarkdownWdoc } from '../../../client/src/formats/markdown.ts';
export { sourceFromFile } from '../../../client/src/formats/source.ts';
export { findByTitle, titleLookup } from '../../../client/src/formats/wikiLinks.ts';
export { isLiveSourceName } from '../../../client/src/live/liveMarks.ts';
export { isWdoc, readWdoc, WDOC_VERSION, writeWdoc } from '../../../client/src/formats/wdoc.ts';
export { afterChange, folderRetargets, mergeRetargets, placedDocs, retargets } from '../../../client/src/linkRename.ts';
