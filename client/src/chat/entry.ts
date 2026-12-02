// The AI chat's chunk (docs/ai-chat.md): everything main.ts loads the first time a conversation is shown, as one module so it
// builds as one chunk. Only ever `import()`ed.

export { ChatController } from './view.ts';
export { storedText } from './storedText.ts';
export { editText, locatePassage, locatePassages, markdownHtml, markdownPlain, repeatsOutside } from './docEdit.ts';
