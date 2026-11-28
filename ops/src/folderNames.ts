// Folder names as a path names them (`AI/Conversations`): two folders in the same place are "the same folder" for a path when their
// names match this way. Shared by the client (finding a folder by path) and the server (making one by path only once, see folders.ts).

/** A folder name as paths compare it: underscores as spaces, runs of spaces as one, case ignored (as wiki titles are). */
export const folderNameKey = (name: string): string => name.replace(/_/g, ' ').replace(/\s+/g, ' ').trim().toLocaleLowerCase();

/** Whether two folder names are the same name to a path. */
export const sameFolderName = (a: string, b: string): boolean => folderNameKey(a) === folderNameKey(b);
